#!/usr/bin/env python3
"""Bounded primary metadata and selected scientific-field probe.

Only standard-library parsers are used. This script never imports provider
code, executes archive members, installs packages, runs a solver, or writes
scientific scalar arrays to evidence. Payloads are handled only in memory on a
reviewed GitHub-hosted runner after primary metadata passes the rights gate.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
import sys
import csv
import struct
import tarfile
import time
import xml.etree.ElementTree as ET
import urllib.error
import urllib.parse
import urllib.request
import zlib
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
REPORT = ROOT / "evidence" / "source-expansion" / "report.json"
REPOSITORY = "wowo515151/crystal-developer"
RUNNER_REF = "refs/heads/main"
PAGES_ORIGIN = "https://wowo515151.github.io"
MATERIALS_ID = "8ag45-80d77"
MATERIALS_DOI = "10.24435/materialscloud:zb-sz"
MATERIALS_API = f"https://archive.materialscloud.org/api/records/{MATERIALS_ID}"
MATERIALS_OAI = (
    "https://archive.materialscloud.org/oai2d?verb=GetRecord&metadataPrefix=oai_dc"
    f"&identifier=oai:materialscloud.org:{MATERIALS_ID}"
)
MATERIALS_README = (
    f"https://archive.materialscloud.org/records/{MATERIALS_ID}/preview/README.md"
    "?include_deleted=0"
)
MATERIALS_ARCHIVE_NAME = "linscott-2026-dftuv-is-equivalent-version-1.tar.gz"
MATERIALS_MEMBER_PATTERN = re.compile(r"(?:^|/)NiO\.dn_000[^/]*\.cube$")
ZENODO_ID = "19211405"
ZENODO_API = f"https://zenodo.org/api/records/{ZENODO_ID}"
ZENODO_README = "https://zenodo.org/records/19211405/files/README.md?download=1"
CHARGEFLOW_NAME = "special_diamond_defects_targets_dft_density.tar.gz"
CHARGEFLOW_MD5 = "e772c8f0b1303dcfd1d938ea2f150f44"
MAX_METADATA = 2 * 1024 * 1024
MAX_README = 64 * 1024
MAX_TRANSFER_BYTES = 256 * 1024 * 1024
MAX_NIO_INITIAL_PREFIX_BYTES = 8 * 1024 * 1024
MAX_NIO_CUMULATIVE_PREFIX_BYTES = 256 * 1024 * 1024
MAX_JSON_ARTIFACT = 2 * 1024 * 1024
CHARGEFLOW_INVENTORY = "https://zenodo.org/records/19211405/files/archive_inventory.csv?download=1"
CODE_SUFFIXES = {".py", ".pyc", ".pyo", ".ipynb", ".sh", ".bash", ".js", ".mjs",
                 ".c", ".cc", ".cpp", ".h", ".hpp", ".so", ".dll", ".exe", ".bat",
                 ".ps1", ".rb", ".pl", ".jl", ".f", ".f90", ".for"}
TEXT_METADATA_SUFFIXES = {".md", ".txt", ".csv", ".json", ".yaml", ".yml", ".toml"}
SCIENTIFIC_FORMATS = {
    ".cube": "gaussian_cube", ".cub": "gaussian_cube",
    ".chg": "vasp_chg", ".chgcar": "vasp_chgcar",
    ".npz": "numpy_npz_container", ".npy": "numpy_array",
    ".h5": "hdf5_array_container", ".hdf5": "hdf5_array_container",
    ".cif": "crystal_structure", ".xyz": "atomic_structure",
    ".vasp": "vasp_text_or_structure_unknown", ".vol": "volumetric_unknown",
    ".grid": "volumetric_unknown",
}
VALID_MODES = {"metadata", "nio_header", "nio_field_summary",
               "chargeflow_sample", "both_samples"}


class ProbeError(RuntimeError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str,
                         headers: Any, newurl: str) -> None:
        return None


OPENER = urllib.request.build_opener(NoRedirect())


def authorized() -> dict[str, Any]:
    event = os.environ.get("GITHUB_EVENT_NAME", "")
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    ref = os.environ.get("GITHUB_REF", "")
    passed = (
        os.environ.get("GITHUB_ACTIONS") == "true"
        and event == "workflow_dispatch"
        and repo == REPOSITORY
        and ref == RUNNER_REF
        and os.environ.get("HOSTED_EXECUTION_AUTHORIZED") == "true"
    )
    return {
        "passed": passed,
        "github_actions": os.environ.get("GITHUB_ACTIONS"),
        "event": event,
        "repository": repo,
        "ref": ref,
        "run_id": os.environ.get("GITHUB_RUN_ID", ""),
        "sha": os.environ.get("GITHUB_SHA", ""),
    }


def url_summary(url: str) -> dict[str, str]:
    parts = urllib.parse.urlsplit(url)
    return {"origin": f"{parts.scheme}://{parts.netloc}", "path": parts.path}


def request(url: str, *, method: str = "GET", headers: dict[str, str] | None = None,
            body_limit: int = 0, allowed_origins: tuple[str, ...] = (),
            expected_range: tuple[int, int, int] | None = None,
            timeout_seconds: int = 20) -> tuple[dict[str, Any], bytes]:
    current = url
    started = time.monotonic()
    redirects = 0
    while True:
        parts = urllib.parse.urlsplit(current)
        origin = f"{parts.scheme}://{parts.netloc}"
        if parts.scheme != "https" or origin not in allowed_origins:
            raise ProbeError(f"URL origin is outside the pinned allowlist: {origin}")
        req_headers = {"User-Agent": "CrystalDeveloper-SourceExpansionProbe/1.0",
                      "Origin": PAGES_ORIGIN, "Accept": "application/json, */*;q=0.5"}
        req_headers.update(headers or {})
        req = urllib.request.Request(current, headers=req_headers, method=method)
        try:
            response = OPENER.open(req, timeout=timeout_seconds)
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308):
                target = urllib.parse.urljoin(current, exc.headers.get("Location", ""))
                target_parts = urllib.parse.urlsplit(target)
                target_origin = f"{target_parts.scheme}://{target_parts.netloc}"
                if redirects >= 2 or target_origin not in allowed_origins:
                    raise ProbeError("Redirect target did not match pinned public storage hosts")
                current, redirects = target, redirects + 1
                continue
            return ({"status": exc.code, "url": url_summary(current),
                     "content_type": exc.headers.get("Content-Type"),
                     "content_length": exc.headers.get("Content-Length"),
                     "elapsed_ms": int((time.monotonic() - started) * 1000)}, b"")
        with response:
            meta = {
                "status": response.status,
                "url": url_summary(response.geturl()),
                "content_type": response.headers.get("Content-Type"),
                "content_length": response.headers.get("Content-Length"),
                "content_range": response.headers.get("Content-Range"),
                "accept_ranges": response.headers.get("Accept-Ranges"),
                "cors": {
                    "allow_origin": response.headers.get("Access-Control-Allow-Origin"),
                    "allow_headers": response.headers.get("Access-Control-Allow-Headers"),
                    "allow_methods": response.headers.get("Access-Control-Allow-Methods"),
                },
                "elapsed_ms": int((time.monotonic() - started) * 1000),
                "redirects": redirects,
            }
            if method == "HEAD" or not body_limit:
                return meta, b""
            if expected_range is not None:
                start, end, total = expected_range
                exact_range = f"bytes {start}-{end}/{total}"
                if (meta.get("status") != 206 or meta.get("content_range") != exact_range
                        or end < start or end - start + 1 > body_limit):
                    meta["range_guard"] = "body_not_read_unless_exact_206_content_range"
                    return meta, b""
            data = response.read(body_limit + 1)
            if len(data) > body_limit:
                raise ProbeError(f"response exceeded {body_limit} byte read cap")
            return meta, data


def json_get(url: str, origins: tuple[str, ...]) -> tuple[dict[str, Any], dict[str, Any]]:
    meta, body = request(url, headers={"Accept": "application/json"},
                         body_limit=MAX_METADATA, allowed_origins=origins)
    if meta.get("status") != 200:
        raise ProbeError(f"metadata request returned HTTP {meta.get('status')}")
    try:
        obj = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ProbeError("primary metadata was not valid UTF-8 JSON") from exc
    return meta, obj


def rights_ids(record: dict[str, Any]) -> list[str]:
    rights = record.get("metadata", {}).get("rights", [])
    values = []
    for item in rights:
        if not isinstance(item, dict):
            continue
        for key in ("id", "title"):
            value = item.get(key)
            if isinstance(value, str):
                values.append(value.lower())
    return values


def licensed_ccby(record: dict[str, Any]) -> bool:
    return any("cc-by-4.0" in value or "creativecommons.org/licenses/by/4.0" in value
               for value in rights_ids(record))


def oai_rights() -> tuple[dict[str, Any], list[str]]:
    meta, body = request(MATERIALS_OAI, headers={"Accept": "application/xml, text/xml"},
                         body_limit=MAX_METADATA,
                         allowed_origins=("https://archive.materialscloud.org",))
    if meta.get("status") != 200:
        return meta, []
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        return meta, []
    values = []
    for node in root.iter():
        if node.tag.rsplit("}", 1)[-1].lower() == "rights" and node.text:
            values.append(node.text.strip())
    return meta, values


def record_file_entries(record: dict[str, Any]) -> dict[str, dict[str, Any]]:
    files = record.get("files", {}).get("entries", {})
    return files if isinstance(files, dict) else {}


def exact_download_url(entry: dict[str, Any], fallback: str) -> str:
    links = entry.get("links", {})
    candidate = links.get("content") if isinstance(links, dict) else None
    if not isinstance(candidate, str):
        return fallback
    return urllib.parse.urljoin(fallback, candidate)


def parse_cube_header(data: bytes) -> dict[str, Any]:
    """Parse only a bounded CUBE prefix; never inspect scalar values."""
    try:
        text = data.decode("ascii", errors="strict")
    except UnicodeDecodeError as exc:
        raise ProbeError("selected CUBE header prefix is not ASCII") from exc
    lines = text.splitlines()
    if len(lines) < 6:
        raise ProbeError("selected CUBE prefix did not contain a complete header")
    try:
        natoms_tokens = lines[2].split()
        natoms = int(natoms_tokens[0])
        origin = [float(x) for x in natoms_tokens[1:4]]
        axes = []
        signed_dimensions = []
        for line in lines[3:6]:
            values = line.split()
            signed_dimensions.append(int(values[0]))
            axes.append([float(x) for x in values[1:4]])
        dimensions = [abs(value) for value in signed_dimensions]
        atoms = []
        for line in lines[6:6 + abs(natoms)]:
            values = line.split()
            if len(values) < 5:
                raise ValueError("truncated atom line")
            atoms.append({"atomic_number": int(float(values[0])),
                          "charge": float(values[1]),
                          "xyz": [float(x) for x in values[2:5]]})
    except (IndexError, ValueError) as exc:
        raise ProbeError("selected CUBE header could not be parsed") from exc
    if natoms == 0 or len(atoms) != abs(natoms) or any(d < 1 for d in dimensions):
        raise ProbeError("selected CUBE header has invalid atom/grid counts")
    first_axis_unit_signal = "angstrom" if signed_dimensions[0] < 0 else "bohr"
    return {"comments": lines[:2], "atom_count": abs(natoms),
            "signed_atom_count": natoms,
            "origin": origin, "axes": axes, "grid_shape": dimensions,
            "signed_grid_shape": signed_dimensions,
            "header_spatial_units_signal": first_axis_unit_signal,
            "spatial_units_confidence": "common CUBE axis-count sign convention; confirm against producer docs/header comments",
            "atoms": atoms,
            "header_bytes_read": len(data)}


def classify_member(name: str) -> str:
    suffix = Path(name).suffix.lower()
    if suffix in CODE_SUFFIXES:
        return "code_or_executable"
    if suffix in TEXT_METADATA_SUFFIXES:
        return "text_metadata"
    return SCIENTIFIC_FORMATS.get(suffix, "unknown")


def read_cube_header_sample(stream: Any, max_atom_rows: int = 10) -> dict[str, Any]:
    """Read only CUBE header lines and a bounded atom-row sample."""
    lines: list[bytes] = []
    byte_count = 0
    digest = hashlib.sha256()
    for _ in range(6):
        line = stream.readline(1024)
        byte_count += len(line)
        digest.update(line)
        if not line.endswith(b"\n"):
            raise ProbeError("CUBE fixed header line is incomplete")
        lines.append(line.rstrip(b"\r\n"))
    try:
        lines_text = [line.decode("ascii", errors="strict") for line in lines]
        atom_fields = lines_text[2].split()
        signed_atoms = int(atom_fields[0])
        origin = [float(value) for value in atom_fields[1:4]]
        signed_shape = []
        axes = []
        for line in lines_text[3:6]:
            fields = line.split()
            signed_shape.append(int(fields[0]))
            axes.append([float(value) for value in fields[1:4]])
    except (UnicodeDecodeError, IndexError, ValueError) as exc:
        raise ProbeError("CUBE fixed header fields could not be parsed") from exc
    atom_count = abs(signed_atoms)
    if atom_count == 0 or any(abs(value) < 1 for value in signed_shape):
        raise ProbeError("CUBE declared atom/grid counts are invalid")
    wanted = min(atom_count, max_atom_rows)
    atoms = []
    for _ in range(wanted):
        line = stream.readline(256)
        byte_count += len(line)
        digest.update(line)
        if not line.endswith(b"\n"):
            raise ProbeError("CUBE sampled atom rows are incomplete")
        try:
            fields = line.decode("ascii", errors="strict").split()
            if len(fields) < 5:
                raise ValueError("short atom row")
            atoms.append({"atomic_number": int(float(fields[0])),
                          "charge": float(fields[1]),
                          "xyz": [float(value) for value in fields[2:5]]})
        except (UnicodeDecodeError, ValueError) as exc:
            raise ProbeError("CUBE sampled atom row could not be parsed") from exc
    return {
        "comments": [line.decode("ascii", errors="replace") for line in lines[:2]],
        "signed_atom_count": signed_atoms,
        "declared_atom_count": atom_count,
        "origin": origin,
        "axes": axes,
        "signed_grid_shape": signed_shape,
        "grid_shape": [abs(value) for value in signed_shape],
        "header_spatial_units_signal": "angstrom" if signed_shape[0] < 0 else "bohr",
        "spatial_units_confidence": "common CUBE axis-count sign convention; confirm against producer docs/header comments",
        "atom_rows_sampled": len(atoms),
        "atom_rows_sample_complete": len(atoms) == atom_count,
        "atom_rows": atoms,
        "decompressed_header_bytes_read": byte_count,
        "header_sha256": digest.hexdigest(),
        "scalar_values_read": False,
    }


def read_full_cube_summary(stream: Any, max_display_dim: int = 64) -> tuple[dict[str, Any], list[float]]:
    """Stream source values once and keep only an exact, bounded stride sample in memory."""
    digest = hashlib.sha256()
    bytes_read = 0
    atom_rows = []
    histogram: dict[int, int] = {}
    try:
        header_lines = []
        for _ in range(6):
            line = stream.readline(1024)
            if not line.endswith(b"\n"):
                raise ProbeError("fixed CUBE header is incomplete")
            digest.update(line)
            bytes_read += len(line)
            header_lines.append(line.decode("ascii", errors="strict").strip())
        atom_fields = header_lines[2].split()
        signed_atoms = int(atom_fields[0])
        origin = [float(value) for value in atom_fields[1:4]]
        grid_shape = []
        signed_grid_shape = []
        axes = []
        for line in header_lines[3:6]:
            fields = line.split()
            signed_grid_shape.append(int(fields[0]))
            grid_shape.append(abs(int(fields[0])))
            axes.append([float(value) for value in fields[1:4]])
        atom_count = abs(signed_atoms)
        if signed_atoms < 0:
            return ({"status": "unsupported_multidataset_cube_header",
                     "header_lines": header_lines[:6],
                     "declared_atom_count": atom_count,
                     "decompressed_bytes_read": bytes_read}, [])
        if atom_count < 1 or any(value < 1 for value in grid_shape):
            raise ProbeError("CUBE declared atom/grid count is invalid")
        for _ in range(atom_count):
            line = stream.readline(256)
            if not line.endswith(b"\n"):
                raise ProbeError("CUBE atom block is incomplete")
            digest.update(line)
            bytes_read += len(line)
            values = line.decode("ascii", errors="strict").split()
            if len(values) < 5:
                raise ProbeError("CUBE atom row is malformed")
            atomic_number = int(float(values[0]))
            row = {"atomic_number": atomic_number,
                   "charge": float(values[1]),
                   "xyz": [float(value) for value in values[2:5]]}
            atom_rows.append(row)
            histogram[atomic_number] = histogram.get(atomic_number, 0) + 1
        voxel_count = grid_shape[0] * grid_shape[1] * grid_shape[2]
        strides = [max(1, math.ceil(dimension / max_display_dim)) for dimension in grid_shape]
        display_shape = [math.ceil(dimension / stride)
                         for dimension, stride in zip(grid_shape, strides)]
        if math.prod(display_shape) > 300_000:
            raise ProbeError("bounded display sample exceeds 300,000 grid points")
        display_values: list[float] = []
        display_digest = hashlib.sha256()
        value_count = 0
        minimum = None
        maximum = None
        negative_count = 0
        positive_count = 0
        zero_count = 0
        for line in stream:
            digest.update(line)
            bytes_read += len(line)
            for token in line.split():
                try:
                    value = float(token.replace(b"D", b"E").replace(b"d", b"e"))
                except ValueError as exc:
                    raise ProbeError("CUBE scalar token is not a real number") from exc
                if not math.isfinite(value):
                    raise ProbeError("CUBE scalar field contains a non-finite value")
                flat_index = value_count
                value_count += 1
                minimum = value if minimum is None else min(minimum, value)
                maximum = value if maximum is None else max(maximum, value)
                if value < 0:
                    negative_count += 1
                elif value > 0:
                    positive_count += 1
                else:
                    zero_count += 1
                x = flat_index // (grid_shape[1] * grid_shape[2])
                y = (flat_index // grid_shape[2]) % grid_shape[1]
                z = flat_index % grid_shape[2]
                if x % strides[0] == 0 and y % strides[1] == 0 and z % strides[2] == 0:
                    display_values.append(value)
                    display_digest.update(struct.pack("<d", value))
                if value_count > voxel_count:
                    raise ProbeError("CUBE scalar count exceeds declared grid shape")
    except (tarfile.TarError, OSError, EOFError, zlib.error) as exc:
        return ({"status": "selected_cube_values_truncated",
                 "decompressed_bytes_read": bytes_read,
                 "values_parsed": locals().get("value_count", 0),
                 "parse_error": type(exc).__name__},
                locals().get("display_values", []))
    except (UnicodeDecodeError, IndexError, ValueError, ProbeError) as exc:
        return ({"status": "selected_cube_parse_error",
                 "decompressed_bytes_read": bytes_read,
                 "values_parsed": locals().get("value_count", 0),
                 "parse_error": str(exc)[:200]},
                locals().get("display_values", []))
    geometry_bytes = json.dumps(atom_rows, sort_keys=True, separators=(",", ":")).encode("utf-8")
    complete = value_count == voxel_count
    summary = {
        "status": "selected_cube_values_verified" if complete else "selected_cube_value_count_mismatch",
        "declared_atom_count": atom_count,
        "atom_count_read": len(atom_rows),
        "atom_number_histogram": {str(key): value for key, value in sorted(histogram.items())},
        "complete_atom_frame": True,
        "atom_frame_sha256": hashlib.sha256(geometry_bytes).hexdigest(),
        "atom_frame": atom_rows,
        "origin": origin,
        "axes": axes,
        "signed_grid_shape": signed_grid_shape,
        "grid_shape": grid_shape,
        "voxel_count": voxel_count,
        "values_parsed": value_count,
        "minimum": minimum,
        "maximum": maximum,
        "negative_count": negative_count,
        "positive_count": positive_count,
        "zero_count": zero_count,
        "value_units": "as-deposited; no scalar unit stated by CUBE header/README",
        "field_interpretation": "real-space Wannier-function field per Wannier90 CUBE writer and archive README; do not interpret as |psi|^2",
        "spatial_units_signal": "angstrom" if signed_grid_shape[0] < 0 else "bohr",
        "spatial_units_confidence": "common CUBE axis-count sign convention; verify against producer setting",
        "decompressed_member_bytes_read": bytes_read,
        "member_sha256": digest.hexdigest() if complete else None,
        "source_values_changed": False,
        "display_grid": {
            "shape": display_shape,
            "axis_stride": strides,
            "voxel_count": len(display_values),
            "sha256_f64_le": display_digest.hexdigest(),
            "interpolation": "none; exact source samples at stride-selected coordinates",
            "order": "x outer, y middle, z fastest",
            "max_dimension": max_display_dim,
        },
        "scalar_values_written_to_report": False,
    }
    return summary, display_values


def ni_o_probe(report: dict[str, Any], payload_mode: bool, full_field: bool = False) -> None:
    result: dict[str, Any] = {"id": "materialscloud-niO-projector-cubes",
                              "status": "metadata_pending"}
    report["sources"].append(result)
    meta, record = json_get(MATERIALS_API, ("https://archive.materialscloud.org",))
    record_id = record.get("id")
    doi = record.get("pids", {}).get("doi", {}).get("identifier")
    rights = rights_ids(record)
    files = record_file_entries(record)
    archive_entry = files.get(MATERIALS_ARCHIVE_NAME)
    readme_entry = files.get("README.md")
    result.update({"metadata_response": meta, "record_id": record_id, "doi": doi,
                   "title": record.get("metadata", {}).get("title"),
                   "rights_ids": rights, "cc_by_4_0_primary": licensed_ccby(record),
                   "archive_file": None, "readme_file": None,
                   "orbital_member_pattern": MATERIALS_MEMBER_PATTERN.pattern})
    if record_id != MATERIALS_ID or doi != MATERIALS_DOI:
        raise ProbeError("NiO record identity/DOI changed")
    if not result["cc_by_4_0_primary"]:
        oai_meta, oai_values = oai_rights()
        result["oai_metadata_response"] = oai_meta
        result["oai_rights"] = oai_values
        result["cc_by_4_0_primary"] = any(
            "cc-by-4.0" in value.lower()
            or "creativecommons.org/licenses/by/4.0" in value.lower()
            for value in oai_values
        )
    if archive_entry:
        size = archive_entry.get("size")
        result["archive_file"] = {
            "name": MATERIALS_ARCHIVE_NAME, "size_bytes": size,
            "checksum": archive_entry.get("checksum"),
            "content_url": exact_download_url(archive_entry, MATERIALS_API),
            "media_type": archive_entry.get("mimetype"),
        }
        if not isinstance(size, int) or size <= 0:
            raise ProbeError("NiO archive lacks exact primary byte size")
    if readme_entry:
        result["readme_file"] = {"name": "README.md", "size_bytes": readme_entry.get("size"),
                                 "checksum": readme_entry.get("checksum")}
    readme_meta, readme_body = request(MATERIALS_README,
                                       headers={"Accept": "text/markdown, text/plain"},
                                       body_limit=MAX_README,
                                       allowed_origins=("https://archive.materialscloud.org",))
    readme = readme_body.decode("utf-8", errors="replace")
    result["readme_response"] = readme_meta
    result["readme_bytes"] = len(readme_body)
    result["readme_sha256"] = hashlib.sha256(readme_body).hexdigest()
    result["readme_confirms_thirteen_orbital_cube_pattern"] = bool(
        "NiO.dn_000" in readme and "cube" in readme.lower()
    )
    if not licensed_ccby(record):
        result["status"] = "primary_license_not_ccby_payload_blocked"
        report["notes"].append("NiO CUBE payload not requested: primary record metadata did not confirm CC BY 4.0.")
        return
    if not archive_entry:
        result["status"] = "archive_entry_missing"
        return
    if not payload_mode:
        result["status"] = "primary_rights_confirmed_metadata_only"
        return
    # Start with an 8 MiB gzip prefix. Escalation to the 256 MiB cumulative
    # ceiling requires a later reviewed run if member order demands it.
    entry_size = archive_entry["size"]
    limit = min(MAX_NIO_INITIAL_PREFIX_BYTES, entry_size)
    content_url = result["archive_file"]["content_url"]
    range_meta, prefix = request(content_url, headers={"Range": f"bytes=0-{limit - 1}"},
                                 body_limit=limit,
                                 allowed_origins=("https://archive.materialscloud.org",
                                                  "https://rgw.cscs.ch"),
                                 expected_range=(0, limit - 1, entry_size))
    range_responses = [range_meta]
    result["archive_prefix_bytes"] = len(prefix)
    result["cumulative_archive_prefix_bytes"] = len(prefix)
    result["cumulative_prefix_cap_bytes"] = MAX_NIO_CUMULATIVE_PREFIX_BYTES
    if (range_meta.get("status") != 206
            or range_meta.get("content_range") != f"bytes 0-{limit - 1}/{entry_size}"):
        result["status"] = "range_not_exact_payload_stopped"
        report["notes"].append("NiO archive did not honor the exact bounded range; no archive parsing was attempted.")
        return
    if not prefix.startswith(b"\x1f\x8b"):
        result["status"] = "unexpected_archive_format"
        return
    prefix = bytearray(prefix)

    def inspect_tar_prefix(data: bytes) -> dict[str, Any]:
        scan: dict[str, Any] = {"members_seen": []}
        try:
            with tarfile.open(fileobj=io.BytesIO(data), mode="r|gz") as tf:
                for member in tf:
                    if not member.isfile():
                        continue
                    kind = classify_member(member.name)
                    scan["members_seen"].append({"name": member.name[:512],
                                                 "size_bytes": member.size,
                                                 "kind": kind})
                    if kind == "code_or_executable":
                        scan["status"] = "code_member_before_selected_cube_stopped"
                        scan["stopped_at_member"] = member.name[:512]
                        return scan
                    if not MATERIALS_MEMBER_PATTERN.search(member.name):
                        continue
                    scan["selected_member"] = {"name": member.name,
                                                "size_bytes": member.size,
                                                "tar_header_valid": True}
                    if member.size > MAX_TRANSFER_BYTES:
                        scan["status"] = "selected_cube_member_exceeds_cap"
                        return scan
                    stream = tf.extractfile(member)
                    if stream is None:
                        scan["status"] = "selected_cube_payload_unavailable"
                        return scan
                    if full_field:
                        field_summary, display_values = read_full_cube_summary(stream)
                        field_summary["tar_member_size_bytes"] = member.size
                        field_summary["member_bytes_match_tar_size"] = (
                            field_summary.get("decompressed_member_bytes_read") == member.size
                        )
                        if (field_summary.get("status") == "selected_cube_values_verified"
                                and not field_summary["member_bytes_match_tar_size"]):
                            field_summary["status"] = "selected_cube_member_size_mismatch"
                        scan["selected_member"].update({
                            "field_summary": field_summary,
                            "display_grid_values_retained_in_memory": len(display_values),
                            "display_grid_values_written_to_report": False,
                        })
                        del display_values
                        scan["status"] = field_summary.get("status", "selected_cube_summary_complete")
                        return scan
                    try:
                        header_info = read_cube_header_sample(stream)
                    except (tarfile.TarError, OSError, EOFError, zlib.error):
                        scan["status"] = "cube_member_found_prefix_insufficient_for_header"
                        return scan
                    except ProbeError as exc:
                        scan["header_parse_error"] = str(exc)
                        scan["status"] = "cube_member_found_prefix_insufficient_for_header"
                        return scan
                    scan["selected_member"].update({
                        "cube_header": header_info,
                        "member_header_read_bytes": header_info["decompressed_header_bytes_read"],
                        "member_header_sha256": header_info["header_sha256"],
                        "value_array_read": header_info["scalar_values_read"],
                        "full_archive_md5_verified": False,
                    })
                    scan["status"] = "niO_cube_header_verified"
                    return scan
        except (tarfile.TarError, OSError, EOFError, zlib.error) as exc:
            scan["parse_error"] = type(exc).__name__
        scan["status"] = "selected_cube_not_found_in_bounded_prefix"
        return scan

    scan = inspect_tar_prefix(bytes(prefix))
    # The selected CUBE path and tar header are visible in the first 8 MiB.
    # Header mode adds the next 8 MiB only if required. Full-field mode may
    # extend once to the manager-reviewed 256 MiB cumulative ceiling.
    needs_more_field_bytes = full_field and scan["status"] == "selected_cube_values_truncated"
    if scan["status"] == "cube_member_found_prefix_insufficient_for_header" or needs_more_field_bytes:
        start = len(prefix)
        extension_limit = (MAX_NIO_CUMULATIVE_PREFIX_BYTES if needs_more_field_bytes
                           else start + MAX_NIO_INITIAL_PREFIX_BYTES)
        end_exclusive = min(extension_limit, MAX_NIO_CUMULATIVE_PREFIX_BYTES, entry_size)
        if end_exclusive > start:
            end = end_exclusive - 1
            extension_meta, extension = request(
                content_url, headers={"Range": f"bytes={start}-{end}"},
                body_limit=end - start + 1,
                allowed_origins=("https://archive.materialscloud.org", "https://rgw.cscs.ch"),
                expected_range=(start, end, entry_size),
            )
            range_responses.append(extension_meta)
            if (extension_meta.get("status") == 206
                    and extension_meta.get("content_range") == f"bytes {start}-{end}/{entry_size}"):
                prefix.extend(extension)
                result["archive_prefix_bytes"] = len(prefix)
                result["cumulative_archive_prefix_bytes"] = len(prefix)
                scan = inspect_tar_prefix(bytes(prefix))
            else:
                scan["status"] = "extension_range_not_exact_payload_stopped"
    result["archive_prefix_responses"] = range_responses
    result["archive_members_seen"] = scan.get("members_seen", [])
    if scan.get("parse_error"):
        result["archive_parse_error"] = scan["parse_error"]
    if scan.get("stopped_at_member"):
        result["stopped_at_member"] = scan["stopped_at_member"]
    if scan.get("selected_member"):
        result["selected_member"] = scan["selected_member"]
    result["status"] = scan["status"]


def zenodo_file(record: dict[str, Any], name: str) -> dict[str, Any] | None:
    files = record.get("files", [])
    if not isinstance(files, list):
        return None
    for item in files:
        if isinstance(item, dict) and item.get("key") == name:
            return item
    return None


def chargeflow_probe(report: dict[str, Any], payload_mode: bool) -> None:
    result: dict[str, Any] = {"id": "chargeflow-periodic-density",
                              "status": "metadata_pending"}
    report["sources"].append(result)
    meta, record_bytes = request(ZENODO_API, body_limit=MAX_METADATA,
                                 allowed_origins=("https://zenodo.org",),
                                 timeout_seconds=60)
    try:
        record = json.loads(record_bytes)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise ProbeError("ChargeFlow primary metadata was not valid JSON") from exc
    license_obj = record.get("metadata", {}).get("license", {})
    license_id = license_obj.get("id") if isinstance(license_obj, dict) else license_obj
    item = zenodo_file(record, CHARGEFLOW_NAME)
    result.update({"metadata_response": meta, "record_id": record.get("id"),
                   "doi": record.get("doi"), "license_id": license_id,
                   "file": None})
    if not isinstance(item, dict):
        raise ProbeError("ChargeFlow named subset is absent from primary Zenodo metadata")
    size = item.get("size")
    checksum = item.get("checksum", "")
    result["file"] = {"name": item.get("key"), "size_bytes": size,
                       "checksum": checksum,
                       "download_url": item.get("links", {}).get("self")}
    primary_license_ok = isinstance(license_id, str) and license_id.lower() in {
        "cc-by-4.0", "ccby4.0"}
    exact_md5_ok = isinstance(checksum, str) and checksum.lower() in {
        f"md5:{CHARGEFLOW_MD5}", CHARGEFLOW_MD5}
    bounded_size_ok = isinstance(size, int) and 0 < size <= MAX_TRANSFER_BYTES
    if not primary_license_ok or not exact_md5_ok or not bounded_size_ok:
        result["status"] = "primary_rights_checksum_or_size_gate_failed_payload_blocked"
        report["notes"].append("ChargeFlow target archive not requested: primary CC-BY, publisher MD5, or <=256 MiB exact-size gate failed.")
        return
    readme_meta, readme = request(ZENODO_README, body_limit=MAX_README,
                                  allowed_origins=("https://zenodo.org",), timeout_seconds=60)
    result["readme_response"] = readme_meta
    result["readme_bytes"] = len(readme)
    result["readme_sha256"] = hashlib.sha256(readme).hexdigest()
    inventory_meta, inventory_body = request(CHARGEFLOW_INVENTORY, body_limit=MAX_README,
                                             allowed_origins=("https://zenodo.org",),
                                             timeout_seconds=60)
    result["inventory_response"] = inventory_meta
    result["inventory_bytes"] = len(inventory_body)
    result["inventory_sha256"] = hashlib.sha256(inventory_body).hexdigest()
    try:
        inventory_reader = csv.DictReader(io.StringIO(inventory_body.decode("utf-8-sig")))
        inventory_rows = list(inventory_reader)
        result["inventory_columns"] = inventory_reader.fieldnames or []
        result["inventory_row_count"] = len(inventory_rows)
        result["inventory_sample_rows"] = inventory_rows[:20]
    except (UnicodeDecodeError, csv.Error):
        result["inventory_parse_status"] = "metadata_csv_unreadable"
    if not payload_mode:
        result["status"] = "primary_rights_checksum_and_exact_size_confirmed_metadata_only"
        return
    download_url = result["file"]["download_url"]
    if not isinstance(download_url, str):
        raise ProbeError("ChargeFlow file has no primary download URL")
    allowed = ("https://zenodo.org", "https://zenodo-production-fs.s3.amazonaws.com",
               "https://zenodo-production-fs.s3.eu-central-1.amazonaws.com")
    payload_meta, payload = request(download_url, body_limit=size, allowed_origins=allowed,
                                    timeout_seconds=300)
    result["payload_response"] = payload_meta
    result["payload_bytes"] = len(payload)
    result["payload_sha256"] = hashlib.sha256(payload).hexdigest()
    md5 = hashlib.md5(payload).hexdigest()
    result["payload_md5"] = md5
    if len(payload) != size or md5 != CHARGEFLOW_MD5:
        result["status"] = "payload_size_or_publisher_md5_mismatch"
        return
    result["publisher_md5_verified"] = True
    if not payload.startswith(b"\x1f\x8b"):
        result["status"] = "unexpected_target_archive_format"
        return
    members = []
    declared_uncompressed_bytes = 0
    stopped_at_scientific_member = False
    code_member_stopped = False
    try:
        with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as tf:
            for member in tf:
                if len(members) >= 10:
                    result["inventory_truncated"] = "stopped after 10 bounded members"
                    break
                if not member.isfile():
                    continue
                kind = classify_member(member.name)
                if member.size < 0 or member.size > MAX_TRANSFER_BYTES:
                    result["oversized_member_name"] = member.name[:512]
                    result["oversized_member_bytes"] = member.size
                    break
                if kind == "code_or_executable":
                    result["unsafe_member_name"] = member.name[:512]
                    result["unsafe_member_kind"] = kind
                    result["status"] = "code_member_encountered_inventory_stopped"
                    code_member_stopped = True
                    break
                declared_uncompressed_bytes += member.size
                members.append({"name": member.name[:512], "size_bytes": member.size,
                                "kind": kind})
                if kind not in {"text_metadata", "crystal_structure"}:
                    stopped_at_scientific_member = True
                    result["first_scientific_member_format"] = kind
                    break
                if member.size > 1024 * 1024:
                    result["inventory_truncated"] = "metadata member exceeded 1 MiB"
                    break
                if declared_uncompressed_bytes > 4 * 1024 * 1024 * 1024:
                    result["inventory_truncated"] = "declared uncompressed bytes exceeded 4 GiB"
                    break
        result["archive_members_inspected"] = len(members)
        result["archive_member_metadata_sha256"] = hashlib.sha256(
            json.dumps(members, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
        result["sample_member_metadata"] = members
        result["stopped_at_first_scientific_member"] = stopped_at_scientific_member
        result["scientific_array_values_read"] = False
        if not code_member_stopped:
            result["status"] = (
                "chargeflow_first_scientific_member_identified_no_array_values_read"
                if stopped_at_scientific_member else
                "chargeflow_bounded_member_metadata_read"
            )
    except (tarfile.TarError, OSError, EOFError, zlib.error) as exc:
        result["archive_parse_error"] = type(exc).__name__
        result["status"] = "chargeflow_archive_parse_failed"


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) == 2 else "metadata"
    if mode not in VALID_MODES:
        print("Allowed probe modes: metadata, nio_header, nio_field_summary, chargeflow_sample, both_samples", file=sys.stderr)
        return 2
    env = authorized()
    report: dict[str, Any] = {
        "schema_version": 1,
        "created_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "workflow": "source-expansion-probe",
        "mode": mode,
        "authorization": env,
        "no_solvers": True,
        "no_external_code": True,
        "no_scalar_array_artifacts": True,
        "budgets": {"max_metadata_bytes": MAX_METADATA,
                    "max_readme_bytes": MAX_README,
                    "max_total_source_bytes": MAX_TRANSFER_BYTES,
                    "nio_initial_prefix_bytes": MAX_NIO_INITIAL_PREFIX_BYTES,
                    "nio_cumulative_prefix_cap_bytes": MAX_NIO_CUMULATIVE_PREFIX_BYTES,
                    "chargeflow_subset_bytes": MAX_TRANSFER_BYTES},
        "sources": [],
        "notes": [],
        "status": "refused_before_network" if not env["passed"] else "running",
    }
    if not env["passed"]:
        print("Refused before network: hosted authorization guard failed.", file=sys.stderr)
        return 2
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    try:
        if mode in {"metadata", "nio_header", "nio_field_summary", "both_samples"}:
            ni_o_probe(report, payload_mode=mode in {"nio_header", "nio_field_summary", "both_samples"},
                       full_field=mode == "nio_field_summary")
        if mode in {"metadata", "chargeflow_sample", "both_samples"}:
            chargeflow_probe(report, payload_mode=mode in {"chargeflow_sample", "both_samples"})
        report["status"] = "complete"
    except Exception as exc:  # report safe failure without URL/token/body
        report["status"] = "failed"
        report["error_type"] = type(exc).__name__
        report["error_message"] = str(exc)[:500]
    encoded = json.dumps(report, indent=2, sort_keys=True).encode("utf-8") + b"\n"
    if len(encoded) > MAX_JSON_ARTIFACT:
        print("Evidence JSON exceeded its size cap; refusing write.", file=sys.stderr)
        return 3
    REPORT.write_bytes(encoded)
    print(json.dumps({"status": report["status"], "mode": mode,
                      "sources": [{"id": s.get("id"), "status": s.get("status")}
                                  for s in report["sources"]]}, separators=(",", ":")))
    return 0 if report["status"] == "complete" else 1


if __name__ == "__main__":
    raise SystemExit(main())
