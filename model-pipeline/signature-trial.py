"""One isolated hosted trial of the reviewed, fixed signature cohort.

No catalogue names are required by this scoped invariant. This is not a
structural-equivalence classifier or an admission process.
"""
from collections import Counter
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import shutil
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
REF = "refs/heads/luna-cd057-signature-trial-20261223"
WORKFLOW = "wowo515151/crystal-developer/.github/workflows/broad-compact-study.yml@" + REF
LOCK = ROOT / "model-pipeline/cd057-signature-source-lock.json"
LOCK_SHA256 = "e3ed3ea3d56002cce64133b5a27e7b6ec65623f0c35f93c2a985768d0eafadbf"
OUT = ROOT / "cd057-signature-evidence/report.json"
ROLES = ("training", "selection", "calibration", "evaluation")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def load():
    spec = importlib.util.spec_from_file_location("cd057_existing_broad_compact", ROOT / "model-pipeline/broad-compact-study.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


require_lock_bytes = LOCK.read_bytes()
if digest(require_lock_bytes) != LOCK_SHA256:
    raise SystemExit("SOURCE_LOCK")
for _path, _expected in json.loads(require_lock_bytes)["sourceSHA256"].items():
    if digest((ROOT / _path).read_bytes()) != _expected:
        raise SystemExit("SOURCE_IDENTITY")
B = load()
G, S = B.G, B.S


def require(condition, code):
    if not condition:
        raise ValueError(code)


class PreparationFailure(Exception):
    def __init__(self, phase, code):
        self.phase, self.code = phase, code


def preparation_call(phase, operation):
    try:
        return operation()
    except PreparationFailure:
        raise
    except Exception as error:
        permitted = {"SOURCE_LOCK", "SOURCE_IDENTITY", "HOSTED_GUARD", "INTERPRETER_IDENTITY",
                     "ISOLATION", "DESTINATION_EXISTS", "METADATA_RESPONSE_INVALID", "METADATA_BYTE_BOUND",
                     "PUBLISHER_SNAPSHOT_MISMATCH", "PUBLISHER_FILE_AMBIGUOUS",
                     "PUBLISHER_FILE_METADATA_MISMATCH", "PUBLISHER_LICENSE_MISMATCH",
                     "VERSION_RIGHTS_IDENTITY", "DATA_RESPONSE_INVALID", "DATA_DECLARED_LENGTH_MISMATCH",
                     "DATA_BYTE_BOUND", "DATA_BYTES_OR_MD5_MISMATCH", "DATA_SHA256_MISMATCH"}
        code = getattr(error, "code", None)
        if type(code) is not str or code not in permitted:
            code = str(error) if type(error) is ValueError and str(error) in permitted else None
        if code is None:
            from urllib.error import HTTPError, URLError
            code = ("HTTP_ERROR" if isinstance(error, HTTPError) else
                    "URL_ERROR" if isinstance(error, URLError) else
                    "TIMEOUT" if isinstance(error, TimeoutError) else
                    "OS_ERROR" if isinstance(error, OSError) else
                    "CONTRACT_SHAPE" if isinstance(error, (TypeError, KeyError, ValueError)) else
                    "OTHER_PREPARATION_FAILURE")
        raise PreparationFailure(phase, code) from None


def check_host():
    require(digest(LOCK.read_bytes()) == LOCK_SHA256, "SOURCE_LOCK")
    lock = json.loads(LOCK.read_bytes(), object_pairs_hook=G.AUDIT._unique)
    for path, expected in lock["sourceSHA256"].items():
        require(digest((ROOT / path).read_bytes()) == expected, "SOURCE_IDENTITY")
    expected = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
                "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64", "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
                "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": REF,
                "GITHUB_WORKFLOW_REF": WORKFLOW, "GITHUB_RUN_ATTEMPT": "1",
                "HOSTED_EXECUTION_AUTHORIZED": "true"}
    require(all(os.environ.get(k) == v for k, v in expected.items()), "HOSTED_GUARD")
    import re
    require(re.fullmatch(r"[0-9a-f]{40}", os.environ.get("GITHUB_SHA", "")) is not None
            and re.fullmatch(r"[0-9]+", os.environ.get("GITHUB_RUN_ID", "")) is not None
            and platform.system() == "Linux" and platform.machine() == "x86_64"
            and sys.flags.isolated and sys.flags.dont_write_bytecode, "HOSTED_GUARD")
    pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes(), object_pairs_hook=G.AUDIT._unique)
    _, pins = G.BASE.BASE.select_runtime_pins(pins, G.BASE.BASE.observed_python_profile())
    observed = {"version": platform.python_version(), "implementation": sys.implementation.name,
                "cacheTag": sys.implementation.cache_tag,
                "binarySHA256": digest(Path(sys.executable).resolve(strict=True).read_bytes()),
                "imageOS": os.environ.get("ImageOS"), "imageVersion": os.environ.get("ImageVersion")}
    require(pins.get("python") == observed, "INTERPRETER_IDENTITY")
    G.CONTROLLER.source_identity(pins["source"])
    return pins, lock


def prepare(pins, dest):
    require(not dest.exists(), "DESTINATION_EXISTS")
    dest.mkdir(mode=0o700)
    def publisher():
        try:
            return B.verify_publisher(pins["source"], pins["bounds"])
        except B.PublisherMismatch as mismatch:
            return preparation_call("version-rights", lambda: B.verify_version_rights(pins["source"], mismatch.observation))
    metadata = preparation_call("publisher", publisher)
    acquired = preparation_call("archive", lambda: G.CONTROLLER.acquire(pins["source"], dest / "snapshot.zip"))
    (dest / "snapshot.zip").chmod(0o400)
    rights = {"sourceCommit": os.environ["GITHUB_SHA"], "workflowRunId": os.environ["GITHUB_RUN_ID"],
              "publisher": metadata, "acquisition": acquired}
    with (dest / "source-rights.json").open("x", encoding="utf-8") as out:
        json.dump(rights, out, sort_keys=True, separators=(",", ":"), allow_nan=False)


def eligibility(groups, prepared, states):
    """Reuse the committed component union; unknown bridges remain in it."""
    owner = {i: g["compositionKey"] for g in groups for i in g["recordOrdinals"]}
    require(len(owner) == sum(len(g["recordOrdinals"]) for g in groups)
            and set(owner) == set(states) and set(owner) <= set(prepared), "ELIGIBILITY_JOIN")
    components = G.CORE._Components(g["compositionKey"] for g in groups)
    shared = {}
    for g in groups:
        sig = G.CORE.sha256(G.CORE.canonical(list(S.anonymous_signature(g["composition"]))))
        for axis, token in [("signature", sig)]:
            if (axis, token) in shared:
                components.join(g["compositionKey"], shared[(axis, token)])
            else:
                shared[(axis, token)] = g["compositionKey"]
    for ordinal, key in sorted(owner.items()):
        for axis in ("chemistry", "source-symmetry-proxy", "source-geometry-fingerprint", "near-duplicate-proxy"):
            token = (axis, prepared[ordinal]["keys"][axis])
            if token in shared:
                components.join(key, shared[token])
            else:
                shared[token] = key
    merged = {}
    for g in groups:
        merged.setdefault(components.root(g["compositionKey"]), []).append(g)
    rows, counts, reasons = [], Counter(), Counter()
    for component, members in sorted(merged.items()):
        roles = {g["role"] for g in members}
        unknown = any(states[i] != "ready" for g in members for i in g["recordOrdinals"])
        reason = "cross-original-role" if len(roles) != 1 else "unsupported-or-unknown-variant" if unknown else None
        for g in members:
            role = None if reason else g["role"]
            counts[role or "quarantined"] += 1
            if reason:
                reasons[reason] += 1
            rows.append({"compositionKey": g["compositionKey"], "originalRole": g["role"],
                         "role": role, "reason": reason, "component": component,
                         "recordOrdinals": sorted(g["recordOrdinals"])})
    return sorted(rows, key=lambda r: r["compositionKey"]), counts, reasons


def controls():
    require(S.anonymous_signature([["Na", 2], ["Cl", 2]]) ==
            S.anonymous_signature([["Li", 1], ["F", 1]]), "SIGNATURE_CONTROL")
    require(S.anonymous_signature([["Na", 1], ["Cl", 2]]) !=
            S.anonymous_signature([["Li", 1], ["F", 1]]), "SIGNATURE_CONTROL")
    try:
        S.anonymous_signature([["Na", 0]])
    except ValueError:
        pass
    else:
        raise ValueError("SIGNATURE_CONTROL")
    groups = [{"compositionKey": str(i), "role": role, "composition": [[el, 1], ["O", 1]],
               "recordOrdinals": [i]} for i, role, el in ((0, "training", "Al"), (1, "evaluation", "Mg"))]
    keys = ("chemistry", "source-symmetry-proxy", "source-geometry-fingerprint", "near-duplicate-proxy")
    prepared = {i: {"keys": {k: str(i) for k in keys}} for i in range(2)}
    _, counts, _ = eligibility(groups, prepared, {0: "ready", 1: "unsupported"})
    require(counts["quarantined"] == 2, "QUARANTINE_CONTROL")
    groups[1]["composition"] = [["Mg", 1], ["O", 2]]
    prepared[1]["keys"]["near-duplicate-proxy"] = "0"
    _, counts, _ = eligibility(groups, prepared, {0: "ready", 1: "unsupported"})
    require(counts["quarantined"] == 2, "BRIDGE_CONTROL")


def study(pins, lock, dest, report):
    require(G.COMMON._runtime_identity("netns")[1] is None, "ISOLATION")
    archive_path = dest / "snapshot.zip"
    require(digest(archive_path.read_bytes()) == pins["source"]["sha256"], "ARCHIVE_IDENTITY")
    rights = json.loads((dest / "source-rights.json").read_bytes(), object_pairs_hook=G.AUDIT._unique)
    require(rights["sourceCommit"] == os.environ["GITHUB_SHA"] and rights["workflowRunId"] == os.environ["GITHUB_RUN_ID"]
            and rights["acquisition"]["sha256"] == pins["source"]["sha256"]
            and rights["publisher"]["doi"] == pins["source"]["doi"]
            and rights["publisher"]["fileId"] == pins["source"]["fileId"]
            and rights["publisher"]["rights"] in ("CC BY 4.0", pins["source"]["license"]), "RIGHTS_IDENTITY")
    report["sourceRights"] = rights
    controls()
    report["controls"] = "passed"
    sig, base = B_signature_policy()
    broad = G.BASE.load_broad_policy()
    _, _, split, elements, refs, assignment = G.BASE.BASE.dependencies(broad, pins)
    with zipfile.ZipFile(archive_path) as archive:
        entry = G.CONTROLLER.normalization.inspect_archive(archive, pins["bounds"], pins["source"]["archiveEntry"])
        with archive.open(entry) as first, archive.open(entry) as second:
            _, observed = G.BASE.audit_two_studies(G.CONTROLLER.normalization.iter_records(first, pins["bounds"]),
                G.CONTROLLER.normalization.iter_records(second, pins["bounds"]), G.BASE.BASE.load_policy(), broad, pins)
        summary = G.BASE.baseline_summary(observed)
        require({k: summary[k] for k in ("records", "compositions", "chemistries", "membershipSHA256")}
                == G.load_policy()["source"]["broadMembership"], "BROAD_IDENTITY")
        with archive.open(entry) as stream:
            groups, prepared, population = G.structural_population(
                G.CONTROLLER.normalization.iter_records(stream, pins["bounds"]), split, elements, refs,
                assignment, broad["source"]["records"])
        accepted, ledger, _ = G_signature_candidates(groups, assignment)
        selected, sampling = G.CORE.sample_compositions(accepted, {"selection": sig["selection"]})
        require(sampling["selectedMembershipSHA256"] == sig["fixedSelectedMembershipSHA256"]
                and sampling["selectedCompositions"] == 1450 and sampling["selectedRecords"] == 1888
                and sampling["recordBoundMet"], "FIXED_MEMBERSHIP")
        require(dict(Counter(g["role"] for g in selected)) == {"training": 800, "selection": 250,
                "calibration": 200, "evaluation": 200}, "FIXED_ROLES")
        by_key = {r["compositionKey"]: r for r in ledger}
        for group in selected:
            row = by_key[group["compositionKey"]]
            require(row["retained"] and row["originalRole"] == row["signatureRole"] == group["role"]
                    and row["recordOrdinals"] == sorted(group["recordOrdinals"])
                    and row["signatureSHA256"] == G.CORE.sha256(G.CORE.canonical(
                        list(S.anonymous_signature(group["composition"])))), "FIXED_ROLES")
        owner = {i: g for g in selected for i in g["recordOrdinals"]}
        require(len(owner) == 1888, "RECORD_JOIN")
        states = {}
        with archive.open(entry) as stream:
            for i, record in enumerate(G.CONTROLLER.normalization.iter_records(stream, pins["bounds"])):
                if i not in owner:
                    continue
                require(i not in states, "RECORD_JOIN")
                projection = {k: record.get(k) for k in ("jid", "spg_number", "atoms")}
                try:
                    item = G.AUDIT.prepare_record(projection, split, elements)
                    require(item["keys"] == prepared[i]["keys"] and [list(p) for p in item["composition"]] == owner[i]["composition"],
                            "STRUCTURE_JOIN")
                    data, _ = G.AFLOW._poscar_and_binding(G.poscar_record(record, i))
                    require(len(data) <= G.load_policy()["selection"]["maximumPoscarBytesPerRecord"], "STRUCTURE_BOUND")
                    states[i] = "ready"
                except (G.AUDIT.AuditError, TypeError, KeyError, ValueError) as error:
                    if type(error) is ValueError and str(error) == "STRUCTURE_JOIN":
                        raise
                    states[i] = "unsupported-or-unknown"
        require(set(states) == set(owner), "RECORD_JOIN")
        rows, counts, reasons = eligibility(selected, prepared, states)
        require(len(rows) == 1450 and sum(counts.values()) == 1450, "LEDGER_CONSERVATION")
        frozen = {"schema": 1, "sourceCommit": os.environ["GITHUB_SHA"], "sourceArchive": pins["source"]["sha256"],
                  "sourceLock": LOCK_SHA256, "signaturePolicy": B.digest(sig), "modelPolicy": B.digest(base),
                  "selectedMembership": sampling["selectedMembershipSHA256"], "originalRoles": sampling["selectedCompositionCounts"],
                  "populationLedgerSHA256": B.digest(ledger), "recordStates": sorted(states.items()),
                  "rows": rows, "eligibleCounts": dict(counts), "reasons": dict(reasons),
                  "criteria": base["criteria"], "minimumCompositions": base["minimumCompositions"],
                  "denominator": "all pretarget eligible compositions; original selected counts separately retained",
                  "targetAccess": False}
        freeze_path = dest / "eligibility-ledger.json"
        with freeze_path.open("xb") as out:
            out.write(G.CORE.canonical(frozen))
        freeze_path.chmod(0o400)
        freeze_hash = digest(freeze_path.read_bytes())
        report.update(population=population, sampling=sampling, eligibility={"counts": dict(counts),
            "reasons": dict(reasons), "recordStates": dict(Counter(states.values())),
            "crossRoleSignatureInvariant": "scoped-only", "catalogLabels": "not-observed",
            "broaderStructuralRelations": "unknown", "controls": "passed"},
            freeze={"sha256": freeze_hash, "rowsSHA256": B.digest(rows), "beforeTargetAccess": True,
                    "policySHA256": B.digest(base), "sourceLockSHA256": LOCK_SHA256})
        enough = all(counts[role] >= base["minimumCompositions"][role] for role in ROLES)
        if not enough:
            report.update(state="pretarget-counts-insufficient", fitState="withheld-before-target-access")
            return
        require(digest(freeze_path.read_bytes()) == freeze_hash, "FROZEN_MEMBERSHIP_CHANGED")
        report["targetAccess"] = True
        frozen_rows = json.loads(freeze_path.read_bytes(), object_pairs_hook=G.AUDIT._unique)["rows"]
        require(frozen_rows == rows, "FROZEN_MEMBERSHIP_CHANGED")
        proposal = B.fit_stage(archive, entry, pins, base, frozen_rows, freeze_path, freeze_hash, split, elements,
                               report, include_domain_metrics=True)
        report["state"] = "unqualified-trial-complete"
        report["proposalSHA256"] = B.digest(proposal) if proposal is not None else None
        report["proposalRetained"] = False


def B_signature_policy():
    return B_signature_module.policy()


B_signature_module = importlib.util.module_from_spec(importlib.util.spec_from_file_location(
    "cd057_existing_signature", ROOT / "model-pipeline/signature-cohort-study.py"))
sys.modules[B_signature_module.__name__] = B_signature_module
B_signature_module.__spec__.loader.exec_module(B_signature_module)
G_signature_candidates = B_signature_module.candidates


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("prepare", "study"))
    args = parser.parse_args()
    report = {"schema": 1, "kind": "cd057-signature-trial", "sourceCommit": os.environ.get("GITHUB_SHA"),
              "workflowRunId": os.environ.get("GITHUB_RUN_ID"), "targetAccess": False,
              "nativeAdmission": False, "scientificAdmission": False, "browserEquivalence": "not-observed",
              "cleanup": False, "state": "running"}
    dest = None
    code = 1
    try:
        pins, lock = preparation_call("host-contract", check_host) if args.mode == "prepare" else check_host()
        dest = Path(os.environ["RUNNER_TEMP"]).resolve() / "cd057-signature-trial"
        if args.mode == "prepare":
            require(G.COMMON._runtime_identity("unavailable")[1] is None, "ISOLATION")
            prepare(pins, dest)
            return 0
        study(pins, lock, dest, report)
        code = 0
    except Exception as error:
        allowed = {"SOURCE_LOCK", "SOURCE_IDENTITY", "HOSTED_GUARD", "INTERPRETER_IDENTITY", "ISOLATION",
                   "ARCHIVE_IDENTITY", "RIGHTS_IDENTITY", "BROAD_IDENTITY", "FIXED_MEMBERSHIP", "FIXED_ROLES",
                   "RECORD_JOIN", "STRUCTURE_JOIN", "LEDGER_CONSERVATION", "FROZEN_MEMBERSHIP_CHANGED",
                   "SIGNATURE_CONTROL", "QUARANTINE_CONTROL", "BRIDGE_CONTROL"}
        report["state"] = "failed-closed"
        if args.mode == "prepare":
            report["state"] = "preparation-failed"
            report["failure"] = ({"stage": error.phase, "code": error.code} if isinstance(error, PreparationFailure)
                                 else {"stage": "preparation", "code": "OTHER_PREPARATION_FAILURE"})
            OUT.parent.mkdir(parents=True, exist_ok=True)
            with OUT.open("x", encoding="utf-8") as out:
                out.write(json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n")
        else:
            report["failure"] = str(error) if type(error) is ValueError and str(error) in allowed else "BOUNDED_STAGE_FAILURE"
    finally:
        if args.mode == "study":
            if dest is not None and dest.exists():
                try:
                    shutil.rmtree(dest)
                except OSError:
                    report["state"] = "failed-closed"
                    report["failure"] = "PRIVATE_CLEANUP"
                    code = 1
            report["cleanup"] = dest is None or not dest.exists()
            OUT.parent.mkdir(parents=True, exist_ok=True)
            text = json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n"
            require(len(text.encode()) <= 1048576, "REPORT_BOUND")
            with OUT.open("x", encoding="utf-8") as out:
                out.write(text)
            print(json.dumps({"state": report["state"], "reportSHA256": digest(text.encode())}))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
