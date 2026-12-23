"""Prospective chemistry/signature/prototype study. Run only in reviewed GitHub isolation."""
from collections import Counter, defaultdict
import hashlib
import importlib.util
import json
import os
import subprocess
import time
from pathlib import Path
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
POLICY = ROOT / "model-pipeline/signature-cohort-policy.json"
REPORT = ROOT / "signature-cohort-evidence/report.json"
spec = importlib.util.spec_from_file_location("cd_existing_broad_compact", ROOT / "model-pipeline/broad-compact-study.py")
B = importlib.util.module_from_spec(spec)
spec.loader.exec_module(B)
G, S = B.G, B.S
ROLES = B.ROLES


def policy():
    p = json.loads(POLICY.read_bytes(), object_pairs_hook=G.AUDIT._unique)
    base = B.load_policy()
    if (p["schemaVersion"] != 1 or p["state"] != "prospective-one-hosted-run"
            or p["executionBoundary"] != "Pre-target bounded AFLOW prototype observations only. No target access, fitting or admission in this study."
            or B.digest(base) != p["basePolicyCanonicalSHA256"]
            or p["sourceMembershipSHA256"] != G.load_policy()["source"]["broadMembership"]["membershipSHA256"]
            or p["bounds"] != {"prototypeSeconds": 1200, "overallSeconds": 1500,
                               "perCallSeconds": 60, "concurrency": 4, "memoryBytes": 2147483648}):
        raise ValueError("POLICY_IDENTITY")
    return p, base


def candidates(groups, assignment):
    """Intersect two existing axis assignments without changing original roles."""
    signature_policy = dict(assignment)
    signature_policy["assignment"] = {**assignment["assignment"], "seed": "jarvis-v11-anonymous-signature-axis-20261223-1"}
    accepted, ledger, counts = [], [], Counter()
    for group in groups:
        signature = list(S.anonymous_signature(group["composition"]))
        key = G.CORE.sha256(G.CORE.canonical(signature))
        role = G.PANELS.SURVEY.axis_partition(signature_policy, "family", key)
        same = role == group["role"]
        counts["retained" if same else "axis-disagreement"] += 1
        ledger.append({"compositionKey": group["compositionKey"], "originalRole": group["role"],
                       "signatureSHA256": key, "signatureRole": role, "retained": same,
                       "recordOrdinals": sorted(group["recordOrdinals"])})
        if same:
            accepted.append(group)
    return accepted, ledger, dict(counts)


def readiness_bound(selected, prepared):
    """Count whole compositions the pinned serializer can prepare, not physical equivalence."""
    expected = {i for group in selected for i in group["recordOrdinals"]}
    if len(expected) != sum(len(g["recordOrdinals"]) for g in selected) or set(prepared) != expected:
        raise ValueError("PREPARATION_JOIN")
    rows, compositions, records = [], defaultdict(Counter), defaultdict(Counter)
    for group in selected:
        ordinals = sorted(group["recordOrdinals"])
        states = Counter(prepared[i] for i in ordinals)
        role = group["role"]
        ready = states["ready"]
        state = "complete" if ready == len(ordinals) else "partial" if ready else "unready"
        compositions[role][state] += 1
        records[role].update(states)
        rows.append({"compositionKey": group["compositionKey"], "originalRole": role,
                     "preparation": state, "recordPreparation": [[i, prepared[i]] for i in ordinals],
                     "prototype": "not-observed", "admittedRole": None})
    return sorted(rows, key=lambda r: r["compositionKey"]), dict(compositions), dict(records)


def control_records():
    # Conventional NaCl cell, independently specified in fractional and angstrom
    # coordinates. The expected exact catalog label is the retained NaCl control.
    lattice = {"vectors": [[4, 0, 0], [0, 4, 0], [0, 0, 4]], "convention": "row_vectors", "unit": "angstrom"}
    fractional = [[0, 0, 0], [0, .5, .5], [.5, 0, .5], [.5, .5, 0],
                  [.5, 0, 0], [0, .5, 0], [0, 0, .5], [.5, .5, .5]]
    cartesian = [[0, 0, 0], [0, 2, 2], [2, 0, 2], [2, 2, 0],
                 [2, 0, 0], [0, 2, 0], [0, 0, 2], [2, 2, 2]]
    records = []
    for mode, points in (("direct", fractional), ("cartesian", cartesian)):
        field = "fractional" if mode == "direct" else "cartesian"
        sites = [{"id": str(i), "species": [{"element": "Na" if i < 4 else "Cl", "occupancy": 1}],
                  field: point} for i, point in enumerate(points)]
        records.append({"coordinateMode": mode, "lattice": lattice, "periodic": [True, True, True], "sites": sites})
    return records


def diagnostic_summary(labels, states, diagnostics):
    """Aggregate only unresolved output shapes and bounded untrusted label-like examples."""
    categories, fields, examples = Counter(), Counter(), {}
    for ordinal, label in labels.items():
        if label is not None:
            continue
        d = diagnostics.get(ordinal, {"shape": states[ordinal]})
        shape = d["shape"]
        if shape == "array":
            category = ("parsed-no-catalog-label" if states[ordinal] == "matches-observed"
                        else "json-array-rejected-by-parser")
        elif shape == "empty-array":
            category = "empty-json-array"
        else:
            category = shape
        categories[category] += 1
        for key, count in d.get("fields", {}).items():
            fields[key] += count
        for key, values in d.get("examples", {}).items():
            bucket = examples.setdefault(key, [])
            for value in values:
                if value not in bucket and len(bucket) < 8:
                    bucket.append(value)
    return {"categories": dict(categories), "fieldShapes": dict(fields), "labelLikeExamples": examples,
            "unresolvedRecords": sum(categories.values()),
            "scope": "Bounded untrusted output shapes, not raw output or physical equivalence; examples are not accepted labels."}


def prototype_observations(poscars, bindings, selected, p, assignment, work, report, deb):
    report["activeBoundary"] = "aflow-artifact"
    metadata, dependencies, error = G.COMMON._deb_metadata(deb)
    report["aflow"] = {"validation": error or "sha256-size-package-verified",
                       "version": metadata.get("Version"), "architecture": metadata.get("Architecture"),
                       "dependencyMetadataCount": len(dependencies)}
    if error:
        raise ValueError("AFLOW_ARTIFACT_PREFLIGHT")
    extracted = work / "pkg"
    extracted.mkdir(mode=0o700)
    subprocess.run(["dpkg-deb", "-x", str(deb), str(extracted)], check=True, capture_output=True,
                   timeout=60, env={"PATH": "/usr/bin:/bin", "LANG": "C"})
    executables = [extracted / name for name in G.AFLOW.EXECUTABLE_PATHS
                   if (extracted / name).is_file() and os.access(extracted / name, os.X_OK)]
    if len(executables) != 1:
        raise ValueError("AFLOW_EXECUTABLE")
    home = work / "aflow-home"
    home.mkdir(mode=0o700)
    # Controls and cohort share the same absolute deadline and process limits.
    start = time.monotonic()
    deadline = min(start + p["bounds"]["prototypeSeconds"], start + p["bounds"]["overallSeconds"])
    report["activeBoundary"] = "aflow-controls"
    controls = {}
    for i, record in enumerate(control_records()):
        data, _ = G.AFLOW._poscar_and_binding(record)
        path = work / ("control-" + str(i) + ".poscar")
        with path.open("xb") as out:
            out.write(data)
        controls[i] = path
    labels, states = G._prototype_scheduler(executables[0], controls, home, deadline, G.load_policy())
    expected = "AB_cF8_225_a_b-001"
    control_ok = [expected in (labels.get(i) or []) for i in range(2)]
    report["controls"] = {"expectedCatalogLabel": expected, "direct": {"state": states[0], "matched": control_ok[0]},
                          "cartesian": {"state": states[1], "matched": control_ok[1]},
                          "sameExactLabels": labels.get(0) is not None and labels.get(0) == labels.get(1)}
    if not all(control_ok) or not report["controls"]["sameExactLabels"]:
        raise ValueError("AFLOW_COORDINATE_CONTROL")
    report["activeBoundary"] = "aflow-prototype-observations"
    diagnostics = {}
    labels, states = G._prototype_scheduler(executables[0], poscars, home, deadline, G.load_policy(), diagnostics=diagnostics)
    all_ordinals = {i for group in selected for i in group["recordOrdinals"]}
    if set(states) != set(poscars) or set(labels) != set(poscars) or not set(poscars).issubset(all_ordinals):
        raise ValueError("PROTOTYPE_JOIN")
    for i in all_ordinals - set(poscars):
        labels[i], states[i] = None, "unsupported-poscar"
    resolution = G.CORE.summarize_resolution(selected, labels)
    prototype_source = dict(assignment)
    proto_policy = G.load_policy()["aflowPrototypeAxis"]["roleAssignment"]
    prototype_source["assignment"] = {**assignment["assignment"], "seed": proto_policy["seed"],
                                      "axisWidths": proto_policy["widths"]}
    components, _ = G.CORE.prototype_components(selected, labels,
        lambda key: G.BASE.BASE.SURVEY.axis_partition(prototype_source, "family", key))
    report["outputDiagnostics"] = diagnostic_summary(labels, states, diagnostics)
    report["originalRoleCountBound"] = G.CORE.original_role_count_bound(
        components, B.load_policy()["minimumCompositions"])
    report["prototype"] = {"states": dict(Counter(states.values())), "resolutionByOriginalRole": resolution,
        "componentAssignment": components, "observedLabelRecords": sum(v is not None for v in labels.values()),
        "callsAttempted": sum(v not in ("not-started", "not-started-deadline", "process-start-failed",
                                        "trial-deadline", "unsupported-poscar") for v in states.values()),
        "scope": "Exact catalog method observations only; labels do not establish physical equivalence. Original roles are unchanged."}
    ledger = [{"ordinal": i, "bindingSHA256": bindings.get(i), "state": states[i], "labels": labels[i]}
              for i in sorted(all_ordinals)]
    data = G.CORE.canonical(ledger)
    with (work / "prototype-observations.json").open("xb") as out:
        out.write(data)
    report["prototypeFreeze"] = {"sha256": hashlib.sha256(data).hexdigest(),
        "beforeTargetAccess": True, "fitAuthorized": False, "selectedMembershipUnchanged": True}


def structural(archive, entry, pins, p, base, work, report, deb):
    report["activeBoundary"] = "population"
    broad = G.BASE.load_broad_policy()
    _, _, split, elements, refs, assignment = G.BASE.BASE.dependencies(broad, pins)
    with archive.open(entry) as stream:
        groups, _, population = G.structural_population(G.CONTROLLER.normalization.iter_records(stream, pins["bounds"]),
            split, elements, refs, assignment, broad["source"]["records"])
    expected = G.load_policy()["source"]["broadMembership"]
    if population["domainRecords"] != expected["records"] or population["domainCompositions"] != expected["compositions"]:
        raise ValueError("POPULATION_IDENTITY")
    accepted, ledger, counts = candidates(groups, assignment)
    report["population"] = population
    report["signatureScreen"] = {**counts, "retainedByRole": dict(Counter(g["role"] for g in accepted))}
    selected, sampling = G.CORE.sample_compositions(accepted, {"selection": p["selection"]})
    report["sampling"] = sampling
    if sampling["selectedMembershipSHA256"] != p["fixedSelectedMembershipSHA256"]:
        raise ValueError("SAMPLE_IDENTITY")
    if not sampling["recordBoundMet"]:
        raise ValueError("SAMPLE_BOUND")
    ordinals = {i for g in selected for i in g["recordOrdinals"]}
    selected_keys = {g["compositionKey"] for g in selected}
    for row in ledger:
        row["sampleSelected"] = row["compositionKey"] in selected_keys
    report["activeBoundary"] = "poscar-preparation"
    serializer = ROOT / "model-pipeline/aflow_real_reference_trial.py"
    if hashlib.sha256(serializer.read_bytes()).hexdigest() != p["serializerSHA256"]:
        raise ValueError("SERIALIZER_IDENTITY")
    prepared, total_bytes, poscars, bindings = {}, 0, {}, {}
    poscar_dir = work / "poscars"
    poscar_dir.mkdir(mode=0o700)
    with archive.open(entry) as stream:
        for i, record in enumerate(G.CONTROLLER.normalization.iter_records(stream, pins["bounds"])):
            if i not in ordinals:
                continue
            if i in prepared:
                raise ValueError("PREPARATION_DUPLICATE")
            try:
                data, binding = G.AFLOW._poscar_and_binding(G.poscar_record(record, i))
                if len(data) > G.load_policy()["selection"]["maximumPoscarBytesPerRecord"]:
                    prepared[i] = "serializer-size-bound"
                    continue
                total_bytes += len(data)
                path = poscar_dir / ("record-" + str(i) + ".poscar")
                with path.open("xb") as out:
                    out.write(data)
                poscars[i], bindings[i] = path, binding
                prepared[i] = "ready"
            except (ValueError, TypeError, KeyError):
                prepared[i] = "serializer-rejected-unclassified"
    if total_bytes > G.load_policy()["selection"]["maximumAggregatePoscarBytes"]:
        raise ValueError("POSCAR_BOUND")
    rows, composition_counts, record_counts = readiness_bound(selected, prepared)
    upper = {role: composition_counts.get(role, {}).get("complete", 0) for role in ROLES}
    eligible = all(upper[role] >= n for role, n in base["minimumCompositions"].items())
    report["preparation"] = {"selectedRecordJoinComplete": set(prepared) == ordinals,
        "recordCountsByRole": record_counts, "compositionCountsByRole": composition_counts,
        "maximumPotentialCompositionsByRole": upper, "upperBoundMeetsMinima": eligible,
        "serializerSHA256": p["serializerSHA256"], "prototypeCalls": 0,
        "scope": "Current serializer readiness only; unsupported is not invalid geometry or a nonduplicate observation."}
    report["activeBoundary"] = "membership-seal"
    frozen = {"policySHA256": B.digest(p), "basePolicySHA256": B.digest(base),
              "populationLedger": ledger, "selectedRows": rows,
              "validationAxes": ["original-chemistry", "anonymous-signature-conservative",
                                 "source-structural-proxies", "prototype-not-observed"],
              "summary": {"upperBound": upper, "upperBoundMeetsMinima": eligible, "fitAuthorized": False}}
    path = work / "frozen-membership.json"
    with path.open("xb") as out:
        out.write(G.CORE.canonical(frozen))
    path.chmod(0o400)
    fingerprint = hashlib.sha256(path.read_bytes()).hexdigest()
    report["freeze"] = {"sha256": fingerprint, "policySHA256": B.digest(p), "beforeTargetAccess": True,
                        "upperBoundMeetsMinima": eligible, "fitAuthorized": False,
                        "populationLedgerSHA256": B.digest(ledger), "selectedRowsSHA256": B.digest(rows)}
    if eligible:
        prototype_observations(poscars, bindings, selected, p, assignment, work, report, deb)
    return eligible


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--deb", type=Path, required=True)
    parser.add_argument("--network-isolation", required=True)
    args = parser.parse_args()
    report = {"schemaVersion": 1, "kind": "signature-cohort-study", "sourceCommit": os.environ.get("GITHUB_SHA"),
        "workflowRunId": os.environ.get("GITHUB_RUN_ID"), "targetAccess": False, "nativeAdmission": False,
        "scientificAdmission": False, "browserEquivalence": "not-observed", "cleanup": False}
    phase, temporary, code = "guard", None, 1
    try:
        p, base = policy()
        report["policySHA256"] = B.digest(p)
        paths = ("model-pipeline/signature-cohort-policy.json", "model-pipeline/signature-cohort-study.py",
                 "model-pipeline/broad-compact-study.py", "model-pipeline/broad_compact_grouping.py",
                 "model-pipeline/aflow_real_reference_trial.py", "model-pipeline/aflow_xtalfinder_synthetic_trial.py",
                 "model-pipeline/broad_cohort_grouping.py", "model-pipeline/broad_cohort_grouping_core.py",
                 "model-pipeline/broad-cohort-grouping-policy.json",
                 "model-pipeline/broad-compact-training-policy.json",
                 "model-pipeline/gap-pchem-first-fit.py", "model-pipeline/fit-volume-pchem.py",
                 "model-pipeline/volume-pchem-policy.json", "formation-pipeline/pchem-first-fit.py",
                 "formation-pipeline/pchem-policy-v2.json", "model-pipeline/composition-descriptors.py",
                 "model-pipeline/rbf.py", "model-pipeline/ridge.py",
                 "model-pipeline/n-chalcogen-formation-first-fit.py", "model-pipeline/n-chalcogen-formation-policy.json",
                 "model-pipeline/n-chalcogen-survey.py", "model-pipeline/aflow-xtalfinder-synthetic-trial-policy.json",
                 "docs/verification/aflow-normalized-trial-2330849.json", B.DATACITE_RECEIPT,
                 "tests/model-training/test_signature_cohort.py", ".github/workflows/signature-cohort-study.yml")
        report["sourceHashes"] = {**G.source_hashes(), **{
            path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in paths}}
        pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes(), object_pairs_hook=G.AUDIT._unique)
        _, pins = G.BASE.BASE.select_runtime_pins(pins, G.BASE.BASE.observed_python_profile())
        G.CONTROLLER.assert_hosted(pins)
        _, runtime_error = G.COMMON._runtime_identity(args.network_isolation)
        directory = (Path(os.environ["RUNNER_TEMP"]) / "cd-broad-compact").resolve()
        if (args.network_isolation != "netns" or runtime_error or os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true"
                or os.environ.get("GITHUB_RUN_ATTEMPT") != "1" or args.archive.resolve() != directory / "snapshot.zip"
                or args.deb.resolve() != directory / "aflow.deb"
               ):
            raise ValueError("HOSTED_GUARD")
        phase = "retained-source"
        with args.archive.open("rb") as file:
            archive_hash = hashlib.file_digest(file, "sha256").hexdigest()
        rights = json.loads((directory / "source-rights.json").read_bytes(), object_pairs_hook=G.AUDIT._unique)
        if (archive_hash != pins["source"]["sha256"] or rights["sourceCommit"] != os.environ["GITHUB_SHA"]
                or rights["workflowRunId"] != os.environ["GITHUB_RUN_ID"]
                or rights["acquisition"]["sha256"] != archive_hash
                or rights["publisher"]["doi"] != pins["source"]["doi"]
                or rights["publisher"]["fileId"] != pins["source"]["fileId"]
                or rights["publisher"]["rights"] not in ("CC BY 4.0", pins["source"]["license"])):
            raise ValueError("RIGHTS_IDENTITY")
        report["sourceRights"] = rights
        with tempfile.TemporaryDirectory(prefix="cd-signature-cohort-") as tmp:
            temporary = Path(tmp)
            with zipfile.ZipFile(args.archive) as archive:
                entry = G.CONTROLLER.normalization.inspect_archive(archive, pins["bounds"], pins["source"]["archiveEntry"])
                phase = "baseline-reproduction"
                with archive.open(entry) as first, archive.open(entry) as second:
                    _, broad = G.BASE.audit_two_studies(G.CONTROLLER.normalization.iter_records(first, pins["bounds"]),
                        G.CONTROLLER.normalization.iter_records(second, pins["bounds"]),
                        G.BASE.BASE.load_policy(), G.BASE.load_broad_policy(), pins)
                observed = G.BASE.baseline_summary(broad)
                if {k: observed[k] for k in ("records", "compositions", "chemistries", "membershipSHA256")} != G.load_policy()["source"]["broadMembership"]:
                    raise ValueError("POPULATION_IDENTITY")
                report["reproducedBroad"] = observed
                phase = "structural-freeze"
                eligible = structural(archive, entry, pins, p, base, temporary, report, args.deb)
                report["state"] = "completed-pretarget-prototype-observations"
                report["fitState"] = "withheld-before-target-access"
                report["upperBoundMeetsMinima"] = eligible
        report["cleanup"] = not temporary.exists()
        if not report["cleanup"]:
            raise ValueError("CLEANUP")
        code = 0
    except Exception as error:
        report["state"] = "failed-closed"
        kinds = (ValueError, TypeError, KeyError, AttributeError, OSError, TimeoutError, RuntimeError)
        report["failure"] = {"stage": phase, "boundary": report.get("activeBoundary"),
            "category": next((kind.__name__ for kind in kinds if isinstance(error, kind)), "Other"),
            "code": "BOUNDED_STAGE_FAILURE"}
        report["cleanup"] = temporary is not None and not temporary.exists()
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False).encode() + b"\n"
    if len(body) > 1048576:
        raise ValueError("REPORT_BOUND")
    REPORT.write_bytes(body)
    print(json.dumps({"state": report["state"], "reportSHA256": hashlib.sha256(body).hexdigest()}))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
