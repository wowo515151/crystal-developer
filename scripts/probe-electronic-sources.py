#!/usr/bin/env python3
"""Bounded public metadata and HTTP Range feasibility probe.

This script intentionally never downloads a scientific payload, extracts an
archive, or executes downloaded content. It must run on GitHub-hosted Linux
Actions with the repository authorization flag before making any request.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


MATERIALS_RECORD_URL = "https://archive.materialscloud.org/api/records/8sbz4-6ng07"
MATERIALS_ZIP_URL = (
    "https://archive.materialscloud.org/api/records/8sbz4-6ng07/"
    "files/PublicationData_v2.zip/content"
)
NOMAD_BASE = "https://nomad-lab.eu/prod/v1/api/v1"
NOMAD_SEARCH_URL = f"{NOMAD_BASE}/entries/query"
NOMAD_SAMPLE_ID = "kAarJxUt4bGajfLZFyqEPnxRK59_"
NOMAD_SAMPLE_ARCHIVE_URL = f"{NOMAD_BASE}/entries/{NOMAD_SAMPLE_ID}/archive/query"
EXPECTED_MATERIALS_ZIP_SIZE = 1_513_020_699
APPROVED_STORAGE_ORIGIN = 'https://rgw.cscs.ch'
APPROVED_STORAGE_PATH = '/mc-archive/2f/24/f24d-6d62-4afe-b39c-130e737ec434/data'
MAX_JSON_BYTES = 1_000_000
TAIL_BYTES = 65_557  # maximum ZIP comment (65,535) plus EOCD (22 bytes)
MAX_CENTRAL_DIRECTORY_BYTES = 4 * 1024 * 1024
MAX_MEMBERS = 100_000
MAX_MEMBER_NAME_BYTES = 4096
CONNECT_TIMEOUT_SECONDS = 12
ORIGIN = "https://wowo515151.github.io"

DOCUMENTED_CUBE_PATHS = {
    "simulation_data/DFT_charge_density/Al_tot0_no_core/charge_density.cube",
    "simulation_data/DFT_charge_density/Al_tot1_core/charge_density.cube",
    "simulation_data/DFT_charge_density/Al2O3_tot0_no_core/charge_density.cube",
    "simulation_data/DFT_charge_density/Al2O3_tot1_core/charge_density.cube",
    "simulation_data/DFT_charge_density/bayerite_tot0_no_core/charge_density.cube",
    "simulation_data/DFT_charge_density/bayerite_tot1_core/charge_density.cube",
}


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Expose redirects so the script never follows an unreviewed host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        return None


OPENER = urllib.request.build_opener(NoRedirectHandler())


def utc_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def public_url_parts(url: str) -> dict[str, str]:
    parts = urllib.parse.urlsplit(url)
    return {"origin": f"{parts.scheme}://{parts.netloc}", "path": parts.path}


def safe_redirect_location(location: str | None) -> dict[str, str] | None:
    if not location:
        return None
    parts = urllib.parse.urlsplit(urllib.parse.urljoin(MATERIALS_ZIP_URL, location))
    # Signed query strings and fragments are deliberately never retained.
    return {"origin": f"{parts.scheme}://{parts.netloc}", "path": parts.path}


def cors_headers(headers: Any) -> dict[str, str | None]:
    return {
        "access_control_allow_origin": headers.get("Access-Control-Allow-Origin"),
        "access_control_allow_methods": headers.get("Access-Control-Allow-Methods"),
        "access_control_allow_headers": headers.get("Access-Control-Allow-Headers"),
        "access_control_expose_headers": headers.get("Access-Control-Expose-Headers"),
        "vary": headers.get("Vary"),
    }


def response_headers(response: Any) -> dict[str, Any]:
    headers = response.headers
    return {
        "status": getattr(response, "status", None) or getattr(response, "code", None),
        "content_type": headers.get("Content-Type"),
        "content_length": headers.get("Content-Length"),
        "content_range": headers.get("Content-Range"),
        "accept_ranges": headers.get("Accept-Ranges"),
        "cors": cors_headers(headers),
    }


def request(url: str, *, method: str = "GET", body: bytes | None = None,
            headers: dict[str, str] | None = None, read_limit: int = 0,
            expected_range: tuple[int, int, int] | None = None) -> dict[str, Any]:
    request_headers = {
        "User-Agent": "CrystalDeveloper-ElectronicSourceProbe/1.0 (+public metadata only)",
        "Origin": ORIGIN,
        "Accept": "application/json, */*;q=0.5",
    }
    if headers:
        request_headers.update(headers)
    req = urllib.request.Request(url, data=body, headers=request_headers, method=method)
    started = time.monotonic()
    try:
        with OPENER.open(req, timeout=CONNECT_TIMEOUT_SECONDS) as response:
            result = response_headers(response)
            result["url"] = public_url_parts(response.geturl())
            result["elapsed_ms"] = int((time.monotonic() - started) * 1000)
            payload = b""
            if read_limit:
                may_read = True
                if expected_range is not None:
                    observed = content_range(result, expected_total=expected_range[2],
                                             requested_max_bytes=read_limit)
                    may_read = (result.get("status") == 206
                                and observed == (expected_range[0], expected_range[1])
                                and expected_range[1] - expected_range[0] + 1 <= read_limit)
                    if not may_read:
                        result["range_guard"] = "body_not_read_unless_exact_206_content_range"
                if may_read:
                    payload = response.read(read_limit + 1)
                    if len(payload) > read_limit:
                        result["body_too_large"] = True
                        payload = b""
            result["body"] = payload
            return result
    except urllib.error.HTTPError as exc:
        result = response_headers(exc)
        result["url"] = public_url_parts(url)
        result["elapsed_ms"] = int((time.monotonic() - started) * 1000)
        if exc.code in (301, 302, 303, 307, 308):
            location = urllib.parse.urljoin(url, exc.headers.get('Location', ''))
            target = urllib.parse.urlsplit(location)
            if (url == MATERIALS_ZIP_URL and method == 'GET' and expected_range is not None
                    and target.scheme == 'https' and target.netloc == 'rgw.cscs.ch'
                    and target.path == APPROVED_STORAGE_PATH and not target.fragment):
                followed = request(location, method='GET', headers=request_headers,
                                   read_limit=read_limit, expected_range=expected_range)
                followed['approved_storage_redirect_followed'] = True
                followed['redirected_from'] = public_url_parts(url)
                return followed
            result["redirect"] = safe_redirect_location(exc.headers.get("Location"))
        # Do not read error bodies from range/download endpoints.
        if read_limit and exc.code not in (301, 302, 303, 307, 308):
            try:
                payload = exc.read(read_limit + 1)
                if len(payload) <= read_limit:
                    result["body"] = payload
            except OSError:
                pass
        return result
    except (OSError, TimeoutError, urllib.error.URLError) as exc:
        return {
            "status": None,
            "url": public_url_parts(url),
            "error": type(exc).__name__,
            "message": "Request failed; URL query strings are not logged.",
            "elapsed_ms": int((time.monotonic() - started) * 1000),
        }


def json_request(url: str, *, method: str = "GET", obj: dict[str, Any] | None = None,
                 extra_headers: dict[str, str] | None = None) -> dict[str, Any]:
    body = None
    headers = {"Accept": "application/json"}
    if obj is not None:
        body = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if extra_headers:
        headers.update(extra_headers)
    response = request(url, method=method, body=body, headers=headers, read_limit=MAX_JSON_BYTES)
    payload = response.pop("body", b"")
    if payload and not response.get("body_too_large"):
        try:
            response["json"] = json.loads(payload.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            response["json_parse_error"] = True
    return response


def content_range(response: dict[str, Any], *, expected_total: int,
                  requested_max_bytes: int) -> tuple[int, int] | None:
    if response.get("status") != 206:
        return None
    value = response.get("content_range")
    match = re.fullmatch(r"bytes\s+(\d+)-(\d+)/(\d+)", value or "", re.IGNORECASE)
    if not match:
        return None
    start, end, total = map(int, match.groups())
    if total != expected_total or end < start or end - start + 1 > requested_max_bytes:
        return None
    return start, end


def decode_zip_name(raw: bytes, flags: int) -> str:
    encoding = "utf-8" if flags & 0x800 else "cp437"
    return raw.decode(encoding, errors="replace")


def parse_central_directory(data: bytes, *, expected_count: int,
                            expected_offset: int, expected_size: int) -> list[dict[str, Any]]:
    if len(data) != expected_size:
        raise ValueError("central directory response length did not match its bounded range")
    members: list[dict[str, Any]] = []
    offset = 0
    while offset < len(data):
        if len(members) >= MAX_MEMBERS:
            raise ValueError("member count exceeds safety bound")
        if data[offset:offset + 4] != b"PK\x01\x02":
            raise ValueError("invalid central directory member signature")
        if offset + 46 > len(data):
            raise ValueError("truncated central directory header")
        flags = int.from_bytes(data[offset + 8:offset + 10], "little")
        method = int.from_bytes(data[offset + 10:offset + 12], "little")
        compressed = int.from_bytes(data[offset + 20:offset + 24], "little")
        uncompressed = int.from_bytes(data[offset + 24:offset + 28], "little")
        name_len = int.from_bytes(data[offset + 28:offset + 30], "little")
        extra_len = int.from_bytes(data[offset + 30:offset + 32], "little")
        comment_len = int.from_bytes(data[offset + 32:offset + 34], "little")
        local_offset = int.from_bytes(data[offset + 42:offset + 46], "little")
        if name_len > MAX_MEMBER_NAME_BYTES:
            raise ValueError("member path exceeds safety bound")
        end = offset + 46 + name_len + extra_len + comment_len
        if end > len(data):
            raise ValueError("central directory entry exceeds bounded data")
        if 0xFFFFFFFF in (compressed, uncompressed, local_offset):
            raise ValueError("ZIP64 sentinel encountered; this probe only supports classic ZIP offsets")
        name = decode_zip_name(data[offset + 46:offset + 46 + name_len], flags)
        members.append({
            "name": name,
            "crc32": int.from_bytes(data[offset + 16:offset + 20], 'little'),
            "flags": flags,
            "compression_method": method,
            "compressed_bytes": compressed,
            "uncompressed_bytes": uncompressed,
            "local_header_offset": local_offset,
        })
        offset = end
    if len(members) != expected_count:
        raise ValueError(f"central directory entry count mismatch ({len(members)} != {expected_count})")
    if expected_offset + expected_size > EXPECTED_MATERIALS_ZIP_SIZE:
        raise ValueError("central directory range exceeds archive size")
    return members


def find_eocd(tail: bytes, absolute_start: int) -> dict[str, int]:
    signature = b"PK\x05\x06"
    position = tail.rfind(signature)
    while position >= 0:
        if position + 22 <= len(tail):
            comment_len = int.from_bytes(tail[position + 20:position + 22], "little")
            if position + 22 + comment_len == len(tail):
                disk = int.from_bytes(tail[position + 4:position + 6], "little")
                cd_disk = int.from_bytes(tail[position + 6:position + 8], "little")
                disk_count = int.from_bytes(tail[position + 8:position + 10], "little")
                total_count = int.from_bytes(tail[position + 10:position + 12], "little")
                cd_size = int.from_bytes(tail[position + 12:position + 16], "little")
                cd_offset = int.from_bytes(tail[position + 16:position + 20], "little")
                if (disk, cd_disk, disk_count, total_count, cd_size, cd_offset) == (
                    0xFFFF, 0xFFFF, 0xFFFF, 0xFFFF, 0xFFFFFFFF, 0xFFFFFFFF
                ):
                    raise ValueError("ZIP64 EOCD is unsupported by this bounded metadata probe")
                if disk != 0 or cd_disk != 0 or disk_count != total_count:
                    raise ValueError("multi-disk ZIP is unsupported")
                return {
                    "member_count": total_count,
                    "central_directory_bytes": cd_size,
                    "central_directory_offset": cd_offset,
                    "eocd_offset": absolute_start + position,
                }
        position = tail.rfind(signature, 0, position)
    raise ValueError("ZIP end-of-central-directory record not found in bounded tail")


def zip_range_probe(expected_size: int) -> dict[str, Any]:
    result: dict[str, Any] = {
        "endpoint": public_url_parts(MATERIALS_ZIP_URL),
        "expected_archive_bytes": expected_size,
        "range_attempted": False,
    }
    if expected_size != EXPECTED_MATERIALS_ZIP_SIZE:
        result["status"] = "skipped_metadata_size_mismatch"
        return result

    tail_start = expected_size - TAIL_BYTES
    first = request(
        MATERIALS_ZIP_URL,
        headers={"Range": f"bytes=-{TAIL_BYTES}", "Accept": "*/*"},
        read_limit=TAIL_BYTES,
        expected_range=(tail_start, expected_size - 1, expected_size),
    )
    first["requested_range"] = f"bytes=-{TAIL_BYTES}"
    result["range_attempted"] = True
    result["tail_response"] = {k: v for k, v in first.items() if k != "body"}
    if first.get("redirect"):
        result["status"] = "redirect_not_followed"
        return result
    if first.get("status") != 206:
        result["status"] = "server_did_not_return_206"
        return result
    tail = first.get("body", b"")
    parsed_range = content_range(first, expected_total=expected_size, requested_max_bytes=TAIL_BYTES)
    if (parsed_range is None or len(tail) > TAIL_BYTES
            or len(tail) != (parsed_range[1] - parsed_range[0] + 1)
            or parsed_range[1] != expected_size - 1
            or parsed_range[0] != tail_start):
        result["status"] = "invalid_tail_content_range_or_length"
        return result

    try:
        eocd = find_eocd(tail, parsed_range[0])
    except ValueError as exc:
        result["status"] = "tail_received_but_zip_directory_unavailable"
        result["parse_error"] = str(exc)
        return result
    result["eocd"] = eocd
    cd_size = eocd["central_directory_bytes"]
    cd_offset = eocd["central_directory_offset"]
    if cd_size > MAX_CENTRAL_DIRECTORY_BYTES:
        result["status"] = "central_directory_exceeds_4mib_bound"
        return result
    if eocd["member_count"] > MAX_MEMBERS:
        result["status"] = "member_count_exceeds_bound"
        return result
    if cd_offset + cd_size > expected_size:
        result["status"] = "central_directory_range_out_of_bounds"
        return result

    cd_request = f"bytes={cd_offset}-{cd_offset + cd_size - 1}"
    cd = request(
        MATERIALS_ZIP_URL,
        headers={"Range": cd_request, "Accept": "*/*"},
        read_limit=MAX_CENTRAL_DIRECTORY_BYTES,
        expected_range=(cd_offset, cd_offset + cd_size - 1, expected_size),
    )
    cd["requested_range"] = cd_request
    result["central_directory_response"] = {k: v for k, v in cd.items() if k != "body"}
    if cd.get("redirect"):
        result["status"] = "central_directory_redirect_not_followed"
        return result
    observed = content_range(cd, expected_total=expected_size,
                             requested_max_bytes=MAX_CENTRAL_DIRECTORY_BYTES)
    directory = cd.get("body", b"")
    if (observed != (cd_offset, cd_offset + cd_size - 1)
            or len(directory) != cd_size or len(directory) > MAX_CENTRAL_DIRECTORY_BYTES):
        result["status"] = "invalid_central_directory_range_or_length"
        return result
    try:
        members = parse_central_directory(
            directory, expected_count=eocd["member_count"],
            expected_offset=cd_offset, expected_size=cd_size
        )
    except ValueError as exc:
        result["status"] = "central_directory_parse_error"
        result["parse_error"] = str(exc)
        return result

    known_members = [m for m in members if m["name"] in DOCUMENTED_CUBE_PATHS]
    result["charge_density_cube_members"] = known_members
    cube_candidates = [m for m in members if m['name'].lower().endswith('.cube')]
    if len(cube_candidates) > 64: raise ValueError('CUBE directory metadata exceeds the 64-member bound')
    result['cube_member_metadata'] = cube_candidates
    geometry_candidates = [m for m in members if (
        any('/DFT_charge_density/' + folder + '/' in m['name']
            for folder in ('Al_tot0_no_core', 'Al2O3_tot0_no_core'))
        and m['name'].rsplit('/', 1)[-1] in ('aiida.out', 'aiida.in')
    ) or m['name'].endswith('/sapphire_relaxed.xyz')]
    if len(geometry_candidates) > 16:
        raise ValueError('geometry metadata exceeds its member count bound')
    result['geometry_member_metadata'] = geometry_candidates
    result["documented_cube_member_count"] = len(known_members)
    headers_report: list[dict[str, Any]] = []
    for member in known_members:
        offset = member["local_header_offset"]
        if offset < 0 or offset + 30 > expected_size:
            headers_report.append({"name": member["name"], "status": "offset_out_of_bounds"})
            continue
        header_range = f"bytes={offset}-{offset + 29}"
        local = request(
            MATERIALS_ZIP_URL,
            headers={"Range": header_range, "Accept": "*/*"},
            read_limit=30,
            expected_range=(offset, offset + 29, expected_size),
        )
        local["requested_range"] = header_range
        local_bytes = local.get("body", b"")
        local_range = content_range(local, expected_total=expected_size, requested_max_bytes=30)
        row: dict[str, Any] = {"name": member["name"], "response": {k: v for k, v in local.items() if k != "body"}}
        if local.get("redirect"):
            row["status"] = "redirect_not_followed"
        elif local_range != (offset, offset + 29) or len(local_bytes) != 30:
            row["status"] = "invalid_range_or_length"
        elif local_bytes[:4] != b"PK\x03\x04":
            row["status"] = "invalid_local_file_header_signature"
        else:
            row["status"] = "header_only"
            row["local_flags"] = int.from_bytes(local_bytes[6:8], "little")
            row["local_compression_method"] = int.from_bytes(local_bytes[8:10], "little")
            row["local_name_bytes"] = int.from_bytes(local_bytes[26:28], "little")
            row["local_extra_bytes"] = int.from_bytes(local_bytes[28:30], "little")
        headers_report.append(row)
    result["local_header_checks"] = headers_report
    result["status"] = "central_directory_read"
    return result


def cors_preflight(url: str, method: str, requested_headers: str) -> dict[str, Any]:
    return request(
        url,
        method="OPTIONS",
        headers={
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": requested_headers,
            "Origin": ORIGIN,
        },
        read_limit=0,
    )


def nomad_probe() -> dict[str, Any]:
    search_body = {
        "owner": "public",
        "query": {"results.material.chemical_formula_reduced": "Si", "quantities:any": [
            "results.properties.electronic.band_structure_electronic", "results.properties.electronic.dos_electronic"]},
        "pagination": {"page_size": 3, "order_by": "entry_id", "order": "asc"},
        "required": {"include": [
            "entry_id", "upload_id", "mainfile", "results.material.chemical_formula_hill",
            "results.properties.available_properties",
        ]},
    }
    options = cors_preflight(NOMAD_SEARCH_URL, "POST", "content-type")
    search = json_request(NOMAD_SEARCH_URL, method="POST", obj=search_body)
    search_data = search.get("json", {}).get("data", [])
    summarized_entries = []
    if isinstance(search_data, list):
        for item in search_data[:3]:
            summarized_entries.append({
                "entry_id": item.get("entry_id"),
                "upload_id": item.get("upload_id"),
                "mainfile": item.get("mainfile"),
                "formula": (item.get("results", {}).get("material", {})
                            .get("chemical_formula_reduced")),
                "available_properties": (item.get("results", {}).get("properties", {})
                                          .get("available_properties")),
            })

    sample_body = {
        "required": {
            "resolve-inplace": True,
            "metadata": {"entry_id": "*", "upload_id": "*", "mainfile": "*", "license": "*"},
            "results": {
                "material": "*",
                "properties": {
                    "structures": "*",
                    "electronic": {
                        "band_structure_electronic": "*",
                        "dos_electronic": "*",
                    },
                },
            },
        }
    }
    sample_options = cors_preflight(NOMAD_SAMPLE_ARCHIVE_URL, "POST", "content-type")
    sample = json_request(NOMAD_SAMPLE_ARCHIVE_URL, method="POST", obj=sample_body)
    sample_root = sample.get("json", {})
    sample_data = sample_root.get("data", {}) if isinstance(sample_root, dict) else {}
    archive = sample_data.get("archive", {}) if isinstance(sample_data, dict) else {}
    archive_metadata = archive.get("metadata", {}) if isinstance(archive, dict) else {}
    archive_results = archive.get("results", {}) if isinstance(archive, dict) else {}
    electronic = archive_results.get("properties", {}).get("electronic", {})
    return {
        "origin": ORIGIN,
        "search_preflight": {k: v for k, v in options.items() if k != "body"},
        "silicon_catalogue_query": {
            "endpoint": public_url_parts(NOMAD_SEARCH_URL),
            "sent_required_fields": search_body["required"]["include"],
            "did_not_request_license_quantity": True,
            "response": {k: v for k, v in search.items() if k not in ("body", "json")},
            "total": search.get("json", {}).get("pagination", {}).get("total"),
            "entries": summarized_entries,
        },
        "sample_preflight": {k: v for k, v in sample_options.items() if k != "body"},
        "known_sample_archive_query": {
            "entry_id": NOMAD_SAMPLE_ID,
            "response": {k: v for k, v in sample.items() if k not in ("body", "json")},
            "license": archive_metadata.get("license"),
            "formula": archive_results.get("material", {}).get("chemical_formula_reduced"),
            "band_structure_available": bool(electronic.get("band_structure_electronic")),
            "dos_available": bool(electronic.get("dos_electronic")),
            "returned_result_keys": sorted(archive_results.keys()) if isinstance(archive_results, dict) else [],
        },
    }


def materials_cloud_probe() -> dict[str, Any]:
    record = json_request(MATERIALS_RECORD_URL)
    record_json = record.get("json", {})
    record_files = record_json.get("files", {}).get("entries", {})
    zip_metadata = record_files.get("PublicationData_v2.zip", {})
    zip_size = zip_metadata.get("size")
    return {
        "record": {
            "endpoint": public_url_parts(MATERIALS_RECORD_URL),
            "response": {k: v for k, v in record.items() if k not in ("body", "json")},
            "record_id": record_json.get("id"),
            "doi": (record_json.get("metadata", {}).get("doi")
                    or record_json.get("pids", {}).get("doi", {}).get("identifier")),
            "license_ids": [item.get("id") for item in record_json.get("metadata", {}).get("rights", [])],
            "zip_size_bytes": zip_size,
            "zip_content_endpoint": public_url_parts(zip_metadata.get("links", {}).get("content", MATERIALS_ZIP_URL)),
            "zip_members_are_nested": True,
        },
        "zip_range_probe": zip_range_probe(zip_size) if isinstance(zip_size, int) else {
            "status": "skipped_missing_file_size",
        },
    }


def main() -> int:
    output = Path("evidence/electronic-source-probe/report.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    environment = {
        "github_actions": os.environ.get("GITHUB_ACTIONS"),
        "runner_environment": os.environ.get("RUNNER_ENVIRONMENT"),
        "runner_os": os.environ.get("RUNNER_OS"),
        "hosted_authorized": os.environ.get("HOSTED_EXECUTION_AUTHORIZED") == "true",
        "event_name": os.environ.get("GITHUB_EVENT_NAME"),
        "run_id": os.environ.get("GITHUB_RUN_ID"),
        "run_attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
        "sha": os.environ.get("GITHUB_SHA"),
        "ref": os.environ.get("GITHUB_REF"),
    }
    report: dict[str, Any] = {
        "schema_version": 1,
        "created_at_utc": utc_now(),
        "workflow": "electronic-source-probe",
        "environment": environment,
        "policy": {
            "stdlib_only": True,
            "metadata_and_bounded_zip_directory_ranges_only": True,
            "no_zip_extraction": True,
            "no_scientific_volume_bytes": True,
            "no_downloaded_code_execution": True,
            "redirect_policy": "Only one reviewed HTTPS Materials Cloud content redirect to the exact CSCS object path; signed query strings never retained.",
        },
    }
    authorized = (
        environment["github_actions"] == "true"
        and environment["runner_environment"] == "github-hosted"
        and environment["runner_os"] == "Linux"
        and environment["hosted_authorized"]
        and environment["event_name"] == "workflow_dispatch"
        and environment["run_attempt"] == "1"
    )
    report["authorization"] = {"passed": authorized}
    if not authorized:
        report["status"] = "refused_before_network"
        output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print("Refusing network access: expected an authorized first-attempt GitHub-hosted Linux workflow_dispatch run.", file=sys.stderr)
        return 2

    probe_errors = []
    try:
        report["materials_cloud"] = materials_cloud_probe()
    except Exception as exc:  # keep the bounded evidence artifact on an API shape change
        report["materials_cloud"] = {"status": "probe_error", "error_type": type(exc).__name__}
        probe_errors.append("materials_cloud")
    try:
        report["nomad"] = nomad_probe()
    except Exception as exc:  # keep independent NOMAD evidence if the archive schema changes
        report["nomad"] = {"status": "probe_error", "error_type": type(exc).__name__}
        probe_errors.append("nomad")
    report["status"] = ("completed_with_bounded_metadata_probes" if not probe_errors
                        else "completed_with_probe_errors")
    report["probe_errors"] = probe_errors
    encoded = json.dumps(report, indent=2, sort_keys=True, ensure_ascii=False)
    if len(encoded.encode("utf-8")) > 2_000_000:
        raise RuntimeError("report exceeds the 2 MiB evidence bound")
    output.write_text(encoded + "\n", encoding="utf-8")
    print(f"Wrote bounded metadata evidence to {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
