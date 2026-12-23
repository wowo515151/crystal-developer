"""One hosted, label-blind structural grouping feasibility trial."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
POLICY_PATH = ROOT / "model-pipeline/broad-cohort-grouping-policy.json"
REPORT_PATH = ROOT / "broad-cohort-grouping-evidence/report.json"
WORKFLOW_REF = "wowo515151/crystal-developer/.github/workflows/broad-cohort-grouping.yml@refs/heads/main"
SOURCE_HASH_PATHS = (
    "model-pipeline/broad-cohort-grouping-policy.json",
    "model-pipeline/broad_cohort_grouping.py",
    "model-pipeline/broad_cohort_grouping_core.py",
    "tests/model-training/test_broad_cohort_grouping.py",
    "tests/model-training/test_broad_cohort_grouping_core.py",
    ".github/workflows/broad-cohort-grouping.yml",
    "model-pipeline/aflow_real_reference_trial.py",
    "model-pipeline/aflow_xtalfinder_synthetic_trial.py",
    "tests/model-training/test_aflow_real_reference_trial.py",
    "tests/model-training/test_aflow_xtalfinder_synthetic_trial.py",
)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


BASE = owned("cd_grouping_existing_broad_feasibility", "model-pipeline/broad_nonchalcogen_feasibility.py")
CORE = owned("cd_broad_cohort_grouping_core", "model-pipeline/broad_cohort_grouping_core.py")
AFLOW = owned("cd_grouping_aflow_runner", "model-pipeline/aflow_real_reference_trial.py")
COMMON = AFLOW.common
AUDIT, PANELS, CONTROLLER = BASE.AUDIT, BASE.PANELS, BASE.CONTROLLER


class GroupingError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def fail(code):
    raise GroupingError(code)


def load_policy():
    raw = POLICY_PATH.read_bytes()
    if len(raw) > 65536:
        fail("POLICY_SIZE_BOUND")
    policy = json.loads(raw.decode("utf-8"), object_pairs_hook=AUDIT._unique)
    if policy.get("schemaVersion") != 1 or policy.get("state") != "review-ready-not-dispatched":
        fail("POLICY_STATE")
    return policy


def source_hashes():
    inherited = tuple(dict.fromkeys(BASE.SOURCE_HASH_PATHS + SOURCE_HASH_PATHS))
    return {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in inherited}


def structural_population(records, split_policy, elements, refs, assignment_source, expected_count):
    prepared, source_count, nonfunctional, rejected, outside, ref_candidates = [], 0, 0, {}, 0, 0
    allowed = set(BASE.load_broad_policy()["domain"]["elements"])
    for ordinal, record in enumerate(records):
        source_count += 1
        if source_count > expected_count or type(record) is not dict:
            fail("SOURCE_RECORD_SHAPE_OR_BOUND")
        jid = record.get("jid")
        if type(jid) is not str:
            fail("MATERIAL_ID_INVALID")
        if record.get("func") != "OptB88vdW":
            nonfunctional += 1
            continue
        projection = {key: record.get(key) for key in ("jid", "spg_number", "atoms")}
        try:
            item = AUDIT.prepare_record(projection, split_policy, elements)
        except AUDIT.AuditError as error:
            rejected[error.code] = rejected.get(error.code, 0) + 1
            continue
        composition = [list(pair) for pair in item["composition"]]
        if not 2 <= len(composition) <= 3 or not {symbol for symbol, _ in composition} <= allowed:
            outside += 1
            continue
        if jid in refs:
            ref_candidates += 1
            continue
        prepared.append({"materialId": str(ordinal), "keys": item["keys"], "composition": composition,
                         "sourceOrdinal": ordinal})
    if source_count != expected_count:
        fail("SOURCE_RECORD_COUNT_MISMATCH")
    membership = PANELS.assign_membership(prepared, "Pchem", assignment_source)
    by_ordinal = {int(row["materialId"]): row for row in prepared}
    roles = {int(row["materialId"]): row["role"] for row in membership}
    groups = {}
    for ordinal, item in by_ordinal.items():
        group = groups.setdefault(item["keys"]["composition"], {
            "compositionKey": item["keys"]["composition"], "role": roles[ordinal],
            "composition": item["composition"], "recordOrdinals": []})
        if group["role"] != roles[ordinal] or group["composition"] != item["composition"]:
            fail("WHOLE_COMPOSITION_ROLE_OR_CHEMISTRY_CONFLICT")
        group["recordOrdinals"].append(ordinal)
    group_rows = sorted(groups.values(), key=lambda row: row["compositionKey"])
    return group_rows, {row["sourceOrdinal"]: row for row in prepared}, {
        "sourceRecords": source_count, "nonfunctionalRecords": nonfunctional,
        "structurallyRejectedRecords": sum(rejected.values()),
        "structuralRejectCodes": dict(sorted(rejected.items())), "outsideDomainRecords": outside,
        "referenceCandidatesExcluded": ref_candidates, "domainRecords": len(prepared),
        "domainCompositions": len(group_rows),
    }


def poscar_record(record, ordinal):
    atoms = record.get("atoms") if type(record) is dict else None
    if type(atoms) is not dict:
        raise ValueError("atoms-invalid")
    species, coords = atoms.get("elements"), atoms.get("coords")
    lattice = atoms.get("lattice_mat")
    if (type(species) is not list or type(coords) is not list or len(species) != len(coords)
            or type(lattice) is not list):
        raise ValueError("atom-arrays-invalid")
    return {"id": f"broad:{ordinal}:structure", "coordinateMode": "cartesian" if atoms.get("cartesian") else "direct",
            "lattice": {"vectors": lattice, "convention": "row_vectors", "unit": "angstrom"},
            "periodic": [True, True, True],
            "sites": [{"id": str(index), "species": [{"element": element, "occupancy": 1}],
                       ("cartesian" if atoms.get("cartesian") else "fractional"): point}
                      for index, (element, point) in enumerate(zip(species, coords))]}


def _catalog_result(result, policy):
    if result.get("state") != "matches-observed":
        return None
    limits = policy["aflowPrototypeAxis"]["callBounds"]
    return CORE.catalog_labels(result.get("prototypeNames"), limits["maxDistinctLabelsPerRecord"],
                               limits["maxLabelCharacters"])


def _prototype_scheduler(executable, poscars, home, deadline, policy, diagnostics=None):
    labels = {ordinal: None for ordinal in poscars}
    states = {ordinal: "not-started" for ordinal in poscars}
    pending = iter(sorted(poscars))
    active = {}
    width = policy["aflowPrototypeAxis"]["callBounds"]["concurrency"]
    stop_before = policy["aflowPrototypeAxis"]["callBounds"]["stopLaunchingSecondsBeforeDeadline"]
    exhausted = False
    try:
        while active or not exhausted:
            while len(active) < width and not exhausted and time.monotonic() < deadline - stop_before:
                ordinal = next(pending, None)
                if ordinal is None:
                    exhausted = True
                    break
                memory_bytes = policy["aflowPrototypeAxis"]["callBounds"]["addressSpaceBytesPerAflowProcess"]
                handle, error = AFLOW._start_matches(executable, poscars[ordinal], home, deadline,
                                                     memory_bytes=memory_bytes)
                if error is not None:
                    states[ordinal] = error["state"]
                    if diagnostics is not None:
                        diagnostics[ordinal] = {"shape": error["state"]}
                else:
                    active[ordinal] = handle
                    states[ordinal] = "running"
            if time.monotonic() >= deadline - stop_before:
                exhausted = True
            changed = False
            for ordinal, handle in list(active.items()):
                elapsed = time.monotonic() - handle["started"]
                if elapsed >= AFLOW.PER_CALL_SECONDS:
                    result = AFLOW._stop_matches(handle, "call-timeout")
                else:
                    result = AFLOW._finish_matches_if_complete(handle)
                if result is not None:
                    states[ordinal] = result["state"]
                    if diagnostics is not None:
                        diagnostics[ordinal] = result.get("diagnostic", {"shape": result["state"]})
                    active.pop(ordinal)
                    labels[ordinal] = _catalog_result(result, policy)
                    changed = True
            if not changed and active:
                time.sleep(0.05)
    finally:
        for ordinal, handle in list(active.items()):
            result = AFLOW._stop_matches(handle, "trial-deadline")
            states[ordinal] = result["state"]
            if diagnostics is not None:
                diagnostics[ordinal] = {"shape": result["state"]}
            active.pop(ordinal)
    for ordinal in pending:
        states[ordinal] = "not-started-deadline"
    return labels, states


def _emit(report, maximum_bytes=65536):
    encoded = json.dumps(report, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)
    if len(encoded.encode("ascii")) + 1 > maximum_bytes:
        report["state"] = "failed-closed"
        report["failure"] = {"stage": "report-bound", "code": "REPORT_SIZE_BOUND"}
        encoded = json.dumps({key: report.get(key) for key in (
            "schemaVersion", "kind", "state", "sourceHashes", "failure", "scienceLimits")},
            sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(encoded + "\n", encoding="ascii", newline="\n")
    print(encoded)


def main():
    # Hosted-only controller entry; no caller-controlled seed/domain/minimums.
    args = __import__("argparse").ArgumentParser()
    args.add_argument("--deb", required=True, type=Path)
    args.add_argument("--metadata-only", action="store_true")
    args.add_argument("--network-isolation", choices=("netns", "unavailable"), required=True)
    options = args.parse_args()
    policy = load_policy()
    runtime, runtime_error = COMMON._runtime_identity(options.network_isolation)
    report = {"schemaVersion": 1, "kind": policy["id"], "state": "running",
              "sourceRepository": runtime.get("repository"), "sourceCommit": runtime.get("commit"),
              "sourceRef": runtime.get("ref"), "workflowRunId": runtime.get("runId"),
              "workflowRunAttempt": runtime.get("runAttempt"), "sourceHashes": source_hashes(),
              "sampling": None, "prototypeGrouping": None, "sameSpeciesPairs": None,
              "cleanup": {"temporaryDirectoryRemoved": False, "sourceArchiveRemoved": False},
              "runtimeGuard": "passed" if runtime_error is None else runtime_error,
              "scienceLimits": policy["scienceLimits"], "scientificAdmission": False,
              "modelAdmission": False, "targetValuesInspected": False,
              "rawMaterialIDsRetained": False, "rawStructuresRetained": False}
    temporary = temporary_path = archive_path = None
    stage = "policy-and-helper-contracts"
    try:
        broad_policy = BASE.load_broad_policy()
        original_policy = BASE.BASE.load_policy()
        base_pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes(), object_pairs_hook=AUDIT._unique)
        observed = BASE.BASE.observed_python_profile()
        selected_python, pins = BASE.BASE.select_runtime_pins(base_pins, observed)
        source, training, split_policy, elements, refs, assignment_source = BASE.BASE.dependencies(broad_policy, pins)
        if pins["source"].get("sha256") != policy["source"]["archiveSHA256"]:
            fail("REVIEWED_SOURCE_PROFILE_MISMATCH")
        CONTROLLER.assert_hosted(pins)
        if options.metadata_only or options.network_isolation != "netns" or runtime_error is not None:
            fail("NETWORK_ISOLATED_HOSTED_RUNTIME_REQUIRED")
        CONTROLLER.source_identity(pins["source"])
        CONTROLLER.source_identity(source["source"])
        report["hostedRuntime"] = {"baseProfile": base_pins["python"], "selectedProfile": selected_python,
                                    "observedProfile": observed,
                                    "sameBinary": base_pins["pythonIdentityObservation"]["sameBinary"],
                                    "acceptedImageVersions": base_pins["pythonIdentityObservation"]["acceptedImageVersions"]}
        stage = "archive-metadata-and-acquisition"
        report["publisherMetadata"] = CONTROLLER.verify_metadata(source["source"], pins["bounds"])
        temporary = tempfile.TemporaryDirectory(prefix="cd-broad-grouping-")
        temporary_path = Path(temporary.name)
        archive_path = temporary_path / "snapshot.zip"
        report["acquisition"] = CONTROLLER.acquire(source["source"], archive_path)
        with zipfile.ZipFile(archive_path, "r") as archive:
            entry = CONTROLLER.normalization.inspect_archive(archive, pins["bounds"], source["source"]["archiveEntry"])
            stage = "baseline-reproduction-and-broad-population"
            with archive.open(entry, "r") as original_stream, archive.open(entry, "r") as broad_stream:
                baseline, broad = BASE.audit_two_studies(
                    CONTROLLER.normalization.iter_records(original_stream, pins["bounds"]),
                    CONTROLLER.normalization.iter_records(broad_stream, pins["bounds"]),
                    original_policy, broad_policy, pins)
            BASE.verify_original_baseline(baseline, policy["baselineReproduction"])
            if BASE.baseline_summary(broad) != policy["source"]["broadMembership"]:
                fail("BROAD_POPULATION_REPRODUCTION_MISMATCH")
            report["broadPopulation"] = BASE.baseline_summary(broad)
            stage = "structural-membership-sampling"
            with archive.open(entry, "r") as stream:
                groups, prepared_by_ordinal, population_counts = structural_population(
                    CONTROLLER.normalization.iter_records(stream, pins["bounds"]),
                    split_policy, elements, refs, assignment_source, pins["source"]["records"])
            if (population_counts["domainRecords"] != policy["source"]["broadMembership"]["records"]
                    or population_counts["domainCompositions"] != policy["source"]["broadMembership"]["compositions"]):
                fail("STRUCTURAL_POPULATION_REPRODUCTION_MISMATCH")
            report["structuralPopulation"] = population_counts
            selected_groups, sample_summary = CORE.sample_compositions(groups, policy)
            report["sampling"] = sample_summary
            if not sample_summary["recordBoundMet"]:
                fail("SELECTED_RECORD_BOUND_EXCEEDED")
            selected_ordinals = {ordinal for group in selected_groups for ordinal in group["recordOrdinals"]}
            raw_by_ordinal, poscar_bytes, poscar_states = {}, {}, {}
            stage = "selected-structure-hydration"
            with archive.open(entry, "r") as stream:
                for ordinal, record in enumerate(CONTROLLER.normalization.iter_records(stream, pins["bounds"])):
                    if ordinal not in selected_ordinals:
                        continue
                    try:
                        projection = {key: record.get(key) for key in ("jid", "spg_number", "atoms")}
                        AUDIT.prepare_record(projection, split_policy, elements)
                        data, _binding = AFLOW._poscar_and_binding(poscar_record(record, ordinal))
                        poscar_bytes[ordinal] = data
                        poscar_states[ordinal] = "ready"
                    except (AUDIT.AuditError, ValueError, TypeError, KeyError):
                        poscar_states[ordinal] = "unsupported"
                    raw_by_ordinal[ordinal] = record
            maximum_each = policy["selection"]["maximumPoscarBytesPerRecord"]
            total_poscar_bytes = sum(len(value) for value in poscar_bytes.values())
            over_records = sum(len(value) > maximum_each for value in poscar_bytes.values())
            report["selectedPoscarBounds"] = {"recordsReady": len(poscar_bytes), "unsupportedRecords": sum(v == "unsupported" for v in poscar_states.values()),
                                              "totalBytes": total_poscar_bytes, "overPerRecordBound": over_records,
                                              "aggregateBound": policy["selection"]["maximumAggregatePoscarBytes"]}
            if over_records or total_poscar_bytes > policy["selection"]["maximumAggregatePoscarBytes"]:
                fail("POSCAR_SIZE_BOUND_EXCEEDED")
            stage = "aflow-artifact-preflight"
            artifact, dependencies, artifact_error = COMMON._deb_metadata(options.deb)
            report["aflowArtifact"] = {"sha256Expected": COMMON.DEB_SHA256,
                                       "bytesExpected": COMMON.DEB_BYTES_EXPECTED,
                                       "validation": artifact_error or "sha256-size-package-verified",
                                       "version": artifact.get("Version"), "architecture": artifact.get("Architecture"),
                                       "dependencyMetadataCount": len(dependencies)}
            report["aflowResourceLimits"] = {
                "perProcessAddressSpaceBytes": policy["aflowPrototypeAxis"]["callBounds"]["addressSpaceBytesPerAflowProcess"],
                "enforcement": "POSIX RLIMIT_AS on each AFLOW process; failures remain unknown",
                "observedPeakResidentMemoryBytes": None,
                "observedPeakScope": "not sampled; no observed peak memory claim",
            }
            if artifact_error is not None:
                fail("AFLOW_ARTIFACT_PREFLIGHT_FAILED")
            extracted = temporary_path / "pkg"
            extracted.mkdir(mode=0o700)
            import subprocess
            subprocess.run(["dpkg-deb", "-x", str(options.deb), str(extracted)], check=True,
                           capture_output=True, timeout=60, env={"PATH": "/usr/bin:/bin", "LANG": "C"})
            executable_paths = [extracted / name for name in AFLOW.EXECUTABLE_PATHS]
            executables = [path for path in executable_paths if path.is_file() and os.access(path, os.X_OK)]
            if len(executables) != 1:
                fail("AFLOW_EXECUTABLE_PATH_UNRESOLVED")
            executable = executables[0]
            poscar_root = temporary_path / "poscars"
            poscar_root.mkdir(mode=0o700)
            poscars = {}
            for ordinal, data in poscar_bytes.items():
                path = poscar_root / f"record-{ordinal}.poscar"
                path.write_bytes(data)
                poscars[ordinal] = path
            home = temporary_path / "aflow-home"
            home.mkdir(mode=0o700)
            deadline = time.monotonic() + policy["aflowPrototypeAxis"]["callBounds"]["overallSeconds"]
            labels, call_states = _prototype_scheduler(executable, poscars, home, deadline, policy)
            for ordinal, state in poscar_states.items():
                if state != "ready":
                    call_states[ordinal] = "unsupported-poscar"
                    labels[ordinal] = None
            resolution = CORE.summarize_resolution(selected_groups, labels)
            prototype_source = dict(assignment_source)
            prototype_source["assignment"] = {**assignment_source["assignment"],
                                               "seed": policy["aflowPrototypeAxis"]["roleAssignment"]["seed"],
                                               "axisWidths": policy["aflowPrototypeAxis"]["roleAssignment"]["widths"]}
            prototype, _record_roles = CORE.prototype_components(
                selected_groups, labels,
                lambda component_key: BASE.BASE.SURVEY.axis_partition(prototype_source, "family", component_key))
            report["prototypeGrouping"] = {"callStates": {state: list(call_states.values()).count(state)
                                                              for state in sorted(set(call_states.values()))},
                                            "resolutionByOriginalChemistryRole": resolution,
                                            "componentAssignment": prototype,
                                            "unsupportedPoscarRecords": sum(value == "unsupported-poscar" for value in call_states.values()),
                                            "callsAttempted": sum(state not in ("not-started", "not-started-deadline", "unsupported-poscar") for state in call_states.values()),
                                            "overallBudgetSeconds": policy["aflowPrototypeAxis"]["callBounds"]["overallSeconds"]}
            stage = "same-species-duplicate-checks"
            pair_records = [{"compositionKey": group["compositionKey"], "recordOrdinal": ordinal}
                            for group in selected_groups for ordinal in group["recordOrdinals"]]
            pair_plan = CORE.plan_same_species_pairs(pair_records,
                policy["sameSpeciesDuplicateAxis"]["maximumPairCalls"])
            directional = [[None, None] for _ in pair_plan["plannedPairs"]]
            pair_calls = 0
            stop_launch = deadline - policy["aflowPrototypeAxis"]["callBounds"]["stopLaunchingSecondsBeforeDeadline"]
            for index, (left, right) in enumerate(pair_plan["plannedPairs"]):
                for direction, (a, b) in enumerate(((left, right), (right, left))):
                    if time.monotonic() >= stop_launch:
                        break
                    result = COMMON._run_pair(executable, poscars[a], poscars[b], "same-species-material",
                                              deadline, home, per_call_seconds=policy["aflowPrototypeAxis"]["callBounds"]["perCallSeconds"],
                                              memory_bytes=policy["aflowPrototypeAxis"]["callBounds"]["addressSpaceBytesPerAflowProcess"])
                    pair_calls += int(result.get("callAttempted", False))
                    directional[index][direction] = result.get("observed") if result.get("state") == "observed" else None
                if time.monotonic() >= stop_launch:
                    break
            pair_summary = CORE.summarize_pair_results(pair_plan, directional)
            pair_summary.update({"actualCliCallsAttempted": pair_calls,
                                 "relation": policy["sameSpeciesDuplicateAxis"]["relation"],
                                 "remainingOverallSecondsAtPhaseStart": max(0, round(deadline - time.monotonic(), 3))})
            report["sameSpeciesPairs"] = pair_summary
        report["state"] = "succeeded-grouping-feasibility-only"
    except Exception as error:
        report["state"] = "failed-closed"
        code = error.code if isinstance(error, (GroupingError, BASE.BASE.FeasibilityError, BASE.AUDIT.AuditError,
                    BASE.PANELS.PanelError, BASE.BASE.SURVEY.SurveyError, BASE.BASE.BRIDGE.BridgeError,
                    BASE.BroadFeasibilityError)) else CONTROLLER.safe_failure(error, stage)["code"]
        report["failure"] = {"stage": stage, "code": code}
    finally:
        if temporary is not None:
            temporary.cleanup()
            report["cleanup"]["temporaryDirectoryRemoved"] = not temporary_path.exists()
        if archive_path is not None:
            report["cleanup"]["sourceArchiveRemoved"] = not archive_path.exists()
    _emit(report, policy["execution"]["reportBytes"])
    return 0 if report["state"] == "succeeded-grouping-feasibility-only" else 2


if __name__ == "__main__":
    raise SystemExit(main())
