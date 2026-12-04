#!/usr/bin/env python3
"""Bounded read-only CAFES HDF5 sample probe; no package installation or pickle."""

from __future__ import annotations

import hashlib
import argparse
import importlib.metadata
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


RECORD_ID = "23068308"
RECORD_URL = "https://zenodo.org/records/23068308"
SHARD_NAME = "dataset_part_01_of_05.h5"
# Exact `files[].links.self` value from the bounded Zenodo metadata receipt.
# This remains a candidate until the separate sample phase is explicitly run.
SHARD_URL = "https://zenodo.org/api/records/23068308/files/dataset_part_01_of_05.h5/content"
SHARD_URL_CONFIRMED = True
SHARD_URL_SHA256_CONFIRMED = "0079e9cf7e81b3956aaea30ca0d1b2e906990080170480167dfb6a3e50fc56c3"
ZENODO_API_URL = "https://zenodo.org/api/records/23068308"
EXPECTED_SIZE = 908_612_312
EXPECTED_MD5 = "648d59d04ab843b69ad57d911f7da3d0"
EXPECTED_SHA256 = "235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8"
MAX_SIZE = 1_000_000_000
MAX_SECONDS = 20 * 60
MAX_SAMPLE_JSON_BYTES = 1_000_000
SAMPLE_ID = "qm9_000001:frame-000864"
OUTPUT_DIR = Path("spatial-cafes-evidence")
OUTPUT_PATH = OUTPUT_DIR / "report.json"


class ProbeError(RuntimeError):
    pass


class RedirectBlocked(ProbeError):
    pass


def redact_url(value: str) -> str:
    parsed = urllib.parse.urlsplit(value)
    host = parsed.hostname or "unknown-host"
    return f"{parsed.scheme}://{host}{parsed.path}"


def origin_tuple(value: str) -> tuple[str, str, int]:
    parsed = urllib.parse.urlsplit(value)
    if parsed.username or parsed.password:
        raise ProbeError("URL credentials are forbidden")
    if parsed.scheme != "https" or not parsed.hostname:
        raise ProbeError("Only an HTTPS URL with a hostname is allowed")
    return (parsed.scheme, parsed.hostname.lower(), parsed.port or 443)


def validate_confirmed_shard_url() -> tuple[str, str, int]:
    if not SHARD_URL_CONFIRMED or not SHARD_URL or not SHARD_URL_SHA256_CONFIRMED:
        raise ProbeError("Exact shard content URL is not yet parent-confirmed")
    if hashlib.sha256(SHARD_URL.encode("utf-8")).hexdigest() != SHARD_URL_SHA256_CONFIRMED:
        raise ProbeError("Confirmed shard URL digest does not match configured URL")
    parsed = urllib.parse.urlsplit(SHARD_URL)
    origin = origin_tuple(SHARD_URL)
    if origin != ("https", "zenodo.org", 443):
        raise ProbeError("Confirmed shard URL is not official Zenodo HTTPS origin")
    if parsed.query or parsed.fragment:
        raise ProbeError("Confirmed shard URL contains query/fragment material")
    exact_content_path = f"/api/records/{RECORD_ID}/files/{SHARD_NAME}/content"
    if parsed.path != exact_content_path:
        raise ProbeError("Confirmed URL path differs from the exact metadata-bound file link")
    return origin


class SameOriginRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, allowed_origin: tuple[str, str, int]):
        super().__init__()
        self.allowed_origin = allowed_origin
        self.redirect_count = 0

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        try:
            target_origin = origin_tuple(newurl)
        except Exception as exc:
            raise RedirectBlocked("Redirect target rejected before body read") from exc
        if target_origin != self.allowed_origin:
            try:
                fp.close()
            except Exception:
                pass
            raise RedirectBlocked(
                f"Cross-origin redirect stopped before body read: {redact_url(newurl)}"
            )
        self.redirect_count += 1
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def bounded_zenodo_metadata_read() -> dict:
    allowed_origin = ("https", "zenodo.org", 443)
    if origin_tuple(ZENODO_API_URL) != allowed_origin:
        raise ProbeError("Zenodo metadata URL origin is not the official HTTPS origin")
    guard = SameOriginRedirectHandler(allowed_origin)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), guard)
    request = urllib.request.Request(
        ZENODO_API_URL,
        headers={
            "User-Agent": "CrystalDeveloper-CAFES-MetadataProbe/1.0 (read-only public record metadata)",
            "Accept": "application/json",
        },
        method="GET",
    )
    try:
        response = opener.open(request, timeout=30)
    except urllib.error.HTTPError as exc:
        exc.close()
        raise ProbeError(f"Zenodo metadata API returned HTTP {exc.code}; no retry") from exc
    except Exception as exc:
        raise ProbeError(f"Zenodo metadata API request failed: {type(exc).__name__}") from exc

    with response:
        if getattr(response, "status", None) != 200:
            raise ProbeError("Zenodo metadata API did not return HTTP 200")
        if origin_tuple(response.geturl()) != allowed_origin:
            raise ProbeError("Zenodo metadata API response changed origin")
        length_text = response.headers.get("Content-Length")
        if length_text:
            try:
                if int(length_text) > 5_000_000:
                    raise ProbeError("Zenodo metadata response exceeds 5 MB cap")
            except ValueError as exc:
                raise ProbeError("Invalid Zenodo metadata Content-Length") from exc
        payload = bytearray()
        while True:
            block = response.read(64 * 1024)
            if not block:
                break
            payload.extend(block)
            if len(payload) > 5_000_000:
                raise ProbeError("Zenodo metadata response exceeded 5 MB cap")
    try:
        record = json.loads(payload)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ProbeError("Zenodo metadata response is not valid JSON") from exc
    if str(record.get("id")) != RECORD_ID:
        raise ProbeError("Zenodo metadata response has unexpected record identity")

    metadata = record.get("metadata") if isinstance(record.get("metadata"), dict) else {}
    license_value = metadata.get("license")
    if isinstance(license_value, dict):
        license_id = license_value.get("id") or license_value.get("title") or ""
    else:
        license_id = license_value or ""
    if "cc-by-4.0" not in str(license_id).lower() and "creative commons attribution 4.0" not in str(license_id).lower():
        raise ProbeError(f"Zenodo API license did not confirm CC BY 4.0: {str(license_id)[:120]}")

    matching_files = []
    for item in record.get("files", []):
        if not isinstance(item, dict):
            continue
        key = item.get("key") or item.get("filename") or item.get("name")
        if key == SHARD_NAME:
            matching_files.append(item)
    if len(matching_files) != 1:
        raise ProbeError(f"Expected one exact shard metadata item, found {len(matching_files)}")
    file_item = matching_files[0]
    if int(file_item.get("size", -1)) != EXPECTED_SIZE:
        raise ProbeError("Zenodo API shard size differs from reviewed manifest")
    checksum = str(file_item.get("checksum") or "").lower()
    if checksum not in {f"md5:{EXPECTED_MD5}", EXPECTED_MD5}:
        raise ProbeError("Zenodo API shard MD5 differs from reviewed manifest")

    links = file_item.get("links") if isinstance(file_item.get("links"), dict) else {}
    candidate_self_url = links.get("self")
    self_url = None
    self_link_issue = None
    if isinstance(candidate_self_url, str):
        try:
            parsed_self = urllib.parse.urlsplit(candidate_self_url)
            if origin_tuple(candidate_self_url) != allowed_origin:
                self_link_issue = "file self link is not same-origin HTTPS; no request made"
            elif parsed_self.query or parsed_self.fragment:
                self_link_issue = "file self link has query/fragment material; not retained"
            else:
                self_url = candidate_self_url
        except Exception:
            self_link_issue = "file self link failed strict URL validation"
    candidate_content_url = links.get("content") or links.get("download")
    content_url = None
    link_error = None
    if isinstance(candidate_content_url, str):
        try:
            parsed = urllib.parse.urlsplit(candidate_content_url)
            if origin_tuple(candidate_content_url) != allowed_origin:
                link_error = "content link is not same-origin HTTPS; no request made"
            elif parsed.query or parsed.fragment:
                link_error = "content link has query/fragment material; redacted rather than retained"
            else:
                content_url = candidate_content_url
        except Exception:
            link_error = "content link failed strict URL validation"

    return {
        "record_id": str(record.get("id")),
        "record_doi": metadata.get("doi"),
        "record_title": metadata.get("title"),
        "license_id": str(license_id),
        "file": {
            "key": SHARD_NAME,
            "size": int(file_item.get("size")),
            "checksum": checksum,
            "md5_expected": EXPECTED_MD5,
            "sha256_expected_from_manifest": EXPECTED_SHA256,
            "self_url": self_url,
            "self_link_issue": self_link_issue,
            "content_url": content_url,
            "safe_link_issue": link_error,
            "link_fields_present": sorted(links.keys()),
        },
        "request": {
            "url": ZENODO_API_URL,
            "status": 200,
            "same_origin_redirects": guard.redirect_count,
            "response_bytes": len(payload),
            "file_content_requested": False,
            "auth": "none",
            "proxy": "disabled",
            "retries": 0,
        },
    }


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while True:
            block = stream.read(1024 * 1024)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def bounded_public_error_summary(error: urllib.error.HTTPError) -> dict:
    """Capture limited, sanitized negotiation diagnostics for a public HTTP error."""
    raw = error.read(2048)
    text = raw.decode("utf-8", errors="replace")
    text = re.sub(r"<[^>]{0,500}>", " ", text)
    text = re.sub(r"https?://[^\s\"'<>]+", "[URL omitted]", text)
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", text)
    text = " ".join(text.split())[:512]
    return {
        "status": int(error.code),
        "content_type": error.headers.get("Content-Type"),
        "vary": error.headers.get("Vary"),
        "body_bytes_read_capped": len(raw),
        "body_summary": text or None,
    }


def module_identity(module, distribution_name: str) -> dict:
    module_path = Path(module.__file__).resolve()
    digest = hashlib.sha256()
    with module_path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    try:
        version = importlib.metadata.version(distribution_name)
    except importlib.metadata.PackageNotFoundError as exc:
        raise ProbeError(f"Required preinstalled package missing: {distribution_name}") from exc
    return {
        "distribution": distribution_name,
        "version": version,
        "module_file_basename": module_path.name,
        "module_file_sha256": digest.hexdigest(),
        "source": "imported from the exact-hash binary wheel installed on the hosted runner",
    }


def preflight_reader() -> tuple[object, object, dict]:
    try:
        import h5py
        import numpy
    except Exception as exc:
        raise ProbeError(
            "Pinned hosted reader wheels are unavailable; stopped before the public data GET."
        ) from exc

    # Hash loaded binary extension modules as part of the runtime receipt.
    h5_extension = getattr(h5py, "_objects", None)
    np_core = getattr(numpy, "_core", None) or getattr(numpy, "core", None)
    np_extension = getattr(np_core, "_multiarray_umath", None) if np_core else None
    if h5_extension is None or np_extension is None:
        raise ProbeError("Could not identify the loaded HDF5/NumPy extension modules")

    identities = {
        "h5py": module_identity(h5_extension, "h5py"),
        "numpy": module_identity(np_extension, "numpy"),
        "python": {
            "version": sys.version.split()[0],
            "binary_file_basename": Path(sys.executable).name,
            "binary_sha256": file_sha256(Path(sys.executable)),
        },
        "hdf5_library_version": getattr(h5py.version, "hdf5_version", "unknown"),
        "executable": Path(sys.executable).name,
        "dependency_policy": "Exact-hash binary wheels downloaded from PyPI and imported on the hosted runner only; no source distributions, local dependency execution, solver, or dependency resolution beyond hashes.",
    }
    return h5py, numpy, identities


def bounded_download_and_read(h5py, numpy, receipt: dict) -> dict:
    source_origin = validate_confirmed_shard_url()

    redirect_guard = SameOriginRedirectHandler(source_origin)
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        redirect_guard,
    )
    request = urllib.request.Request(
        SHARD_URL,
        headers={
            "User-Agent": "CrystalDeveloper-CAFES-DataProbe/1.0 (read-only public metadata validation)",
            "Accept": "*/*",
        },
        method="GET",
    )
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="cafes-h5-probe-") as temp_dir:
        target = Path(temp_dir) / SHARD_NAME
        sha = hashlib.sha256()
        md5 = hashlib.md5()
        total = 0
        receipt["provider_requests"] = 1
        receipt["provider_get_attempted"] = True
        try:
            response = opener.open(request, timeout=60)
        except urllib.error.HTTPError as exc:
            if exc.code == 406:
                receipt["http_error_diagnostics"] = bounded_public_error_summary(exc)
            # One small public error excerpt is retained only for 406 negotiation
            # diagnosis; other error bodies are not read. Never retry.
            exc.close()
            raise ProbeError(f"Official-host GET returned HTTP {exc.code}; no retry") from exc
        except Exception as exc:
            raise ProbeError(f"Official-host GET failed before transfer: {type(exc).__name__}") from exc

        with response:
            status = getattr(response, "status", None)
            final_origin = origin_tuple(response.geturl())
            if status != 200:
                raise ProbeError(f"Expected HTTP 200, got {status}; no retry")
            if final_origin != source_origin:
                raise ProbeError("Final response origin changed; no body read")
            header_length = response.headers.get("Content-Length")
            try:
                declared_length = int(header_length)
            except (TypeError, ValueError) as exc:
                raise ProbeError("Missing/invalid Content-Length; no body read") from exc
            if declared_length != EXPECTED_SIZE or declared_length > MAX_SIZE:
                raise ProbeError(
                    f"Content-Length mismatch or cap exceeded ({declared_length}); no body read"
                )

            with target.open("xb") as sink:
                while True:
                    if time.monotonic() - started > MAX_SECONDS:
                        raise ProbeError("20-minute total transfer budget exceeded; stopping")
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_SIZE or total > EXPECTED_SIZE:
                        raise ProbeError("Transfer exceeded declared size/1 GB cap; stopping")
                    sink.write(chunk)
                    sha.update(chunk)
                    md5.update(chunk)

        if total != EXPECTED_SIZE:
            raise ProbeError(f"Incomplete transfer: {total} of {EXPECTED_SIZE} bytes; no retry")
        actual_sha = sha.hexdigest()
        actual_md5 = md5.hexdigest()
        if actual_sha != EXPECTED_SHA256 or actual_md5 != EXPECTED_MD5:
            raise ProbeError("Downloaded shard checksum mismatch; discard, no retry")

        # The file remains in this temporary directory only for the duration of
        # parsing. It is never copied to workspace or uploaded as an artifact.
        download_info = {
            "requested_url": SHARD_URL,
            "url_redacted_for_logs": redact_url(SHARD_URL),
            "origin": "https://zenodo.org",
            "http_status": 200,
            "request_accept": "*/*",
            "response_content_type": response.headers.get("Content-Type"),
            "response_vary": response.headers.get("Vary"),
            "bytes": total,
            "sha256": actual_sha,
            "md5": actual_md5,
            "redirect_policy": "HTTPS same-origin only; cross-origin redirect stopped before following/body",
            "same_origin_redirect_count": redirect_guard.redirect_count,
            "final_url_redacted_for_logs": redact_url(response.geturl()),
            "proxy_policy": "environment proxies disabled",
            "retries": 0,
            "elapsed_seconds": round(time.monotonic() - started, 3),
        }
        receipt["download"] = download_info
        receipt["status"] = "download-and-hash-passed"
        sample_info = read_first_sample(h5py, numpy, target)
        return sample_info


def safe_walk_hdf5(h5py, h5_file, sample_id: str) -> dict:
    allowed_filters = {1, 2, 3}  # HDF5 deflate, shuffle, Fletcher32 only.
    object_count = 0
    visited = set()
    filter_ids_seen = set()

    def walk(group):
        nonlocal object_count
        identity = hash(group.id)
        if identity in visited:
            return
        visited.add(identity)
        for name in group.keys():
            object_count += 1
            if object_count > 50_000:
                raise ProbeError("HDF5 object-count cap exceeded")
            link = group.get(name, getlink=True)
            if not isinstance(link, h5py.HardLink):
                raise ProbeError(f"Non-hard HDF5 link rejected: {group.name}/{name}")
            obj = group[name]
            if isinstance(obj, h5py.Group):
                walk(obj)
                continue
            if not isinstance(obj, h5py.Dataset):
                raise ProbeError(f"Unexpected HDF5 object rejected: {group.name}/{name}")
            if obj.is_virtual or obj.external is not None:
                raise ProbeError(f"Virtual/external HDF5 dataset rejected: {obj.name}")
            plist = obj.id.get_create_plist()
            for index in range(plist.get_nfilters()):
                filter_id = int(plist.get_filter(index)[0])
                filter_ids_seen.add(filter_id)
                if filter_id not in allowed_filters:
                    raise ProbeError(
                        f"Unapproved HDF5 filter {filter_id} rejected at {obj.name}"
                    )

    # Validate only the selected sample subtree, plus each path link used to
    # reach it. A whole-shard recursive walk would scale with all 100 molecules
    # and 2,000 frames even though this probe reads exactly one sample.
    current = h5_file
    path = ""
    for component in sample_id.split("/"):
        if not component or component in {".", ".."}:
            raise ProbeError("Unsafe HDF5 sample path")
        path += "/" + component
        link = current.get(component, getlink=True)
        if not isinstance(link, h5py.HardLink):
            raise ProbeError(f"Non-hard HDF5 ancestor link rejected: {path}")
        current = current[component]
        if not isinstance(current, h5py.Group):
            raise ProbeError(f"Sample path component is not a group: {path}")
    walk(current)
    return {
        "objects_inspected": object_count,
        "filter_ids_seen": sorted(filter_ids_seen),
        "allowed_filter_ids": sorted(allowed_filters),
        "inspection_scope": sample_id,
        "external_links_or_virtual_datasets": "none observed in selected sample subtree; any occurrence is rejected",
        "custom_filters_or_plugins": "none observed; only standard filter IDs 1, 2, 3 accepted",
    }


def json_safe_metadata(value, numpy, *, depth=0, include_subtree=False):
    if depth > 12:
        return "[depth-limit]"
    if isinstance(value, dict):
        out = {}
        for key, child in value.items():
            key_text = str(key)
            # Preserve scientific AO/basis/frame descriptors; omit historical
            # filesystem path values and unrelated metadata.
            if re.search(r"path|directory|hostname|username|home", key_text, re.I):
                continue
            child_context = include_subtree or bool(
                re.search(
                    r"basis|ao|shell|gto|primitive|exponent|contraction|coeff|center|coord|geometry|atom|orbital|frame|method|program|charge|spin|q?h9",
                    key_text,
                    re.I,
                )
            )
            if child_context:
                out[key_text] = json_safe_metadata(
                    child, numpy, depth=depth + 1, include_subtree=True
                )
        return out
    if isinstance(value, (list, tuple)):
        if len(value) > 20_000:
            raise ProbeError("Basis/scientific metadata list exceeded 20,000 values")
        return [
            json_safe_metadata(child, numpy, depth=depth + 1, include_subtree=include_subtree)
            for child in value
        ]
    if isinstance(value, numpy.ndarray):
        if value.size > 20_000:
            raise ProbeError("Basis/scientific metadata array exceeded 20,000 values")
        return json_safe_metadata(
            value.tolist(), numpy, depth=depth + 1, include_subtree=include_subtree
        )
    if isinstance(value, numpy.generic):
        return json_safe_metadata(
            value.item(), numpy, depth=depth + 1, include_subtree=include_subtree
        )
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="strict")[:100_000]
    if isinstance(value, (str, int, float, bool)) or value is None:
        if isinstance(value, str) and len(value) > 100_000:
            raise ProbeError("Oversized metadata text rejected")
        return value
    raise ProbeError(f"Unexpected metadata type rejected: {type(value).__name__}")


def numeric_array(dataset, numpy, *, expected_shape=None):
    if dataset.dtype.kind not in "biuf":
        raise ProbeError(f"Expected numeric dataset at {dataset.name}, got {dataset.dtype}")
    if expected_shape is not None and tuple(dataset.shape) != tuple(expected_shape):
        raise ProbeError(
            f"Shape mismatch at {dataset.name}: {dataset.shape} != {expected_shape}"
        )
    if dataset.size > 50_000:
        raise ProbeError(f"Sample field too large to retain: {dataset.name}")
    array = numpy.asarray(dataset[()])
    if not numpy.isfinite(array).all():
        raise ProbeError(f"Nonfinite numeric values in {dataset.name}")
    return array


def read_first_sample(h5py, numpy, h5_path: Path) -> dict:
    with h5py.File(h5_path, "r") as h5_file:
        safety = safe_walk_hdf5(h5py, h5_file, SAMPLE_ID)
        link = h5_file.get(SAMPLE_ID, getlink=True)
        if not isinstance(link, h5py.HardLink):
            raise ProbeError(f"Expected sample group not found as an internal hard link: {SAMPLE_ID}")
        group = h5_file[SAMPLE_ID]
        if not isinstance(group, h5py.Group):
            raise ProbeError("Expected HDF5 sample group")

        required = {
            "atomic_numbers",
            "positions_angstrom",
            "positions_dft_angstrom",
            "C_HF",
            "epsilon_HF",
            "mo_occ",
            "S",
            "D_CCSD",
            "metadata",
        }
        missing = sorted(required - set(group.keys()))
        if missing:
            raise ProbeError(f"Required sample datasets missing: {missing}")

        numbers = numeric_array(group["atomic_numbers"], numpy)
        natom = int(numbers.shape[0])
        positions_hf = numeric_array(group["positions_angstrom"], numpy, expected_shape=(natom, 3))
        positions_dft = numeric_array(
            group["positions_dft_angstrom"], numpy, expected_shape=(natom, 3)
        )
        coeff = numeric_array(group["C_HF"], numpy)
        if coeff.ndim != 2 or coeff.shape[0] <= 0 or coeff.shape[1] <= 0:
            raise ProbeError("C_HF must be a nonempty (AO, MO) matrix")
        nao, nmo = map(int, coeff.shape)
        if nmo != nao:
            raise ProbeError(f"Manifest contract expects M=A but got {nmo} MO vs {nao} AO")
        overlap = numeric_array(group["S"], numpy, expected_shape=(nao, nao))
        density = numeric_array(group["D_CCSD"], numpy, expected_shape=(nao, nao))
        eps = numeric_array(group["epsilon_HF"], numpy, expected_shape=(nmo,))
        occ = numeric_array(group["mo_occ"], numpy, expected_shape=(nmo,))
        observed_nocc = int(numpy.count_nonzero(occ == 2))
        observed_nvir = int(numpy.count_nonzero(occ == 0))
        if observed_nocc != 5 or observed_nvir != 29:
            raise ProbeError(
                f"Sample occupancy count differs from index (nocc={observed_nocc}, nvir={observed_nvir})"
            )

        metadata_dataset = group["metadata"]
        if metadata_dataset.size != 1 or metadata_dataset.dtype.kind not in "SUO":
            raise ProbeError("Sample metadata is not a single UTF-8/byte string")
        storage_bytes = int(metadata_dataset.id.get_storage_size())
        if storage_bytes > MAX_SAMPLE_JSON_BYTES:
            raise ProbeError("Sample metadata stored representation exceeds 1 MB")
        string_info = h5py.check_string_dtype(metadata_dataset.dtype)
        if string_info is None or string_info.length is None:
            # HDF5 variable-length strings can allocate from the global heap;
            # the dataset's storage size does not bound the decoded value.
            # Do not materialize that value in this bounded probe.
            selected_metadata = {}
            metadata_status = "not-read: variable-length string lacks a safe pre-read byte bound"
        else:
            if int(string_info.length) > MAX_SAMPLE_JSON_BYTES:
                raise ProbeError("Sample metadata fixed string exceeds 1 MB")
            raw_metadata = metadata_dataset.asstr()[()]
            if not isinstance(raw_metadata, str) or len(raw_metadata.encode("utf-8")) > MAX_SAMPLE_JSON_BYTES:
                raise ProbeError("Sample metadata missing, invalid, or over 1 MB")
            try:
                parsed_metadata = json.loads(raw_metadata)
            except json.JSONDecodeError as exc:
                raise ProbeError("Sample metadata is not JSON") from exc
            selected_metadata = json_safe_metadata(parsed_metadata, numpy)
            metadata_status = "read: fixed-length string bounded before decoding"

        optional = {}
        for name in ("ao_source_indices", "ao_phase_signs", "occupied_mo_indices", "virtual_mo_indices", "t1"):
            if name in group:
                optional[name] = numeric_array(group[name], numpy).tolist()

        metric_orthogonality = coeff.T @ overlap @ coeff
        identity = numpy.eye(nmo, dtype=metric_orthogonality.dtype)
        record = {
            "sample_id": SAMPLE_ID,
            "molecule_id": "qm9_000001",
            "natom": natom,
            "nao": nao,
            "nmo": nmo,
            "nocc_from_sample_index": 5,
            "nvir_from_sample_index": 29,
            "nocc_from_mo_occ": observed_nocc,
            "nvir_from_mo_occ": observed_nvir,
            "units_from_manifest": {"coordinates": "angstrom", "energies": "Hartree", "C_HF": "dimensionless", "S": "dimensionless", "D_CCSD": "dimensionless coefficients"},
            "source_coordinate_frames": {
                "positions_angstrom": positions_hf.tolist(),
                "positions_dft_angstrom": positions_dft.tolist(),
                "note": "The README assigns positions_angstrom to the HF/CCSD producer; the DFT coordinates are stored separately. Do not merge frames silently."
            },
            "atomic_numbers": numbers.tolist(),
            "C_HF_AO_rows_MO_columns": coeff.tolist(),
            "epsilon_HF_Hartree": eps.tolist(),
            "mo_occ": occ.tolist(),
            "S_overlap": overlap.tolist(),
            "D_CCSD_spin_summed_unrelaxed": density.tolist(),
            "non_solver_numeric_checks": {
                "max_abs_CtSC_minus_identity": float(numpy.max(numpy.abs(metric_orthogonality - identity))),
                "trace_D_CCSD_S": float(numpy.trace(density @ overlap)),
                "note": "Recorded for independent scientific review; these are not pass/fail criteria."
            },
            "additional_source_arrays": optional,
            "basis_and_scientific_metadata_filtered": selected_metadata,
            "sample_metadata_read_status": metadata_status,
            "basis_candidate_paths": [],
            "integrity_context": {
                "ao_convention_from_manifest": "qh9",
                "metadata_has_numerical_gto_exponents": None,
                "metadata_has_contraction_coefficients": None,
                "metadata_has_shell_centers": None,
                "metadata_has_basis_family_name": None
            },
            "hdf5_safety": safety
        }

        basis_path_hits = []
        basis_entries = []

        def collect_basis_paths(value, path="metadata"):
            if isinstance(value, dict):
                for key, child in value.items():
                    child_path = f"{path}.{key}"
                    if re.search(r"basis|shell|gto|primitive|exponent|contraction|center|ao.?order", key, re.I):
                        basis_path_hits.append(child_path)
                        basis_entries.append((child_path, child))
                    collect_basis_paths(child, child_path)
            elif isinstance(value, list):
                for index, child in enumerate(value[:20_000]):
                    collect_basis_paths(child, f"{path}[{index}]")

        def has_numeric(value):
            if isinstance(value, bool):
                return False
            if isinstance(value, (int, float)):
                return True
            if isinstance(value, list):
                return any(has_numeric(child) for child in value)
            if isinstance(value, dict):
                return any(has_numeric(child) for child in value.values())
            return False

        collect_basis_paths(selected_metadata)
        record["basis_candidate_paths"] = basis_path_hits[:200]
        if metadata_status.startswith("read:"):
            record["integrity_context"]["metadata_has_numerical_gto_exponents"] = any(
                re.search(r"exponent|alpha", path, re.I) and has_numeric(value)
                for path, value in basis_entries
            )
            record["integrity_context"]["metadata_has_contraction_coefficients"] = any(
                re.search(r"contraction|coeff", path, re.I) and has_numeric(value)
                for path, value in basis_entries
            )
            record["integrity_context"]["metadata_has_shell_centers"] = any(
                re.search(r"center|centre", path, re.I) and has_numeric(value)
                for path, value in basis_entries
            )
            record["integrity_context"]["metadata_has_basis_family_name"] = any(
                re.search(r"basis", path, re.I) and isinstance(value, str)
                for path, value in basis_entries
            )

        # Preserve only one sample, never the shard or any code/data not required
        # for the scientific metadata review.
        encoded = json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if len(encoded) > MAX_SAMPLE_JSON_BYTES:
            raise ProbeError(f"Retained first-sample JSON exceeds {MAX_SAMPLE_JSON_BYTES} bytes")
        record["retained_sample_json_bytes"] = len(encoded)
        return record


def write_receipt(receipt: dict) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(receipt, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--phase",
        choices=("metadata-only", "validate-sample-config", "sample-inspect"),
        required=True,
    )
    args = parser.parse_args()
    receipt = {
        "task": "CAFES-QM9 first-shard data-only feasibility probe",
        "record": RECORD_URL,
        "license": "CC BY 4.0",
        "status": "not-started",
        "limits": {
            "maximum_transfer_bytes": MAX_SIZE,
            "maximum_transfer_seconds": MAX_SECONDS,
            "expected_exact_bytes": EXPECTED_SIZE,
            "expected_sha256": EXPECTED_SHA256,
            "expected_md5": EXPECTED_MD5,
            "max_retained_sample_bytes": MAX_SAMPLE_JSON_BYTES,
            "retries": 0,
            "proxy": "disabled",
            "credentials": "none",
            "raw_shard_artifact": "never retained/uploaded"
        },
        "dependency_plan": "Metadata phase uses Python standard library only. The separately gated hosted sample phase uses only the exact-hash, binary-only h5py/NumPy wheels in scripts/cafes-probe-requirements.txt; no local install, source distribution, or solver.",
        "provider_requests": 0,
        "reader_wheels_downloaded_and_imported_on_host": False,
        "source_distributions_downloaded": False,
        "project_source_downloaded_or_executed": False,
        "local_dependency_execution": False,
        "pickle_or_solver": "not used",
        "started_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    }
    try:
        receipt["phase"] = args.phase
        if args.phase == "metadata-only":
            receipt["status"] = "metadata-read-started"
            receipt["provider_requests"] = 1
            receipt["zenodo_metadata"] = bounded_zenodo_metadata_read()
            receipt["provider_requests"] = 1
            receipt["status"] = "metadata-read-passed"
        elif args.phase == "validate-sample-config":
            source_origin = validate_confirmed_shard_url()
            receipt["status"] = "sample-config-valid-no-network"
            receipt["candidate_file_url"] = SHARD_URL
            receipt["candidate_file_url_sha256"] = SHARD_URL_SHA256_CONFIRMED
        else:
            if not SHARD_URL_CONFIRMED:
                raise ProbeError("Sample URL not yet confirmed; no dependency/network action")
            h5py, numpy, dependency_info = preflight_reader()
            receipt["reader_runtime"] = dependency_info
            receipt["reader_wheels_downloaded_and_imported_on_host"] = True
            receipt["status"] = "reader-preflight-passed"
            sample_info = bounded_download_and_read(h5py, numpy, receipt)
            receipt["first_sample"] = sample_info
            receipt["status"] = "first-sample-read-passed"
    except Exception as exc:
        receipt["status"] = "failed-closed"
        receipt["error_type"] = type(exc).__name__
        receipt["error"] = str(exc)[:1000]
        write_receipt(receipt)
        print(f"CAFES probe stopped safely: {receipt['error_type']}: {receipt['error']}", file=sys.stderr)
        return 1

    write_receipt(receipt)
    print(f"CAFES sample metadata receipt: {OUTPUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
