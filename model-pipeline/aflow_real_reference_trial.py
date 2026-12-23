"""Bounded source-bound AFLOW-XtalFinder reference trial.

Reads six existing CC BY 4.0 JARVIS records and writes only hashes and
predeclared-label outcomes. AFLOW execution is intended for the reviewed,
network-isolated hosted workflow only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import aflow_xtalfinder_synthetic_trial as common


ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955"
SHARD = PACK / "structures/structures_000_bb9b5e88b383c3fc.json"
POLICY = ROOT / "model-pipeline/aflow-real-reference-policy.json"
REPORT = ROOT / "aflow-real-reference-evidence/report.json"
SHARD_SHA256 = "bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1"
MANIFEST_SHA256 = "1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3"
SNAPSHOT_SHA256 = "f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5"
PER_CALL_SECONDS = 60
MAX_TRIAL_SECONDS = 600
PROTOCOL = "species-site-block-sort-v1"
RECORDS = (
    {"id": "JVASP-23862", "formula": "NaCl", "expected": "AB_cF8_225_a_b-001", "contrastId": "JVASP-8555", "contrast": "AB_cP2_221_a_b-002", "canonical": "7aed203264c0aa8f2922bd2cb47dcfe9ae1f405a00158703ccdcacb8861e8e47"},
    {"id": "JVASP-8555", "formula": "NaCl", "expected": "AB_cP2_221_a_b-002", "contrastId": "JVASP-23862", "contrast": "AB_cF8_225_a_b-001", "canonical": "93a450b98e6d2a358025568882cbcde400bc559a1ec245a6c9a20895f4551f2d"},
    {"id": "JVASP-7923", "formula": "ZnO", "expected": "AB_cF8_216_a_c-001", "contrastId": "JVASP-1195", "contrast": "AB_hP4_186_b_b-001", "canonical": "4a614c53b1c0cbf90a04a733c8e62aa97fb64ba31c896ff3b0c37394bac03b3b"},
    {"id": "JVASP-1195", "formula": "ZnO", "expected": "AB_hP4_186_b_b-001", "contrastId": "JVASP-7923", "contrast": "AB_cF8_216_a_c-001", "canonical": "1c56679744eaab07f0eb2f371bc5af65c47ed5812bdbe1a465088236cd2b8751"},
    {"id": "JVASP-5", "formula": "TiO2", "expected": "A2B_tP6_136_f_a-001", "contrastId": "JVASP-104", "contrast": "A2B_tI12_141_e_a-001", "canonical": "2ed9119234f45920df542c72d2d4b3d4013879f32905374c6e1635d4d292ec60"},
    {"id": "JVASP-104", "formula": "TiO2", "expected": "A2B_tI12_141_e_a-001", "contrastId": "JVASP-5", "contrast": "A2B_tP6_136_f_a-001", "canonical": "9e577ab5bea1f325a33589fb963b4234cfc0bf5e720866f8071b3036b5df0c21"},
)
SOURCE_FILES = (
    "model-pipeline/aflow_real_reference_trial.py",
    "model-pipeline/aflow-real-reference-policy.json",
    "tests/model-training/test_aflow_real_reference_trial.py",
    ".github/workflows/aflow-real-reference.yml",
    "model-pipeline/aflow_xtalfinder_synthetic_trial.py",
    "policy/action-pins.json",
    "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/manifest.json",
    "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json",
)
EXECUTABLE_PATHS = (
    "usr/bin/aflow",
    "usr/local/bin/aflow",
    "usr/lib/aflow/aflow",
)


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _canonical_record_hash(record: object) -> str:
    payload = json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                         allow_nan=False).encode("utf-8")
    return _digest(payload)


def _number(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("coordinate-not-numeric")
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("coordinate-not-finite")
    return result


def _fmt(value: object) -> str:
    return format(_number(value), ".17g")


def _record_id(record: dict[str, object]) -> str:
    identifier = record.get("id")
    if not isinstance(identifier, str) or not identifier.endswith(":structure"):
        raise ValueError("record-id-invalid")
    parts = identifier.split(":")
    if len(parts) < 4 or not re.fullmatch(r"JVASP-[0-9]+", parts[-2]):
        raise ValueError("record-id-unsupported")
    return parts[-2]


def _poscar_and_binding(record: dict[str, object]) -> tuple[bytes, str]:
    lattice = record.get("lattice")
    if not isinstance(lattice, dict) or lattice.get("convention") != "row_vectors" or lattice.get("unit") != "angstrom":
        raise ValueError("lattice-metadata-unsupported")
    vectors = lattice.get("vectors")
    if not isinstance(vectors, list) or len(vectors) != 3 or any(not isinstance(row, list) or len(row) != 3 for row in vectors):
        raise ValueError("lattice-shape-invalid")
    periodic = record.get("periodic")
    if periodic != [True, True, True]:
        raise ValueError("periodicity-unsupported")
    coordinate_mode = record.get("coordinateMode", "direct")
    if coordinate_mode not in ("direct", "cartesian"):
        raise ValueError("coordinate-mode-unsupported")
    coordinate_field = "fractional" if coordinate_mode == "direct" else "cartesian"
    sites = record.get("sites")
    if not isinstance(sites, list) or not sites:
        raise ValueError("sites-invalid")
    normalized: list[tuple[str, str, list[object]]] = []
    seen_ids: set[str] = set()
    for site in sites:
        if not isinstance(site, dict):
            raise ValueError("site-invalid")
        site_id = site.get("id")
        if not isinstance(site_id, str) or not site_id or site_id in seen_ids:
            raise ValueError("site-id-invalid")
        seen_ids.add(site_id)
        species = site.get("species")
        if not isinstance(species, list) or len(species) != 1 or not isinstance(species[0], dict):
            raise ValueError("site-occupancy-unsupported")
        element = species[0].get("element")
        if not isinstance(element, str) or not re.fullmatch(r"[A-Z][a-z]?$", element) or _number(species[0].get("occupancy")) != 1.0:
            raise ValueError("site-species-unsupported")
        coordinates = site.get(coordinate_field)
        other_field = "cartesian" if coordinate_field == "fractional" else "fractional"
        if other_field in site or not isinstance(coordinates, list) or len(coordinates) != 3:
            raise ValueError("coordinate-shape-invalid")
        for value in coordinates:
            _number(value)
        normalized.append((element, site_id, coordinates))
    # Stable sort only moves complete site rows into deterministic species blocks.
    normalized.sort(key=lambda row: row[0])
    species_order: list[str] = []
    counts: list[int] = []
    for element, _, _ in normalized:
        if not species_order or species_order[-1] != element:
            species_order.append(element)
            counts.append(1)
        else:
            counts[-1] += 1
    binding = [{"siteId": site_id, "element": element,
                coordinate_field: [_fmt(value) for value in coordinates]}
               for element, site_id, coordinates in normalized]
    binding_bytes = json.dumps(binding, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    lines = ["AFLOW JARVIS reference input", "1.0"]
    lines.extend("  ".join(_fmt(value) for value in row) for row in vectors)
    lines.append("  ".join(species_order))
    lines.append("  ".join(str(value) for value in counts))
    # POSCAR scale 1 preserves Cartesian angstrom coordinates and lattice vectors.
    lines.append("Direct" if coordinate_mode == "direct" else "Cartesian")
    lines.extend("  ".join(_fmt(value) for value in coordinates) for _, _, coordinates in normalized)
    return ("\n".join(lines) + "\n").encode("ascii"), _digest(binding_bytes)


def _record_index() -> tuple[dict[str, dict[str, object]], dict[str, dict[str, str]]]:
    manifest = PACK / "manifest.json"
    if _digest(manifest.read_bytes()) != MANIFEST_SHA256:
        raise ValueError("source-manifest-hash-mismatch")
    raw = SHARD.read_bytes()
    if _digest(raw) != SHARD_SHA256:
        raise ValueError("source-shard-hash-mismatch")
    parsed = json.loads(raw)
    if not isinstance(parsed, list) or len(parsed) != 28:
        raise ValueError("source-shard-shape-mismatch")
    found: dict[str, dict[str, object]] = {}
    details = {}
    for record in parsed:
        if not isinstance(record, dict):
            continue
        key = _record_id(record)
        if key in {item["id"] for item in RECORDS}:
            found[key] = record
    if set(found) != {item["id"] for item in RECORDS}:
        raise ValueError("source-record-set-mismatch")
    for spec in RECORDS:
        record = found[spec["id"]]
        observed = _canonical_record_hash(record)
        if observed != spec["canonical"]:
            raise ValueError("canonical-record-hash-mismatch")
        details[spec["id"]] = {"expected": spec["canonical"], "observed": observed}
    return found, details


def _parse_matches(stdout: str) -> tuple[str, ...] | None:
    try:
        data = json.loads(stdout)
    except (json.JSONDecodeError, TypeError):
        return None
    if not isinstance(data, list) or not data:
        return None
    names: list[str] = []
    for group in data:
        if not isinstance(group, dict):
            return None
        representative = group.get("structure_representative")
        duplicates = group.get("structures_duplicate")
        if not isinstance(representative, dict) or not isinstance(representative.get("name"), str):
            return None
        if not isinstance(duplicates, list):
            return None
        names.append(representative["name"])
        for duplicate in duplicates:
            if not isinstance(duplicate, dict) or not isinstance(duplicate.get("name"), str):
                return None
            misfit = duplicate.get("misfit")
            if isinstance(misfit, bool) or not isinstance(misfit, (int, float)) or not math.isfinite(float(misfit)):
                return None
            names.append(duplicate["name"])
    return tuple(names)



def _output_diagnostic(stdout: str) -> dict[str, object]:
    """Bounded untrusted field shapes and label-like names, never raw output."""
    def shape(value):
        if value is None: return "null"
        if isinstance(value, bool): return "boolean"
        if isinstance(value, str): return "string"
        if isinstance(value, list): return "array"
        if isinstance(value, dict): return "object"
        if isinstance(value, (int, float)): return "number"
        return "other"
    def safe_name(value):
        return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,95}", value) else None
    if not stdout.strip():
        return {"shape": "empty-output"}
    try:
        data = json.loads(stdout)
    except (ValueError, RecursionError):
        return {"shape": "non-json"}
    if not isinstance(data, list):
        return {"shape": "root-" + shape(data)}
    if not data:
        return {"shape": "empty-array"}
    if len(data) > 4096:
        return {"shape": "group-count-bound"}
    fields, examples = {}, {}
    def observe(key, value):
        fields[key + ":" + shape(value)] = fields.get(key + ":" + shape(value), 0) + 1
        name = safe_name(value)
        if key in ("representativeName", "duplicateName", "designatedLabel", "matchingLabelsItem") and name and name not in examples.setdefault(key, []) and len(examples[key]) < 3:
            examples[key].append(name)
    for group in data:
        if not isinstance(group, dict):
            observe("group", group)
            continue
        rep = group.get("structure_representative")
        observe("representative", rep)
        if isinstance(rep, dict):
            observe("representativeName", rep.get("name"))
        duplicates = group.get("structures_duplicate")
        observe("duplicates", duplicates)
        if isinstance(duplicates, list):
            for item in duplicates[:4096]:
                observe("duplicate", item)
                if isinstance(item, dict):
                    observe("duplicateName", item.get("name"))
                    observe("duplicateMisfit", item.get("misfit"))
        for key, label in (("aflow_prototype_label", "designatedLabel"),
                           ("matching_aflow_prototypes", "matchingLabels")):
            if key not in group:
                fields[label + ":absent"] = fields.get(label + ":absent", 0) + 1
                continue
            value = group[key]
            observe(label, value)
            if isinstance(value, list):
                for item in value[:4096]:
                    observe(label + "Item", item)
    return {"shape": "array", "fields": fields, "examples": examples}


def _set_limited_child(memory_bytes: int) -> None:
    common._set_child_file_limit()
    if common.resource is None or memory_bytes <= 0:
        raise RuntimeError("memory-limit-unavailable")
    common.resource.setrlimit(common.resource.RLIMIT_AS, (memory_bytes, memory_bytes))


def _start_matches(executable: Path, poscar: Path, home: Path, deadline: float, memory_bytes: int):
    """Start one bounded catalog query in an isolated per-call working directory."""
    if time.monotonic() >= deadline:
        return None, {"state": "trial-deadline", "callAttempted": False}
    command = [str(executable), "--compare2prototypes", "--catalog=aflow", "--print=json",
               "--screen_only", "--quiet", "--np=1", "--misfit_match=0.1",
               "--misfit_family=0.2", "--optimize_match"]
    call_home = tempfile.TemporaryDirectory(prefix="aflow-call-", dir=home)
    stdout_file, stderr_file = tempfile.TemporaryFile(), tempfile.TemporaryFile()
    env = {"PATH": "/usr/bin:/bin", "HOME": call_home.name, "LANG": "C",
           "LC_ALL": "C", "TMPDIR": call_home.name}
    try:
        with poscar.open("rb") as stdin_file:
            process = subprocess.Popen(command, stdin=stdin_file, cwd=call_home.name, env=env,
                stdout=stdout_file, stderr=stderr_file, start_new_session=True,
                preexec_fn=lambda: _set_limited_child(memory_bytes))
    except (OSError, RuntimeError, subprocess.SubprocessError):
        stdout_file.close()
        stderr_file.close()
        call_home.cleanup()
        return None, {"state": "process-start-failed", "callAttempted": False}
    return {"process": process, "stdout": stdout_file, "stderr": stderr_file,
            "home": call_home, "started": time.monotonic()}, None


def _close_matches(handle):
    handle["stdout"].close()
    handle["stderr"].close()
    handle["home"].cleanup()


def _stop_matches(handle, state):
    process = handle["process"]
    common._kill_process_group(process.pid)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        state = "timeout-kill-unconfirmed"
    finally:
        _close_matches(handle)
    return {"state": state, "callAttempted": True}


def _finish_matches_if_complete(handle):
    process = handle["process"]
    if process.poll() is None:
        return None
    common._kill_process_group(process.pid)
    try:
        process.wait(timeout=5)
        out_size = handle["stdout"].seek(0, 2)
        err_size = handle["stderr"].seek(0, 2)
        if common._output_limit_hit(out_size, err_size):
            return {"state": "output-limit", "callAttempted": True}
        if process.returncode != 0:
            return {"state": "nonzero-exit", "callAttempted": True, "returnCode": process.returncode}
        handle["stdout"].seek(0)
        stdout = handle["stdout"].read(common.MAX_OUTPUT_BYTES).decode("utf-8", errors="replace")
        diagnostic = _output_diagnostic(stdout)
        names = _parse_matches(stdout)
        if names is None:
            return {"state": "malformed-or-empty-json", "callAttempted": True, "diagnostic": diagnostic}
        return {"state": "matches-observed", "callAttempted": True, "prototypeNames": names, "diagnostic": diagnostic}
    except subprocess.TimeoutExpired:
        return {"state": "reap-unconfirmed", "callAttempted": True}
    finally:
        _close_matches(handle)


def _run_input(executable: Path, poscar: Path, home: Path, deadline: float) -> dict[str, object]:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return {"state": "trial-deadline", "callAttempted": False}
    command = [str(executable), "--compare2prototypes", "--catalog=aflow", "--print=json",
               "--screen_only", "--quiet", "--np=1", "--misfit_match=0.1",
               "--misfit_family=0.2", "--optimize_match"]
    env = {"PATH": "/usr/bin:/bin", "HOME": str(home), "LANG": "C", "LC_ALL": "C", "TMPDIR": str(home)}
    started = time.monotonic()
    with poscar.open("rb") as stdin_file, tempfile.TemporaryFile() as stdout_file, tempfile.TemporaryFile() as stderr_file:
        try:
            process = subprocess.Popen(command, stdin=stdin_file, cwd=home, env=env, stdout=stdout_file,
                                       stderr=stderr_file, start_new_session=True,
                                       preexec_fn=common._set_child_file_limit)
        except (OSError, RuntimeError):
            return {"state": "process-start-failed", "callAttempted": False}
        try:
            return_code = process.wait(timeout=min(PER_CALL_SECONDS, remaining))
        except subprocess.TimeoutExpired:
            common._kill_process_group(process.pid)
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                return {"state": "timeout-kill-unconfirmed", "callAttempted": True}
            return {"state": "call-timeout", "callAttempted": True}
        finally:
            common._kill_process_group(process.pid)
        out_size, err_size = stdout_file.tell(), stderr_file.tell()
        if common._output_limit_hit(out_size, err_size):
            return {"state": "output-limit", "callAttempted": True}
        stdout_file.seek(0)
        stdout = stdout_file.read(common.MAX_OUTPUT_BYTES).decode("utf-8", errors="replace")
    if return_code != 0:
        return {"state": "nonzero-exit", "callAttempted": True, "returnCode": return_code}
    names = _parse_matches(stdout)
    if names is None:
        return {"state": "malformed-or-empty-json", "callAttempted": True}
    spec_id = poscar.stem.removeprefix("record-")
    spec = next(item for item in RECORDS if item["id"] == spec_id)
    if spec["expected"] in names:
        state = "candidate-label-hit"
    else:
        state = "candidate-label-mismatch"
    return {"state": state, "callAttempted": True,
            "candidateHit": spec["expected"] in names,
            "contrastHit": spec["contrast"] in names}


def _source_hashes() -> dict[str, str]:
    missing = [path for path in SOURCE_FILES if not (ROOT / path).is_file()]
    if missing:
        raise FileNotFoundError("required-source-files-missing:" + ",".join(missing))
    return {path: _digest((ROOT / path).read_bytes()) for path in SOURCE_FILES}


def _emit(report: dict[str, object], exit_code: int) -> None:
    encoded = json.dumps(report, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    if len(encoded.encode("utf-8")) + 1 > common.MAX_REPORT_BYTES:
        report = {"schemaVersion": 1, "kind": "aflow-real-reference-trial",
                  "trialState": "report-size-limit", "sourceHashes": report.get("sourceHashes", {}),
                  "sourceRepository": report.get("sourceRepository"),
                  "sourceCommit": report.get("sourceCommit"),
                  "sourceRef": report.get("sourceRef"),
                  "workflowRunId": report.get("workflowRunId"),
                  "workflowRunAttempt": report.get("workflowRunAttempt"),
                  "noScientificAcceptance": True}
        encoded = json.dumps(report, sort_keys=True, separators=(",", ":"))
        exit_code = 2
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(encoded + "\n", encoding="utf-8", newline="\n")
    print(encoded)
    raise SystemExit(exit_code)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--deb", required=True, type=Path)
    parser.add_argument("--metadata-only", action="store_true")
    parser.add_argument("--network-isolation", choices=("netns", "unavailable"), required=True)
    args = parser.parse_args()
    runtime, runtime_error = common._runtime_identity(args.network_isolation)
    identity = {
        "sourceRepository": runtime.get("repository"),
        "sourceCommit": runtime.get("commit"),
        "sourceRef": runtime.get("ref"),
        "workflowRunId": runtime.get("runId"),
        "workflowRunAttempt": runtime.get("runAttempt"),
    }
    try:
        source_hashes = _source_hashes()
        source_hash_error = None
    except OSError:
        source_hashes = {}
        source_hash_error = "required-source-hash-unavailable"
    report: dict[str, object] = {
        "schemaVersion": 1, "kind": "aflow-real-reference-trial",
        "protocol": "aflow-v4.1-six-record-prototype-reference-v1",
        "trialState": "preparation-only-not-published-or-dispatched",
        **identity,
        "sourceSnapshotSha256": SNAPSHOT_SHA256, "sourceShardSha256Expected": SHARD_SHA256,
        "sourceHashes": source_hashes, "sourceHashPathsExpected": list(SOURCE_FILES),
        "sourceHashValidation": "passed" if source_hash_error is None else source_hash_error,
        "runtimeIdentity": runtime,
        "runtimeGuard": "passed" if runtime_error is None else runtime_error,
        "artifact": {"sha256Expected": common.DEB_SHA256, "bytesExpected": common.DEB_BYTES_EXPECTED},
        "catalog": "aflow", "normalizationProtocol": PROTOCOL,
        "cliCallsPlanned": 6, "cliCallsAttempted": 0, "records": [],
        "contrasts": [], "scientificAcceptance": False, "modelAdmission": False,
        "cohortRead": False,
        "limits": ["source-computed JARVIS metadata only; no experimental phase truth",
                   "six comparisons cannot establish cohort coverage or universal sensitivity",
                   "only exact full AFLOW labels are counted; no outcome-based label normalization"],
    }
    if source_hash_error is not None:
        report["trialState"] = "source-hash-failed"
    try:
        records, record_hashes = _record_index()
        report["sourceShardSha256Observed"] = _digest(SHARD.read_bytes())
    except (OSError, ValueError, json.JSONDecodeError) as error:
        report["trialState"] = "source-validation-failed"
        report["sourceValidationError"] = str(error)[:80]
        _emit(report, 2)
    artifact_metadata, dependencies, artifact_error = common._deb_metadata(args.deb)
    if artifact_error is not None:
        report["trialState"] = "artifact-preflight-failed"
    report["artifact"].update({"validation": artifact_error or "sha256-size-package-verified",
                               "sha256Observed": (_digest(args.deb.read_bytes())
                                                  if args.deb.is_file() and args.deb.stat().st_size <= common.DEB_BYTES_UPPER_BOUND
                                                  else None),
                               "bytesObserved": args.deb.stat().st_size if args.deb.is_file() else None,
                               "packageVersion": artifact_metadata.get("Version", "unknown"),
                               "architecture": artifact_metadata.get("Architecture", "unknown"),
                               "dependencies": dependencies,
                               "dependencyClosureNote": "metadata absence is not treated as runtime closure proof"})
    rows = []
    normalized_by_id: dict[str, tuple[bytes, str]] = {}
    for spec in RECORDS:
        poscar, binding_hash = _poscar_and_binding(records[spec["id"]])
        normalized_by_id[spec["id"]] = (poscar, binding_hash)
        rows.append({"recordId": spec["id"], "formula": spec["formula"],
                     "canonicalRecordSha256Expected": record_hashes[spec["id"]]["expected"],
                     "canonicalRecordSha256Observed": record_hashes[spec["id"]]["observed"],
                     "normalizedPoscarSha256": _digest(poscar), "siteBindingSha256": binding_hash,
                     "expectedCandidateLabel": spec["expected"], "contrastRecordId": spec["contrastId"],
                     "contrastLabel": spec["contrast"], "state": "unknown",
                     "candidateLabelHit": None, "contrastLabelHit": None})
    report["records"] = rows
    runnable = (not args.metadata_only and artifact_error is None and runtime_error is None
                and source_hash_error is None
                and args.network_isolation == "netns" and common.resource is not None)
    if runnable:
        deadline = time.monotonic() + MAX_TRIAL_SECONDS
        with tempfile.TemporaryDirectory(prefix="aflow-real-reference-") as scratch:
            scratch_path = Path(scratch)
            extracted = scratch_path / "pkg"
            extracted.mkdir(mode=0o700)
            try:
                subprocess.run(["dpkg-deb", "-x", str(args.deb), str(extracted)], check=True,
                               capture_output=True, timeout=60, env={"PATH": "/usr/bin:/bin", "LANG": "C"})
            except (OSError, subprocess.SubprocessError, ValueError):
                runnable = False
                report["trialState"] = "artifact-extraction-failed"
            if runnable:
                expected_paths = tuple(extracted / relative for relative in EXECUTABLE_PATHS)
                executables = [path for path in expected_paths if path.is_file() and os.access(path, os.X_OK)]
                if len(executables) != 1:
                    runnable = False
                    report["trialState"] = "executable-path-unknown"
                else:
                    executable = executables[0]
                    report["artifact"]["executablePath"] = executable.relative_to(extracted).as_posix()
                    report["trialState"] = "prototype-comparison-running"
                    for spec, row in zip(RECORDS, rows):
                        if time.monotonic() >= deadline:
                            row["state"] = "trial-deadline"
                            continue
                        poscar_data, _ = normalized_by_id[spec["id"]]
                        poscar_path = scratch_path / f"record-{spec['id']}.poscar"
                        poscar_path.write_bytes(poscar_data)
                        result = _run_input(executable, poscar_path, scratch_path, deadline)
                        report["cliCallsAttempted"] += int(result.get("callAttempted", False))
                        row["state"] = result["state"]
                        row["candidateLabelHit"] = result.get("candidateHit")
                        row["contrastLabelHit"] = result.get("contrastHit")
                    report["trialState"] = (
                        "prototype-comparison-observed"
                        if report["cliCallsAttempted"] == len(RECORDS)
                        and all(row["state"] in ("candidate-label-hit", "candidate-label-mismatch") for row in rows)
                        else "prototype-comparison-incomplete"
                    )
    if not runnable and report["trialState"] == "preparation-only-not-published-or-dispatched":
        report["trialState"] = "metadata-only-or-isolation-unavailable"
    by_id = {row["recordId"]: row for row in rows}
    contrast_rows = []
    for first, second, name in (("JVASP-23862", "JVASP-8555", "NaCl"),
                                ("JVASP-7923", "JVASP-1195", "ZnO"),
                                ("JVASP-5", "JVASP-104", "TiO2")):
        a, b = by_id[first], by_id[second]
        known = a["candidateLabelHit"] is not None and b["candidateLabelHit"] is not None
        passed = (known and a["candidateLabelHit"] and b["candidateLabelHit"]
                  and a["contrastLabelHit"] is False and b["contrastLabelHit"] is False)
        contrast_rows.append({"formula": name, "recordIds": [first, second],
                              "state": "expected-labels-and-exclusions-observed" if passed else
                                      ("mismatch" if known else "unknown")})
    report["contrasts"] = contrast_rows
    report["counts"] = {
        "records": len(rows), "candidateHits": sum(row["candidateLabelHit"] is True for row in rows),
        "candidateMismatches": sum(row["state"] == "candidate-label-mismatch" for row in rows),
        "unknownRecords": sum(row["candidateLabelHit"] is None for row in rows),
        "contrastChecks": len(contrast_rows),
        "contrastPassed": sum(item["state"] == "expected-labels-and-exclusions-observed" for item in contrast_rows),
        "contrastUnknown": sum(item["state"] == "unknown" for item in contrast_rows),
    }
    report["expectationsAllObserved"] = (
        len(rows) == len(RECORDS)
        and report["cliCallsAttempted"] == len(RECORDS)
        and all(row["state"] == "candidate-label-hit" for row in rows)
        and all(row["candidateLabelHit"] is True and row["contrastLabelHit"] is False for row in rows)
        and len(contrast_rows) == 3
        and all(item["state"] == "expected-labels-and-exclusions-observed" for item in contrast_rows)
    )
    _emit(report, 0 if report["expectationsAllObserved"] else 1)


if __name__ == "__main__":
    main()
