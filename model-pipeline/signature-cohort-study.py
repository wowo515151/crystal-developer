"""Prospective chemistry/signature/prototype study. Run only in reviewed GitHub isolation."""
from collections import Counter, defaultdict
import hashlib
import importlib.util
import json
import os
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
            or p["executionBoundary"] != "Pre-target serializer readiness and count eligibility only. No target access, prototype execution, fitting or admission in this study."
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


def structural(archive, entry, pins, p, base, work, report):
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
    prepared, total_bytes = {}, 0
    with archive.open(entry) as stream:
        for i, record in enumerate(G.CONTROLLER.normalization.iter_records(stream, pins["bounds"])):
            if i not in ordinals:
                continue
            if i in prepared:
                raise ValueError("PREPARATION_DUPLICATE")
            # The pinned serializer accepts fractional coordinates only. Preserve
            # Cartesian input as unsupported by this adapter, never as bad geometry.
            if record["atoms"]["cartesian"]:
                prepared[i] = "serializer-unsupported-cartesian"
                continue
            try:
                data, _ = G.AFLOW._poscar_and_binding(G.poscar_record(record, i))
                if len(data) > G.load_policy()["selection"]["maximumPoscarBytesPerRecord"]:
                    prepared[i] = "serializer-size-bound"
                    continue
                total_bytes += len(data)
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
    return eligible


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", type=Path, required=True)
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
                eligible = structural(archive, entry, pins, p, base, temporary, report)
                report["state"] = "completed-pretarget-grouping"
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
