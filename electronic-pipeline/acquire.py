#!/usr/bin/env python3
"""Acquire locked archived fields and pinned public electronic field sources.

The workflow is intentionally hosted-only. This standard-library script uses
bounded requests for explicitly identified inert data, never imports downloaded
content as code, and never invokes a solver.
"""

from __future__ import annotations

import gzip
import hashlib
import html
import io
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
MATERIALS_LICENSE_ID = "cc-by-4.0"
MATERIALS_LICENSE_LABEL = "CC BY 4.0"
QE_PP_DOCS = "https://www.quantum-espresso.org/Doc/INPUT_PP.html"
ORIGIN = "https://wowo515151.github.io"
EXPECTED_REPOSITORY = "wowo515151/crystal-developer"
EXPECTED_REF = "refs/heads/main"

MAX_METADATA_BYTES = 1 * 1024 * 1024
MAX_README_BYTES = 64 * 1024
MAX_ARCHIVE_BYTES = 512 * 1024 * 1024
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
IOCHEM_ITEM_ID = "000010270"
IOCHEM_HANDLE = "7732"
IOCHEM_ITEM_URL = f"https://iochem-bd.bsc.es/browse/handle/100/{IOCHEM_HANDLE}"
IOCHEM_COLLECTION_URL = "https://iochem-bd.bsc.es/browse/handle/100/35"
IOCHEM_DOI = "10.19061/iochem-bd-6-3"
IOCHEM_LICENSE = "CC BY 4.0"
IOCHEM_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
IOCHEM_TERMS_URL = "https://www.iochem-bd.org/tos.html"
IOCHEM_CUBE_URL = "https://iochem-bd.bsc.es/browse/bitstreams/870788fa-6055-4ecc-b24d-bee1b36e7b0e/download"
IOCHEM_CUBE_LEGACY_ITEM_ROUTE = f"https://iochem-bd.bsc.es/browse/bitstream/100/{IOCHEM_HANDLE}/3/{IOCHEM_ITEM_ID}-Density.cube.gz"
IOCHEM_OUTPUT_SOURCE_URL = "https://iochem-bd.bsc.es/browse/bitstreams/fba39b63-b000-4fca-b141-6dbb4bc6ce6a/download"
IOCHEM_OUTPUT_LEGACY_ITEM_ROUTE = f"https://iochem-bd.bsc.es/browse/bitstream/100/{IOCHEM_HANDLE}/5/{IOCHEM_ITEM_ID}.out.gz"
IOCHEM_OUTPUT_FIXTURE = REPO_ROOT / "electronic-pipeline" / "fixtures" / "iochem-bd" / f"{IOCHEM_ITEM_ID}.out.gz"
IOCHEM_CUBE_BYTES = 10_314_028
IOCHEM_OUTPUT_BYTES = 717_603
IOCHEM_CUBE_SHA256 = "6cf8945bef86207426c9b03081d9432c0b26d50707636907a8386a86746d9386"
IOCHEM_OUTPUT_SHA256 = "78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf"
MAX_IOCHEM_OUTPUT_RAW_BYTES = 8 * 1024 * 1024
MAX_IOCHEM_PAYLOAD_RAW_BYTES = 8 * 1024 * 1024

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
}

EXCLUDED_DATASETS = [{
    "candidateId": "materials-cloud-alumina-neutral",
    "formula": "Al2O3",
    "sourceRecordId": MATERIALS_RECORD_ID,
    "sourceLicense": MATERIALS_LICENSE_LABEL,
    "sourceEvidenceRunId": "46976964831",
    "sourceMember": "PublicationData - Kopie/simulation_data/DFT_charge_density/Al2O3_tot0_no_core/charge_density.cube",
    "sourceCRC32": "edc518b1",
    "sourceRawSHA256": "fed66f606e6a39f32a90c21d350683699a41734eb24d11111dd0171a1cad0911",
    "atomCount": 160,
    "atomicNumberZeroCount": 1,
    "sameFolderReferenceMember": "PublicationData - Kopie/simulation_data/DFT_charge_density/Al2O3_tot0_no_core/reference_charge_density.cube",
    "referenceCRC32": "ebd0ff0a",
    "referenceRawSHA256": "581d2372646cf5b726a81ad002e72c018307751b7e796dc48cce30c3265b9887",
    "referenceAtomCount": 160,
    "referenceAtomicNumberZeroCount": 1,
    "mappingStatus": "unresolved",
    "reason": "Excluded from the graphable library: target and same-folder reference CUBEs both retain atomic number 0 at atom index 1. No independent exact-match species mapping was found; the separately documented sapphire_relaxed.xyz has a different atom count. The candidate is omitted rather than mapped.",
}]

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


def load_nio_acquisition_module() -> Any:
    module_path = REPO_ROOT / "electronic-pipeline" / "nio_acquisition.py"
    spec = importlib.util.spec_from_file_location("crystaldeveloper_nio_acquisition", module_path)
    if spec is None or spec.loader is None:
        raise AcquisitionError("locked NiO acquisition module is unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_source_expansion_probe_module() -> Any:
    module_path = REPO_ROOT / "scripts" / "probe-source-expansion.py"
    spec = importlib.util.spec_from_file_location("crystaldeveloper_source_expansion_probe", module_path)
    if spec is None or spec.loader is None:
        raise AcquisitionError("bounded primary-source request helper is unavailable")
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


def default_density_isovalue(minimum: float, maximum: float) -> float:
    """Choose a finite positive threshold inside a varying density range."""
    if not math.isfinite(minimum) or not math.isfinite(maximum) or maximum < minimum or maximum <= 0:
        raise AcquisitionError("density range cannot provide a positive isovalue")
    if maximum == minimum:
        return maximum
    if minimum >= 0:
        return minimum + 0.2 * (maximum - minimum)
    return maximum * 0.2


def make_cube_and_geometry(raw: bytes, spec: dict[str, Any],
                           parsed: dict[str, Any] | None = None) -> dict[str, Any]:
    parsed = parsed or parse_cube_header(raw)
    if any(atom["atomic_number"] == 0 for atom in parsed["atoms_bohr"]):
        raise AcquisitionError("CUBE contains an unresolved atomic number 0; element labels are not inferred")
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
            "defaultIsovalue": default_density_isovalue(min(sampled), max(sampled)),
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
    if len(selected) != 1:
        raise AcquisitionError("only the single pinned neutral aluminum CUBE is admitted")
    source_records = []
    acquired: dict[str, dict[str, Any]] = {}
    for documented_path, entry in selected.items():
        spec = DOCUMENTED_NEUTRAL_MEMBERS[documented_path]
        expected = spec["zip"]
        if any(entry.get(key) != value for key, value in expected.items()):
            raise AcquisitionError(f"pinned neutral CUBE metadata changed: {entry['name']}")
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
        result = make_cube_and_geometry(raw, spec, parsed=parsed)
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
            "elementHistogram": {ELEMENT_SYMBOLS[z]: amount for z, amount in sorted(
                Counter(atom["atomic_number"] for atom in parsed["atoms_bohr"]).items())},
            "fieldMinimum": parsed["source_minimum"],
            "fieldMaximum": parsed["source_maximum"],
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
        "downloaded_member_bytes": sum(item["compressed_bytes"] for item in source_records),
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


def _safe_gzip_payload(compressed: bytes, maximum_raw_bytes: int, label: str) -> bytes:
    if not compressed or len(compressed) > MAX_MEMBER_COMPRESSED_BYTES:
        raise AcquisitionError(f"{label} compressed file is empty or exceeds its bound")
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(compressed), mode="rb") as source:
            raw = source.read(maximum_raw_bytes + 1)
            if len(raw) > maximum_raw_bytes or source.read(1):
                raise AcquisitionError(f"{label} decompressed file exceeds its bound")
    except (OSError, EOFError, zlib.error) as exc:
        raise AcquisitionError(f"{label} gzip stream is invalid") from exc
    return raw


def _hill_formula(atoms: list[Any]) -> tuple[str, dict[int, int]]:
    counts = Counter(atom if isinstance(atom, int) else atom.atomic_number for atom in atoms)
    if not counts or any(z < 1 or z > 118 for z in counts):
        raise AcquisitionError("ioChem-BD geometry has unsupported elements")
    order = []
    for z in (6, 1):
        if z in counts:
            order.append(z)
    order.extend(sorted((z for z in counts if z not in {6, 1}), key=lambda z: ELEMENT_SYMBOLS[z]))
    formula = "".join(ELEMENT_SYMBOLS[z] + (str(counts[z]) if counts[z] != 1 else "") for z in order)
    return formula, dict(counts)


def _xyz_from_atoms(atoms: list[dict[str, Any]], comment: str) -> str:
    rows = [str(len(atoms)), comment[:400]]
    for atom in atoms:
        z = int(atom["atomic_number"])
        if z < 1 or z > 118:
            raise AcquisitionError("ioChem-BD geometry contains an unresolved element")
        xyz = atom["position_angstrom"]
        if len(xyz) != 3 or any(not math.isfinite(value) for value in xyz):
            raise AcquisitionError("ioChem-BD geometry contains a non-finite coordinate")
        rows.append(f"{ELEMENT_SYMBOLS[z]} " + " ".join(f"{value:.12f}" for value in xyz))
    return "\n".join(rows) + "\n"


def _iochem_molecular_dataset(calculation: Any, output_sha256: str, payload_gzip: bytes,
                              payload_raw: bytes, source_route: str | None) -> dict[str, Any]:
    atoms = [{"atomic_number": atom.atomic_number, "position_angstrom": list(atom.position_angstrom)}
             for atom in calculation.atoms]
    formula, formula_counts = _hill_formula(calculation.atoms)
    geometry = _xyz_from_atoms(atoms, f"ioChem-BD item {IOCHEM_ITEM_ID}; selected source Input orientation in angstroms")
    geometry_hash = sha256(geometry.encode("utf-8"))
    frame_hash = canonical_json_sha({"itemId": IOCHEM_ITEM_ID, "outputSHA256": output_sha256,
                                     "sourceGeometry": calculation.source_geometry_label,
                                     "atoms": atoms})
    dataset_id = f"iochem-pubchem-{IOCHEM_ITEM_ID}-stored-mos"
    payload_file = f"data/iochem-pubchem/{IOCHEM_ITEM_ID}/stored-gaussian-sp-mos.json.gz"
    fields = []
    for orbital in calculation.orbitals:
        fields.append({
            "id": f"source-mo-{orbital.source_index}",
            "label": f"Source molecular orbital {orbital.source_index}",
            "quantity": "orbital",
            "orbitalIndex": orbital.source_index,
            "occupancyMarker": orbital.occupancy_marker,
            "sourceEigenvalue": orbital.eigenvalue_source_units,
            "sourceEnergyUnits": "source units not declared beside this coefficient table",
            "units": "bohr^-3/2",
            "unitsBasis": "Derived by evaluating the stored source coefficients in normalized Cartesian Gaussian S/P basis functions; coefficients are printed to five decimal places.",
            "probabilityAllowed": False,
            "file": payload_file,
            "compression": "gzip",
            "bytes": len(payload_gzip),
            "sha256": sha256(payload_gzip),
            "textBytes": len(payload_raw),
            "textSHA256": sha256(payload_raw),
            "evaluator": {
                "type": "stored-gaussian-sp-mo",
                "sourceItemId": IOCHEM_ITEM_ID,
                "sourceOutputSHA256": output_sha256,
                "sourceIndex": orbital.source_index,
                "gridPolicy": {"spacingBohr": 0.65, "marginBohr": 4.5,
                               "maxDimension": 48, "maxVoxels": 110_592},
            },
            "geometryFrameSHA256": frame_hash,
        })
    return {
        "id": dataset_id,
        "providerId": "iochem-bd-pubchemdft",
        "name": f"PubChemDFT item {IOCHEM_ITEM_ID} · stored molecular orbitals",
        "formula": formula,
        "formulaCounts": {ELEMENT_SYMBOLS[z]: amount for z, amount in formula_counts.items()},
        "kind": "molecule",
        "method": source_route or "Gaussian source route not found; calculation method not independently identified",
        "source": {"provider": "ioChem-BD PubChemDFT", "id": IOCHEM_ITEM_ID,
                   "url": IOCHEM_ITEM_URL, "collectionUrl": IOCHEM_COLLECTION_URL,
                   "doi": IOCHEM_DOI, "license": IOCHEM_LICENSE,
                   "licenseScope": "Public collection/terms attribution; an item-level license field was not exposed on the sampled item page."},
        "license": IOCHEM_LICENSE,
        "geometry": {"format": "xyz", "data": geometry, "units": "angstrom", "sha256": geometry_hash,
                     "frameSHA256": frame_hash},
        "provenance": {
            "kind": "retrieved-stored-wavefunction-coefficients",
            "description": "This record contains stored Gaussian molecular-orbital coefficient tables. The selected source geometry is the Input orientation immediately preceding the selected coefficient table; later frequency geometry is not substituted.",
            "sourceUrl": IOCHEM_ITEM_URL,
            "sourceOutputSHA256": output_sha256,
            "sourceOutputBytes": IOCHEM_OUTPUT_BYTES,
            "sourceGeometryFrameSHA256": frame_hash,
            "sourceGeometryLabel": calculation.source_geometry_label,
            "basisLabel": calculation.source_basis_label,
            "basisConvention": "Gaussian overlap-normalized Cartesian S/P shells; unreviewed D/F/SP shells are rejected.",
            "sourceAOCount": len(calculation.ao_labels),
            "sourceShellCount": len(calculation.shells),
            "sourceOrbitalCount": len(calculation.orbitals),
            "sourceOccupancyMarkers": {"O": sum(mo.occupancy_marker == "O" for mo in calculation.orbitals),
                                       "V": sum(mo.occupancy_marker == "V" for mo in calculation.orbitals)},
            "sourceSpinLabels": "not supplied in the selected restricted coefficient table; no spin labels inferred",
            "sourceEigenvalueUnits": "not declared beside the coefficient table; values retained without conversion",
            "sourceCoefficientPrecision": calculation.source_coefficient_precision,
            "noSolver": True,
            "changes": "The hash-pinned staged source output was parsed as stored data and its stored coefficients were evaluated on a bounded regular grid when a user selects an MO. No SCF, optimization, or wavefunction generation is run.",
            "sourceOutputUrl": IOCHEM_OUTPUT_SOURCE_URL,
            "sourceOutputLegacyItemRoute": IOCHEM_OUTPUT_LEGACY_ITEM_ROUTE,
            "sourceOutputFixture": str(IOCHEM_OUTPUT_FIXTURE.relative_to(REPO_ROOT)).replace("\\", "/"),
        },
        "references": [IOCHEM_ITEM_URL, IOCHEM_COLLECTION_URL, f"https://doi.org/{IOCHEM_DOI}",
                       "https://docs.iochem-bd.org/v4/api/browse.html", IOCHEM_TERMS_URL,
                       IOCHEM_LICENSE_URL],
        "fields": fields,
    }


def _iochem_density_dataset(parsed: dict[str, Any], cube_raw_sha256: str) -> tuple[dict[str, Any], bytes, str]:
    atoms_bohr = parsed["atoms_bohr"]
    atoms = [{"atomic_number": atom["atomic_number"],
              "position_angstrom": [value * BOHR_ANGSTROM for value in atom["position_bohr"]]}
             for atom in atoms_bohr]
    formula, formula_counts = _hill_formula([int(atom["atomic_number"]) for atom in atoms_bohr])
    stride = parsed["sample_stride"]
    axes = [[component * stride for component in row] for row in parsed["axes_bohr"]]
    source_frame = {"itemId": IOCHEM_ITEM_ID, "cubeSHA256": cube_raw_sha256,
                    "dimensions": parsed["dimensions"], "originBohr": parsed["origin_bohr"],
                    "axesBohr": parsed["axes_bohr"], "atoms": atoms_bohr}
    frame_hash = canonical_json_sha(source_frame)
    geometry = _xyz_from_atoms(atoms, f"ioChem-BD item {IOCHEM_ITEM_ID}; atom frame from the density CUBE header")
    geometry_hash = sha256(geometry.encode("utf-8"))
    grid_box = [[component * parsed["dimensions"][axis] * BOHR_ANGSTROM for component in parsed["axes_bohr"][axis]] for axis in range(3)]
    comments = parsed["comments"]
    sample_note = f"Source CUBE values sampled every {stride} grid point(s) per axis; no interpolation or value scaling."
    cube_lines = [f"ioChem-BD PubChemDFT item {IOCHEM_ITEM_ID}; sampled source density CUBE",
                  f"{comments[1]} Scalar units not declared in header; {sample_note}",
                  f"{len(atoms_bohr)} " + " ".join(f"{value:.14g}" for value in parsed["origin_bohr"])]
    sample_dimensions = parsed["sample_dimensions"]
    for count, axis in zip(sample_dimensions, axes):
        cube_lines.append(f"{count} " + " ".join(f"{value:.14g}" for value in axis))
    for atom in atoms_bohr:
        cube_lines.append(f"{atom['atomic_number']} {atom['charge']:.14g} " + " ".join(f"{value:.14g}" for value in atom["position_bohr"]))
    tokens = parsed["sampled_tokens"]
    cube_lines.extend(" ".join(tokens[index:index + 6]) for index in range(0, len(tokens), 6))
    normalized = ("\n".join(cube_lines) + "\n").encode("ascii")
    packed = gzip.compress(normalized, compresslevel=9, mtime=0)
    if len(packed) > MAX_MEMBER_COMPRESSED_BYTES or len(normalized) > MAX_MEMBER_RAW_BYTES:
        raise AcquisitionError("Normalized ioChem-BD density volume exceeds publication bounds")
    file = f"data/iochem-pubchem/{IOCHEM_ITEM_ID}/source-total-density.cube.gz"
    dataset_id = f"iochem-pubchem-{IOCHEM_ITEM_ID}-density"
    field = {
        "id": "source-total-density", "label": "Deposited total SCF electron-density CUBE",
        "quantity": "electron-density", "file": file, "compression": "gzip",
        "bytes": len(packed), "sha256": sha256(packed), "textBytes": len(normalized),
        "textSHA256": sha256(normalized), "units": "source units (not supplied)",
        "unitsUnknown": True, "probabilityAllowed": False,
        "unitsBasis": "CUBE comment identifies total SCF density, but the source header does not declare scalar units; values are retained without scaling.",
        "defaultIsovalue": default_density_isovalue(min(parsed["sampled_values"]), max(parsed["sampled_values"])),
        "grid": {"size": sample_dimensions, "sourceSize": parsed["dimensions"],
                 "axisStride": [stride, stride, stride], "originBohr": parsed["origin_bohr"],
                 "axesBohr": axes, "sourceSpatialUnits": parsed["source_units"],
                 "normalizedSpatialUnits": "bohr", "coordinateFrameSHA256": frame_hash},
        "minimum": min(parsed["sampled_values"]), "maximum": max(parsed["sampled_values"]),
        "sourceMinimum": parsed["source_minimum"], "sourceMaximum": parsed["source_maximum"],
        "sourceMember": f"{IOCHEM_ITEM_ID}-Density.cube.gz", "sourceMemberSHA256": cube_raw_sha256,
        "geometryFrameSHA256": frame_hash,
    }
    dataset = {
        "id": dataset_id, "providerId": "iochem-bd-pubchemdft",
        "name": f"PubChemDFT item {IOCHEM_ITEM_ID} · deposited density grid",
        "formula": formula, "formulaCounts": {ELEMENT_SYMBOLS[z]: amount for z, amount in formula_counts.items()},
        "kind": "molecule", "method": "Source-deposited Gaussian total SCF density; no solver run",
        "source": {"provider": "ioChem-BD PubChemDFT", "id": IOCHEM_ITEM_ID,
                   "url": IOCHEM_ITEM_URL, "collectionUrl": IOCHEM_COLLECTION_URL,
                   "doi": IOCHEM_DOI, "license": IOCHEM_LICENSE,
                   "licenseScope": "Public collection/terms attribution; an item-level license field was not exposed on the sampled item page."},
        "license": IOCHEM_LICENSE,
        "geometry": {"format": "xyz", "data": geometry, "units": "angstrom", "sha256": geometry_hash,
                     "frameSHA256": frame_hash, "gridBoxVectorsAngstrom": grid_box},
        "provenance": {"kind": "retrieved-source-density-grid",
                       "description": "Deposited Gaussian CUBE comment identifies electron density from total SCF density. This density grid uses its own atom frame from the source CUBE header; it is not paired with the separate Gaussian Input orientation used by the stored-MO dataset.",
                       "sourceUrl": IOCHEM_ITEM_URL, "sourceBitstreamUrl": IOCHEM_CUBE_URL,
                       "legacyItemRoute": IOCHEM_CUBE_LEGACY_ITEM_ROUTE,
                       "sourceMember": f"{IOCHEM_ITEM_ID}-Density.cube.gz",
                       "sourceMemberSHA256": cube_raw_sha256, "sourceAtomCount": len(atoms_bohr),
                       "sourceGridSize": parsed["dimensions"], "sampleGridSize": sample_dimensions,
                       "axisStride": [stride, stride, stride], "sourceSpatialUnits": parsed["source_units"],
                       "sourceScalarUnits": "not supplied in CUBE header", "sourceFrameSHA256": frame_hash,
                       "sourceValuesChanged": False, "noSolver": True,
                       "changes": sample_note},
        "references": [IOCHEM_ITEM_URL, IOCHEM_COLLECTION_URL, IOCHEM_OUTPUT_SOURCE_URL,
                       IOCHEM_CUBE_URL, f"https://doi.org/{IOCHEM_DOI}",
                       "https://docs.iochem-bd.org/v4/api/browse.html", IOCHEM_TERMS_URL,
                       IOCHEM_LICENSE_URL],
        "fields": [field],
    }
    return dataset, packed, file


def parse_iochem_staged_gaussian_output() -> tuple[bytes, Any, str, bytes, bytes, dict[str, Any]]:
    """Verify and parse the retained Gaussian text as inert source data."""
    try:
        output_bytes = IOCHEM_OUTPUT_FIXTURE.read_bytes()
    except OSError as exc:
        raise AcquisitionError("The pinned ioChem-BD Gaussian source-data fixture is unavailable") from exc
    if len(output_bytes) != IOCHEM_OUTPUT_BYTES or sha256(output_bytes) != IOCHEM_OUTPUT_SHA256:
        raise AcquisitionError("The staged ioChem-BD Gaussian output fixture size or SHA-256 differs from its source proof")
    output_raw = _safe_gzip_payload(output_bytes, MAX_IOCHEM_OUTPUT_RAW_BYTES, "Gaussian output")
    if b"\x00" in output_raw:
        raise AcquisitionError("ioChem-BD Gaussian output contains a binary marker")
    try:
        output_text = output_raw.decode("ascii", errors="strict")
    except UnicodeDecodeError as exc:
        raise AcquisitionError("ioChem-BD Gaussian output is not plain ASCII text") from exc
    module_path = REPO_ROOT / "electronic-pipeline" / "gaussian_stored_orbitals.py"
    spec = importlib.util.spec_from_file_location("crystaldeveloper_stored_gaussian_orbitals", module_path)
    if spec is None or spec.loader is None:
        raise AcquisitionError("Stored Gaussian parser is unavailable")
    gaussian_module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = gaussian_module
    spec.loader.exec_module(gaussian_module)
    calculation = gaussian_module.parse_stored_calculation(output_text)
    payload = gaussian_module.calculation_payload(calculation, source_item_id=IOCHEM_ITEM_ID,
                                                  source_output_sha256=IOCHEM_OUTPUT_SHA256)
    payload_raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(payload_raw) > MAX_IOCHEM_PAYLOAD_RAW_BYTES:
        raise AcquisitionError("Parsed stored-Gaussian payload exceeds its 8 MiB output limit")
    payload_gzip = gzip.compress(payload_raw, compresslevel=9, mtime=0)
    payload_file = f"data/iochem-pubchem/{IOCHEM_ITEM_ID}/stored-gaussian-sp-mos.json.gz"
    molecular_dataset = _iochem_molecular_dataset(calculation, IOCHEM_OUTPUT_SHA256, payload_gzip,
                                                   payload_raw, calculation.source_route)
    return output_bytes, calculation, payload_file, payload_gzip, payload_raw, molecular_dataset


def acquire_iochem_sample(probe: Any, budget: TransferBudget) -> tuple[dict[str, bytes], list[dict[str, Any]], dict[str, Any]]:
    allowed_origins = ("https://iochem-bd.bsc.es",)
    requests = []
    output_bytes, calculation, payload_file, payload_gzip, payload_raw, molecular_dataset = parse_iochem_staged_gaussian_output()
    source_bytes: dict[str, bytes] = {"gaussian-output": output_bytes}
    cube_chunks: list[bytes] = []
    for start in range(0, IOCHEM_CUBE_BYTES, MAX_RANGE_CHUNK_BYTES):
        end = min(start + MAX_RANGE_CHUNK_BYTES, IOCHEM_CUBE_BYTES) - 1
        chunk_limit = end - start + 1
        metadata, chunk = probe.request(
            IOCHEM_CUBE_URL,
            method="GET",
            headers={
                "Accept": "application/octet-stream",
                "Range": f"bytes={start}-{end}",
            },
            body_limit=chunk_limit,
            allowed_origins=allowed_origins,
            expected_range=(start, end, IOCHEM_CUBE_BYTES),
            timeout_seconds=45,
        )
        budget.add(chunk, chunk_limit)
        metadata["stage"] = f"iochem-{IOCHEM_ITEM_ID}:density-cube"
        metadata["requestedRange"] = {"start": start, "end": end, "total": IOCHEM_CUBE_BYTES}
        metadata["read_bytes"] = len(chunk)
        if metadata.get("status") != 206 or metadata.get("url") != {
            "origin": "https://iochem-bd.bsc.es", "path": urlsplit(IOCHEM_CUBE_URL).path
        }:
            error = AcquisitionError(
                f"ioChem-BD density CUBE range {start}-{end} did not return the pinned same-origin 206 bitstream "
                f"(HTTP {metadata.get('status')})"
            )
            error.source_attempt = {key: value for key, value in metadata.items() if key != "body"}
            raise error
        if len(chunk) != chunk_limit or str(metadata.get("content_range") or "") != f"bytes {start}-{end}/{IOCHEM_CUBE_BYTES}":
            error = AcquisitionError(f"ioChem-BD density CUBE range {start}-{end} did not match its exact requested byte interval")
            error.source_attempt = {key: value for key, value in metadata.items() if key != "body"}
            raise error
        if str(metadata.get("content_length") or "") not in ("", str(chunk_limit)):
            error = AcquisitionError(f"ioChem-BD density CUBE range {start}-{end} Content-Length differs from the requested interval")
            error.source_attempt = {key: value for key, value in metadata.items() if key != "body"}
            raise error
        requests.append({key: value for key, value in metadata.items() if key != "body"})
        cube_chunks.append(chunk)
    cube_compressed = b"".join(cube_chunks)
    if len(cube_compressed) != IOCHEM_CUBE_BYTES or sha256(cube_compressed) != IOCHEM_CUBE_SHA256:
        raise AcquisitionError("ioChem-BD density CUBE assembled size or SHA-256 differs from the bounded source proof")
    source_bytes["density-cube"] = cube_compressed

    cube_raw = _safe_gzip_payload(source_bytes["density-cube"], MAX_MEMBER_RAW_BYTES, "ioChem-BD density CUBE")
    parsed_cube = parse_cube_header(cube_raw)
    density_dataset, density_bytes, density_file = _iochem_density_dataset(parsed_cube, sha256(cube_raw))
    written = {payload_file: payload_gzip, density_file: density_bytes}
    summary = {
        "itemId": IOCHEM_ITEM_ID, "itemUrl": IOCHEM_ITEM_URL, "collectionUrl": IOCHEM_COLLECTION_URL,
        "collectionDoi": IOCHEM_DOI, "collectionLicense": IOCHEM_LICENSE,
        "licenseCaveat": "CC BY 4.0 is supported by the public collection/terms; the sampled item page did not expose a distinct per-item license field.",
        "sourceRequests": requests,
        "stagedSourceData": {
            "kind": "previously retained inert source data; not fetched in this run",
            "path": str(IOCHEM_OUTPUT_FIXTURE.relative_to(REPO_ROOT)).replace("\\", "/"),
            "sourceItemUrl": IOCHEM_ITEM_URL,
            "officialDownloadUrl": IOCHEM_OUTPUT_SOURCE_URL,
            "legacyItemRoute": IOCHEM_OUTPUT_LEGACY_ITEM_ROUTE,
            "compressedBytes": len(source_bytes["gaussian-output"]),
            "sha256": IOCHEM_OUTPUT_SHA256,
            "collectionLicenseBasis": IOCHEM_LICENSE,
            "itemLicenseCaveat": "The sampled item page did not expose a separate item-level license field.",
        },
        "sourceBytes": {"gaussianOutputCompressed": len(source_bytes["gaussian-output"]),
                                                     "gaussianOutputSHA256": IOCHEM_OUTPUT_SHA256,
                                                     "densityCubeCompressed": len(source_bytes["density-cube"]),
                                                     "densityCubeSHA256": sha256(cube_raw)},
        "parsed": {"atomCount": len(calculation.atoms), "formula": molecular_dataset["formula"],
                   "basisLabel": calculation.source_basis_label, "shellCount": len(calculation.shells),
                   "basisFunctionCount": len(calculation.ao_labels), "storedMOCount": len(calculation.orbitals),
                   "occupancyMarkerCounts": molecular_dataset["provenance"]["sourceOccupancyMarkers"],
                   "sourceGeometryFrameSHA256": molecular_dataset["geometry"]["frameSHA256"],
                   "cubeGeometryFrameSHA256": density_dataset["geometry"]["frameSHA256"],
                   "cubeDimensions": parsed_cube["dimensions"], "sampleDimensions": parsed_cube["sample_dimensions"],
                   "cubeSampleStride": parsed_cube["sample_stride"],
                   "cubeScalarUnits": "not supplied", "cubeSourceValueRange": [parsed_cube["source_minimum"], parsed_cube["source_maximum"]]},
        "generated": {"molecularCoefficientPayloadFile": payload_file, "molecularCoefficientPayloadBytes": len(payload_gzip),
                      "molecularCoefficientPayloadSHA256": sha256(payload_gzip), "densityFile": density_file,
                      "densityBytes": len(density_bytes), "densitySHA256": sha256(density_bytes)},
        "noSolver": True,
    }
    return written, [molecular_dataset, density_dataset], summary
    changes = (
        f"Retrieved only the documented neutral aluminum CUBE member {source_metadata['member_name']} from the record ZIP by verified HTTP byte ranges. "
        f"Converted spatial coordinates to Bohr and selected every {meta['grid']['axisStride'][0]}th source voxel on each axis; no interpolation or rescaling. Original atom labels and coordinates were retained."
    )
    description = ("The record README identifies this as a Quantum ESPRESSO charge-density CUBE for neutral aluminum. The field is labeled electron density; the CUBE header and README do not establish whether the deposited grid is valence-only or all-electron.")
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
            "originalAtomLabelsRetained": True,
            "sourceElementHistogram": source_metadata.get("elementHistogram"),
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
        "excludedDatasets": EXCLUDED_DATASETS,
        "budgets": {
            "overallDownloadBytesMax": MAX_ARCHIVE_BYTES,
            "perRangeBytesMax": MAX_RANGE_CHUNK_BYTES,
            "memberCompressedBytesMax": MAX_MEMBER_COMPRESSED_BYTES,
            "memberRawBytesMax": MAX_MEMBER_RAW_BYTES,
            "renderVoxelMax": MAX_RENDER_VOXELS,
            "nioArchivePrefixMax": 256 * 1024 * 1024,
            "nioSourceVoxelsMax": 10_000_000,
            "nioDisplayVoxelsMax": 300_000,
            "iochemCompressedBitstreamBytesMax": MAX_MEMBER_COMPRESSED_BYTES,
            "iochemGaussianOutputRawBytesMax": MAX_IOCHEM_OUTPUT_RAW_BYTES,
            "iochemParsedCoefficientPayloadRawBytesMax": MAX_IOCHEM_PAYLOAD_RAW_BYTES,
            "iochemDisplayGridVoxelsMax": 110_592,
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
        nio_module = load_nio_acquisition_module()
        nio_probe = load_source_expansion_probe_module()

        # Prove the new source bitstream before the unchanged, substantially
        # larger archive downloads. Gaussian text is staged, hash-pinned data;
        # only the density CUBE is fetched during this step.
        staged_output_bytes = IOCHEM_OUTPUT_FIXTURE.read_bytes()
        if len(staged_output_bytes) != IOCHEM_OUTPUT_BYTES or sha256(staged_output_bytes) != IOCHEM_OUTPUT_SHA256:
            raise AcquisitionError("The staged ioChem-BD Gaussian output fixture size or SHA-256 differs from its source proof")
        report["iochemStagedSourceData"] = {
            "path": str(IOCHEM_OUTPUT_FIXTURE.relative_to(REPO_ROOT)).replace("\\", "/"),
            "sourceItemUrl": IOCHEM_ITEM_URL,
            "officialDownloadUrl": IOCHEM_OUTPUT_SOURCE_URL,
            "legacyItemRoute": IOCHEM_OUTPUT_LEGACY_ITEM_ROUTE,
            "compressedBytes": len(staged_output_bytes),
            "sha256": IOCHEM_OUTPUT_SHA256,
            "fetchedThisRun": False,
            "licenseBasis": IOCHEM_LICENSE,
            "itemLicenseCaveat": "The sampled item page did not expose a separate item-level license field.",
        }
        iochem_files, iochem_datasets, iochem_summary = acquire_iochem_sample(nio_probe, budget)
        report["iochem_pubchemdft_sample"] = iochem_summary

        legacy_files, legacy_datasets, legacy_summary = load_archived_fields(probe, budget)
        report["archived_fields"] = legacy_summary

        nio_files, nio_dataset, nio_summary = nio_module.acquire_nio(nio_probe, budget)
        report["materials_cloud_nio"] = nio_summary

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

        all_datasets = (legacy_datasets + [new_dataset(item, record_info) for item in mc_fields.values()]
                        + [nio_dataset] + iochem_datasets)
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
            "Changes: the documented neutral aluminum charge-density CUBE was selected by HTTP byte ranges; its numeric values were stride-sampled without interpolation. Original atom labels and coordinates were retained. The Al2O3 neutral candidate is excluded because both its source CUBE and same-folder reference CUBE have atomic number 0 at atom index 1; no element is inferred from formula or an unresolved reference site.",
            "Materials Cloud NiO data: one CC BY 4.0 spin-down Wannier/projector CUBE was selected by exact public HTTP ranges, verified against its source-member SHA-256, and sampled at stride 4 on each axis without interpolation or value scaling. All 572 CUBE atom rows and oblique axes are retained. Scalar units are not supplied, so probability density and HOMO/energy/occupation interpretations are disabled.",
            "NiO source record: https://archive.materialscloud.org/records/8ag45-80d77; DOI: https://doi.org/10.24435/materialscloud:zb-sz; Wannier90 CUBE field documentation: https://wannier90.readthedocs.io/en/stable/user_guide/wannier90/files/",
            "NiO creators: " + "; ".join(nio_dataset["source"]["creators"]),
            "Quantity convention: the record README identifies Quantum ESPRESSO charge-density CUBEs, but neither it nor the CUBE header establishes valence-only versus all-electron content. The DataViewer labels these as electron density without choosing between those conventions.",
            "Units: electron/bohr^3 is an explicit assumption based on the Quantum ESPRESSO pp atomic-unit density convention; the deposited CUBE and README do not state value units.",
            f"Quantum ESPRESSO quantity documentation: {QE_PP_DOCS}",
            "ioChem-BD PubChemDFT sampled record",
            f"Source item: {IOCHEM_ITEM_URL}; collection: {IOCHEM_COLLECTION_URL}; DOI: https://doi.org/{IOCHEM_DOI}",
            f"Collection/terms license: {IOCHEM_LICENSE}; the sampled item page did not expose a separate item-level license field.",
            "One deposited Gaussian output, previously retained as an inert source-data fixture and verified by exact size and SHA-256, was parsed as text. The displayed signed MO fields are generated on demand by evaluating the stored S/P coefficients; no solver, SCF, or optimization is run. The source Input orientation is retained as the MO geometry. The separately deposited density CUBE keeps its own atom frame and scalar values; the two frames are not mixed.",
            "The source MO table provides O/V markers but no spin labels, and its eigenvalue units are not stated beside the table. These values remain source-labelled and are not converted or assigned inferred spin/HOMO labels. The density CUBE identifies total SCF density but does not state scalar units; density probability mode is disabled.",
            f"The original CUBE grid was sampled every {iochem_summary['parsed']['cubeSampleStride']} points per axis without interpolation or scalar rescaling; the sampled source scalar values are retained. The molecular coefficient payload stores all parsed S/P MO columns and source indices for lazy selection.",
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
            "excludedDatasets": EXCLUDED_DATASETS,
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
        for relative, payload in nio_files.items():
            write_atomic(REPO_ROOT / "dataviewer" / "orbitals" / relative, payload)
        for relative, payload in iochem_files.items():
            write_atomic(REPO_ROOT / "dataviewer" / "orbitals" / relative, payload)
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
        report["payloadFilesWritten"] = len(legacy_files) + len(mc_fields) + len(nio_files) + len(iochem_files)
        report["noticesSHA256"] = sha256(notices)
        report["transfer"] = {"downloadedBytes": budget.bytes, "requestCount": budget.requests,
                               "maximumBytes": MAX_ARCHIVE_BYTES}
        report["status"] = "completed"
        report["state"] = "passed" if len(all_datasets) == 11 and len(all_fields) == 231 else "failed"
        if report["state"] != "passed":
            raise AcquisitionError("library did not contain seven archived datasets, Al, NiO, and the ioChem-BD MO/density datasets (11 datasets, 231 fields)")
    except Exception as exc:
        report["status"] = "failed"
        report["state"] = "failed"
        report["error_type"] = type(exc).__name__
        report["error"] = str(exc)[:500]
        if isinstance(getattr(exc, "source_attempt", None), dict):
            report["sourceAttempts"] = [exc.source_attempt]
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
