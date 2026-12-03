"""Rights-gated, bounded acquisition of one Materials Cloud NiO CUBE field."""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import math
import re
import tarfile
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
LOCK_PATH = ROOT / "electronic-pipeline" / "nio-projectors.json"
INITIAL_PREFIX_BYTES = 8 * 1024 * 1024
ALLOWED_ORIGINS = ("https://archive.materialscloud.org", "https://rgw.cscs.ch")
BOHR_ANGSTROM = 0.529177210903
SYMBOLS = {8: "O", 28: "Ni"}


class NioAcquisitionError(RuntimeError):
    pass


def load_cube_stream() -> Any:
    path = ROOT / "electronic-pipeline" / "cube_stream.py"
    spec = importlib.util.spec_from_file_location("crystaldeveloper_cube_stream_acquire", path)
    if spec is None or spec.loader is None:
        raise NioAcquisitionError("shared CUBE stream module could not be loaded")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _read_lock() -> dict[str, Any]:
    try:
        lock = json.loads(LOCK_PATH.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise NioAcquisitionError("NiO source lock is unavailable or invalid") from exc
    if lock.get("schema") != 1:
        raise NioAcquisitionError("NiO source lock schema is unsupported")
    source = lock.get("source", {})
    dataset = lock.get("dataset", {})
    if (source.get("recordId") != "8ag45-80d77"
            or source.get("doi") != "10.24435/materialscloud:zb-sz"
            or source.get("licenseId") != "cc-by-4.0"
            or dataset.get("providerId") != "materials-cloud-nio-spin-projectors"
            or dataset.get("unitsUnknown") is not True
            or dataset.get("probabilityAllowed") is not False
            or not isinstance(dataset.get("fields"), list)
            or len(dataset["fields"]) != 1):
        raise NioAcquisitionError("NiO identity, rights, capability, or one-field lock guard failed")
    field = dataset["fields"][0]
    if (field.get("memberBytes") != 127292914
            or field.get("sourceGridShape") != [213, 213, 213]
            or field.get("sourceAtomCount") != 572
            or not re.fullmatch(r"[a-f0-9]{64}", field.get("sourceMemberSha256", ""))
            or not re.fullmatch(r"[a-f0-9]{64}", field.get("sourceAtomFrameSha256", ""))
            or not re.fullmatch(r"[a-f0-9]{64}", field.get("displaySampleSha256F64LE", ""))):
        raise NioAcquisitionError("NiO field source lock is malformed")
    return lock


def _metadata_request(probe: Any, url: str, limit: int,
                      budget: Any) -> tuple[dict[str, Any], bytes]:
    metadata, body = probe.request(url, body_limit=limit, allowed_origins=ALLOWED_ORIGINS,
                                   timeout_seconds=60)
    budget.add(body, limit)
    if metadata.get("status") != 200 or not body:
        raise NioAcquisitionError(f"primary metadata request failed ({metadata.get('status')})")
    return metadata, body


def _geometry_xyz(summary: dict[str, Any]) -> dict[str, Any]:
    if summary.get("spatial_units_signal") not in {"bohr", "angstrom"}:
        raise NioAcquisitionError("selected CUBE spatial-unit signal is unsupported")
    factor = BOHR_ANGSTROM if summary["spatial_units_signal"] == "bohr" else 1.0
    atoms = summary["atom_frame"]
    lines = [str(len(atoms)),
             "Exact CUBE atom frame; coordinates converted to angstrom for the crystal geometry."]
    for atom in atoms:
        number = atom["atomic_number"]
        symbol = SYMBOLS.get(number)
        if symbol is None:
            raise NioAcquisitionError(f"atomic number {number} lacks a reviewed element mapping")
        x, y, z = atom["xyz"]
        lines.append(f"{symbol} {x * factor:.17g} {y * factor:.17g} {z * factor:.17g}")
    text = "\n".join(lines) + "\n"
    return {"format": "xyz", "data": text, "units": "angstrom",
            "sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
            "frameSHA256": summary["atom_frame_sha256"],
            "sourceUnitsSignal": summary["spatial_units_signal"]}


def _creator_names(record: dict[str, Any]) -> list[str]:
    names = []
    creators = record.get("metadata", {}).get("creators", [])
    for item in creators if isinstance(creators, list) else []:
        if not isinstance(item, dict):
            continue
        person = item.get("person_or_org")
        name = item.get("name")
        if not isinstance(name, str) and isinstance(person, dict):
            name = person.get("name")
        if isinstance(name, str) and name.strip():
            names.append(name.strip())
    return names


def acquire_nio(probe: Any, budget: Any) -> tuple[dict[str, bytes], dict[str, Any], dict[str, Any]]:
    """Fetch one rights-cleared record, stream one locked CUBE, and return a <=64^3 CUBE asset."""
    lock = _read_lock()
    source = lock["source"]
    dataset_lock = lock["dataset"]
    field_lock = dataset_lock["fields"][0]
    summary_report: dict[str, Any] = {
        "recordId": source["recordId"], "doi": source["doi"],
        "archiveName": source["archiveName"], "selectedMember": field_lock["memberName"],
        "status": "metadata_pending", "payloadMode": "single selected CUBE member",
        "fullArchiveMd5Verified": False,
    }
    metadata, body = _metadata_request(probe, source["apiUrl"], 2 * 1024 * 1024, budget)
    try:
        record = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise NioAcquisitionError("Materials Cloud primary metadata is not valid JSON") from exc
    record_id = record.get("id")
    doi = record.get("pids", {}).get("doi", {}).get("identifier")
    if record_id != source["recordId"] or doi != source["doi"]:
        raise NioAcquisitionError("Materials Cloud NiO record identity or DOI changed")
    if not probe.licensed_ccby(record):
        raise NioAcquisitionError("primary record metadata no longer confirms CC BY 4.0")
    files = probe.record_file_entries(record)
    archive = files.get(source["archiveName"])
    if (not isinstance(archive, dict) or archive.get("size") != source["archiveSizeBytes"]
            or archive.get("checksum") != source["archiveChecksum"]):
        raise NioAcquisitionError("primary archive size/checksum differs from the source lock")
    archive_url = probe.exact_download_url(archive, source["apiUrl"])
    creators = _creator_names(record)
    if not creators:
        raise NioAcquisitionError("Materials Cloud creator attribution is missing")
    summary_report.update({
        "metadataResponse": {key: value for key, value in metadata.items()},
        "recordTitle": record.get("metadata", {}).get("title"),
        "licenseId": "cc-by-4.0", "creators": creators,
        "archiveSizeBytes": archive["size"], "archiveChecksum": archive["checksum"],
        "archiveUrl": probe.url_summary(archive_url),
    })
    readme_meta, readme_body = _metadata_request(probe, source["readmeUrl"], 64 * 1024, budget)
    readme = readme_body.decode("utf-8", errors="replace")
    if "NiO.dn_000" not in readme or "cube" not in readme.lower():
        raise NioAcquisitionError("primary README no longer documents the selected NiO CUBE series")
    summary_report["readmeResponse"] = {key: value for key, value in readme_meta.items()}
    summary_report["readmeSha256"] = hashlib.sha256(readme_body).hexdigest()

    initial = min(INITIAL_PREFIX_BYTES, source["archiveSizeBytes"])
    range_meta, prefix = probe.request(
        archive_url, headers={"Range": f"bytes=0-{initial - 1}"}, body_limit=initial,
        allowed_origins=tuple(source["archiveAllowedOrigins"]),
        expected_range=(0, initial - 1, source["archiveSizeBytes"]), timeout_seconds=120)
    budget.add(prefix, initial)
    responses = [range_meta]
    if (range_meta.get("status") != 206
            or range_meta.get("content_range") != f"bytes 0-{initial - 1}/{source['archiveSizeBytes']}"
            or not prefix.startswith(b"\x1f\x8b")):
        raise NioAcquisitionError("first exact NiO archive range failed; archive not parsed")
    prefix = bytearray(prefix)

    cube_module = load_cube_stream()
    target_path = field_lock["memberName"]
    target_size = field_lock["memberBytes"]

    def scan(data: bytes) -> tuple[dict[str, Any], list[float]]:
        result: dict[str, Any] = {"membersSeen": []}
        try:
            with tarfile.open(fileobj=io.BytesIO(data), mode="r|gz") as archive_stream:
                for member in archive_stream:
                    if not member.isfile():
                        continue
                    kind = probe.classify_member(member.name)
                    result["membersSeen"].append({"name": member.name[:512],
                                                  "sizeBytes": member.size,
                                                  "kind": kind})
                    if kind == "code_or_executable":
                        result["status"] = "code_member_before_selected_cube_stopped"
                        return result, []
                    if member.name != target_path:
                        continue
                    if member.size != target_size or member.size > dataset_lock["maxMemberBytes"]:
                        result["status"] = "selected_member_size_changed"
                        return result, []
                    member_stream = archive_stream.extractfile(member)
                    if member_stream is None:
                        result["status"] = "selected_member_stream_missing"
                        return result, []
                    field_summary, sampled_values = cube_module.read_full_cube_summary(
                        member_stream, max_display_dim=dataset_lock["maxDisplayDimension"])
                    field_summary["tarMemberSizeBytes"] = member.size
                    field_summary["memberBytesMatchTarSize"] = (
                        field_summary.get("decompressed_member_bytes_read") == member.size)
                    result["fieldSummary"] = field_summary
                    if (field_summary.get("status") != "selected_cube_values_verified"
                            or field_summary.get("memberBytesMatchTarSize") is not True):
                        result["status"] = field_summary.get("status", "selected_member_unverified")
                        return result, sampled_values
                    if (field_summary.get("member_sha256") != field_lock["sourceMemberSha256"]
                            or field_summary.get("atom_frame_sha256") != field_lock["sourceAtomFrameSha256"]
                            or field_summary.get("display_grid", {}).get("sha256_f64_le")
                            != field_lock["displaySampleSha256F64LE"]
                            or field_summary.get("grid_shape") != field_lock["sourceGridShape"]
                            or field_summary.get("declared_atom_count") != field_lock["sourceAtomCount"]):
                        result["status"] = "selected_member_does_not_match_locked_source_evidence"
                        return result, sampled_values
                    result["status"] = "selected_cube_values_verified"
                    return result, sampled_values
        except (tarfile.TarError, OSError, EOFError) as exc:
            result["parseError"] = type(exc).__name__
        result["status"] = "selected_cube_not_found_in_bounded_prefix"
        return result, []

    scan_report, display_values = scan(prefix)
    if scan_report["status"] == "selected_cube_values_truncated":
        cap = min(source["maxArchivePrefixBytes"], source["archiveSizeBytes"])
        start, end = len(prefix), cap - 1
        if end < start:
            raise NioAcquisitionError("NiO prefix cap was exhausted before the selected field completed")
        extension, extension_body = probe.request(
            archive_url, headers={"Range": f"bytes={start}-{end}"}, body_limit=end - start + 1,
            allowed_origins=tuple(source["archiveAllowedOrigins"]),
            expected_range=(start, end, source["archiveSizeBytes"]), timeout_seconds=240)
        budget.add(extension_body, end - start + 1)
        responses.append(extension)
        if (extension.get("status") != 206
                or extension.get("content_range") !=
                f"bytes {start}-{end}/{source['archiveSizeBytes']}" ):
            raise NioAcquisitionError("NiO continuation range was not exact")
        prefix.extend(extension_body)
        scan_report, display_values = scan(prefix)
    summary_report["rangeResponses"] = responses
    summary_report["cumulativeArchivePrefixBytes"] = len(prefix)
    summary_report["archivePrefixCapBytes"] = source["maxArchivePrefixBytes"]
    summary_report["membersSeenBeforeSelection"] = scan_report.get("membersSeen", [])
    summary_report["status"] = scan_report.get("status")
    if scan_report.get("status") != "selected_cube_values_verified":
        summary_report["fieldSummary"] = scan_report.get("fieldSummary")
        raise NioAcquisitionError(f"NiO selected cube verification failed ({scan_report.get('status')})")
    field_summary = scan_report["fieldSummary"]
    summary_report["fieldSummary"] = {key: value for key, value in field_summary.items()
                                       if key != "atom_frame"}
    summary_report["fieldSummary"]["atomFrameRowsOmittedFromReceipt"] = len(field_summary["atom_frame"])
    summary_report["displaySampleValuesWrittenToEvidence"] = False
    if len(display_values) != math.prod(dataset_lock["outputGridShape"]):
        raise NioAcquisitionError("NiO display sample shape does not match the source lock")
    sample_minimum = min(display_values)
    sample_maximum = max(display_values)

    derived = cube_module.display_cube_gzip(
        field_summary, display_values,
        comment=("NiO spin-down Wannier/projector field 1; exact stride sample; "
                 f"source DOI {source['doi']}; source units not supplied."))
    if len(derived) > 16 * 1024 * 1024:
        raise NioAcquisitionError("derived NiO CUBE exceeds its 16 MiB compressed-output ceiling")
    output_sha = hashlib.sha256(derived).hexdigest()
    output_text_sha = None
    import gzip
    plain = gzip.decompress(derived)
    if len(plain) > 32 * 1024 * 1024:
        raise NioAcquisitionError("derived NiO CUBE exceeds the viewer's 32 MiB text-input ceiling")
    output_text_sha = hashlib.sha256(plain).hexdigest()
    geometry = _geometry_xyz(field_summary)
    source_info = {
        "provider": source["provider"], "id": source["recordId"],
        "url": source["recordUrl"], "doi": source["doi"], "license": source["license"],
        "creators": creators,
    }
    source_rows = len(field_summary["atom_frame"])
    axes_bohr = field_summary["axes"]
    if field_summary["spatial_units_signal"] == "angstrom":
        axes_bohr = [[value / BOHR_ANGSTROM for value in axis] for axis in axes_bohr]
        origin_bohr = [value / BOHR_ANGSTROM for value in field_summary["origin"]]
    else:
        origin_bohr = list(field_summary["origin"])
    stride = dataset_lock["axisStride"]
    sample_grid = {
        "size": list(dataset_lock["outputGridShape"]),
        "originBohr": origin_bohr,
        "axesBohr": [[component * stride[index] for component in axis]
                     for index, axis in enumerate(axes_bohr)],
        "axisStride": list(stride),
        "sourceSize": list(field_summary["grid_shape"]),
        "sourceSpatialUnits": field_summary["spatial_units_signal"],
        "spatialUnitsInterpretation": field_summary["spatial_units_confidence"],
    }
    output_file = dataset_lock["outputFile"]
    if (not isinstance(output_file, str) or output_file.startswith("/")
            or "\\" in output_file or any(part in ("", ".", "..") for part in output_file.split("/"))):
        raise NioAcquisitionError("NiO output field path is not safe")
    dataset = {
        "id": dataset_lock["id"], "providerId": dataset_lock["providerId"],
        "name": dataset_lock["name"], "formula": dataset_lock["formula"],
        "kind": dataset_lock["kind"], "method": dataset_lock["method"],
        "source": source_info, "license": source["license"], "geometry": geometry,
        "provenance": {
            "kind": "retrieved-data",
            "description": "Source record README lists the NiO down-spin CUBE series; Wannier90 documents these files as real-space Wannier-function fields. This deposit does not report scalar units, MO energy, occupation, or a HOMO designation.",
            "sourceUrl": source["recordUrl"], "sourceMember": field_lock["memberName"],
            "sourceMemberSHA256": field_summary["member_sha256"],
            "sourceArchiveSizeBytes": source["archiveSizeBytes"],
            "sourceArchiveChecksumMetadata": source["archiveChecksum"],
            "fullSourceArchiveChecksumVerified": False,
            "changes": ("Selected one exact CUBE member using bounded HTTP ranges; retained every fourth source voxel on each axis without interpolation or value scaling; preserved all 572 CUBE atom rows and the oblique field axes. Output is a deterministic gzip CUBE derived on the hosted runner."),
            "sourceFrameSHA256": field_summary["atom_frame_sha256"],
            "sourceGridSize": field_summary["grid_shape"],
            "sampleGridSize": sample_grid["size"], "axisStride": list(stride),
            "sourceSpatialUnitsSignal": field_summary["spatial_units_signal"],
            "spatialUnitsInterpretation": field_summary["spatial_units_confidence"],
            "rawDeclaredScalarUnits": None, "unitsUnknown": True,
            "probabilityAllowed": False,
            "sourceValuesChanged": False,
            "wannier90Reference": "https://wannier90.readthedocs.io/en/stable/user_guide/wannier90/files/",
        },
        "references": [source["recordUrl"], f"https://doi.org/{source['doi']}",
                       "https://wannier90.readthedocs.io/en/stable/user_guide/wannier90/files/"],
        "fields": [{
            "id": field_lock["id"], "label": dataset_lock["displayLabelTemplate"].format(index=1),
            "displayLabel": dataset_lock["displayLabelTemplate"].format(index=1),
            "quantity": dataset_lock["fieldQuantity"], "orbitalKind": dataset_lock["orbitalKind"],
            "file": output_file, "compression": "gzip", "bytes": len(derived),
            "sha256": output_sha, "textBytes": len(plain), "textSHA256": output_text_sha,
            "units": dataset_lock["valueUnits"], "rawDeclaredScalarUnits": None,
            "unitsUnknown": True, "probabilityAllowed": False,
            "spatialUnits": "bohr", "spatialUnitsConfidence": field_summary["spatial_units_confidence"],
            "defaultIsovalue": None, "grid": sample_grid,
            "minimum": sample_minimum, "maximum": sample_maximum,
            "sourceMember": field_lock["memberName"],
            "sourceMemberSHA256": field_summary["member_sha256"],
            "geometryFrameSHA256": field_summary["atom_frame_sha256"],
            "sourceGridShape": field_summary["grid_shape"],
            "displayGridSHA256F64LE": field_summary["display_grid"]["sha256_f64_le"],
            "sourceMinimum": field_summary["minimum"], "sourceMaximum": field_summary["maximum"],
            "displayGridMinimum": sample_minimum, "displayGridMaximum": sample_maximum,
        }],
    }
    summary_report["derivedAsset"] = {
        "file": output_file, "bytes": len(derived), "sha256": output_sha,
        "textBytes": len(plain), "textSha256": output_text_sha,
        "gridShape": sample_grid["size"], "axisStride": list(stride),
        "displayVoxelCount": len(display_values), "displayValuesWrittenToEvidence": False,
        "atomCount": source_rows, "atomFrameSha256": field_summary["atom_frame_sha256"],
    }
    summary_report["status"] = "selected_spin_down_wannier_field_verified_and_sampled"
    return {output_file: derived}, dataset, summary_report
