#!/usr/bin/env python3
"""Bounded extraction of one stored electronic sample per CAFES molecule ID."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


RECORD_ID = "23068308"
SHARD_NAME = "dataset_part_01_of_05.h5"
SHARD_URL = "https://zenodo.org/api/records/23068308/files/dataset_part_01_of_05.h5/content"
SHARD_URL_SHA256 = "0079e9cf7e81b3956aaea30ca0d1b2e906990080170480167dfb6a3e50fc56c3"
EXPECTED_SIZE = 908_612_312
EXPECTED_MD5 = "648d59d04ab843b69ad57d911f7da3d0"
EXPECTED_SHA256 = "235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8"
MAX_TRANSFER_BYTES = 1_000_000_000
MAX_TRANSFER_SECONDS = 20 * 60
MAX_MOLECULES = 100
MAX_RECORD_JSON_BYTES = 6 * 1024 * 1024
MAX_TOTAL_JSON_BYTES = 600 * 1024 * 1024
MAX_COMPRESSED_ARTIFACT_BYTES = 100_000_000
MAX_RAW_METADATA_BYTES = 500_000
MAX_WORKER_OUTPUT_BYTES = 1_000_000
MAX_MANIFEST_JSON_BYTES = MAX_WORKER_OUTPUT_BYTES
MAX_SAMPLE_ARTIFACT_BYTES = MAX_COMPRESSED_ARTIFACT_BYTES - MAX_MANIFEST_JSON_BYTES - 1
MAX_ARRAY_VALUES = 50_000
SAMPLE_PATTERN = re.compile(r"^qm9_(\d{6}):frame-(\d{6})$")
OUTPUT_DIR = Path("cafes-molecular-catalogue-evidence")
OUTPUT_PATH = OUTPUT_DIR / "report.json"
RUN_OBSERVATIONS = {
    "provider_get_attempts": 0,
    "provider_http_status": None,
    "provider_bytes_read": 0,
    "provider_get_accept": "*/*",
    "provider_error_diagnostics": None,
}
SAMPLE_MANIFEST_ENTRIES = []
TOTAL_RAW_RECORD_BYTES = 0
TOTAL_COMPRESSED_RECORD_BYTES = 0
CURRENT_SAMPLE_ID = None

ELEMENTS = [
    "", "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne", "Na", "Mg",
    "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca", "Sc", "Ti", "V", "Cr", "Mn",
    "Fe", "Co", "Ni", "Cu", "Zn", "Ga", "Ge", "As", "Se", "Br", "Kr", "Rb",
    "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In",
    "Sn", "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd", "Pm",
    "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb", "Lu", "Hf", "Ta",
    "W", "Re", "Os", "Ir", "Pt", "Au", "Hg", "Tl", "Pb", "Bi", "Po", "At",
    "Rn", "Fr", "Ra", "Ac", "Th", "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk",
    "Cf", "Es", "Fm", "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt",
    "Ds", "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
]


class ProbeError(RuntimeError):
    pass


class SampleUnsupported(ProbeError):
    """A selected sample has a bounded, explicit data or shape limitation."""

    def __init__(self, message: str, code: str = "unsupported_sample"):
        super().__init__(message)
        self.code = code


def bounded_http_error_summary(error: urllib.error.HTTPError) -> dict:
    raw = error.read(2048)
    body = raw.decode("utf-8", errors="replace")
    body = re.sub(r"<[^>]{0,500}>", " ", body)
    body = re.sub(r"https?://[^\s\"'<>]+", "[URL omitted]", body)
    body = re.sub(r"(?i)(authorization|cookie|token|secret)\s*[:=]\s*[^\s,;]+", r"\1=[omitted]", body)
    body = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", body)
    body = " ".join(body.split())[:512]
    return {
        "status": int(error.code),
        "content_type": error.headers.get("Content-Type"),
        "vary": error.headers.get("Vary"),
        "body_bytes_read_capped": len(raw),
        "body_summary": body or None,
    }


def origin_tuple(value: str) -> tuple[str, str, int]:
    parsed = urllib.parse.urlsplit(value)
    if parsed.username or parsed.password or parsed.scheme != "https" or not parsed.hostname:
        raise ProbeError("Only credential-free HTTPS provider URLs are allowed")
    return parsed.scheme, parsed.hostname.lower(), parsed.port or 443


def validate_source_url() -> tuple[str, str, int]:
    if hashlib.sha256(SHARD_URL.encode("utf-8")).hexdigest() != SHARD_URL_SHA256:
        raise ProbeError("Pinned Zenodo file URL digest does not match")
    parsed = urllib.parse.urlsplit(SHARD_URL)
    if origin_tuple(SHARD_URL) != ("https", "zenodo.org", 443):
        raise ProbeError("Pinned file URL is not the official Zenodo HTTPS origin")
    expected_path = f"/api/records/{RECORD_ID}/files/{SHARD_NAME}/content"
    if parsed.path != expected_path or parsed.query or parsed.fragment:
        raise ProbeError("Pinned file URL differs from the reviewed exact file link")
    return "https", "zenodo.org", 443


class SameOriginRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, allowed_origin: tuple[str, str, int]):
        super().__init__()
        self.allowed_origin = allowed_origin
        self.redirect_count = 0

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        try:
            new_origin = origin_tuple(newurl)
        except ProbeError:
            try:
                fp.close()
            except Exception:
                pass
            raise
        if new_origin != self.allowed_origin:
            try:
                fp.close()
            except Exception:
                pass
            raise ProbeError("Cross-origin redirect blocked before follow/body")
        self.redirect_count += 1
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download_verified_shard(path: Path) -> dict:
    source_origin = validate_source_url()
    guard = SameOriginRedirectHandler(source_origin)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), guard)
    request = urllib.request.Request(
        SHARD_URL,
        headers={
            "User-Agent": "CrystalDeveloper-CAFES-MoleculeExtract/1.0 (read-only public dataset)",
            "Accept": "*/*",
        },
        method="GET",
    )
    started = time.monotonic()
    digest = hashlib.sha256()
    md5 = hashlib.md5()
    total = 0
    RUN_OBSERVATIONS["provider_get_attempts"] += 1
    try:
        response = opener.open(request, timeout=60)
    except urllib.error.HTTPError as exc:
        summary = bounded_http_error_summary(exc) if exc.code == 406 else {"status": int(exc.code)}
        RUN_OBSERVATIONS["provider_http_status"] = int(exc.code)
        RUN_OBSERVATIONS["provider_error_diagnostics"] = summary
        exc.close()
        raise ProbeError(
            f"Official file GET returned HTTP {exc.code}; diagnostics={json.dumps(summary, ensure_ascii=False)}; no retry"
        ) from exc
    except Exception as exc:
        raise ProbeError(f"Official file GET failed before transfer: {type(exc).__name__}") from exc

    with response:
        RUN_OBSERVATIONS["provider_http_status"] = int(response.status)
        if response.status != 200 or origin_tuple(response.geturl()) != source_origin:
            raise ProbeError("Expected HTTP 200 from the pinned Zenodo origin")
        try:
            declared = int(response.headers.get("Content-Length", ""))
        except ValueError as exc:
            raise ProbeError("Missing/invalid Content-Length") from exc
        if declared != EXPECTED_SIZE or declared > MAX_TRANSFER_BYTES:
            raise ProbeError("Content-Length differs from the reviewed size/cap")
        with path.open("xb") as sink:
            while True:
                if time.monotonic() - started > MAX_TRANSFER_SECONDS:
                    raise ProbeError("20-minute transfer budget exceeded")
                block = response.read(1024 * 1024)
                if not block:
                    break
                total += len(block)
                RUN_OBSERVATIONS["provider_bytes_read"] = total
                if total > EXPECTED_SIZE or total > MAX_TRANSFER_BYTES:
                    raise ProbeError("Transfer exceeded exact size/1 GB cap")
                sink.write(block)
                digest.update(block)
                md5.update(block)
        content_type = response.headers.get("Content-Type")
        vary = response.headers.get("Vary")
        redirects = guard.redirect_count
        final_url = response.geturl()

    actual_sha = digest.hexdigest()
    actual_md5 = md5.hexdigest()
    if total != EXPECTED_SIZE or actual_sha != EXPECTED_SHA256 or actual_md5 != EXPECTED_MD5:
        raise ProbeError("Downloaded shard size or checksum mismatch; discard, no retry")
    return {
        "url": SHARD_URL,
        "accept": "*/*",
        "status": 200,
        "content_type": content_type,
        "vary": vary,
        "bytes": total,
        "sha256": actual_sha,
        "md5": actual_md5,
        "same_origin_redirects": redirects,
        "final_url": final_url,
        "proxy": "disabled",
        "credentials": "none",
        "retries": 0,
        "elapsed_seconds": round(time.monotonic() - started, 3),
    }


def import_reader():
    os.environ["HDF5_PLUGIN_PATH"] = ""
    os.environ.pop("HDF5_PLUGIN_PRELOAD", None)
    os.environ["OPENBLAS_NUM_THREADS"] = "1"
    os.environ["OMP_NUM_THREADS"] = "1"
    os.environ["MKL_NUM_THREADS"] = "1"
    try:
        import h5py
        import numpy
    except Exception as exc:
        raise ProbeError("Exact pinned h5py/NumPy wheels are unavailable") from exc
    return h5py, numpy


def set_worker_limits() -> None:
    import resource

    memory_cap = 512 * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (memory_cap, memory_cap))
    cpu_cap = 12
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_cap, cpu_cap))


def metadata_worker(h5_path: Path, sample_id: str) -> int:
    set_worker_limits()
    h5py, numpy = import_reader()
    if not SAMPLE_PATTERN.fullmatch(sample_id):
        raise ProbeError("Unsafe metadata-worker sample ID")
    with h5py.File(h5_path, "r") as h5_file:
        link = h5_file.get(sample_id, getlink=True)
        if not isinstance(link, h5py.HardLink):
            raise ProbeError("Sample metadata path is not an internal HDF5 hard link")
        group = h5_file[sample_id]
        if not isinstance(group, h5py.Group) or "metadata" not in group:
            raise ProbeError("Sample metadata dataset missing")
        dataset = group["metadata"]
        if dataset.size != 1 or dataset.dtype.kind not in "SUO":
            raise ProbeError("Sample metadata is not one text value")
        dtype_info = h5py.check_string_dtype(dataset.dtype)
        if dtype_info is None:
            raise ProbeError("Sample metadata is not an HDF5 string datatype")
        raw_value = dataset.asstr()[()]
        if isinstance(raw_value, numpy.ndarray):
            if raw_value.size != 1:
                raise ProbeError("Sample metadata has unexpected shape")
            raw_value = raw_value.reshape(-1)[0]
        if not isinstance(raw_value, str):
            raise ProbeError("Sample metadata did not decode as UTF-8 text")
        encoded = raw_value.encode("utf-8")
        result = {
            "status": "basis-json-retained",
            "raw_bytes": len(encoded),
            "raw_sha256": hashlib.sha256(encoded).hexdigest(),
        }
        if len(encoded) <= MAX_RAW_METADATA_BYTES:
            try:
                json.loads(raw_value)
            except json.JSONDecodeError:
                result["status"] = "metadata-not-json"
            else:
                result["raw_basis_metadata_json"] = raw_value
        else:
            result["status"] = "metadata-exceeds-500kb-cap"
        output = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if len(output) > MAX_WORKER_OUTPUT_BYTES:
            result.pop("raw_basis_metadata_json", None)
            result["status"] = "metadata-exceeds-worker-output-cap"
            output = json.dumps(result, separators=(",", ":")).encode("utf-8")
        if len(output) > MAX_WORKER_OUTPUT_BYTES:
            raise ProbeError("Metadata worker output exceeded 1 MB cap")
        sys.stdout.buffer.write(output)
    return 0


def run_metadata_worker(h5_path: Path, sample_id: str) -> dict:
    script_path = Path(__file__).resolve()
    command = [
        sys.executable,
        "-I",
        "-B",
        str(script_path),
        "--metadata-worker",
        "--hdf5-path",
        str(h5_path.resolve()),
        "--sample-id",
        sample_id,
    ]
    safe_env = {
        "PATH": os.environ.get("PATH", ""),
        "PYTHONNOUSERSITE": "1",
        "HDF5_PLUGIN_PATH": "",
        "OPENBLAS_NUM_THREADS": "1",
        "OMP_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "1",
    }
    try:
        child = subprocess.run(command, capture_output=True, timeout=20, env=safe_env, check=False)
    except subprocess.TimeoutExpired:
        return {"status": "worker-timeout", "raw_basis_metadata_json": None}
    if len(child.stdout) > MAX_WORKER_OUTPUT_BYTES:
        return {"status": "worker-output-over-cap", "raw_basis_metadata_json": None}
    if child.returncode != 0:
        message = child.stderr.decode("utf-8", errors="replace")[:512]
        return {
            "status": "worker-failed-closed",
            "error_type": "bounded metadata subprocess",
            "error": " ".join(message.split()),
            "raw_basis_metadata_json": None,
        }
    try:
        result = json.loads(child.stdout)
    except json.JSONDecodeError:
        return {"status": "worker-returned-invalid-json", "raw_basis_metadata_json": None}
    if not isinstance(result, dict):
        return {"status": "worker-returned-invalid-shape", "raw_basis_metadata_json": None}
    return result


def safe_walk_sample(h5py, group, sample_id: str) -> dict:
    allowed_filters = {1, 2, 3}
    objects = 0
    filters = set()
    seen_groups = set()

    def walk(current):
        nonlocal objects
        group_id = hash(current.id)
        if group_id in seen_groups:
            return
        seen_groups.add(group_id)
        for name in current.keys():
            objects += 1
            if objects > 2_000:
                raise ProbeError(f"Selected sample object count exceeded cap: {sample_id}")
            link = current.get(name, getlink=True)
            if not isinstance(link, h5py.HardLink):
                raise ProbeError(f"Non-hard link rejected in selected sample: {sample_id}/{name}")
            obj = current[name]
            if isinstance(obj, h5py.Group):
                walk(obj)
                continue
            if not isinstance(obj, h5py.Dataset) or obj.is_virtual or obj.external is not None:
                raise ProbeError(f"External, virtual, or unknown dataset rejected: {sample_id}/{name}")
            creation = obj.id.get_create_plist()
            for index in range(creation.get_nfilters()):
                filter_id = int(creation.get_filter(index)[0])
                filters.add(filter_id)
                if filter_id not in allowed_filters:
                    raise ProbeError(f"Unapproved HDF5 filter {filter_id} at {obj.name}")

    walk(group)
    return {"objects_inspected": objects, "filter_ids_seen": sorted(filters)}


def numeric_array(dataset, numpy, *, expected_shape=None):
    if dataset.dtype.kind not in "biuf":
        raise SampleUnsupported(f"Expected numeric data at {dataset.name}", "non_numeric_array")
    if expected_shape is not None and tuple(dataset.shape) != tuple(expected_shape):
        raise SampleUnsupported(f"Unexpected shape at {dataset.name}", "array_shape_mismatch")
    if dataset.size > MAX_ARRAY_VALUES:
        raise SampleUnsupported(f"Array exceeds per-field value cap at {dataset.name}", "array_value_cap")
    values = numpy.asarray(dataset[()])
    if not numpy.isfinite(values).all():
        raise SampleUnsupported(f"Nonfinite array values at {dataset.name}", "nonfinite_array")
    return values


def hill_formula(atomic_numbers) -> str:
    counts = {}
    for raw in atomic_numbers:
        number = int(raw)
        if number <= 0 or number >= len(ELEMENTS) or not ELEMENTS[number]:
            raise SampleUnsupported(f"Invalid element atomic number: {number}", "invalid_atomic_number")
        symbol = ELEMENTS[number]
        counts[symbol] = counts.get(symbol, 0) + 1
    order = []
    if "C" in counts:
        order.append("C")
        if "H" in counts:
            order.append("H")
    order.extend(sorted(set(counts) - set(order)))
    return "".join(symbol + (str(counts[symbol]) if counts[symbol] != 1 else "") for symbol in order)


def encode_sample_record(record: dict) -> tuple[bytes, bytes]:
    raw = json.dumps(record, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(raw) > MAX_RECORD_JSON_BYTES:
        raise SampleUnsupported(f"record_raw_bytes_cap:{len(raw)}", "per_record_raw_byte_cap")
    return raw, gzip.compress(raw, compresslevel=9, mtime=0)


def write_manifest(path: Path, manifest: dict) -> int:
    encoded = json.dumps(manifest, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_MANIFEST_JSON_BYTES:
        raise ProbeError("Sample manifest exceeded its 1 MB raw JSON cap")
    if TOTAL_COMPRESSED_RECORD_BYTES + len(encoded) + 1 > MAX_COMPRESSED_ARTIFACT_BYTES:
        raise ProbeError("Compressed records plus manifest exceeded the 100 MB artifact cap")
    path.write_bytes(encoded + b"\n")
    return len(encoded) + 1


def sample_records(h5py, numpy, h5_path: Path, output_dir: Path = OUTPUT_DIR) -> dict:
    """Stream each supported sample to a deterministic gzip JSON record."""
    global SAMPLE_MANIFEST_ENTRIES, TOTAL_RAW_RECORD_BYTES, TOTAL_COMPRESSED_RECORD_BYTES, CURRENT_SAMPLE_ID
    SAMPLE_MANIFEST_ENTRIES = []
    TOTAL_RAW_RECORD_BYTES = 0
    TOTAL_COMPRESSED_RECORD_BYTES = 0
    CURRENT_SAMPLE_ID = None
    samples_dir = output_dir / "samples"
    samples_dir.mkdir(parents=True, exist_ok=True)
    candidates = {}
    formula_counts = {}
    with h5py.File(h5_path, "r") as h5_file:
        if len(h5_file) > 20_000:
            raise ProbeError("HDF5 root key count exceeded 20,000")
        for name in h5_file.keys():
            match = SAMPLE_PATTERN.fullmatch(name)
            if not match:
                continue
            molecule_number, frame_number = match.groups()
            molecule_id = f"qm9_{molecule_number}"
            candidate = (int(frame_number), name)
            if molecule_id not in candidates or candidate < candidates[molecule_id]:
                candidates[molecule_id] = candidate
        if not candidates:
            raise ProbeError("No recognized molecule/frame sample groups found")
        selected = [candidates[key][1] for key in sorted(candidates)[:MAX_MOLECULES]]
        for sample_id in selected:
            CURRENT_SAMPLE_ID = sample_id
            link = h5_file.get(sample_id, getlink=True)
            if not isinstance(link, h5py.HardLink):
                raise ProbeError(f"Selected sample is not an internal hard link: {sample_id}")
            group = h5_file[sample_id]
            if not isinstance(group, h5py.Group):
                raise ProbeError(f"Selected sample is not a group: {sample_id}")
            hdf5_safety = safe_walk_sample(h5py, group, sample_id)
            try:
                record = build_sample_record(h5py, numpy, h5_path, group, sample_id, hdf5_safety)
                raw, compressed = encode_sample_record(record)
                if TOTAL_RAW_RECORD_BYTES + len(raw) > MAX_TOTAL_JSON_BYTES:
                    raise ProbeError("Total uncompressed sample JSON exceeded 600 MiB cap")
                if TOTAL_COMPRESSED_RECORD_BYTES + len(compressed) > MAX_SAMPLE_ARTIFACT_BYTES:
                    raise ProbeError("Compressed sample records exceeded the 100 MB artifact budget after reserving manifest space")
                filename = sample_id.replace(":", "__") + ".json.gz"
                if not re.fullmatch(r"qm9_\d{6}__frame-\d{6}\.json\.gz", filename):
                    raise ProbeError("Generated sample artifact filename failed safe-name validation")
                path = samples_dir / filename
                temporary_path = path.with_name(path.name + ".tmp")
                temporary_path.write_bytes(compressed)
                os.replace(temporary_path, path)
                TOTAL_RAW_RECORD_BYTES += len(raw)
                TOTAL_COMPRESSED_RECORD_BYTES += len(compressed)
                formula_counts[record["formula"]] = formula_counts.get(record["formula"], 0) + 1
                SAMPLE_MANIFEST_ENTRIES.append({
                    "sample_id": sample_id,
                    "molecule_id": record["molecule_id"],
                    "formula": record["formula"],
                    "status": "retained",
                    "artifact": f"samples/{filename}",
                    "raw_json_bytes": len(raw),
                    "gzip_bytes": len(compressed),
                    "gzip_sha256": hashlib.sha256(compressed).hexdigest(),
                    "raw_json_sha256": hashlib.sha256(raw).hexdigest(),
                    "natom": record["natom"],
                    "nao": record["nao"],
                    "nmo": record["nmo"],
                })
                del record, raw, compressed
            except SampleUnsupported as exc:
                SAMPLE_MANIFEST_ENTRIES.append({
                    "sample_id": sample_id,
                    "molecule_id": sample_id.split(":", 1)[0],
                    "status": "unsupported",
                    "reason_code": exc.code,
                    "reason": str(exc)[:300],
                })
    retained = [item for item in SAMPLE_MANIFEST_ENTRIES if item["status"] == "retained"]
    unsupported = [item for item in SAMPLE_MANIFEST_ENTRIES if item["status"] == "unsupported"]
    return {
        "candidate_distinct_molecule_ids_in_shard": len(candidates),
        "selected_molecule_count": len(selected),
        "processed_molecule_count": len(SAMPLE_MANIFEST_ENTRIES),
        "retained_sample_count": len(retained),
        "unsupported_sample_count": len(unsupported),
        "distinct_molecule_ids": len({item["molecule_id"] for item in SAMPLE_MANIFEST_ENTRIES}),
        "selected_molecule_ids": [item["molecule_id"] for item in SAMPLE_MANIFEST_ENTRIES],
        "distinct_retained_formulas": len(formula_counts),
        "retained_formula_counts": dict(sorted(formula_counts.items())),
        "retained_sample_records_raw_json_bytes": TOTAL_RAW_RECORD_BYTES,
        "retained_sample_records_gzip_bytes": TOTAL_COMPRESSED_RECORD_BYTES,
    }


def build_sample_record(h5py, numpy, h5_path: Path, group, sample_id: str, hdf5_safety: dict) -> dict:
    required = {
        "atomic_numbers", "positions_angstrom", "C_HF", "epsilon_HF",
        "mo_occ", "S", "D_CCSD", "ao_source_indices", "ao_phase_signs",
    }
    missing = sorted(required - set(group.keys()))
    if missing:
        raise SampleUnsupported(f"missing_required_arrays:{','.join(missing)}", "missing_required_arrays")
    numbers = numeric_array(group["atomic_numbers"], numpy)
    if numbers.ndim != 1 or not numpy.equal(numbers, numpy.floor(numbers)).all():
        raise SampleUnsupported("atomic_numbers_invalid", "invalid_atomic_numbers")
    natom = int(numbers.size)
    if natom < 1 or natom > 200:
        raise SampleUnsupported("atom_count_outside_1_to_200", "atom_count_bounds")
    positions = numeric_array(group["positions_angstrom"], numpy, expected_shape=(natom, 3))
    coeff = numeric_array(group["C_HF"], numpy)
    if coeff.ndim != 2 or not coeff.shape[0] or not coeff.shape[1]:
        raise SampleUnsupported("C_HF_not_nonempty_AO_by_MO_matrix", "coefficient_matrix_shape")
    nao, nmo = map(int, coeff.shape)
    if nmo != nao:
        raise SampleUnsupported("C_HF_not_square_full_MO_matrix", "coefficient_matrix_not_square")
    overlap = numeric_array(group["S"], numpy, expected_shape=(nao, nao))
    density = numeric_array(group["D_CCSD"], numpy, expected_shape=(nao, nao))
    energies = numeric_array(group["epsilon_HF"], numpy, expected_shape=(nmo,))
    occupations = numeric_array(group["mo_occ"], numpy, expected_shape=(nmo,))
    ao_indices = numeric_array(group["ao_source_indices"], numpy, expected_shape=(nao,))
    phases = numeric_array(group["ao_phase_signs"], numpy, expected_shape=(nao,))
    if not numpy.equal(ao_indices, numpy.floor(ao_indices)).all():
        raise SampleUnsupported("ao_source_indices_not_integers", "ao_index_mapping_invalid")
    index_values = [int(value) for value in ao_indices]
    if sorted(index_values) != list(range(nao)):
        raise SampleUnsupported("ao_source_indices_not_permutation", "ao_index_mapping_invalid")
    if not numpy.isin(phases, [-1, 1]).all():
        raise SampleUnsupported("ao_phase_signs_not_plus_minus_one", "ao_phase_mapping_invalid")
    formula = hill_formula(numbers)
    metric = coeff.T @ overlap @ coeff
    identity = numpy.eye(nmo, dtype=metric.dtype)
    return {
        "molecule_id": sample_id.split(":", 1)[0], "sample_id": sample_id,
        "formula": formula, "natom": natom, "nao": nao, "nmo": nmo,
        "coordinates_angstrom": positions.tolist(), "atomic_numbers": [int(value) for value in numbers],
        "C_HF_AO_rows_MO_columns": coeff.tolist(), "epsilon_HF_Hartree": energies.tolist(),
        "mo_occ_source_values": occupations.tolist(), "S_overlap": overlap.tolist(),
        "D_CCSD_spin_summed_unrelaxed": density.tolist(), "ao_source_indices": index_values,
        "ao_phase_signs": [int(value) for value in phases],
        "integrity_metrics": {
            "max_abs_CtSC_minus_identity": float(numpy.max(numpy.abs(metric - identity))),
            "trace_D_CCSD_S": float(numpy.trace(density @ overlap)),
        },
        "basis_metadata": run_metadata_worker(h5_path, sample_id),
        "hdf5_safety": hdf5_safety,
        "source": {
            "record_doi": "10.5281/zenodo.23068308", "record_id": RECORD_ID,
            "dataset_license": "CC BY 4.0", "shard_key": SHARD_NAME,
            "shard_sha256": EXPECTED_SHA256,
            "method_from_dataset_documentation": "RHF / PySCF; source fields C_HF, epsilon_HF, and mo_occ retained without inferred spin labels",
            "coordinate_units": "angstrom", "orbital_energy_units": "Hartree",
            "density_matrix_semantics": "Source D_CCSD; spin-summed unrelaxed CCSD density matrix per dataset documentation",
            "sample_frame_selection": "lowest numeric frame index for each distinct qm9 molecule ID in first shard",
        },
    }


def extract_catalogue() -> dict:
    h5py, numpy = import_reader()
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="cafes-catalogue-") as folder:
        shard_path = Path(folder) / SHARD_NAME
        transfer = download_verified_shard(shard_path)
        summary = sample_records(h5py, numpy, shard_path, OUTPUT_DIR)
    unsupported = summary["unsupported_sample_count"]
    return {
        "task": "CAFES first-shard bounded distinct-molecule sample extraction",
        "record": "https://zenodo.org/records/23068308",
        "doi": "10.5281/zenodo.23068308",
        "license": "CC BY 4.0",
        "status": "sample-catalogue-extracted" if not unsupported else "completed-with-unsupported-samples",
        "limits": {
            "max_transfer_bytes": MAX_TRANSFER_BYTES,
            "max_transfer_seconds": MAX_TRANSFER_SECONDS,
            "max_molecules": MAX_MOLECULES,
            "per_record_raw_json_bytes": MAX_RECORD_JSON_BYTES,
            "max_total_raw_json_bytes": MAX_TOTAL_JSON_BYTES,
            "max_total_compressed_sample_artifacts_bytes": MAX_COMPRESSED_ARTIFACT_BYTES,
            "max_compressed_sample_records_bytes": MAX_SAMPLE_ARTIFACT_BYTES,
            "max_manifest_raw_json_bytes": MAX_MANIFEST_JSON_BYTES,
            "raw_metadata_json_bytes": MAX_RAW_METADATA_BYTES,
            "metadata_worker_memory_bytes": 512 * 1024 * 1024,
            "metadata_worker_cpu_seconds": 12,
            "metadata_worker_output_bytes": MAX_WORKER_OUTPUT_BYTES,
            "retries": 0,
            "proxy": "disabled",
            "credentials": "none",
            "raw_shard_artifact": "never retained/uploaded",
        },
        "transfer": transfer,
        "reader_runtime": {
            "python": sys.version.split()[0],
            "h5py": str(__import__("importlib.metadata", fromlist=["version"]).version("h5py")),
            "numpy": str(__import__("importlib.metadata", fromlist=["version"]).version("numpy")),
            "hdf5": str(h5py.version.hdf5_version),
            "hdf5_plugin_path": "disabled",
            "source_distribution_downloads": 0,
            "quantum_solver": "not used",
            "pickle": "not used",
        },
        "selection": summary,
        "elapsed_total_seconds": round(time.monotonic() - started, 3),
        "samples": SAMPLE_MANIFEST_ENTRIES,
        "artifact_policy": "One full-precision JSON gzip per retained sample plus this bounded manifest; the full shard was temporary and is never uploaded.",
    }


def run_small_hdf5_self_test() -> None:
    """Exercise VLEN isolation and bounded gzip/manifest behavior before GET."""
    h5py, numpy = import_reader()
    metadata_text = json.dumps(
        {"basis": {"family": "bounded self-test fixture", "exponents": [1.0], "contractions": [1.0]}},
        separators=(",", ":"),
    )

    def add_sample(fixture, sample_id, *, unsupported=False):
        group = fixture.create_group(sample_id)
        group.create_dataset("atomic_numbers", data=numpy.asarray([6, 1, 1, 1, 1], dtype="i4"))
        group.create_dataset("positions_angstrom", data=numpy.zeros((5, 3), dtype="f8"))
        group.create_dataset("C_HF", data=numpy.eye(2, dtype="f8"))
        group.create_dataset("epsilon_HF", data=numpy.asarray([-0.5, 0.5], dtype="f8"))
        group.create_dataset("mo_occ", data=numpy.asarray([2.0, 0.0], dtype="f8"))
        if not unsupported:
            group.create_dataset("S", data=numpy.eye(2, dtype="f8"))
        group.create_dataset("D_CCSD", data=numpy.eye(2, dtype="f8"))
        group.create_dataset("ao_source_indices", data=numpy.asarray([0, 1], dtype="i4"))
        group.create_dataset("ao_phase_signs", data=numpy.asarray([1, -1], dtype="i4"))
        group.create_dataset("metadata", data=metadata_text, dtype=h5py.string_dtype(encoding="utf-8"))

    with tempfile.TemporaryDirectory(prefix="cafes-hdf-self-test-") as directory:
        root = Path(directory)
        path = root / "synthetic.h5"
        with h5py.File(path, "w") as fixture:
            add_sample(fixture, "qm9_000001:frame-000000")
            add_sample(fixture, "qm9_000002:frame-000001", unsupported=True)
            add_sample(fixture, "qm9_000003:frame-000002")
        out = root / "catalogue"
        summary = sample_records(h5py, numpy, path, out)
        entries = SAMPLE_MANIFEST_ENTRIES
        if (summary["selected_molecule_count"] != 3 or summary["retained_sample_count"] != 2
                or summary["unsupported_sample_count"] != 1
                or [item["status"] for item in entries] != ["retained", "unsupported", "retained"]):
            raise ProbeError("Tiny HDF5 self-test did not continue past the unsupported middle sample")
        first_path = out / entries[0]["artifact"]
        third_path = out / entries[2]["artifact"]
        first_record = json.loads(gzip.decompress(first_path.read_bytes()))
        third_record = json.loads(gzip.decompress(third_path.read_bytes()))
        if first_record["formula"] != "CH4" or third_record["formula"] != "CH4":
            raise ProbeError("Tiny HDF5 gzip records did not preserve the supported methane samples")
        metadata = first_record["basis_metadata"]
        if metadata.get("status") != "basis-json-retained" or metadata.get("raw_basis_metadata_json") != metadata_text:
            raise ProbeError("Isolated bounded VLEN metadata worker self-test failed")
        if first_record["integrity_metrics"]["max_abs_CtSC_minus_identity"] != 0.0:
            raise ProbeError("Tiny HDF5 metric self-test failed")
        if (entries[1].get("reason_code") != "missing_required_arrays"
                or entries[1].get("reason") != "missing_required_arrays:S"):
            raise ProbeError("Tiny HDF5 self-test did not type the unsupported sample reason")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--metadata-worker", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--hdf5-path")
    parser.add_argument("--sample-id")
    args = parser.parse_args()
    try:
        if args.metadata_worker:
            if not args.hdf5_path or not args.sample_id:
                raise ProbeError("Metadata-worker arguments missing")
            return metadata_worker(Path(args.hdf5_path), args.sample_id)
        if args.self_test:
            run_small_hdf5_self_test()
            print("CAFES bounded HDF5, gzip-record and unsupported-sample self-test passed; no provider request made")
            return 0
        receipt = extract_catalogue()
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        manifest_bytes = write_manifest(OUTPUT_PATH, receipt)
        print(f"CAFES bounded molecule manifest: {OUTPUT_PATH}; {manifest_bytes} bytes including newline; {len(SAMPLE_MANIFEST_ENTRIES)} samples; {TOTAL_COMPRESSED_RECORD_BYTES} compressed bytes")
        return 0
    except Exception as exc:
        if args.metadata_worker:
            print(f"{type(exc).__name__}: {str(exc)[:400]}", file=sys.stderr)
            return 1
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        failure = {
            "task": "CAFES first-shard bounded distinct-molecule sample extraction",
            "status": "failed-closed",
            "record": "https://zenodo.org/records/23068308",
            "doi": "10.5281/zenodo.23068308",
            "license": "CC BY 4.0",
            "shard_key": SHARD_NAME,
            "shard_sha256": EXPECTED_SHA256,
            "error_type": type(exc).__name__,
            "error": str(exc)[:1000],
            "provider": RUN_OBSERVATIONS,
            "retries": 0,
            "raw_shard_artifact": "never retained/uploaded",
            "completed_sample_record_count": sum(item.get("status") == "retained" for item in SAMPLE_MANIFEST_ENTRIES),
            "completed_sample_ids": [item.get("sample_id") for item in SAMPLE_MANIFEST_ENTRIES if item.get("status") == "retained"],
            "samples": SAMPLE_MANIFEST_ENTRIES,
            "retained_sample_records_raw_json_bytes": TOTAL_RAW_RECORD_BYTES,
            "retained_sample_records_gzip_bytes": TOTAL_COMPRESSED_RECORD_BYTES,
            "limits": {
                "max_molecules": MAX_MOLECULES,
                "per_record_raw_json_bytes": MAX_RECORD_JSON_BYTES,
                "max_total_raw_json_bytes": MAX_TOTAL_JSON_BYTES,
                "max_total_compressed_sample_artifacts_bytes": MAX_COMPRESSED_ARTIFACT_BYTES,
                "max_compressed_sample_records_bytes": MAX_SAMPLE_ARTIFACT_BYTES,
                "max_manifest_raw_json_bytes": MAX_MANIFEST_JSON_BYTES,
                "max_array_values": MAX_ARRAY_VALUES,
                "max_raw_basis_metadata_bytes": MAX_RAW_METADATA_BYTES,
            },
            "current_sample_id": CURRENT_SAMPLE_ID,
            "partial_outcome_type": "fatal safety or execution error",
            "completed_records_preserved": True,
        }
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        write_manifest(OUTPUT_PATH, failure)
        print(f"CAFES extraction stopped safely: {type(exc).__name__}: {str(exc)[:400]}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
