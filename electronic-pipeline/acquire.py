#!/usr/bin/env python3
"""Acquire locked archived fields and two licensed Materials Cloud CUBEs.

The workflow is intentionally hosted-only. This standard-library script uses
bounded HTTP ranges for two named inert CUBE members, never extracts the ZIP,
never imports downloaded content as code, and never invokes a solver.
"""

from __future__ import annotations

import gzip
import hashlib
import html
import importlib.util
import json
import math
import os
import re
import sys
import time
import zlib
from collections import Counter
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit


REPO_ROOT = Path(__file__).resolve().parents[1]
ARCHIVE_LOCK_PATH = REPO_ROOT / "electronic-pipeline" / "archived-orbitals.json"
PROBE_MODULE_PATH = REPO_ROOT / "scripts" / "probe-electronic-sources.py"
MATERIALS_RECORD_URL = "https://archive.materialscloud.org/api/records/8sbz4-6ng07"
MATERIALS_ZIP_URL = (
    "https://archive.materialscloud.org/api/records/8sbz4-6ng07/"
    "files/PublicationData_v2.zip/content"
)
MATERIALS_ZIP_SIZE = 1_513_020_699
MATERIALS_RECORD_ID = "8sbz4-6ng07"
MATERIALS_DOI = "10.24435/materialscloud:1p-1m"
MATERIALS_RECORD_PAGE = "https://archive.materialscloud.org/records/8sbz4-6ng07"
MATERIALS_README_PREVIEW_URL = "https://archive.materialscloud.org/records/8sbz4-6ng07/preview/README.md?include_deleted=0"
REFERENCE_CUBE_SPECS = {
    "materials-cloud-al-neutral": {
        "member": "PublicationData - Kopie/simulation_data/DFT_charge_density/Al_tot0_no_core/reference_charge_density.cube",
        "method": 8, "flags": 0, "compressed_bytes": 4_533_624,
        "uncompressed_bytes": 44_443_586, "crc32": 1_458_543_325,
        "local_offset": 53_526_403,
    },
    "materials-cloud-alumina-neutral": {
        "member": "PublicationData - Kopie/simulation_data/DFT_charge_density/Al2O3_tot0_no_core/reference_charge_density.cube",
        "method": 8, "flags": 0, "compressed_bytes": 7_511_031,
        "uncompressed_bytes": 33_181_310, "crc32": 3_956_342_538,
        "local_offset": 10_616_337,
    },
}
GEOMETRY_COORDINATE_TOLERANCE_ANGSTROM = 0.000005
MATERIALS_LICENSE_ID = "cc-by-4.0"
MATERIALS_LICENSE_LABEL = "CC BY 4.0"
QE_PP_DOCS = "https://www.quantum-espresso.org/Doc/INPUT_PP.html"
ORIGIN = "https://wowo515151.github.io"
EXPECTED_REPOSITORY = "wowo515151/crystal-developer"
EXPECTED_REF = "refs/heads/main"

MAX_METADATA_BYTES = 1 * 1024 * 1024
MAX_README_BYTES = 64 * 1024
MAX_ARCHIVE_BYTES = 192 * 1024 * 1024
MAX_MEMBER_COMPRESSED_BYTES = 32 * 1024 * 1024
MAX_MEMBER_RAW_BYTES = 96 * 1024 * 1024
MAX_RANGE_CHUNK_BYTES = 8 * 1024 * 1024
MAX_CENTRAL_DIRECTORY_BYTES = 4 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 100_000
MAX_NAME_BYTES = 4096
MAX_SOURCE_VOXELS = 8_000_000
MAX_RENDER_DIMENSION = 64
MAX_RENDER_VOXELS = 262_144
TAIL_BYTES = 65_557
BOHR_ANGSTROM = 0.529177210903
MAX_OUTPUT_MANIFEST_BYTES = 1_000_000

# Exact data subpaths documented by the record README. A record may store them
# under one prefix directory; selection requires a unique exact suffix match.
DOCUMENTED_NEUTRAL_MEMBERS = {
    "PublicationData - Kopie/simulation_data/DFT_charge_density/Al_tot0_no_core/charge_density.cube": {
        "documented_path": "simulation_data/DFT_charge_density/Al_tot0_no_core/charge_density.cube",
        "id": "neutral-electron-density",
        "label": "Deposited neutral electron density",
        "name": "Aluminum · neutral charge density",
        "formula": "Al",
        "dataset_id": "materials-cloud-al-neutral",
        "file": "data/materials-cloud-al-neutral/neutral-density.cube.gz",
        "formula_counts": {13: 1},
        "zip": {"method": 8, "flags": 0, "compressed_bytes": 4_554_380,
                "uncompressed_bytes": 44_443_586, "crc32": 2_761_258_892,
                "local_offset": 33_252_639},
    },
    "PublicationData - Kopie/simulation_data/DFT_charge_density/Al2O3_tot0_no_core/charge_density.cube": {
        "documented_path": "simulation_data/DFT_charge_density/Al2O3_tot0_no_core/charge_density.cube",
        "id": "neutral-electron-density",
        "label": "Deposited neutral electron density",
        "name": "Alumina · neutral charge density",
        "formula": "Al2O3",
        "dataset_id": "materials-cloud-alumina-neutral",
        "file": "data/materials-cloud-alumina-neutral/neutral-density.cube.gz",
        "formula_counts": {13: 2, 8: 3},
        "zip": {"method": 8, "flags": 0, "compressed_bytes": 7_471_338,
                "uncompressed_bytes": 33_181_310, "crc32": 3_989_117_105,
                "local_offset": 3_144_872},
    },
}

ELEMENT_SYMBOLS = [
    "", "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne", "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar",
    "K", "Ca", "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn", "Ga", "Ge", "As", "Se", "Br", "Kr",
    "Rb", "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn", "Sb", "Te", "I", "Xe",
    "Cs", "Ba", "La", "Ce", "Pr", "Nd", "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb", "Lu",
    "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg", "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra",
    "Ac", "Th", "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm", "Md", "No", "Lr", "Rf", "Db",
    "Sg", "Bh", "Hs", "Mt", "Ds", "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
]


class AcquisitionError(RuntimeError):
    pass


class TransferBudget:
    def __init__(self) -> None:
        self.bytes = 0
        self.requests = 0

    def add(self, body: bytes, limit: int) -> None:
        if len(body) > limit:
            raise AcquisitionError("response exceeded its per-request read limit")
        if self.bytes + len(body) > MAX_ARCHIVE_BYTES:
            raise AcquisitionError("overall download budget exceeded")
        self.bytes += len(body)
        self.requests += 1


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_json_sha(value: Any) -> str:
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return sha256(encoded)


def safe_url(url: str) -> dict[str, str]:
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.netloc or parts.username or parts.password or parts.fragment:
        raise AcquisitionError("source URL is not a safe HTTPS URL")
    return {"origin": f"{parts.scheme}://{parts.netloc}", "path": parts.path}


def authorized_environment() -> dict[str, Any]:
    env = {
        "github_actions": os.environ.get("GITHUB_ACTIONS"),
        "runner_environment": os.environ.get("RUNNER_ENVIRONMENT"),
        "runner_os": os.environ.get("RUNNER_OS"),
        "hosted_execution_authorized": os.environ.get("HOSTED_EXECUTION_AUTHORIZED") == "true",
        "repository": os.environ.get("GITHUB_REPOSITORY"),
        "ref": os.environ.get("GITHUB_REF"),
        "event_name": os.environ.get("GITHUB_EVENT_NAME"),
        "sha": os.environ.get("GITHUB_SHA"),
        "run_id": os.environ.get("GITHUB_RUN_ID"),
        "run_attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
    }
    passed = (
        env["github_actions"] == "true"
        and env["runner_environment"] == "github-hosted"
        and env["runner_os"] == "Linux"
        and env["hosted_execution_authorized"]
        and str(env["repository"] or "").lower() == EXPECTED_REPOSITORY
        and env["ref"] == EXPECTED_REF
        and env["event_name"] == "workflow_dispatch"
        and bool(env["sha"])
        and bool(env["run_id"])
        and str(env["run_attempt"] or "").isdigit()
    )
    env["passed"] = passed
    return env


def load_probe_module() -> Any:
    spec = importlib.util.spec_from_file_location("electronic_source_probe", PROBE_MODULE_PATH)
    if spec is None or spec.loader is None:
        raise AcquisitionError("first-party bounded range helper is unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def bounded_request(probe: Any, budget: TransferBudget, url: str, *, method: str = "GET",
                    body: bytes | None = None, headers: dict[str, str] | None = None,
                    read_limit: int, expected_range: tuple[int, int, int] | None = None,
                    stage: str) -> tuple[dict[str, Any], bytes]:
    if read_limit < 0 or read_limit > MAX_RANGE_CHUNK_BYTES and expected_range is not None:
        raise AcquisitionError("requested range exceeds the 8 MiB per-request ceiling")
    if budget.bytes + read_limit > MAX_ARCHIVE_BYTES:
        raise AcquisitionError("request would exceed the overall download budget")
    response = probe.request(url, method=method, body=body, headers=headers,
                             read_limit=read_limit, expected_range=expected_range)
    payload = response.pop("body", b"")
    budget.add(payload, read_limit)
    result = {key: value for key, value in response.items() if key not in ("message",)}
    result["stage"] = stage
    result["read_bytes"] = len(payload)
    return result, payload


def require_http_200(response: dict[str, Any], label: str) -> None:
    if response.get("status") != 200:
        raise AcquisitionError(f"{label} did not return HTTP 200 ({response.get('status')})")


def validate_content_range(probe: Any, response: dict[str, Any], start: int, end: int,
                           total: int, payload: bytes) -> None:
    observed = probe.content_range(response, expected_total=total,
                                   requested_max_bytes=end - start + 1)
    if response.get("status") != 206 or observed != (start, end) or len(payload) != end - start + 1:
        raise AcquisitionError("range response failed exact HTTP 206 / Content-Range / length validation")


def fetch_range(probe: Any, budget: TransferBudget, url: str, start: int, end: int,
                total: int, stage: str) -> tuple[dict[str, Any], bytes]:
    if start < 0 or end < start or end >= total:
        raise AcquisitionError("requested byte range is outside the known archive")
    length = end - start + 1
    if length > MAX_RANGE_CHUNK_BYTES:
        raise AcquisitionError("requested range exceeds the 8 MiB chunk ceiling")
    metadata, payload = bounded_request(
        probe, budget, url, headers={"Range": f"bytes={start}-{end}", "Accept": "*/*"},
        read_limit=length, expected_range=(start, end, total), stage=stage,
    )
    validate_content_range(probe, metadata, start, end, total, payload)
    return metadata, payload


def fetch_suffix_range(probe: Any, budget: TransferBudget, url: str, total: int,
                       length: int, stage: str) -> tuple[dict[str, Any], bytes]:
    if not 0 < length <= MAX_RANGE_CHUNK_BYTES or total < length:
        raise AcquisitionError("invalid bounded suffix range")
    start, end = total - length, total - 1
    metadata, payload = bounded_request(
        probe, budget, url, headers={"Range": f"bytes=-{length}", "Accept": "*/*"},
        read_limit=length, expected_range=(start, end, total), stage=stage,
    )
    validate_content_range(probe, metadata, start, end, total, payload)
    return metadata, payload


def parse_eocd(probe: Any, tail: bytes, tail_start: int, total: int) -> dict[str, int]:
    eocd = probe.find_eocd(tail, tail_start)
    if eocd["member_count"] < 1 or eocd["member_count"] > MAX_ARCHIVE_MEMBERS:
        raise AcquisitionError("ZIP member count is outside the supported bound")
    cd_size = eocd["central_directory_bytes"]
    cd_offset = eocd["central_directory_offset"]
    if cd_size < 46 or cd_size > MAX_CENTRAL_DIRECTORY_BYTES:
        raise AcquisitionError("ZIP central directory size is outside the 4 MiB bound")
    if cd_offset < 0 or cd_offset + cd_size > total or eocd["eocd_offset"] >= total:
        raise AcquisitionError("ZIP central directory offsets exceed archive bounds")
    eocd_local = eocd["eocd_offset"] - tail_start
    if eocd_local >= 20 and tail[eocd_local - 20:eocd_local - 16] == b"PK\x06\x07":
        raise AcquisitionError("ZIP64 locator is not supported")
    return eocd


def parse_central_directory(data: bytes, eocd: dict[str, int], total: int) -> list[dict[str, Any]]:
    if len(data) != eocd["central_directory_bytes"]:
        raise AcquisitionError("ZIP central directory length mismatch")
    entries = []
    cursor = 0
    while cursor < len(data):
        if len(entries) >= MAX_ARCHIVE_MEMBERS or data[cursor:cursor + 4] != b"PK\x01\x02":
            raise AcquisitionError("ZIP central directory signature or member bound failed")
        if cursor + 46 > len(data):
            raise AcquisitionError("truncated ZIP central directory record")
        made_by = int.from_bytes(data[cursor + 4:cursor + 6], "little")
        flags = int.from_bytes(data[cursor + 8:cursor + 10], "little")
        method = int.from_bytes(data[cursor + 10:cursor + 12], "little")
        crc = int.from_bytes(data[cursor + 16:cursor + 20], "little")
        compressed = int.from_bytes(data[cursor + 20:cursor + 24], "little")
        uncompressed = int.from_bytes(data[cursor + 24:cursor + 28], "little")
        name_len = int.from_bytes(data[cursor + 28:cursor + 30], "little")
        extra_len = int.from_bytes(data[cursor + 30:cursor + 32], "little")
        comment_len = int.from_bytes(data[cursor + 32:cursor + 34], "little")
        disk_start = int.from_bytes(data[cursor + 34:cursor + 36], "little")
        external = int.from_bytes(data[cursor + 38:cursor + 42], "little")
        local_offset = int.from_bytes(data[cursor + 42:cursor + 46], "little")
        entry_end = cursor + 46 + name_len + extra_len + comment_len
        if name_len < 1 or name_len > MAX_NAME_BYTES or entry_end > len(data):
            raise AcquisitionError("ZIP member path or record length exceeds bound")
        if disk_start != 0 or 0xFFFFFFFF in (compressed, uncompressed, local_offset):
            raise AcquisitionError("multi-disk or ZIP64 members are not supported")
        name_bytes = data[cursor + 46:cursor + 46 + name_len]
        extra_start = cursor + 46 + name_len
        extra_cursor = extra_start
        extra_end = extra_start + extra_len
        while extra_cursor < extra_end:
            if extra_cursor + 4 > extra_end:
                raise AcquisitionError("malformed ZIP central-directory extra field")
            extra_id = int.from_bytes(data[extra_cursor:extra_cursor + 2], "little")
            extra_size = int.from_bytes(data[extra_cursor + 2:extra_cursor + 4], "little")
            if extra_cursor + 4 + extra_size > extra_end:
                raise AcquisitionError("ZIP central-directory extra field exceeds its record")
            if extra_id == 0x0001:
                raise AcquisitionError("ZIP64 extra field is not supported")
            extra_cursor += 4 + extra_size
        encoding = "utf-8" if flags & 0x800 else "cp437"
        name = name_bytes.decode(encoding, errors="strict")
        path_parts = name[:-1].split("/") if name.endswith("/") else name.split("/")
        if ("\\" in name or name.startswith("/")
                or any(part in ("", ".", "..") for part in path_parts)):
            raise AcquisitionError("unsafe ZIP member path encountered")
        host_os = (made_by >> 8) & 0xFF
        mode = (external >> 16) & 0xFFFF if host_os == 3 else 0
        file_type = mode & 0o170000
        if file_type == 0o120000:
            raise AcquisitionError("symbolic link member encountered")
        if flags & 0x1 or flags & 0x40 or flags & 0x2000:
            raise AcquisitionError("encrypted or masked ZIP member encountered")
        if method not in (0, 8):
            # Non-target entries are not extracted; a method other than stored
            # or deflate still makes a targeted-member scan unsafe to assume.
            pass
        if local_offset + 30 > total or local_offset + compressed > total:
            raise AcquisitionError("ZIP member data offset exceeds archive size")
        entries.append({
            "name": name,
            "flags": flags,
            "method": method,
            "crc32": crc,
            "compressed_bytes": compressed,
            "uncompressed_bytes": uncompressed,
            "local_offset": local_offset,
            "host_os": host_os,
            "mode": mode,
        })
        cursor = entry_end
    if len(entries) != eocd["member_count"]:
        raise AcquisitionError("ZIP member count does not match EOCD")
    if len({entry["name"] for entry in entries}) != len(entries):
        raise AcquisitionError("duplicate ZIP member paths encountered")
    return entries


def resolve_documented_members(entries: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    selected: dict[str, dict[str, Any]] = {}
    for exact_member_name, spec in DOCUMENTED_NEUTRAL_MEMBERS.items():
        matches = [entry for entry in entries if entry["name"] == exact_member_name]
        if len(matches) != 1:
            raise AcquisitionError(f"expected exact reviewed ZIP member {exact_member_name!r}; found {len(matches)}")
        entry = matches[0]
        if any(entry[key] != expected for key, expected in spec["zip"].items()):
            raise AcquisitionError(f"reviewed ZIP metadata changed for {exact_member_name!r}")
        selected[exact_member_name] = entry
    return selected


def get_local_member_data(probe: Any, budget: TransferBudget, entry: dict[str, Any],
                          total: int) -> tuple[dict[str, Any], bytes]:
    offset = entry["local_offset"]
    header_meta, header = fetch_range(probe, budget, MATERIALS_ZIP_URL, offset, offset + 29,
                                      total, f"local-header:{entry['name']}")
    if header[:4] != b"PK\x03\x04":
        raise AcquisitionError("invalid ZIP local header signature")
    flags = int.from_bytes(header[6:8], "little")
    method = int.from_bytes(header[8:10], "little")
    crc = int.from_bytes(header[14:18], "little")
    compressed = int.from_bytes(header[18:22], "little")
    uncompressed = int.from_bytes(header[22:26], "little")
    name_len = int.from_bytes(header[26:28], "little")
    extra_len = int.from_bytes(header[28:30], "little")
    if name_len < 1 or name_len > MAX_NAME_BYTES or extra_len > 65_535:
        raise AcquisitionError("ZIP local header path or extra field exceeds bound")
    header_end = offset + 30 + name_len + extra_len
    data_start = header_end
    data_end = data_start + entry["compressed_bytes"] - 1
    if data_start > total or data_end >= total:
        raise AcquisitionError("ZIP member range exceeds archive bounds")

    # Read only local path and extra metadata; the member bytes are fetched in
    # explicit 8 MiB chunks after all header and size checks pass.
    name_meta: dict[str, Any] = {}
    if name_len + extra_len:
        name_meta, name_extra = fetch_range(
            probe, budget, MATERIALS_ZIP_URL, offset + 30, header_end - 1,
            total, f"local-name-extra:{entry['name']}",
        )
        local_name = name_extra[:name_len]
        local_encoding = "utf-8" if flags & 0x800 else "cp437"
        decoded_name = local_name.decode(local_encoding, errors="strict")
        local_extra_cursor = name_len
        while local_extra_cursor < len(name_extra):
            if local_extra_cursor + 4 > len(name_extra):
                raise AcquisitionError("malformed ZIP local-header extra field")
            extra_id = int.from_bytes(name_extra[local_extra_cursor:local_extra_cursor + 2], "little")
            extra_size = int.from_bytes(name_extra[local_extra_cursor + 2:local_extra_cursor + 4], "little")
            if local_extra_cursor + 4 + extra_size > len(name_extra):
                raise AcquisitionError("ZIP local-header extra field exceeds its header")
            if extra_id == 0x0001:
                raise AcquisitionError("ZIP64 local extra field is not supported")
            local_extra_cursor += 4 + extra_size
    else:
        raise AcquisitionError("empty local filename")
    if decoded_name != entry["name"]:
        raise AcquisitionError("ZIP local filename does not match central directory")
    if flags != entry["flags"] or method != entry["method"]:
        raise AcquisitionError("ZIP local flags or compression method mismatch")
    if flags & 0x1 or flags & 0x40 or flags & 0x2000:
        raise AcquisitionError("encrypted or masked target CUBE is not allowed")
    if method not in (0, 8):
        raise AcquisitionError("target CUBE compression must be stored or DEFLATE")
    if entry["compressed_bytes"] > MAX_MEMBER_COMPRESSED_BYTES:
        raise AcquisitionError("target CUBE compressed size exceeds 32 MiB")
    if entry["uncompressed_bytes"] > MAX_MEMBER_RAW_BYTES:
        raise AcquisitionError("target CUBE raw size exceeds 96 MiB")
    if flags & 0x8:
        # Data descriptors are intentionally declined so CRC/sizes can be
        # cross-checked in both ZIP headers without reading descriptor variants.
        raise AcquisitionError("ZIP data-descriptor members are unsupported")
    if (crc != entry["crc32"] or compressed != entry["compressed_bytes"]
            or uncompressed != entry["uncompressed_bytes"]):
        raise AcquisitionError("ZIP local CRC or size fields mismatch central directory")

    chunks = []
    range_reports = [header_meta, name_meta]
    cursor = data_start
    while cursor <= data_end:
        end = min(cursor + MAX_RANGE_CHUNK_BYTES - 1, data_end)
        metadata, chunk = fetch_range(probe, budget, MATERIALS_ZIP_URL, cursor, end,
                                      total, f"member:{entry['name']}")
        chunks.append(chunk)
        range_reports.append(metadata)
        cursor = end + 1
    compressed_bytes = b"".join(chunks)
    if len(compressed_bytes) != entry["compressed_bytes"]:
        raise AcquisitionError("target CUBE compressed member length mismatch")
    return {
        "member_name": entry["name"],
        "method": method,
        "flags": flags,
        "crc32_expected": f"{entry['crc32']:08x}",
        "compressed_bytes": len(compressed_bytes),
        "raw_bytes_expected": entry["uncompressed_bytes"],
        "local_header_bytes": 30,
        "local_name_extra_bytes": name_len + extra_len,
        "data_ranges": [report.get("content_range") for report in range_reports if report.get("content_range")],
        "range_responses": range_reports,
    }, compressed_bytes


def decompress_member(method: int, compressed: bytes, raw_size: int) -> bytes:
    if raw_size > MAX_MEMBER_RAW_BYTES:
        raise AcquisitionError("target member exceeds the 96 MiB raw-data bound")
    if method == 0:
        raw = compressed
    elif method == 8:
        decoder = zlib.decompressobj(-15)
        raw = decoder.decompress(compressed, raw_size + 1)
        if len(raw) <= raw_size:
            tail = decoder.flush(raw_size + 1 - len(raw))
            raw += tail
        if not decoder.eof or decoder.unused_data or decoder.unconsumed_tail:
            raise AcquisitionError("ZIP DEFLATE member did not finish cleanly")
    else:
        raise AcquisitionError("unsupported target member compression method")
    if len(raw) != raw_size:
        raise AcquisitionError("decompressed target member length mismatch")
    return raw


def finite_float(token: str, label: str) -> float:
    try:
        value = float(token.replace("D", "E").replace("d", "e"))
    except ValueError as exc:
        raise AcquisitionError(f"invalid numeric CUBE {label}") from exc
    if not math.isfinite(value):
        raise AcquisitionError(f"non-finite CUBE {label}")
    return value


def parse_int(token: str, label: str, minimum: int, maximum: int) -> int:
    try:
        value = int(token, 10)
    except ValueError as exc:
        raise AcquisitionError(f"invalid integer CUBE {label}") from exc
    if value < minimum or value > maximum:
        raise AcquisitionError(f"CUBE {label} is outside its safe bound")
    return value


def cube_voxel_coordinates(index: int, dimensions: list[int]) -> tuple[int, int, int]:
    """Return the CUBE (x, y, z) coordinate for a flattened scalar value.

    CUBE data are ordered with X outermost and Z innermost, so Z varies
    fastest. Keep this explicit: treating X as the fastest axis transposes
    unequal grids while still producing a plausible-looking volume.
    """
    nx, ny, nz = dimensions
    if index < 0 or index >= nx * ny * nz:
        raise ValueError("CUBE voxel index is outside its declared dimensions")
    return index // (ny * nz), (index // nz) % ny, index % nz


def parse_cube_header(raw: bytes) -> dict[str, Any]:
    if len(raw) > MAX_MEMBER_RAW_BYTES or b"\x00" in raw:
        raise AcquisitionError("CUBE byte size or text encoding is unsupported")
    try:
        text = raw.decode("ascii", errors="strict")
    except UnicodeDecodeError as exc:
        raise AcquisitionError("CUBE is not ASCII text") from exc
    stream = iter(text.splitlines())
    comments = [next(stream, None), next(stream, None)]
    atom_row = (next(stream, "") or "").split()
    if len(atom_row) != 4:
        raise AcquisitionError("CUBE atom-count and origin header must have four values")
    atom_count = parse_int(atom_row[0], "atom count", 1, 25_000)
    origin_source = [finite_float(value, "origin") for value in atom_row[1:4]]
    signed_dimensions: list[int] = []
    axes_source: list[list[float]] = []
    for axis_index in range(3):
        row = (next(stream, "") or "").split()
        if len(row) != 4:
            raise AcquisitionError("CUBE grid axis header must have four values")
        signed_dimensions.append(parse_int(row[0], f"dimension {axis_index + 1}", -2_000_000, 2_000_000))
        if signed_dimensions[-1] == 0:
            raise AcquisitionError("CUBE grid dimension must be nonzero")
        axes_source.append([finite_float(value, "grid axis") for value in row[1:4]])
    atom_rows = []
    for index in range(atom_count):
        row = (next(stream, "") or "").split()
        if len(row) < 5:
            raise AcquisitionError(f"CUBE atom row {index + 1} is truncated")
        atomic_number = parse_int(row[0], f"atom {index + 1} atomic number", 0, 118)
        charge = finite_float(row[1], f"atom {index + 1} charge")
        xyz = [finite_float(value, f"atom {index + 1} coordinate") for value in row[2:5]]
        atom_rows.append({"atomic_number": atomic_number, "charge": charge, "position_source": xyz})

    signs = {dimension < 0 for dimension in signed_dimensions}
    if len(signs) != 1:
        raise AcquisitionError("CUBE grid axes mix Bohr and angstrom conventions")
    source_units = "angstrom" if signed_dimensions[0] < 0 else "bohr"
    length_factor_to_bohr = 1.0 / BOHR_ANGSTROM if source_units == "angstrom" else 1.0
    dimensions = [abs(value) for value in signed_dimensions]
    voxel_count = dimensions[0] * dimensions[1] * dimensions[2]
    if voxel_count < 1 or voxel_count > MAX_SOURCE_VOXELS:
        raise AcquisitionError("CUBE native voxel count is outside the eight-million-value bound")
    origin_bohr = [value * length_factor_to_bohr for value in origin_source]
    axes_bohr = [[value * length_factor_to_bohr for value in axis] for axis in axes_source]
    atoms_bohr = [
        {"atomic_number": atom["atomic_number"], "charge": atom["charge"],
         "position_bohr": [value * length_factor_to_bohr for value in atom["position_source"]]}
        for atom in atom_rows
    ]
    if any(not math.isfinite(v) for v in origin_bohr + [x for row in axes_bohr for x in row]
           + [x for atom in atoms_bohr for x in atom["position_bohr"]]):
        raise AcquisitionError("CUBE normalized geometry contains non-finite values")
    determinant = (
        axes_bohr[0][0] * (axes_bohr[1][1] * axes_bohr[2][2] - axes_bohr[1][2] * axes_bohr[2][1])
        - axes_bohr[0][1] * (axes_bohr[1][0] * axes_bohr[2][2] - axes_bohr[1][2] * axes_bohr[2][0])
        + axes_bohr[0][2] * (axes_bohr[1][0] * axes_bohr[2][1] - axes_bohr[1][1] * axes_bohr[2][0])
    )
    if not math.isfinite(determinant) or abs(determinant) < 1e-16:
        raise AcquisitionError("CUBE grid axes are singular")
    data_lines = list(stream)
    data_line_start = 0
    while data_line_start < len(data_lines) and not data_lines[data_line_start].strip():
        data_line_start += 1
    # QE pp output uses one scalar field. A leading NVAL=1 line is accepted
    # only when skipping it yields exactly the native number of finite values.
    sample_stride = max(1, math.ceil(max(dimensions) / MAX_RENDER_DIMENSION))
    sample_dimensions = [math.ceil(value / sample_stride) for value in dimensions]
    sample_count = sample_dimensions[0] * sample_dimensions[1] * sample_dimensions[2]
    if sample_count > MAX_RENDER_VOXELS:
        raise AcquisitionError("deterministic sampled grid exceeds 262,144 voxels")

    first_tokens = data_lines[data_line_start].split() if data_line_start < len(data_lines) else []
    nval_candidate = len(first_tokens) == 1 and first_tokens[0] == "1"

    def scan_values(start_line: int) -> tuple[list[str], list[float], int, float, float]:
        sampled_text: list[str] = []
        sampled_values: list[float] = []
        count = 0
        minimum = math.inf
        maximum = -math.inf
        for line in data_lines[start_line:]:
            for token in line.split():
                value = finite_float(token, "density value")
                if count >= voxel_count:
                    raise AcquisitionError("CUBE contains more values than its declared grid")
                minimum = min(minimum, value)
                maximum = max(maximum, value)
                ix, iy, iz = cube_voxel_coordinates(count, dimensions)
                if ix % sample_stride == 0 and iy % sample_stride == 0 and iz % sample_stride == 0:
                    if len(sampled_text) >= MAX_RENDER_VOXELS:
                        raise AcquisitionError("sampled CUBE value count exceeds its bound")
                    sampled_text.append(token.replace("D", "E").replace("d", "e"))
                    sampled_values.append(value)
                count += 1
        return sampled_text, sampled_values, count, minimum, maximum

    if nval_candidate:
        try:
            sampled_text, sampled_values, count, source_minimum, source_maximum = scan_values(data_line_start + 1)
        except AcquisitionError:
            sampled_text, sampled_values, count, source_minimum, source_maximum = scan_values(data_line_start)
        if count != voxel_count:
            sampled_text, sampled_values, count, source_minimum, source_maximum = scan_values(data_line_start)
    else:
        sampled_text, sampled_values, count, source_minimum, source_maximum = scan_values(data_line_start)
    if count != voxel_count or len(sampled_text) != sample_count:
        raise AcquisitionError("CUBE value count does not match the declared native grid")
    if not sampled_values or max(sampled_values) <= 0:
        raise AcquisitionError("CUBE density has no positive sampled values")

    return {
        "text": text,
        "comments": [line or "" for line in comments],
        "source_units": source_units,
        "dimensions": dimensions,
        "voxel_count": voxel_count,
        "sample_stride": sample_stride,
        "sample_dimensions": sample_dimensions,
        "sampled_tokens": sampled_text,
        "sampled_values": sampled_values,
        "source_minimum": source_minimum,
        "source_maximum": source_maximum,
        "origin_bohr": origin_bohr,
        "axes_bohr": axes_bohr,
        "atoms_bohr": atoms_bohr,
    }


def reduced_formula_counts(counts: dict[int, int]) -> dict[int, int]:
    divisor = 0
    for amount in counts.values():
        divisor = math.gcd(divisor, amount)
    if divisor < 1:
        raise AcquisitionError("CUBE geometry contains no atoms")
    return {atomic_number: amount // divisor for atomic_number, amount in counts.items() if amount}


def parse_cube_geometry_header(raw: bytes) -> dict[str, Any]:
    if len(raw) > MAX_MEMBER_RAW_BYTES:
        raise AcquisitionError("reference CUBE exceeds the raw-data bound")
    try:
        lines = raw.decode("ascii", errors="strict").splitlines()
    except UnicodeDecodeError as exc:
        raise AcquisitionError("reference CUBE is not ASCII text") from exc
    if len(lines) < 6:
        raise AcquisitionError("reference CUBE header is truncated")
    atom_header = lines[2].split()
    if len(atom_header) != 4:
        raise AcquisitionError("reference CUBE atom header is malformed")
    atom_count = parse_int(atom_header[0], "reference CUBE atom count", 1, 25_000)
    signed_dimensions = []
    for axis in range(3):
        row = lines[3 + axis].split()
        if len(row) != 4:
            raise AcquisitionError("reference CUBE axis header is malformed")
        signed_dimensions.append(parse_int(row[0], f"reference CUBE dimension {axis + 1}", -2_000_000, 2_000_000))
        if signed_dimensions[-1] == 0:
            raise AcquisitionError("reference CUBE grid dimension is zero")
    sign_modes = {value < 0 for value in signed_dimensions}
    if len(sign_modes) != 1:
        raise AcquisitionError("reference CUBE axes mix length-unit conventions")
    length_factor_to_angstrom = 1.0 if signed_dimensions[0] < 0 else BOHR_ANGSTROM
    atoms = []
    for index, line in enumerate(lines[6:6 + atom_count], 1):
        tokens = line.split()
        if len(tokens) < 5:
            raise AcquisitionError(f"reference CUBE atom {index} row is truncated")
        atomic_number = parse_int(tokens[0], f"reference CUBE atom {index} atomic number", 0, 118)
        finite_float(tokens[1], f"reference CUBE atom {index} charge")
        coords = [finite_float(token, f"reference CUBE atom {index} coordinate") * length_factor_to_angstrom
                  for token in tokens[2:5]]
        atoms.append({"atomic_number": atomic_number, "position_angstrom": coords})
    if len(atoms) != atom_count:
        raise AcquisitionError("reference CUBE atom rows are truncated")
    return {"atoms": atoms, "atom_count": atom_count,
            "first_two_lines": [re.sub(r"[^\x20-\x7e]", "?", line)[:512] for line in lines[:2]]}


def compare_cube_geometry_reference(parsed: dict[str, Any], reference_atoms: list[dict[str, Any]],
                                   reference_member: str) -> dict[str, Any]:
    cube_atoms = parsed["atoms_bohr"]
    if len(cube_atoms) != len(reference_atoms):
        raise AcquisitionError("reference CUBE atom count differs from the target CUBE atom frame")
    max_deviation = 0.0
    unknowns = []
    for index, (cube_atom, reference_atom) in enumerate(zip(cube_atoms, reference_atoms), 1):
        cube_angstrom = [value * BOHR_ANGSTROM for value in cube_atom["position_bohr"]]
        deviation = max(abs(left - right) for left, right in zip(cube_angstrom, reference_atom["position_angstrom"]))
        max_deviation = max(max_deviation, deviation)
        if deviation > GEOMETRY_COORDINATE_TOLERANCE_ANGSTROM:
            raise AcquisitionError(f"reference CUBE coordinates do not match target atom order at atom {index}")
        reference_z = reference_atom["atomic_number"]
        source_z = cube_atom["atomic_number"]
        if source_z not in (0, reference_z):
            raise AcquisitionError(f"reference CUBE element disagrees with target atom {index}")
        if source_z == 0:
            if reference_z == 0:
                raise AcquisitionError(f"reference CUBE also has an unknown element at target atom {index}")
            unknowns.append({"atomIndex": index, "sourceAtomicNumber": 0,
                             "mappedAtomicNumber": reference_z})
    return {"member": reference_member, "maxCoordinateDeviationAngstrom": max_deviation,
            "coordinateToleranceAngstrom": GEOMETRY_COORDINATE_TOLERANCE_ANGSTROM,
            "coordinateOrderVerified": True, "mappedAtoms": unknowns}


def make_cube_and_geometry(raw: bytes, spec: dict[str, Any],
                           reference_atoms: list[dict[str, Any]] | None = None,
                           reference_member: str | None = None,
                           parsed: dict[str, Any] | None = None) -> dict[str, Any]:
    parsed = parsed or parse_cube_header(raw)
    species_mapping = None
    if any(atom["atomic_number"] == 0 for atom in parsed["atoms_bohr"]):
        if reference_atoms is None or reference_member is None:
            raise AcquisitionError("CUBE contains an unmapped atomic number 0")
        species_mapping = compare_cube_geometry_reference(parsed, reference_atoms, reference_member)
        by_index = {item["atomIndex"] - 1: item["mappedAtomicNumber"]
                    for item in species_mapping["mappedAtoms"]}
        for index, atom in enumerate(parsed["atoms_bohr"]):
            if index in by_index:
                atom["atomic_number"] = by_index[index]
    element_counts: dict[int, int] = {}
    for atom in parsed["atoms_bohr"]:
        element_counts[atom["atomic_number"]] = element_counts.get(atom["atomic_number"], 0) + 1
    if reduced_formula_counts(element_counts) != spec["formula_counts"]:
        raise AcquisitionError(f"CUBE atom stoichiometry does not match expected {spec['formula']}")

    stride = parsed["sample_stride"]
    sample_dimensions = parsed["sample_dimensions"]
    axes_sampled = [[value * stride for value in row] for row in parsed["axes_bohr"]]
    xyz_lines = [str(len(parsed["atoms_bohr"])),
                 f"Materials Cloud {MATERIALS_DOI}; geometry from source CUBE in angstroms"]
    for atom in parsed["atoms_bohr"]:
        z = atom["atomic_number"]
        xyz = [value * BOHR_ANGSTROM for value in atom["position_bohr"]]
        xyz_lines.append(f"{ELEMENT_SYMBOLS[z]} " + " ".join(f"{value:.12f}" for value in xyz))
    geometry_text = "\n".join(xyz_lines) + "\n"
    grid_box_angstrom = [
        [component * parsed["dimensions"][axis] * BOHR_ANGSTROM
         for component in parsed["axes_bohr"][axis]]
        for axis in range(3)
    ]
    frame = {
        "sourceGridSize": parsed["dimensions"],
        "originBohr": parsed["origin_bohr"],
        "axesBohr": parsed["axes_bohr"],
        "atoms": [
            {"atomicNumber": atom["atomic_number"], "charge": atom["charge"],
             "positionBohr": atom["position_bohr"]}
            for atom in parsed["atoms_bohr"]
        ],
    }
    frame_hash = canonical_json_sha(frame)
    geom_hash = sha256(geometry_text.encode("utf-8"))

    comment1 = (f"Materials Cloud Archive {MATERIALS_DOI}; deposited neutral charge-density grid; "
                f"sampled by source-grid stride {stride} without interpolation")
    comment2 = "Values are selected source voxels; value convention follows record provenance and is not all-electron-verified."
    origin = parsed["origin_bohr"]
    atom_count = len(parsed["atoms_bohr"])
    cube_lines = [comment1, comment2,
                  f"{atom_count} " + " ".join(f"{value:.14g}" for value in origin)]
    for count, axis in zip(sample_dimensions, axes_sampled):
        cube_lines.append(f"{count} " + " ".join(f"{value:.14g}" for value in axis))
    for atom in parsed["atoms_bohr"]:
        xyz = atom["position_bohr"]
        cube_lines.append(f"{atom['atomic_number']} {atom['charge']:.14g} "
                          + " ".join(f"{value:.14g}" for value in xyz))
    values = parsed["sampled_tokens"]
    cube_lines.extend(" ".join(values[index:index + 6]) for index in range(0, len(values), 6))
    normalized_text = ("\n".join(cube_lines) + "\n").encode("ascii")
    normalized_gzip = gzip.compress(normalized_text, compresslevel=9, mtime=0)
    sampled = parsed["sampled_values"]
    return {
        "geometry": {
            "format": "xyz",
            "data": geometry_text,
            "units": "angstrom",
            "sha256": geom_hash,
            # The CUBE header defines a volumetric grid box. It does not by
            # itself establish the periodic crystal lattice, so expose the
            # vectors as grid-box metadata rather than asserting a unit cell.
            "gridBoxVectorsAngstrom": grid_box_angstrom,
            "frameSHA256": frame_hash,
        },
        "normalized_cube": normalized_text,
        "normalized_gzip": normalized_gzip,
        "normalized_metadata": {
            "bytes": len(normalized_gzip),
            "sha256": sha256(normalized_gzip),
            "textBytes": len(normalized_text),
            "textSHA256": sha256(normalized_text),
            "grid": {
                "size": sample_dimensions,
                "sourceSize": parsed["dimensions"],
                "axisStride": [stride, stride, stride],
                "originBohr": origin,
                "axesBohr": axes_sampled,
                "sourceSpatialUnits": parsed["source_units"],
                "normalizedSpatialUnits": "bohr",
                "coordinateFrameSHA256": frame_hash,
            },
            "minimum": min(sampled),
            "maximum": max(sampled),
            "defaultIsovalue": max(1e-8, max(sampled) * 0.05),
            "sourceVoxelCount": parsed["voxel_count"],
            "sampleVoxelCount": len(sampled),
            "sourceValuesChanged": False,
            "downsampling": "Deterministic stride sampling along each CUBE axis; no solver, interpolation, or rescaling.",
        },
        "cube_header_evidence": {
            "first_two_lines": [
                re.sub(r"[^\x20-\x7e]", "?", line)[:512]
                for line in parsed["comments"]
            ],
            "qe_signature_detected": any(
                re.search(r"\b(?:QE|Quantum\s+ESPRESSO|ESPRESSO|pp\.x)\b", line, re.IGNORECASE)
                for line in parsed["comments"]
            ),
            "units_declared": any(re.search(r"\b(?:bohr|angstrom|electron|density\s+units)\b", line, re.IGNORECASE)
                                   for line in parsed["comments"]),
        },
        "species_mapping": species_mapping,
    }


def load_record_metadata(probe: Any, budget: TransferBudget) -> tuple[dict[str, Any], dict[str, Any]]:
    response, body = bounded_request(probe, budget, MATERIALS_RECORD_URL,
                                     headers={"Accept": "application/json"},
                                     read_limit=MAX_METADATA_BYTES, stage="materials-record-metadata")
    require_http_200(response, "Materials Cloud record metadata")
    if not body:
        raise AcquisitionError("Materials Cloud record metadata body is empty")
    try:
        record = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise AcquisitionError("Materials Cloud record metadata is not valid JSON") from exc
    if record.get("id") != MATERIALS_RECORD_ID:
        raise AcquisitionError("Materials Cloud record ID changed")
    doi = record.get("pids", {}).get("doi", {}).get("identifier")
    rights = record.get("metadata", {}).get("rights", [])
    licenses = [item.get("id") for item in rights if isinstance(item, dict)]
    if doi != MATERIALS_DOI or MATERIALS_LICENSE_ID not in licenses:
        raise AcquisitionError("Materials Cloud DOI/license metadata failed the fixed-record check")
    zip_entry = record.get("files", {}).get("entries", {}).get("PublicationData_v2.zip", {})
    if zip_entry.get("size") != MATERIALS_ZIP_SIZE:
        raise AcquisitionError("Materials Cloud ZIP size differs from the reviewed record metadata")
    if zip_entry.get("links", {}).get("content") != MATERIALS_ZIP_URL:
        raise AcquisitionError("Materials Cloud content endpoint differs from the reviewed route")
    creators = []
    for creator in record.get("metadata", {}).get("creators", []):
        name = creator.get("person_or_org", {}).get("name") if isinstance(creator, dict) else None
        if isinstance(name, str) and name.strip():
            creators.append(name.strip())
    if not creators:
        raise AcquisitionError("Materials Cloud creators are missing")
    info = {
        "record_id": record["id"],
        "record_title": record.get("metadata", {}).get("title"),
        "doi": doi,
        "record_url": MATERIALS_RECORD_PAGE,
        "content_url": MATERIALS_ZIP_URL,
        "zip_bytes": zip_entry["size"],
        "zip_checksum": zip_entry.get("checksum"),
        "license_id": MATERIALS_LICENSE_ID,
        "license": MATERIALS_LICENSE_LABEL,
        "creators": creators,
        "article_doi": "10.1038/s41524-025-01676-5",
        "rights_url": "https://creativecommons.org/licenses/by/4.0/",
        "qe_docs": QE_PP_DOCS,
    }
    return response, info


def read_record_readme(probe: Any, budget: TransferBudget) -> tuple[dict[str, Any], dict[str, Any]]:
    response, body = bounded_request(
        probe, budget, MATERIALS_README_PREVIEW_URL,
        headers={"Accept": "text/markdown, text/plain;q=0.9, text/html;q=0.5"},
        read_limit=MAX_README_BYTES, stage="materials-readme-preview",
    )
    require_http_200(response, "Materials Cloud README preview")
    if response.get("url") != {
        "origin": "https://archive.materialscloud.org",
        "path": "/records/8sbz4-6ng07/preview/README.md",
    }:
        raise AcquisitionError("Materials Cloud README preview changed origin or path")
    try:
        text = html.unescape(body.decode("utf-8", errors="strict"))
    except UnicodeDecodeError as exc:
        raise AcquisitionError("Materials Cloud README preview is not UTF-8 text") from exc
    normalized = re.sub(r"<[^>]*>", " ", text)
    plain = re.sub(r"\s+", " ", normalized)
    checks = {
        "quantum_espresso_documented": "Quantum ESPRESSO" in plain,
        "cube_density_files_documented": "charge_density.cube" in plain and "3D charge density" in plain,
        "al_neutral_member_documented": "Al_tot0_no_core" in plain,
        "alumina_neutral_member_documented": "Al2O3_tot0_no_core" in plain,
        "sapphire_alpha_alumina_documented": "Sapphire" in plain and ("α-Al" in plain or "Al₂O₃" in plain),
    }
    if not all(checks.values()):
        raise AcquisitionError("Materials Cloud README did not corroborate the chosen neutral QE CUBE members")
    return {k: v for k, v in response.items() if k != "body"}, checks


def read_named_cubes(probe: Any, budget: TransferBudget,
                     record_info: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    total = record_info["zip_bytes"]
    tail_start = total - TAIL_BYTES
    tail_meta, tail = fetch_suffix_range(probe, budget, MATERIALS_ZIP_URL, total,
                                         TAIL_BYTES, "zip-tail-eocd")
    eocd = parse_eocd(probe, tail, tail_start, total)
    cd_start = eocd["central_directory_offset"]
    cd_end = cd_start + eocd["central_directory_bytes"] - 1
    cd_meta, central_data = fetch_range(probe, budget, MATERIALS_ZIP_URL, cd_start, cd_end,
                                        total, "zip-central-directory")
    members = parse_central_directory(central_data, eocd, total)
    selected = resolve_documented_members(members)
    references = {}
    reference_summaries = []
    for dataset_id, pin in REFERENCE_CUBE_SPECS.items():
        member_name = pin["member"]
        reference_entry = next((entry for entry in members if entry["name"] == member_name), None)
        pin_metadata = {key: value for key, value in pin.items() if key != "member"}
        if reference_entry is None or any(reference_entry.get(key) != value
                                          for key, value in pin_metadata.items()):
            raise AcquisitionError(f"pinned same-folder reference CUBE metadata changed: {member_name}")
        reference_source, reference_compressed = get_local_member_data(probe, budget, reference_entry, total)
        reference_raw = decompress_member(reference_entry["method"], reference_compressed,
                                          reference_entry["uncompressed_bytes"])
        reference_crc = zlib.crc32(reference_raw) & 0xFFFFFFFF
        if reference_crc != reference_entry["crc32"]:
            raise AcquisitionError(f"same-folder reference CUBE CRC32 mismatch: {member_name}")
        reference_parsed = parse_cube_header(reference_raw)
        reference_atoms = [{"atomic_number": atom["atomic_number"],
                            "position_angstrom": [value * BOHR_ANGSTROM for value in atom["position_bohr"]]}
                           for atom in reference_parsed["atoms_bohr"]]
        reference_source.update({"member_crc32_actual": f"{reference_crc:08x}",
                                 "member_raw_sha256": sha256(reference_raw),
                                 "member_compressed_sha256": sha256(reference_compressed),
                                 "atom_count": len(reference_atoms),
                                 "elementHistogram": {ELEMENT_SYMBOLS[z] or "unknown-0": amount for z, amount in sorted(
                                     Counter(atom["atomic_number"] for atom in reference_atoms).items())},
                                 "grid": {"size": reference_parsed["dimensions"],
                                          "sourceSpatialUnits": reference_parsed["source_units"]},
                                 "fieldMinimum": reference_parsed["source_minimum"],
                                 "fieldMaximum": reference_parsed["source_maximum"],
                                 "firstTwoLines": reference_parsed["comments"]})
        references[dataset_id] = {"member": member_name, "atoms": reference_atoms,
                                  "parsed": reference_parsed, "source": reference_source,
                                  "compressed": reference_compressed, "raw": reference_raw}
        reference_summaries.append(reference_source)
    diagnostic = {
        "referenceGeometries": reference_summaries,
        "referenceSemantics": "Each neutral-folder file is named reference_charge_density.cube. The available README does not define these files' scientific role; they are used only as candidate atom-frame/species cross-checks and are not exposed as fields.",
        "neutralCubes": [],
    }
    source_records = []
    acquired: dict[str, dict[str, Any]] = {}
    pending = []
    for documented_path, entry in selected.items():
        spec = DOCUMENTED_NEUTRAL_MEMBERS[documented_path]
        if entry["compressed_bytes"] > MAX_MEMBER_COMPRESSED_BYTES:
            raise AcquisitionError(f"{entry['name']} exceeds 32 MiB compressed-member ceiling")
        if entry["uncompressed_bytes"] > MAX_MEMBER_RAW_BYTES:
            raise AcquisitionError(f"{entry['name']} exceeds 96 MiB raw-member ceiling")
        source_metadata, compressed = get_local_member_data(probe, budget, entry, total)
        raw = decompress_member(entry["method"], compressed, entry["uncompressed_bytes"])
        actual_crc = zlib.crc32(raw) & 0xFFFFFFFF
        if actual_crc != entry["crc32"]:
            raise AcquisitionError(f"{entry['name']} CRC32 does not match the ZIP central directory")
        parsed = parse_cube_header(raw)
        histogram = {}
        for atom in parsed["atoms_bohr"]:
            symbol = ELEMENT_SYMBOLS[atom["atomic_number"]] or "unknown-0"
            histogram[symbol] = histogram.get(symbol, 0) + 1
        summary = {
            "member": entry["name"], "rawSHA256": sha256(raw),
            "crc32": f"{actual_crc:08x}", "atomCount": len(parsed["atoms_bohr"]),
            "elementHistogram": histogram,
            "grid": {"size": parsed["dimensions"], "sourceSpatialUnits": parsed["source_units"]},
            "fieldMinimum": parsed["source_minimum"],
            "fieldMaximum": parsed["source_maximum"],
            "firstTwoLines": parsed["comments"],
        }
        reference = references[spec["dataset_id"]]
        comparison = {"referenceMember": reference["member"],
                      "targetAtomCount": len(parsed["atoms_bohr"]),
                      "referenceAtomCount": len(reference["atoms"]),
                      "sameAtomCount": len(parsed["atoms_bohr"]) == len(reference["atoms"])}
        if len(parsed["atoms_bohr"]) == len(reference["atoms"]):
            try:
                comparison.update(compare_cube_geometry_reference(parsed, reference["atoms"], reference["member"]))
            except AcquisitionError as exc:
                comparison.update({"coordinateOrderVerified": False, "reason": str(exc)[:240]})
        diagnostic["neutralCubes"].append({**summary, "referenceComparison": comparison})
        pending.append({"spec": spec, "entry": entry, "source_metadata": source_metadata,
                        "compressed": compressed, "raw": raw, "actual_crc": actual_crc,
                        "parsed": parsed, "reference": reference, "comparison": comparison})

    for target in pending:
        spec = target["spec"]
        entry = target["entry"]
        source_metadata = target["source_metadata"]
        compressed = target["compressed"]
        raw = target["raw"]
        actual_crc = target["actual_crc"]
        parsed = target["parsed"]
        reference = target["reference"]
        try:
            result = make_cube_and_geometry(raw, spec, reference["atoms"], reference["member"], parsed)
        except AcquisitionError as exc:
            # Header-only evidence permits review of an unsupported source
            # convention without retaining scalar arrays on the workstation.
            lines = raw[:8192].decode('ascii', errors='replace').splitlines()
            header_count = 6
            cube_atom_count = None
            if len(lines) > 2:
                try:
                    cube_atom_count = int(lines[2].split()[0])
                    header_count += min(10, max(0, cube_atom_count))
                except (ValueError, IndexError):
                    pass
            exc.source_header = {
                'member': entry['name'], 'rawSHA256': sha256(raw),
                'cubeAtomCount': cube_atom_count,
                'referenceGeometry': {
                    'member': reference["member"],
                    'atomCount': len(reference["atoms"]),
                    'rawSHA256': reference["source"]['member_raw_sha256'],
                    'crc32': reference["source"]['member_crc32_actual'],
                },
                'sourceGeometryDiagnostic': diagnostic,
                'lines': [re.sub(r'[^\x20-\x7e]', '?', line)[:512] for line in lines[:header_count]],
            }
            raise
        if result["species_mapping"]:
            result["species_mapping"].update({
                "sourceCRC32": reference["source"]["member_crc32_actual"],
                "sourceSHA256": reference["source"]["member_raw_sha256"],
                "sourceRecord": MATERIALS_RECORD_ID,
                "sourceLicense": MATERIALS_LICENSE_LABEL,
            })
        source_metadata.update({
            "member_crc32_actual": f"{actual_crc:08x}",
            "member_raw_sha256": sha256(raw),
            "member_compressed_sha256": sha256(compressed),
            "grid": result["normalized_metadata"]["grid"],
            "normalized_sha256": result["normalized_metadata"]["sha256"],
            "normalized_text_sha256": result["normalized_metadata"]["textSHA256"],
            "cube_header_qe_signature": result["cube_header_evidence"]["qe_signature_detected"],
            "cube_header_has_units": result["cube_header_evidence"]["units_declared"],
            "cube_header_first_two_lines": result["cube_header_evidence"]["first_two_lines"],
            "species_mapping": result["species_mapping"],
            "reference_geometry_comparison": target["comparison"],
        })
        acquired[spec["dataset_id"]] = {
            "spec": spec,
            "source_bytes": raw,
            "source_metadata": source_metadata,
            **result,
        }
        source_records.append(source_metadata)
    archive_report = {
        "record_id": MATERIALS_RECORD_ID,
        "doi": MATERIALS_DOI,
        "archive_bytes": total,
        "central_directory": {
            "member_count": eocd["member_count"],
            "bytes": eocd["central_directory_bytes"],
            "offset": cd_start,
            "tail_response": {k: v for k, v in tail_meta.items() if k != "body"},
            "central_directory_response": {k: v for k, v in cd_meta.items() if k != "body"},
        },
        "members": source_records,
        "geometry_references": reference_summaries,
        "downloaded_member_bytes": sum(item["compressed_bytes"] for item in source_records)
                                    + sum(item["compressed_bytes"] for item in reference_summaries),
        "sourceGeometryDiagnostic": diagnostic,
    }
    return acquired, archive_report


def load_archived_fields(probe: Any, budget: TransferBudget) -> tuple[dict[str, bytes], list[dict[str, Any]], dict[str, Any]]:
    try:
        lock_bytes = ARCHIVE_LOCK_PATH.read_bytes()
        lock = json.loads(lock_bytes.decode("utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise AcquisitionError("pinned archived-orbitals lock is unavailable or invalid") from exc
    if lock.get("schema") != 1 or not isinstance(lock.get("datasets"), list):
        raise AcquisitionError("archived-orbitals lock schema is not supported")
    source_manifest = lock.get("sourceManifestURL")
    source_parts = urlsplit(source_manifest or "")
    if (source_parts.scheme != "https" or source_parts.netloc != "wowo515151.github.io"
            or source_parts.path != "/crystal-developer/dataviewer/orbitals/library.json"
            or source_parts.query or source_parts.fragment):
        raise AcquisitionError("archived reference manifest URL does not match the pinned public Pages path")
    source_base = source_manifest.rsplit("/", 1)[0] + "/"
    sources: dict[str, bytes] = {}
    datasets: list[dict[str, Any]] = []
    field_reports = []
    count = 0
    for dataset in lock["datasets"]:
        converted = {key: value for key, value in dataset.items() if key != "fields"}
        converted["providerId"] = "archived-orbital-fields"
        converted["source"] = {
            "provider": "CrystalDeveloper archived references",
            "id": dataset["id"],
            "url": source_manifest,
            "license": "MIT (repository LICENSE)",
        }
        converted["license"] = "MIT (repository LICENSE)"
        converted["provenance"] = {
            "kind": "archived-reference",
            "description": dataset.get("provenance", "Archived reference field; original provenance retained below."),
            "sourceUrl": source_manifest,
            "changes": "Field bytes and original paths are preserved exactly from the locked archived reference; no new calculation was performed.",
            "originalToolchain": lock.get("originalToolchain"),
            "originalSourceCommit": lock.get("originalSourceCommit"),
            "originalWorkflowRunId": lock.get("originalWorkflowRunId"),
        }
        converted_fields = []
        for field in dataset.get("fields", []):
            relative = field.get("file")
            if (not isinstance(relative, str) or relative.startswith("/") or "\\" in relative
                    or any(part in ("", ".", "..") for part in relative.split("/"))):
                raise AcquisitionError("archived field path is not a safe relative path")
            url = urljoin(source_base, relative)
            parts = urlsplit(url)
            if (parts.scheme != "https" or parts.netloc != source_parts.netloc
                    or not parts.path.startswith(source_parts.path.rsplit("/", 1)[0] + "/")
                    or parts.query or parts.fragment):
                raise AcquisitionError("archived field URL escaped the pinned HTTPS Pages origin/path")
            expected_bytes = field.get("bytes")
            expected_hash = field.get("sha256")
            if (not isinstance(expected_bytes, int) or expected_bytes < 1
                    or expected_bytes > MAX_MEMBER_COMPRESSED_BYTES
                    or not isinstance(expected_hash, str) or not re.fullmatch(r"[a-f0-9]{64}", expected_hash)):
                raise AcquisitionError("archived field lock has invalid byte/hash metadata")
            metadata, payload = bounded_request(
                probe, budget, url,
                headers={"Accept": "application/octet-stream"},
                read_limit=expected_bytes,
                stage=f"archived-field:{dataset['id']}:{field['id']}",
            )
            require_http_200(metadata, f"archived field {field['file']}")
            if metadata.get("url") != {"origin": "https://wowo515151.github.io", "path": parts.path}:
                raise AcquisitionError("archived field response changed origin or path")
            if len(payload) != expected_bytes or sha256(payload) != expected_hash:
                raise AcquisitionError(f"archived field bytes/hash mismatch for {field['file']}")
            sources[field["file"]] = payload
            converted_fields.append(dict(field))
            field_reports.append({
                "dataset_id": dataset["id"],
                "field_id": field["id"],
                "file": field["file"],
                "bytes": len(payload),
                "sha256": sha256(payload),
                "textBytes": field["textBytes"],
                "textSHA256": field["textSHA256"],
                "response": {k: v for k, v in metadata.items() if k != "body"},
            })
            count += 1
        converted["fields"] = converted_fields
        datasets.append(converted)
    if len(datasets) != 7 or count != 30:
        raise AcquisitionError("archived lock did not provide the reviewed seven datasets and 30 fields")
    return sources, datasets, {
        "dataset_count": len(datasets),
        "field_count": count,
        "compressed_bytes": sum(len(payload) for payload in sources.values()),
        "source_manifest_url": source_manifest,
        "source_manifest_sha256": lock.get("sourceManifestSHA256"),
        "source_commit": lock.get("originalSourceCommit"),
        "source_run_id": lock.get("originalWorkflowRunId"),
        "original_toolchain": lock.get("originalToolchain"),
        "fields": field_reports,
    }


def new_dataset(item: dict[str, Any], record_info: dict[str, Any]) -> dict[str, Any]:
    spec = item["spec"]
    meta = item["normalized_metadata"]
    source_metadata = item["source_metadata"]
    source = {
        "provider": "Materials Cloud Archive",
        "id": MATERIALS_RECORD_ID,
        "url": MATERIALS_RECORD_PAGE,
        "doi": MATERIALS_DOI,
        "license": MATERIALS_LICENSE_LABEL,
        "creators": record_info["creators"],
    }
    changes = (
        f"Retrieved only the documented neutral CUBE member {source_metadata['member_name']} from the record ZIP by verified HTTP byte ranges. "
        f"Converted spatial coordinates to Bohr, retained CUBE atom coordinates and grid frame, and selected every {meta['grid']['axisStride'][0]}th source voxel on each axis; no interpolation or rescaling."
    )
    mapping = source_metadata.get("species_mapping")
    if mapping:
        mapped_indices = ", ".join(str(atom["atomIndex"]) for atom in mapping["mappedAtoms"])
        changes += (f" CUBE atom index/indices {mapped_indices} had source atomic number 0; normalized atom labels were mapped from {mapping['member']} only after atom counts matched and every atom coordinate matched in the same order within {mapping['coordinateToleranceAngstrom']} Å. The available README does not define that reference file's scientific role, so it was used only as an atom-frame/species cross-check. Coordinates were not reordered or inferred from formula; the source archive is unchanged and raw member SHA-256 is recorded in the report. The displayed CUBE is stride-sampled and its Z=0 atom label is normalized from the exact-matching paired CUBE geometry.")
    description = ("The record README identifies these as Quantum ESPRESSO charge-density CUBEs. The field is labeled electron density; the CUBE header and README do not establish whether the deposited grid is valence-only or all-electron.")
    if mapping:
        description += (f" CUBE atom index/indices {', '.join(str(atom['atomIndex']) for atom in mapping['mappedAtoms'])} had source atomic number 0; normalized labels use element symbols from {mapping['member']} after atom-count equality and same-order coordinate verification within {mapping['coordinateToleranceAngstrom']} angstrom. The available README does not define the reference file's role; it is used only as an atom-frame/species cross-check. The source archive remains unchanged; raw source-member SHA-256 is recorded in the report, while the displayed CUBE is stride-sampled and that label is normalized.")
    return {
        "id": spec["dataset_id"],
        "providerId": "materials-cloud-electron-density",
        "name": spec["name"],
        "formula": spec["formula"],
        "kind": "crystal",
        "method": "Quantum ESPRESSO DFT charge-density output (record documentation)",
        "source": source,
        "license": MATERIALS_LICENSE_LABEL,
        "geometry": item["geometry"],
        "provenance": {
            "kind": "retrieved-data",
            "description": description,
            "sourceUrl": MATERIALS_RECORD_PAGE,
            "changes": changes,
            "sourceMember": source_metadata["member_name"],
            "sourceMemberCRC32": source_metadata["member_crc32_actual"],
            "sourceMemberSHA256": source_metadata["member_raw_sha256"],
            "sourceCompressionMethod": source_metadata["method"],
            "densityConvention": "The scalar units are represented as electron/bohr^3 using the Quantum ESPRESSO pp atomic-unit density convention; this is an explicit unit assumption because the CUBE header and README do not state value units. Valence-only versus all-electron convention is unresolved.",
            "recordReadmeEvidence": record_info["readmeEvidence"],
            "cubeHeaderQESignatureDetected": item["cube_header_evidence"]["qe_signature_detected"],
            "cubeHeaderUnitsDeclared": item["cube_header_evidence"]["units_declared"],
            "cubeSpeciesMapping": mapping,
            "referenceGeometryComparison": source_metadata.get("reference_geometry_comparison"),
            "quantityReference": QE_PP_DOCS,
            "originalGridSize": meta["grid"]["sourceSize"],
            "sampleGridSize": meta["grid"]["size"],
            "axisStride": meta["grid"]["axisStride"],
            "sourceSpatialUnits": meta["grid"]["sourceSpatialUnits"],
            "normalizedSpatialUnits": "bohr",
            "sourceValuesChanged": False,
        },
        "references": [
            MATERIALS_RECORD_PAGE,
            f"https://doi.org/{MATERIALS_DOI}",
            f"https://doi.org/{record_info['article_doi']}",
            QE_PP_DOCS,
            record_info["rights_url"],
        ],
        "fields": [{
            "id": spec["id"],
            "label": spec["label"],
            "quantity": "electron-density",
            "file": spec["file"],
            "compression": "gzip",
            "bytes": meta["bytes"],
            "sha256": meta["sha256"],
            "textBytes": meta["textBytes"],
            "textSHA256": meta["textSHA256"],
            "units": "electron/bohr^3",
            "unitsBasis": "Assumed QE atomic-unit density convention; not declared in source CUBE header or README.",
            "defaultIsovalue": meta["defaultIsovalue"],
            "grid": meta["grid"],
            "minimum": meta["minimum"],
            "maximum": meta["maximum"],
            "sourceMember": source_metadata["member_name"],
            "sourceMemberSHA256": source_metadata["member_raw_sha256"],
            "geometryFrameSHA256": item["geometry"]["frameSHA256"],
        }],
    }


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def main() -> int:
    environment = authorized_environment()
    report: dict[str, Any] = {
        "schema_version": 1,
        "workflow": "electronic-data-acquisition",
        "created_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "environment": environment,
        "authorization": {"passed": bool(environment["passed"])},
        "noSolvers": True,
        "sourceRepository": str(environment["repository"] or ""),
        "sourceRef": str(environment["ref"] or ""),
        "sourceCommit": str(environment["sha"] or ""),
        "workflowRunId": str(environment["run_id"] or ""),
        "workflowRunAttempt": str(environment["run_attempt"] or ""),
        "toolchain": {"acquisition": "Python standard library", "noSolvers": True},
        "budgets": {
            "overallDownloadBytesMax": MAX_ARCHIVE_BYTES,
            "perRangeBytesMax": MAX_RANGE_CHUNK_BYTES,
            "memberCompressedBytesMax": MAX_MEMBER_COMPRESSED_BYTES,
            "memberRawBytesMax": MAX_MEMBER_RAW_BYTES,
            "renderVoxelMax": MAX_RENDER_VOXELS,
        },
        "status": "refused_before_network" if not environment["passed"] else "running",
        "state": "failed",
        "sourceBinding": {
            "repository": environment["repository"],
            "ref": environment["ref"],
            "sha": environment["sha"],
            "runId": environment["run_id"],
            "runAttempt": environment["run_attempt"],
        },
    }
    report_path = REPO_ROOT / "electronic-evidence" / "report.json"
    if not environment["passed"]:
        print("Refused before network: hosted authorization guard failed.", file=sys.stderr)
        return 2

    budget = TransferBudget()
    try:
        probe = load_probe_module()
        legacy_files, legacy_datasets, legacy_summary = load_archived_fields(probe, budget)
        report["archived_fields"] = legacy_summary

        metadata_response, record_info = load_record_metadata(probe, budget)
        readme_response, readme_checks = read_record_readme(probe, budget)
        record_info["readmeEvidence"] = readme_checks
        report["materials_cloud_record"] = {
            "response": {k: v for k, v in metadata_response.items() if k != "body"},
            "id": record_info["record_id"],
            "title": record_info["record_title"],
            "doi": record_info["doi"],
            "license": record_info["license"],
            "creators": record_info["creators"],
            "zip_bytes": record_info["zip_bytes"],
        }
        report["materials_cloud_readme"] = {
            "url": {"origin": "https://archive.materialscloud.org",
                    "path": "/records/8sbz4-6ng07/preview/README.md"},
            "response": readme_response,
            "checks": readme_checks,
        }
        mc_fields, archive_report = read_named_cubes(probe, budget, record_info)
        report["materials_cloud_archive"] = archive_report
        report["materials_cloud_archive"]["archiveIntegrity"] = (
            "Full archive MD5 is not verified: only the central directory and selected member byte ranges were retrieved. "
            "Selected member CRC32 values and raw SHA-256 values were verified."
        )

        all_datasets = legacy_datasets + [new_dataset(item, record_info) for item in mc_fields.values()]
        all_fields = [field for dataset in all_datasets for field in dataset["fields"]]
        notices_lines = [
            "CrystalDeveloper DataViewer electronic field data notices",
            "",
            "Archived reference fields",
            "The original 30 field files are preserved byte-for-byte at their original relative paths.",
            "The pinned archived-orbitals.json lock records the source manifest, file SHA-256 values, methods, and original references.",
            "Those fields are historical outputs; this acquisition workflow did not run their solvers.",
            "Repository license: MIT; retain any source geometry attribution and terms recorded with each dataset.",
            "",
            "Materials Cloud Archive data",
            f"Source record: {MATERIALS_RECORD_PAGE}",
            f"DOI: https://doi.org/{MATERIALS_DOI}",
            "Creators: " + "; ".join(record_info["creators"]),
            f"License: {MATERIALS_LICENSE_LABEL} ({record_info['rights_url']})",
            "Changes: only the two documented neutral charge-density CUBE members were selected by HTTP byte ranges; their numeric values were stride-sampled without interpolation. Where a CUBE used atomic number 0, the displayed label was mapped only after atom-count equality and same-order coordinate matching against the same-folder reference_charge_density.cube within the reported tolerance. The available README does not define the reference file's role; it is used only as an atom-frame/species cross-check. The source archive remains unchanged and raw member SHA-256 values are recorded in the acquisition report; displayed CUBEs are stride-sampled and verified Z=0 labels are normalized.",
            "Quantity convention: the record README identifies Quantum ESPRESSO charge-density CUBEs, but neither it nor the CUBE header establishes valence-only versus all-electron content. The DataViewer labels these as electron density without choosing between those conventions.",
            "Units: electron/bohr^3 is an explicit assumption based on the Quantum ESPRESSO pp atomic-unit density convention; the deposited CUBE and README do not state value units.",
            f"Quantum ESPRESSO quantity documentation: {QE_PP_DOCS}",
            "No endorsement by the data authors is implied.",
            "",
        ]
        notices = "\n".join(notices_lines).encode("utf-8")
        manifest = {
            "schema": 1,
            "binding": {
                "repository": environment["repository"],
                "ref": environment["ref"],
                "sha": environment["sha"],
                "runId": environment["run_id"],
                "runAttempt": int(environment["run_attempt"]),
            },
            "sourceRepository": str(environment["repository"]),
            "sourceRef": str(environment["ref"]),
            "sourceCommit": str(environment["sha"]),
            "workflowRunId": str(environment["run_id"]),
            "workflowRunAttempt": str(environment["run_attempt"]),
            "toolchain": {"acquisition": "Python standard library", "noSolvers": True},
            "notices": "NOTICES.txt",
            "datasets": all_datasets,
        }
        manifest_bytes = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        if len(manifest_bytes) > MAX_OUTPUT_MANIFEST_BYTES:
            raise AcquisitionError("library manifest exceeds its 1 MB bound")
        manifest_hash = sha256(manifest_bytes)

        # Only now publish output files: a failed source check leaves no partial
        # library that might be mistaken for complete acquisition evidence.
        for relative, payload in legacy_files.items():
            write_atomic(REPO_ROOT / "dataviewer" / "orbitals" / relative, payload)
        for item in mc_fields.values():
            write_atomic(REPO_ROOT / "dataviewer" / "orbitals" / item["spec"]["file"],
                         item["normalized_gzip"])
        write_atomic(REPO_ROOT / "dataviewer" / "orbitals" / "library.json", manifest_bytes)
        write_atomic(REPO_ROOT / "dataviewer" / "orbitals" / "NOTICES.txt", notices)

        report["sourceBinding"] = manifest["binding"]
        report["sourceRepository"] = manifest["sourceRepository"]
        report["sourceRef"] = manifest["sourceRef"]
        report["sourceCommit"] = manifest["sourceCommit"]
        report["workflowRunId"] = manifest["workflowRunId"]
        report["workflowRunAttempt"] = manifest["workflowRunAttempt"]
        report["manifestSHA256"] = manifest_hash
        report["manifestBytes"] = len(manifest_bytes)
        report["datasetCount"] = len(all_datasets)
        report["fieldCount"] = len(all_fields)
        report["payloadFilesWritten"] = len(legacy_files) + len(mc_fields)
        report["noticesSHA256"] = sha256(notices)
        report["transfer"] = {"downloadedBytes": budget.bytes, "requestCount": budget.requests,
                               "maximumBytes": MAX_ARCHIVE_BYTES}
        report["status"] = "completed"
        report["state"] = "passed" if len(all_datasets) == 9 and len(all_fields) == 32 else "failed"
        if report["state"] != "passed":
            raise AcquisitionError("library did not contain all nine datasets and 32 fields")
    except Exception as exc:
        report["status"] = "failed"
        report["state"] = "failed"
        report["error_type"] = type(exc).__name__
        report["error"] = str(exc)[:500]
        if hasattr(exc, 'source_header'):
            report['unsupportedSourceHeader'] = exc.source_header
            if isinstance(exc.source_header, dict) and isinstance(exc.source_header.get('sourceGeometryDiagnostic'), dict):
                report['sourceGeometryDiagnostic'] = exc.source_header['sourceGeometryDiagnostic']
        report["transfer"] = {"downloadedBytes": budget.bytes, "requestCount": budget.requests,
                               "maximumBytes": MAX_ARCHIVE_BYTES}
        write_atomic(report_path, (json.dumps(report, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
        print(f"Acquisition failed: {type(exc).__name__}: {str(exc)[:200]}", file=sys.stderr)
        return 1

    write_atomic(report_path, (json.dumps(report, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
    print(f"Acquired {report['datasetCount']} datasets and {report['fieldCount']} fields; no solver was run.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
