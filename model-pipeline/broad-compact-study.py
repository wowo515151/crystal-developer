"""One prospective hosted structural split and conditional compact-model fit.

The source archive is acquired only on the authorized hosted runner. No target
field is read until the complete, label-blind membership has been sealed.
"""
from collections import Counter
from fractions import Fraction
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
import zipfile

ROOT = Path(__file__).resolve().parents[1]
POLICY = ROOT / "model-pipeline/broad-compact-training-policy.json"
REPORT = ROOT / "broad-compact-evidence/report.json"
PROPOSAL = REPORT.with_name("proposal.json")


def owned(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


G = owned("cd_broad_structural_grouping", "model-pipeline/broad_cohort_grouping.py")
S = owned("cd_broad_compact_split", "model-pipeline/broad_compact_grouping.py")
N = owned("cd_broad_compact_numerics", "model-pipeline/gap-pchem-first-fit.py")
F = owned("cd_broad_formation_reference", "model-pipeline/n-chalcogen-formation-first-fit.py")
ROLES = ("training", "selection", "calibration", "evaluation")


def digest(value):
    return hashlib.sha256(G.CORE.canonical(value)).hexdigest()


def load_policy():
    p = json.loads(POLICY.read_bytes(), object_pairs_hook=G.AUDIT._unique)
    if (p["schemaVersion"] != 1 or p["state"] != "prospective-one-hosted-run"
            or p["minimumCompositions"] != {"training": 200, "selection": 50, "calibration": 50, "evaluation": 50}
            or p["anonymous"]["maximumCalls"] != 20000 or p["anonymous"]["sameSpeciesMaximumCalls"] != 20000
            or p["anonymous"]["prototypeSeconds"] != 1200 or p["anonymous"]["overallSeconds"] != 2400
            or p["criteria"] != F.load_policy()["criteria"]
            or p["model"] != {"landmarks": 16, "widthGrid": [0.5, 1.0, 2.0],
                              "lambdaGrid": [0.01, 0.1, 1.0, 10.0], "outputBounds": [-50, 50]}):
        raise ValueError("FROZEN_POLICY_INVALID")
    return p


def prototype_labels(executable, poscars, home, deadline, grouping_policy):
    """Use the existing bounded AFLOW process interface without waiting after exhaustion."""
    labels, states, active = {i: None for i in poscars}, {i: "not-started" for i in poscars}, {}
    pending = iter(sorted(poscars))
    exhausted = False
    while active or not exhausted:
        while len(active) < 4 and not exhausted and time.monotonic() < deadline - 60:
            ordinal = next(pending, None)
            if ordinal is None:
                exhausted = True
                break
            handle, error = G.AFLOW._start_matches(executable, poscars[ordinal], home, deadline,
                                                    memory_bytes=2147483648)
            if error is not None:
                states[ordinal] = error["state"]
            else:
                active[ordinal] = handle
                states[ordinal] = "running"
        if time.monotonic() >= deadline - 60:
            exhausted = True
        changed = False
        for ordinal, handle in list(active.items()):
            if time.monotonic() - handle["started"] >= G.AFLOW.PER_CALL_SECONDS:
                result = G.AFLOW._stop_matches(handle, "call-timeout")
            else:
                result = G.AFLOW._finish_matches_if_complete(handle)
            if result is not None:
                states[ordinal] = result["state"]
                labels[ordinal] = G._catalog_result(result, grouping_policy)
                active.pop(ordinal)
                changed = True
        if not changed and active:
            time.sleep(0.05)
    return labels, states


def structural_stage(archive, entry, pins, policy, work, deb, report):
    report["activeBoundary"] = "structural-dependencies"
    broad = G.BASE.load_broad_policy()
    _, _, split, elements, refs, assignment = G.BASE.BASE.dependencies(broad, pins)
    report["activeBoundary"] = "structural-population"
    with archive.open(entry) as stream:
        groups, prepared, counts = G.structural_population(
            G.CONTROLLER.normalization.iter_records(stream, pins["bounds"]),
            split, elements, refs, assignment, broad["source"]["records"])
    report["activeBoundary"] = "structural-population-identity"
    expected = G.load_policy()["source"]["broadMembership"]
    if counts["domainRecords"] != expected["records"] or counts["domainCompositions"] != expected["compositions"]:
        raise ValueError("BROAD_POPULATION_MISMATCH")
    selected, sampling = G.CORE.sample_compositions(groups, G.load_policy())
    # Freeze joins must cover exactly the selected cohort, not the broad population.
    selected_ordinals = {i for group in selected for i in group["recordOrdinals"]}
    prepared = {i: prepared[i] for i in selected_ordinals}
    report["population"] = counts
    report["sampling"] = sampling
    if not sampling["recordBoundMet"]:
        raise ValueError("SAMPLE_BOUND")
    report["activeBoundary"] = "structural-pair-preflight"
    plan = S.anonymous_plan(selected, policy["anonymous"]["maximumCalls"])
    # An optimistic upper bound: even perfect results for every planned pair
    # cannot resolve unplanned cross-role pairs. No AFLOW process is launched
    # when this bound already misses the unchanged role minima.
    upper = S.optimistic_retained_counts(selected, plan)
    possible = all(upper[role] >= n for role, n in policy["minimumCompositions"].items())
    report["pairPreflight"] = {"candidatePairs": plan["candidatePairs"],
        "signatureExcludedPairs": plan["signatureExcludedPairs"], "plannedPairs": len(plan["pairs"]),
        "unexaminedPairs": plan["unexaminedPairs"], "optimisticRetainedCompositions": dict(upper),
        "minimumCountsPossible": possible}
    if not possible:
        empty = {**plan, "pairs": [], "results": [], "unexaminedPairs": plan["candidatePairs"]}
        rows, summary = S.freeze(selected, prepared, {}, empty, {"complete": False}, G.CORE, policy)
        report["prototype"] = {"state": "not-run-preflight-insufficient"}
        report["anonymous"] = {"state": "not-run-preflight-insufficient", "actualCalls": 0}
        report["sameSpecies"] = {"state": "not-run-preflight-insufficient"}
        freeze_path, freeze_hash = seal(rows, summary, {}, empty, [], policy, work, report)
        return rows, summary, freeze_path, freeze_hash, split, elements
    ordinals = {i for g in selected for i in g["recordOrdinals"]}
    report["activeBoundary"] = "structural-poscar-preparation"
    poscars, states = {}, Counter()
    with archive.open(entry) as stream:
        for i, record in enumerate(G.CONTROLLER.normalization.iter_records(stream, pins["bounds"])):
            if i not in ordinals:
                continue
            try:
                data, _ = G.AFLOW._poscar_and_binding(G.poscar_record(record, i))
                if len(data) > G.load_policy()["selection"]["maximumPoscarBytesPerRecord"]:
                    raise ValueError("POSCAR_BOUND")
                path = work / ("record-" + str(i) + ".poscar")
                path.write_bytes(data)
                poscars[i] = path
                states["ready"] += 1
            except (ValueError, TypeError, KeyError):
                states["unsupported"] += 1
    if sum(p.stat().st_size for p in poscars.values()) > G.load_policy()["selection"]["maximumAggregatePoscarBytes"]:
        raise ValueError("POSCAR_TOTAL_BOUND")
    report["poscars"] = dict(states)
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
    home = work / "home"
    home.mkdir(mode=0o700)
    start = time.monotonic()
    deadline = start + policy["anonymous"]["overallSeconds"]
    report["activeBoundary"] = "structural-prototype-calls"
    labels, call_states = prototype_labels(executables[0], poscars, home,
        start + policy["anonymous"]["prototypeSeconds"], G.load_policy())
    for i in ordinals:
        labels.setdefault(i, None)
        call_states.setdefault(i, "unsupported-poscar")
    report["prototype"] = {"states": dict(Counter(call_states.values())),
        "resolution": G.CORE.summarize_resolution(selected, labels)}
    results, outcomes = [[None, None] for _ in plan["pairs"]], Counter()
    calls = 0
    report["activeBoundary"] = "structural-anonymous-calls"
    for index, (a, b) in enumerate(plan["pairs"]):
        if time.monotonic() >= deadline - policy["anonymous"]["stopLaunchingSecondsBeforeDeadline"]:
            break
        for direction, (left, right) in enumerate(((a, b), (b, a))):
            if left not in poscars or right not in poscars or time.monotonic() >= deadline - 60:
                continue
            result = G.COMMON._run_pair(executables[0], poscars[left], poscars[right], "anonymous-structure",
                deadline, home, per_call_seconds=60, memory_bytes=2147483648)
            calls += int(result.get("callAttempted", False))
            outcomes[result["state"]] += 1
            results[index][direction] = result.get("observed") if result["state"] == "observed" else None
    anonymous = {**plan, "results": results}
    same_plan = G.CORE.plan_same_species_pairs(
        [{"compositionKey": g["compositionKey"], "recordOrdinal": i} for g in selected for i in g["recordOrdinals"]],
        policy["anonymous"]["sameSpeciesMaximumCalls"])
    same_results, same_calls = [[None, None] for _ in same_plan["plannedPairs"]], 0
    report["activeBoundary"] = "structural-same-species-calls"
    for index, (a, b) in enumerate(same_plan["plannedPairs"]):
        if time.monotonic() >= deadline - 60:
            break
        for direction, (left, right) in enumerate(((a, b), (b, a))):
            if left not in poscars or right not in poscars or time.monotonic() >= deadline - 60:
                continue
            result = G.COMMON._run_pair(executables[0], poscars[left], poscars[right], "same-species-material",
                deadline, home, per_call_seconds=60, memory_bytes=2147483648)
            same_calls += int(result.get("callAttempted", False))
            same_results[index][direction] = result.get("observed") if result["state"] == "observed" else None
    same = G.CORE.summarize_pair_results(same_plan, same_results)
    same["actualCalls"] = same_calls
    report["anonymous"] = {"candidatePairs": plan["candidatePairs"], "plannedPairs": len(plan["pairs"]),
        "unexaminedPairs": plan["unexaminedPairs"], "actualCalls": calls, "callStates": dict(outcomes)}
    report["sameSpecies"] = same
    report["activeBoundary"] = "structural-freeze"
    rows, summary = S.freeze(selected, prepared, labels, anonymous, same, G.CORE, policy)
    path, frozen_hash = seal(rows, summary, labels, anonymous, same_results, policy, work, report)
    return rows, summary, path, frozen_hash, split, elements


def seal(rows, summary, labels, anonymous, same_results, policy, work, report):
    # Bind the exact included and excluded population and all policy/axis evidence
    # before the first target-field access. The private file never leaves the runner.
    frozen = {"policySHA256": digest(policy), "groupingPolicySHA256": digest(G.load_policy()),
              "membership": rows, "summary": summary, "prototypeLabelsSHA256": digest(labels),
              "anonymousResultsSHA256": digest(anonymous), "sameSpeciesResultsSHA256": digest(same_results),
              "validationAxes": ["original-chemistry", "source-structural-proxies", "exact-AFLOW-prototypes",
                                 "bidirectional-anonymous-structures", "same-species-materials"]}
    frozen_bytes = G.CORE.canonical(frozen)
    path = work / "frozen-membership.json"
    with path.open("xb") as out:
        out.write(frozen_bytes)
    path.chmod(0o400)
    frozen_hash = hashlib.sha256(frozen_bytes).hexdigest()
    if hashlib.sha256(path.read_bytes()).hexdigest() != frozen_hash:
        raise ValueError("FROZEN_MEMBERSHIP_CHANGED")
    report["freeze"] = {**summary, "sha256": frozen_hash, "policySHA256": digest(policy),
                        "beforeTargetAccess": True, "axes": frozen["validationAxes"]}
    return path, frozen_hash


def fit_stage(archive, entry, pins, policy, frozen_rows, freeze_path, freeze_hash, split, elements, report, include_domain_metrics=False):
    report["activeBoundary"] = "fit-frozen-membership"
    if hashlib.sha256(freeze_path.read_bytes()).hexdigest() != freeze_hash:
        raise ValueError("FROZEN_MEMBERSHIP_CHANGED")
    consumed = []
    def stage(role):
        report["activeBoundary"] = "fit-" + role
        if role != ROLES[len(consumed)] or hashlib.sha256(freeze_path.read_bytes()).hexdigest() != freeze_hash:
            raise ValueError("FROZEN_MEMBERSHIP_CHANGED")
        consumed.append(role)
        report["consumedRoles"] = list(consumed)
        active = [row for row in frozen_rows if row["role"] == role]
        by_ordinal = {i: row for row in active for i in row["recordOrdinals"]}
        raw, compositions = {}, {}
        with archive.open(entry) as stream:
            for i, record in enumerate(G.CONTROLLER.normalization.iter_records(stream, pins["bounds"])):
                if i not in by_ordinal:
                    continue
                projection = {k: record.get(k) for k in ("jid", "spg_number", "atoms")}
                item = G.AUDIT.prepare_record(projection, split, elements)
                row = by_ordinal[i]
                if item["keys"]["composition"] != row["compositionKey"]:
                    raise ValueError("TARGET_STRUCTURE_JOIN")
                compositions[row["compositionKey"]] = item["composition"]
                raw[i] = {"func": record.get("func")}
                field = policy["target"]["field"]
                if field in record:
                    raw[i][field] = record[field]
        if set(raw) != set(by_ordinal):
            raise ValueError("TARGET_POPULATION_JOIN")
        rows = []
        for row in active:
            states, total = Counter(), Fraction(0)
            for i in row["recordOrdinals"]:
                state, exact = F.source_label(raw[i], policy)
                states[state] += 1
                if exact is not None:
                    total += exact
            complete = states["valid"] == len(row["recordOrdinals"])
            mean = total / len(row["recordOrdinals"]) if complete else None
            target = float(mean) if complete else None
            if complete and mean != 0 and target == 0:
                complete, target = False, None
            composition = compositions[row["compositionKey"]]
            try:
                vector = N.DESCRIPTORS.descriptors({"basis": "atom-count-ratio", "basisStatus": "exact",
                    "elements": [{"element": e, "amount": str(n)} for e, n in composition]})
            except N.DESCRIPTORS.DescriptorError:
                vector = None
            chemistry = G.CORE.sha256(G.CORE.canonical([e for e, _ in composition]))
            rows.append({"id": row["compositionKey"], "chemistry": chemistry, "complete": complete,
                "target": target, "vector": vector, "sourceRecords": len(row["recordOrdinals"]),
                "sourceLabelStates": {k: states[k] for k in ("valid", "missing", "unknown", "malformed", "incompatible")}})
        return rows
    report["stagePopulation"] = dict(Counter(row["role"] or "quarantined" for row in frozen_rows))
    train_rows, selection = stage("training"), stage("selection")
    training = [{"vector": r["vector"], "target": r["target"], "weight": 1.0}
                for r in train_rows if r["complete"] and r["vector"] is not None]
    if len(training) / len(train_rows) < policy["criteria"]["minimumAvailability"]:
        report["fitState"] = "training-availability-failed"
        return None
    grid, choices = N.select_model(training, selection, policy)
    report["selectionGrid"] = grid
    if not choices:
        report["fitState"] = "no-selection-candidate"
        return None
    _, ordinal, model = min(choices, key=lambda row: (row[0], row[1]))
    model_hash = N.digest(N.numeric_coefficients(model))
    report["selection"] = {"ordinal": ordinal, "modelSHA256": model_hash, "refit": False}
    calibration = N.predict_rows(model, stage("calibration"))
    intervals = N.COMMON.calibrate(calibration)
    report["calibration"] = intervals
    cal_metrics = N.metrics(calibration, model["training"]["baseline"], policy)
    evaluation = N.predict_rows(model, stage("evaluation"))
    observed = N.metrics(evaluation, model["training"]["baseline"], policy, intervals["composition"]["halfWidth"])
    report["evaluation"] = observed
    if include_domain_metrics:
        report["evaluationByChemistry"] = N.sensitivity(evaluation, model["training"]["baseline"], policy, intervals["composition"]["halfWidth"])["perChemistry"]
    # Independent summation of held-out residuals verifies the reported aggregate.
    errors = [abs(r["target"] - r["prediction"]["value"]) for r in evaluation
              if r["complete"] and r["prediction"]["status"] == "predicted"]
    import math
    independent_mae = math.fsum(x / len(errors) for x in errors) if errors else None
    if independent_mae != observed["mae"] or N.digest(N.numeric_coefficients(model)) != model_hash:
        raise ValueError("INDEPENDENT_REFERENCE_OR_MODEL_IDENTITY")
    checks = N.COMMON.engineering_checks(observed, intervals["composition"]["halfWidth"], policy)
    checks.update(calibrationAvailability=N.COMMON.availability(cal_metrics, policy),
                  finiteCalibrationRank=intervals["composition"]["finiteRankAvailable"])
    report["independentMAE"] = independent_mae
    report["checks"] = checks
    report["fitState"] = "engineering-checks-passed" if all(checks.values()) else "engineering-checks-failed"
    if not all(checks.values()):
        return None
    return {"schemaVersion": 1, "kind": "unadopted-broad-formation-coefficient-proposal",
        "version": "1.0.0", "policySHA256": digest(policy), "membershipSHA256": report["freeze"]["sha256"],
        "descriptorProfileSHA256": N.DESCRIPTORS.PROFILE_SHA256, "featureNames": list(N.DESCRIPTORS.FEATURES),
        "target": policy["target"], "numericCoefficients": N.numeric_coefficients(model),
        "numericalModel": model,
        "fitSHA256": model_hash, "interval": intervals, "rightsReview": "pending",
        "nativeAdmission": False, "scientificAdmission": False}


class PublisherMismatch(ValueError):
    code = "PUBLISHER_LICENSE_MISMATCH"

    def __init__(self, observation):
        super().__init__(self.code)
        self.observation = observation


DATACITE_DOI = "10.6084/m9.figshare.6815699.v11"
DATACITE_URL = "https://api.datacite.org/dois/" + DATACITE_DOI
DATACITE_METADATA_SHA256 = "fd8ae86be5258a4365ab7842ac6ee5d4baf1cc57dcb54eb51d4f2476e45d095f"
FIGSHARE_NULL_METADATA_SHA256 = "2ce7db0e4aeeacdf942e9b9dd8879b6c88d7df3cb43d5d440d63dc5d62ab5f96"
DATACITE_RECEIPT = "docs/verification/cd057-datacite-rights-51173273866.json"
DATACITE_RECEIPT_SHA256 = "da5c4ef91efc581e317afb818f3f2e8b6550f2e7ee1613c326338e80230a950d"


class NoMetadataRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def verify_version_rights(source, observation):
    """Require affirmative version DOI rights and an independently matched file.

    The legacy Figshare license check remains unchanged. This separate path
    applies only to the exact observed null-license response, never conflicting
    or unrecognized license values.
    """
    receipt_bytes = (ROOT / DATACITE_RECEIPT).read_bytes()
    if (hashlib.sha256(receipt_bytes).hexdigest() != DATACITE_RECEIPT_SHA256
            or source["doi"] != DATACITE_DOI or source["version"] != 11 or source["fileId"] != 64391379
            or source["sha256"] != "f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5"
            or observation["metadataSHA256"] != FIGSHARE_NULL_METADATA_SHA256
            or not observation["fileIdentityMatches"] or not observation["licenseObject"]
            or observation["licenseFields"] != {"name": "null", "url": "null", "value": "null"}):
        raise ValueError("VERSION_RIGHTS_IDENTITY")
    receipt = json.loads(receipt_bytes, object_pairs_hook=G.AUDIT._unique)
    expected_rights = [{"rights": "Creative Commons Attribution 4.0 International",
        "rightsIdentifier": "cc-by-4.0", "rightsIdentifierScheme": "SPDX",
        "rightsUri": "https://creativecommons.org/licenses/by/4.0/legalcode",
        "schemeUri": "https://spdx.org/licenses/"}]
    if (receipt["doi"] != DATACITE_DOI or receipt["version"] != "11"
            or receipt["metadataSHA256"] != DATACITE_METADATA_SHA256
            or receipt["rightsList"] != expected_rights or receipt["rightsListTruncated"]):
        raise ValueError("VERSION_RIGHTS_IDENTITY")
    opener = build_opener(ProxyHandler({}), NoMetadataRedirect())
    request = Request(DATACITE_URL, headers={"Accept": "application/vnd.api+json",
        "User-Agent": "CrystalDeveloper-version-rights/1"})
    with opener.open(request, timeout=20) as response:
        if response.status != 200 or response.headers.get_content_type() not in ("application/json", "application/vnd.api+json"):
            raise ValueError("VERSION_RIGHTS_IDENTITY")
        raw = response.read(1048577)
    if len(raw) > 1048576 or hashlib.sha256(raw).hexdigest() != DATACITE_METADATA_SHA256:
        raise ValueError("VERSION_RIGHTS_IDENTITY")
    data = json.loads(raw, object_pairs_hook=G.AUDIT._unique)["data"]
    attributes = data["attributes"]
    rights = attributes["rightsList"]
    if (data["id"].lower() != DATACITE_DOI or attributes["doi"].lower() != DATACITE_DOI
            or attributes["version"] != "11" or len(rights) != 1
            or any(rights[0].get(key) != value for key, value in expected_rights[0].items())):
        raise ValueError("VERSION_RIGHTS_IDENTITY")
    return {"url": DATACITE_URL, "responseSHA256": DATACITE_METADATA_SHA256,
            "receiptSHA256": DATACITE_RECEIPT_SHA256, "rights": "CC BY 4.0",
            "doi": DATACITE_DOI, "fileId": source["fileId"],
            "figshareMetadataSHA256": observation["metadataSHA256"],
            "basis": "version DOI rights plus separately verified Figshare file identity"}


def verify_publisher(source, bounds):
    """Same strict publisher checks as the shared controller, with bounded diagnostics."""
    with G.CONTROLLER.open_public(source["metadataURL"]) as response:
        if response.status != 200 or response.headers.get_content_type() != "application/json":
            raise ValueError("METADATA_RESPONSE_INVALID")
        raw = response.read(bounds["metadataBytes"] + 1)
    if len(raw) > bounds["metadataBytes"]:
        raise ValueError("METADATA_BYTE_BOUND")
    data = json.loads(raw, object_pairs_hook=G.CONTROLLER.normalization.no_duplicates)
    if type(data) is not dict or data["doi"] != source["doi"] or data["version"] != source["version"]:
        raise ValueError("PUBLISHER_SNAPSHOT_MISMATCH")
    matches = [item for item in data["files"] if type(item) is dict and item["id"] == source["fileId"]]
    if len(matches) != 1:
        raise ValueError("PUBLISHER_FILE_AMBIGUOUS")
    for key, expected in {"name": source["filename"], "size": source["bytes"],
                          "computed_md5": source["md5"], "download_url": source["url"]}.items():
        if matches[0].get(key) != expected:
            raise ValueError("PUBLISHER_FILE_METADATA_MISMATCH")
    license = data.get("license")
    license = license if type(license) is dict else {}
    name, url = license.get("name"), license.get("url")
    safe_name = name if type(name) is str and re.fullmatch(r"[A-Za-z0-9 ._()/\-]{1,100}", name) else None
    safe_url = url if type(url) is str and re.fullmatch(
        r"https?://creativecommons\.org/(?:licenses/(?:by|by-sa|by-nc|by-nd|by-nc-sa|by-nc-nd)/[0-9.]+/|publicdomain/(?:zero|mark)/[0-9.]+/)", url) else None
    def field_type(key):
        if key not in license:
            return "absent"
        value = license[key]
        return ("null" if value is None else "string" if type(value) is str else "integer" if type(value) is int
                else "object" if type(value) is dict else "array" if type(value) is list else "other")
    license_id = license.get("value")
    observation = {"metadataSHA256": hashlib.sha256(raw).hexdigest(), "httpStatus": 200,
        "contentType": "application/json", "doi": source["doi"], "version": source["version"],
        "fileId": source["fileId"], "fileIdentityMatches": True,
        "licenseObject": type(data.get("license")) is dict,
        "licenseFields": {key: field_type(key) for key in ("name", "url", "value")},
        "licenseValue": license_id if type(license_id) is int and 0 <= license_id <= 1000000 else None,
        "observedName": safe_name, "observedCreativeCommonsURL": safe_url,
        "nameMatches": name == source["license"], "urlMatches": url == source["licenseURL"],
        "nameCategory": ("pinned" if name == source["license"] else "expanded-cc-by-4"
                         if name == "Creative Commons Attribution 4.0 International" else "other"),
        "urlCategory": ("pinned" if url == source["licenseURL"] else "http-same-cc-by-4"
                        if url == "http://creativecommons.org/licenses/by/4.0/" else "other")}
    if not observation["nameMatches"] or not observation["urlMatches"]:
        raise PublisherMismatch(observation)
    return {"url": source["metadataURL"], "responseSHA256": observation["metadataSHA256"],
            "rights": source["license"], "doi": source["doi"], "fileId": source["fileId"],
            "observation": observation}


def prepare_source(args):
    phase, observed = "entry-guard", None
    try:
        if args.network_isolation != "unavailable":
            raise ValueError("HOSTED_ISOLATED_FIRST_ATTEMPT_REQUIRED")
        phase = "interpreter-profile"
        observed = G.BASE.BASE.observed_python_profile()
        pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes(), object_pairs_hook=G.AUDIT._unique)
        _, pins = G.BASE.BASE.select_runtime_pins(pins, observed)
        phase = "hosted-identity"
        G.CONTROLLER.assert_hosted(pins)
        if os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true" or os.environ.get("GITHUB_RUN_ATTEMPT") != "1":
            raise ValueError("HOSTED_ISOLATED_FIRST_ATTEMPT_REQUIRED")
        destination = (Path(os.environ["RUNNER_TEMP"]) / "cd-broad-compact").resolve()
        if args.archive.resolve() != destination / "snapshot.zip" or args.deb.resolve() != destination / "aflow.deb":
            raise ValueError("HOSTED_ISOLATED_FIRST_ATTEMPT_REQUIRED")
        phase = "source-identity"
        G.CONTROLLER.source_identity(pins["source"])
        phase = "publisher-metadata"
        try:
            metadata = verify_publisher(pins["source"], pins["bounds"])
        except PublisherMismatch as mismatch:
            metadata = None
            observation = mismatch.observation
            if not args.metadata_only:
                phase = "version-bound-rights"
                metadata = verify_version_rights(pins["source"], observation)
        else:
            observation = metadata["observation"]
        if args.metadata_only:
            REPORT.parent.mkdir(parents=True, exist_ok=True)
            with REPORT.open("x", encoding="utf-8") as out:
                out.write(json.dumps({"schemaVersion": 1, "state": "publisher-diagnostic-only",
                    "sourceCommit": os.environ.get("GITHUB_SHA"), "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
                    "targetAccess": False, "dataAcquisition": False, "publisherObservation": observation},
                    sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n")
            return 0
        phase = "bounded-data-acquisition"
        acquired = G.CONTROLLER.acquire(pins["source"], args.archive)
        args.archive.chmod(0o400)
        rights_record = {"sourceCommit": os.environ["GITHUB_SHA"], "workflowRunId": os.environ["GITHUB_RUN_ID"],
                         "publisher": metadata, "acquisition": acquired}
        with (destination / "source-rights.json").open("x", encoding="utf-8") as out:
            out.write(json.dumps(rights_record, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n")
        print(json.dumps({"publisherVerified": bool(metadata), "acquisition": acquired}, sort_keys=True))
        return 0
    except Exception as error:
        # Fixed classifications only. Never emit exception text or provider bodies.
        allowed = {"INTERPRETER_PIN_MISMATCH", "INTERPRETER_CANDIDATES_INVALID",
                   "INTERPRETER_IDENTITY_EVIDENCE_MISMATCH", "HOSTED_ENVIRONMENT_GUARD",
                   "SOURCE_COMMIT_INVALID", "INTERPRETER_MODE_INVALID", "INTERPRETER_PIN_MISMATCH",
                   "PUBLISHER_IDENTITY_MISMATCH", "ACQUISITION_NOT_REVIEWED",
                   "METADATA_RESPONSE_INVALID", "METADATA_BYTE_BOUND", "PUBLISHER_SNAPSHOT_MISMATCH",
                   "PUBLISHER_LICENSE_MISMATCH", "PUBLISHER_FILE_AMBIGUOUS", "PUBLISHER_FILE_METADATA_MISMATCH",
                   "DATA_RESPONSE_INVALID", "DATA_DECLARED_LENGTH_MISMATCH", "DATA_BYTE_BOUND",
                   "DATA_BYTES_OR_MD5_MISMATCH", "DATA_SHA256_MISMATCH", "VERSION_RIGHTS_IDENTITY", "HOSTED_ISOLATED_FIRST_ATTEMPT_REQUIRED"}
        code = getattr(error, "code", None)
        if type(error) is ValueError and str(error) in allowed:
            code = str(error)
        report = {"schemaVersion": 1, "kind": "broad-compact-formation-study", "state": "preparation-failed",
                  "sourceCommit": os.environ.get("GITHUB_SHA"), "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
                  "targetAccess": False, "failure": {"stage": phase, "code": code if code in allowed else "BOUNDED_PREPARATION_FAILURE"},
                  "observedInterpreter": observed,
                  "publisherObservation": error.observation if isinstance(error, PublisherMismatch) else None}
        REPORT.parent.mkdir(parents=True, exist_ok=True)
        with REPORT.open("x", encoding="utf-8") as out:
            out.write(json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n")
        return 1


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--deb", type=Path, required=True)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--network-isolation", choices=("netns", "unavailable"), required=True)
    parser.add_argument("--metadata-only", action="store_true")
    parser.add_argument("--prepare-source", action="store_true")
    args = parser.parse_args()
    if args.prepare_source:
        return prepare_source(args)
    report = {"schemaVersion": 1, "kind": "broad-compact-formation-study", "state": "running",
        "sourceRepository": os.environ.get("GITHUB_REPOSITORY"), "sourceCommit": os.environ.get("GITHUB_SHA"),
        "sourceRef": os.environ.get("GITHUB_REF"), "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
        "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"), "targetAccess": False,
        "nativeAdmission": False, "scientificAdmission": False, "browserEquivalence": "not-observed",
        "policySHA256": None, "sourceHashes": {}, "cleanup": False,
        "limits": "Scoped source-computed static formation screening only; no independent experimental, phase, stability, device or universal structural claim."}
    temporary, proposal, phase, exit_code = None, None, "policy", 1
    try:
        policy = load_policy()
        report["policySHA256"] = digest(policy)
        report["sourceHashes"] = {**G.BASE.BASE.source_hashes(), **G.source_hashes(), **{
            name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in (
                "model-pipeline/broad-compact-training-policy.json", "model-pipeline/broad-compact-study.py",
                "model-pipeline/broad_compact_grouping.py", "tests/model-training/test_broad_cohort_grouping.py",
                "tests/model-training/test_broad_compact_contracts.py",
                "model-pipeline/gap-pchem-first-fit.py", "model-pipeline/fit-volume-pchem.py",
                "model-pipeline/volume-pchem-policy.json", "formation-pipeline/pchem-first-fit.py",
                "formation-pipeline/pchem-policy-v2.json", "model-pipeline/composition-descriptors.py",
                "model-pipeline/rbf.py", "model-pipeline/ridge.py", "model-pipeline/n-chalcogen-formation-first-fit.py",
                "model-pipeline/n-chalcogen-formation-policy.json", "model-pipeline/n-chalcogen-survey.py",
                "model-pipeline/aflow-xtalfinder-synthetic-trial-policy.json",
                "docs/verification/aflow-normalized-trial-2330849.json",
                DATACITE_RECEIPT,
                ".github/workflows/broad-compact-study.yml")}}
        contract = json.loads((ROOT / "docs/verification/aflow-normalized-trial-2330849.json").read_bytes())
        if (contract["execution"]["aflowSha256"] != G.COMMON.DEB_SHA256
                or contract["execution"]["packageVersion"] != "4.1.0"
                or contract["expectationSummary"]["rowsFailing"] != 1
                or contract["expectationSummary"]["mismatch"]["case"] != "same-formula-lattice-mismatch"):
            raise ValueError("AFLOW_CONTRACT_IDENTITY")
        report["aflowContractEvidence"] = {"run": contract["source"]["workflowRunId"],
            "binarySHA256": contract["execution"]["aflowSha256"], "version": "4.1.0",
            "scope": "Prior synthetic observations; one lattice-mismatch false positive. Not universal validation."}
        phase = "interpreter-profile"
        pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes(), object_pairs_hook=G.AUDIT._unique)
        _, pins = G.BASE.BASE.select_runtime_pins(pins, G.BASE.BASE.observed_python_profile())
        phase = "dependency-contract"
        source, _, _, _, _, _ = G.BASE.BASE.dependencies(G.BASE.load_broad_policy(), pins)
        phase = "hosted-environment"
        G.CONTROLLER.assert_hosted(pins)
        phase = "runtime-isolation"
        _, runtime_error = G.COMMON._runtime_identity(args.network_isolation)
        if (args.metadata_only or args.network_isolation != "netns" or runtime_error is not None
                or os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true"
                or os.environ.get("GITHUB_RUN_ATTEMPT") != "1"):
            raise ValueError("HOSTED_ISOLATED_FIRST_ATTEMPT_REQUIRED")
        phase = "source-identity"
        G.CONTROLLER.source_identity(pins["source"])
        # The survey policy is a different contract from the publisher pins.
        # Bind its version/file/archive fields without treating it as a publisher response.
        survey_source = source["source"]
        if (survey_source["id"] != pins["source"]["id"]
                or survey_source["articleVersion"] != pins["source"]["version"]
                or survey_source["fileId"] != pins["source"]["fileId"]
                or survey_source["archiveSHA256"] != pins["source"]["sha256"]
                or survey_source["records"] != 93902):
            raise ValueError("VERSION_RIGHTS_IDENTITY")
        phase = "retained-source-verification"
        expected_dir = (Path(os.environ["RUNNER_TEMP"]) / "cd-broad-compact").resolve()
        if args.archive.resolve() != expected_dir / "snapshot.zip" or args.deb.resolve() != expected_dir / "aflow.deb":
            raise ValueError("HOSTED_ISOLATED_FIRST_ATTEMPT_REQUIRED")
        with args.archive.open("rb") as source_file:
            archive_hash = hashlib.file_digest(source_file, "sha256").hexdigest()
        if archive_hash != pins["source"]["sha256"]:
            raise ValueError("BROAD_POPULATION_MISMATCH")
        rights_record = json.loads((expected_dir / "source-rights.json").read_bytes(), object_pairs_hook=G.AUDIT._unique)
        publisher = rights_record["publisher"]
        if (rights_record["sourceCommit"] != os.environ["GITHUB_SHA"]
                or rights_record["workflowRunId"] != os.environ["GITHUB_RUN_ID"]
                or rights_record["acquisition"]["sha256"] != archive_hash
                or publisher["doi"] != pins["source"]["doi"] or publisher["fileId"] != pins["source"]["fileId"]
                or publisher["rights"] not in ("CC BY 4.0", pins["source"]["license"])):
            raise ValueError("VERSION_RIGHTS_IDENTITY")
        report["sourceRights"] = rights_record
        report["acquisition"] = {"sha256": archive_hash, "verifiedInsideIsolation": True}
        with tempfile.TemporaryDirectory(prefix="cd-broad-compact-") as directory:
            temporary = Path(directory)
            with zipfile.ZipFile(args.archive) as archive:
                entry = G.CONTROLLER.normalization.inspect_archive(archive, pins["bounds"], pins["source"]["archiveEntry"])
                phase = "baseline-reproduction"
                with archive.open(entry) as first, archive.open(entry) as second:
                    baseline, broad = G.BASE.audit_two_studies(
                        G.CONTROLLER.normalization.iter_records(first, pins["bounds"]),
                        G.CONTROLLER.normalization.iter_records(second, pins["bounds"]),
                        G.BASE.BASE.load_policy(), G.BASE.load_broad_policy(), pins)
                observed_broad = G.BASE.baseline_summary(broad)
                if {key: observed_broad[key] for key in ("records", "compositions", "chemistries", "membershipSHA256")} != G.load_policy()["source"]["broadMembership"]:
                    raise ValueError("BROAD_POPULATION_MISMATCH")
                report["reproducedBroad"] = observed_broad
                phase = "structural-grouping"
                rows, summary, freeze_path, freeze_hash, split, elements = structural_stage(
                    archive, entry, pins, policy, temporary, args.deb, report)
                if summary["fitEligible"]:
                    phase = "conditional-fit"
                    report["targetAccess"] = True
                    proposal = fit_stage(archive, entry, pins, policy, rows, freeze_path, freeze_hash, split, elements, report)
                    report["state"] = "conditional-fit-complete"
                else:
                    report["state"] = "completed-structural-coverage-insufficient"
                    report["fitState"] = "withheld-before-target-access"
        report["cleanup"] = not temporary.exists()
        if not report["cleanup"]:
            raise ValueError("TEMPORARY_CLEANUP_FAILED")
        exit_code = 0
    except Exception as error:
        report["state"] = "failed-closed"
        # Never publish source records, solver output or arbitrary exception text.
        allowed = {"FROZEN_POLICY_INVALID","BROAD_POPULATION_MISMATCH","SAMPLE_BOUND","POSCAR_BOUND",
                   "POSCAR_TOTAL_BOUND","AFLOW_ARTIFACT_PREFLIGHT","AFLOW_EXECUTABLE",
                   "FROZEN_MEMBERSHIP_CHANGED","TARGET_STRUCTURE_JOIN","TARGET_POPULATION_JOIN",
                   "INDEPENDENT_REFERENCE_OR_MODEL_IDENTITY","VERSION_RIGHTS_IDENTITY","HOSTED_ISOLATED_FIRST_ATTEMPT_REQUIRED",
                   "TEMPORARY_CLEANUP_FAILED"}
        report["failure"] = {"stage": phase, "code": str(error) if type(error) is ValueError and str(error) in allowed else "BOUNDED_STAGE_FAILURE"}
        report["cleanup"] = temporary is not None and not temporary.exists()
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    if proposal is not None and exit_code == 0:
        body = json.dumps(proposal, sort_keys=True, separators=(",", ":"), allow_nan=False)
        if len(body.encode()) > 131072:
            raise ValueError("PROPOSAL_BOUND")
        PROPOSAL.write_text(body + "\n", encoding="utf-8")
        report["proposalSHA256"] = hashlib.sha256(body.encode()).hexdigest()
    text = json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n"
    if len(text.encode()) > 1048576:
        raise ValueError("REPORT_BOUND")
    REPORT.write_text(text, encoding="utf-8")
    # Only bounded status and hashes are printed. No source records or coefficients.
    print(json.dumps({"state": report["state"], "reportSHA256": hashlib.sha256(text.encode()).hexdigest(),
                      "freezeSHA256": (report.get("freeze") or {}).get("sha256")}, sort_keys=True))
    return exit_code


if __name__ == "__main__":
    try:
        result = main()
    except Exception:
        # Preparation failures must not expose redirect URLs or provider bodies.
        print("BOUNDED_ENTRY_FAILURE", file=sys.stderr)
        result = 1
    raise SystemExit(result)
