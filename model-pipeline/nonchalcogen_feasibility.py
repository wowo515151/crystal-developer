"""One hosted, label-blind feasibility survey of a frozen JARVIS-v11 domain.

The controller reuses the reviewed standard-library JARVIS acquisition/parser
and chemistry-panel helpers. It counts target-field key presence only; target
values are never passed to the structural preparation or assignment helpers.
"""
from collections import Counter
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
POLICY_PATH = ROOT / "model-pipeline/nonchalcogen-feasibility-policy.json"
REPORT_PATH = ROOT / "nonchalcogen-feasibility-evidence/report.json"
WORKFLOW_REF = "wowo515151/crystal-developer/.github/workflows/nonchalcogen-feasibility.yml@refs/heads/main"
POLICY_SHA256 = "81e2e28d7f0bb7e265864c29ef7b88a849836a418bd2ee322e6305795cbfbaf7"
BROAD_POLICY_SHA256 = "a07ef313bbdf28602d5b8c49cfb975a81b8e98695c5a117cecb15df42f4bc3b5"
BASELINE_ELEMENTS = ["Al", "Si", "Mg", "Ca", "Zn", "Ga", "In", "Sn"]
BROAD_EXCLUDED_ELEMENTS = ["H", "He", "Ne", "Ar", "Kr", "Xe", "N", "O", "S", "Se", "Te"]
ROLES = ("training", "selection", "calibration", "evaluation")
SOURCE_HASH_PATHS = (
    "model-pipeline/nonchalcogen-feasibility-policy.json",
    "model-pipeline/nonchalcogen_feasibility.py",
    "tests/model-training/test_nonchalcogen_feasibility.py",
    ".github/workflows/nonchalcogen-feasibility.yml",
    "model-pipeline/formation-survey-policy.json",
    "model-pipeline/survey-formation.py",
    "model-pipeline/formation-panel-policy.json",
    "model-pipeline/survey-formation-panels.py",
    "model-pipeline/formation-training-policy.json",
    "model-pipeline/split-policy.json",
    "model-pipeline/split-audit.py",
    "packages/contracts/schemas/v1/Element.schema.json",
    "library-pipeline/formation-bridge.py",
    "data-pipeline/pipeline.py",
    "data-pipeline/normalization.py",
    "data-pipeline/reviewed-pins.json",
)


class FeasibilityError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def fail(code):
    raise FeasibilityError(code)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


PANELS = owned("cd_nonchalc_existing_panels", "model-pipeline/survey-formation-panels.py")
SURVEY, AUDIT = PANELS.SURVEY, PANELS.AUDIT
CONTROLLER = owned("cd_nonchalc_exact_source_controller", "data-pipeline/pipeline.py")
BRIDGE = owned("cd_nonchalc_reviewed_python_profile_selector", "library-pipeline/formation-bridge.py")
digest = AUDIT.digest


def validate_policy(policy):
    policy_digest = digest(policy)
    if policy_digest not in (POLICY_SHA256, BROAD_POLICY_SHA256):
        fail("POLICY_SHA256_MISMATCH")
    if policy.get("schema") != 1 or policy.get("state") != "review-ready-not-dispatched":
        fail("POLICY_STATE")
    domain = policy["domain"]
    expected_elements = BASELINE_ELEMENTS
    if policy_digest == BROAD_POLICY_SHA256:
        try:
            schema = json.loads((ROOT / "packages/contracts/schemas/v1/Element.schema.json").read_bytes(),
                                object_pairs_hook=AUDIT._unique)
            first_83 = schema["enum"][:83]
            expected_elements = [symbol for symbol in first_83 if symbol not in set(BROAD_EXCLUDED_ELEMENTS)]
        except (OSError, KeyError, TypeError, ValueError):
            fail("ELEMENT_SCHEMA_CONTRACT_MISMATCH")
        study = policy.get("study", {})
        if (not isinstance(first_83, list) or len(first_83) != 83
                or any(not isinstance(symbol, str) for symbol in first_83)
                or len(set(first_83)) != 83 or study.get("id") != "broad-nonchalcogen-v1"
                or study.get("excludedElements") != BROAD_EXCLUDED_ELEMENTS
                or study.get("elementsSource") != "packages/contracts/schemas/v1/Element.schema.json enum entries 1 through 83 in atomic-number order."
                or policy.get("domain", {}).get("atomicNumberRange") != [1, 83]
                or domain.get("elements") != expected_elements):
            fail("BROAD_ELEMENT_DOMAIN_MISMATCH")
    if (domain["elements"] != expected_elements
            or domain["minimumDistinctElements"] != 2 or domain["maximumDistinctElements"] != 3):
        fail("DOMAIN_POLICY_MISMATCH")
    assignment = policy["assignment"]
    if (assignment["axis"] != "whole chemistry using existing survey-formation-panels Pchem assignment helper"
            or assignment["axisWidths"] != dict(zip(ROLES, (5000, 2000, 1500, 1500)))
            or sum(assignment["axisWidths"].values()) != 10000
            or not re.fullmatch(r"[A-Za-z0-9:_.-]{1,128}", assignment["seed"])):
        fail("ASSIGNMENT_POLICY_MISMATCH")
    expected_minimums = dict(zip(ROLES, (200, 50, 50, 50)))
    if {key: policy["minimumCompositions"][key] for key in ROLES} != expected_minimums:
        fail("MINIMUM_COMPOSITION_POLICY_MISMATCH")
    references = policy["referenceExclusion"]["ids"]
    if (len(references) != 28 or len(set(references)) != 28
            or policy["referenceExclusion"]["count"] != 28
            or any(not re.fullmatch(r"JVASP-[1-9][0-9]{0,9}", item) for item in references)):
        fail("REFERENCE_EXCLUSION_POLICY_MISMATCH")
    reference_digest = hashlib.sha256(json.dumps(sorted(references), ensure_ascii=True,
        separators=(",", ":")).encode("ascii")).hexdigest()
    if policy["referenceExclusion"]["sha256"] != reference_digest:
        fail("REFERENCE_EXCLUSION_DIGEST_MISMATCH")
    if policy["targetAvailability"]["field"] != "formation_energy_peratom":
        fail("TARGET_PRESENCE_FIELD_MISMATCH")


def load_policy():
    raw = POLICY_PATH.read_bytes()
    if len(raw) > 65536:
        fail("POLICY_SIZE_BOUND")
    policy = json.loads(raw.decode("utf-8"), object_pairs_hook=AUDIT._unique)
    validate_policy(policy)
    return policy


def source_hashes():
    return {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
            for path in SOURCE_HASH_PATHS}


def observed_python_profile():
    return {
        "version": platform.python_version(),
        "implementation": sys.implementation.name,
        "cacheTag": sys.implementation.cache_tag,
        "binarySHA256": BRIDGE.sha_file(Path(sys.executable).resolve(strict=True)),
        "imageOS": os.environ.get("ImageOS"),
        "imageVersion": os.environ.get("ImageVersion"),
    }


def select_runtime_pins(base_pins, observed):
    """Select one existing exact profile from the reviewed same-binary image set."""
    base_python = base_pins.get("python")
    identity = base_pins.get("pythonIdentityObservation")
    if (not isinstance(identity, dict) or identity.get("sameBinary") is not True
            or not isinstance(base_python, dict)
            or identity.get("binarySHA256") != base_python.get("binarySHA256")):
        fail("INTERPRETER_IDENTITY_EVIDENCE_MISMATCH")
    try:
        selected_python = BRIDGE.select_reviewed_python(
            base_python, identity.get("acceptedImageVersions"), observed)
    except BRIDGE.BridgeError as error:
        fail(error.code)
    selected_pins = dict(base_pins)
    selected_pins["python"] = selected_python
    return selected_python, selected_pins


def dependencies(policy, pins):
    panel_policy = PANELS.load_policy()
    source, training = PANELS.dependencies(panel_policy)
    SURVEY.validate_pins(source, pins)
    split_policy, elements = AUDIT.load_policy()
    if (source["source"]["archiveSHA256"] != policy["source"]["archiveSHA256"]
            or split_policy["source"]["archiveSHA256"] != policy["source"]["archiveSHA256"]
            or source["source"]["records"] != policy["source"]["records"]
            or source["source"]["functional"] != policy["source"]["functional"]
            or training["minimumCompositions"] != {key: policy["minimumCompositions"][key] for key in ROLES}):
        fail("REVIEWED_HELPER_CONTRACT_MISMATCH")
    refs = set(policy["referenceExclusion"]["ids"])
    if len(refs) != policy["referenceExclusion"]["count"]:
        fail("REFERENCE_EXCLUSION_CONTRACT_MISMATCH")
    assignment_source = dict(source)
    assignment_source["assignment"] = {
        **source["assignment"], "seed": policy["assignment"]["seed"],
        "axisWidths": policy["assignment"]["axisWidths"]}
    return source, training, split_policy, elements, refs, assignment_source


def _minimal_structure(item):
    return {"materialId": item["materialId"], "keys": item["keys"],
            "composition": item["composition"]}


def _role_summary(prepared, membership, presence, policy):
    groups = PANELS.composition_groups(prepared)
    role_by_id = {row["materialId"]: row["role"] for row in membership}
    minimums = policy["minimumCompositions"]
    floor = policy["targetAvailability"]["diagnosticPresenceFloor"]
    result = {}
    for role in ROLES:
        rows = [row for row in prepared if role_by_id[row["materialId"]] == role]
        role_groups = [group for group in groups.values() if role_by_id[group[0]["materialId"]] == role]
        present_records = sum(presence[row["materialId"]] for row in rows)
        missing_groups = sum(not all(presence[row["materialId"]] for row in group) for group in role_groups)
        count_compositions = len(role_groups)
        result[role] = {
            "records": len(rows), "compositions": count_compositions,
            "chemistries": len({row["keys"]["chemistry"] for row in rows}),
            "minimumCompositionsRequired": minimums[role],
            "unsupportedMinimumCompositionCount": max(0, minimums[role] - count_compositions),
            "meetsMinimumCompositionDiagnostic": count_compositions >= minimums[role],
            "targetFieldKeyPresentRecords": present_records,
            "targetFieldKeyAbsentRecords": len(rows) - present_records,
            "targetFieldKeyPresentCompositions": count_compositions - missing_groups,
            "targetFieldKeyMissingAtLeastOneVariantCompositions": missing_groups,
            "targetKeyPresenceFloorMetDiagnostic": (present_records * floor["denominator"] >=
                len(rows) * floor["numerator"]) if rows else None,
        }
    return result


def survey_records(records, policy, pins, *, expected_records=None):
    """Build private membership from structures and report counts only.

    The selected target's value is never fetched. Its key is tested with
    ``field in record`` and the structural helper receives a new object holding
    only JID, space group, and atoms.
    """
    validate_policy(policy)
    source, training, split_policy, elements, references, assignment_source = dependencies(policy, pins)
    prepared, presence, seen, reference_seen = [], {}, set(), set()
    candidate_compositions, candidate_chemistries = set(), set()
    rejects = Counter()
    source_count = nonfunctional = outside = candidate_records = candidate_refs = 0
    target_field = policy["targetAvailability"]["field"]
    allowed = set(policy["domain"]["elements"])
    min_elements = policy["domain"]["minimumDistinctElements"]
    max_elements = policy["domain"]["maximumDistinctElements"]
    for record in records:
        source_count += 1
        if source_count > policy["bounds"]["maximumRecords"]:
            fail("SOURCE_RECORD_BOUND")
        if type(record) is not dict:
            fail("SOURCE_RECORD_SHAPE")
        jid = record.get("jid")
        if type(jid) is not str or not re.fullmatch(r"JVASP-[1-9][0-9]{0,9}", jid):
            fail("MATERIAL_ID_INVALID")
        if jid in seen:
            fail("DUPLICATE_MATERIAL_ID")
        seen.add(jid)
        if jid in references:
            reference_seen.add(jid)
        if record.get("func") != source["source"]["functional"]:
            nonfunctional += 1
            continue
        try:
            # Never pass target-bearing record fields into the preparation helper.
            structural = {key: record.get(key) for key in ("jid", "spg_number", "atoms")}
            item = AUDIT.prepare_record(structural, split_policy, elements)
        except AUDIT.AuditError as error:
            rejects[error.code] += 1
            continue
        chemistry = set(name for name, _ in item["composition"])
        if (not min_elements <= len(chemistry) <= max_elements or not chemistry <= allowed):
            outside += 1
            continue
        candidate_records += 1
        candidate_compositions.add(item["keys"]["composition"])
        candidate_chemistries.add(item["keys"]["chemistry"])
        if jid in references:
            candidate_refs += 1
            continue
        prepared.append(_minimal_structure(item))
        # A bool key-presence bit only; do not read the value.
        presence[jid] = target_field in record
    expected = policy["source"]["records"] if expected_records is None else expected_records
    if source_count != expected:
        fail("PINNED_SOURCE_RECORD_COUNT_MISMATCH")
    if source_count != nonfunctional + sum(rejects.values()) + outside + candidate_records:
        fail("SOURCE_POPULATION_ACCOUNTING")
    if len(prepared) > policy["bounds"]["maximumRecords"]:
        fail("DOMAIN_RECORD_BOUND")
    groups = PANELS.composition_groups(prepared)
    if len(groups) > policy["bounds"]["maximumCompositions"]:
        fail("DOMAIN_COMPOSITION_BOUND")
    membership = PANELS.assign_membership(prepared, "Pchem", assignment_source)
    overlaps = PANELS.check_membership(prepared, membership, "Pchem", assignment_source)
    partitions = _role_summary(prepared, membership, presence, policy)
    minimums_met = all(partitions[role]["meetsMinimumCompositionDiagnostic"] for role in ROLES)
    membership_digest = PANELS.digest(membership)
    domain_chemistries = len({row["keys"]["chemistry"] for row in prepared})
    present_records = sum(presence.values())
    present_compositions = sum(all(presence[row["materialId"]] for row in group)
                               for group in groups.values())
    return {
        "state": "label-blind-feasibility-observed",
        "sourceRecords": source_count,
        "nonTargetFunctionalRecords": nonfunctional,
        "structurallyRejectedRecords": sum(rejects.values()),
        "structuralRejectionCodes": dict(sorted(rejects.items())),
        "outsideDomainRecords": outside,
        "candidateRecordsBeforeReferenceExclusion": candidate_records,
        "candidateCompositionsBeforeReferenceExclusion": len(candidate_compositions),
        "candidateChemistriesBeforeReferenceExclusion": len(candidate_chemistries),
        "knownPublicReferenceIDsInSnapshot": len(reference_seen),
        "knownPublicReferenceCandidatesExcluded": candidate_refs,
        "domainRecordsAfterReferenceExclusion": len(prepared),
        "domainCompositionsAfterReferenceExclusion": len(groups),
        "domainChemistriesAfterReferenceExclusion": domain_chemistries,
        "compositionAliasRecords": len(prepared) - len(groups),
        "membershipSHA256": membership_digest,
        "chemistryRoleCounts": partitions,
        "implementedProxyOverlapCounts": overlaps,
        "targetAvailabilityCounts": {
            "field": target_field,
            "semantics": "key presence only; not a finite or scientifically usable label count",
            "presentRecords": present_records,
            "absentRecords": len(prepared) - present_records,
            "allVariantsPresentCompositions": present_compositions,
            "compositionsWithMissingVariantKey": len(groups) - present_compositions,
            "diagnosticPresenceFloor": policy["targetAvailability"]["diagnosticPresenceFloor"],
            "meetsDiagnosticPresenceFloor": (present_records * policy["targetAvailability"]["diagnosticPresenceFloor"]["denominator"] >=
                len(prepared) * policy["targetAvailability"]["diagnosticPresenceFloor"]["numerator"]) if prepared else None,
        },
        "unsupportedMinimumCompositionCount": sum(partitions[role]["unsupportedMinimumCompositionCount"] for role in ROLES),
        "allRoleMinimumCompositionDiagnosticsMet": minimums_met,
        "actualPrototypeAudit": {"state": "unresolved-not-run", "overlaps": None},
        "arbitraryStructuralEquivalence": {"state": "unresolved-not-run", "overlaps": None},
        "rawMaterialIDsRetained": False,
        "targetValuesUsedForMembershipOrReported": False,
        "trainingPerformed": False,
        "scientificAdmission": False,
        "freshUnseenPopulationClaim": False,
    }


def base_report(policy):
    return {
        "schema": 1,
        "task": "nonchalcogen-label-blind-feasibility-survey",
        "state": "running",
        "sourceRepository": os.environ.get("GITHUB_REPOSITORY"),
        "sourceCommit": os.environ.get("GITHUB_SHA"),
        "sourceRef": os.environ.get("GITHUB_REF"),
        "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
        "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
        "source": {"id": policy["source"]["id"], "doi": policy["source"]["doi"],
                   "fileId": policy["source"]["fileId"], "archiveSHA256": policy["source"]["archiveSHA256"],
                   "recordsExpected": policy["source"]["records"], "license": policy["source"]["license"]},
        "domain": {"elements": policy["domain"]["elements"],
                   "minimumDistinctElements": policy["domain"]["minimumDistinctElements"],
                   "maximumDistinctElements": policy["domain"]["maximumDistinctElements"]},
        "publicReferenceExclusion": {"countPinned": policy["referenceExclusion"]["count"],
                                      "idsSHA256": policy["referenceExclusion"]["sha256"],
                                      "snapshotHits": None, "domainCandidateHits": None},
        "assignment": {"axis": "whole chemistry", "algorithm": policy["assignment"]["algorithm"],
                       "seed": policy["assignment"]["seed"], "axisWidths": policy["assignment"]["axisWidths"]},
        "minimumCompositionConstraints": {role: policy["minimumCompositions"][role] for role in ROLES},
        "targetAvailabilityRule": {"field": policy["targetAvailability"]["field"],
                                   "meaning": policy["targetAvailability"]["semantics"],
                                   "diagnosticPresenceFloor": policy["targetAvailability"]["diagnosticPresenceFloor"]},
        "priorExposureDisclosure": policy["priorExposureDisclosure"],
        "limitations": {"targetValuesUsedForMembershipOrReported": False, "trainingPerformed": False,
                        "scientificAdmission": False, "actualPrototypeAudit": "unresolved-not-run",
                        "arbitraryStructuralEquivalence": "unresolved-not-run"},
        "hostedRuntime": None,
        "publisherMetadata": None,
        "acquisition": None,
        "survey": None,
        "cleanup": {"temporaryDirectoryCreated": False, "temporaryDirectoryRemoved": None,
                    "archivePayloadRemoved": None},
        "sourceHashes": source_hashes(),
        "failure": None,
    }


def write_report(report, policy):
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(report, sort_keys=True, indent=2, allow_nan=False) + "\n"
    if len(text.encode("utf-8")) > policy["bounds"]["reportBytes"]:
        report["state"] = "failed-closed"
        report["survey"] = None
        report["failure"] = {"stage": "report-bound", "code": "REPORT_SIZE_BOUND"}
        text = json.dumps(report, sort_keys=True, indent=2, allow_nan=False) + "\n"
    if re.search(r"JVASP-[1-9][0-9]{0,9}", text):
        report["state"] = "failed-closed"
        report["survey"] = None
        report["failure"] = {"stage": "report-privacy", "code": "MATERIAL_ID_REPORT_LEAK"}
        text = json.dumps(report, sort_keys=True, indent=2, allow_nan=False) + "\n"
    temporary = REPORT_PATH.with_suffix(".tmp")
    temporary.write_text(text, encoding="utf-8")
    temporary.replace(REPORT_PATH)


def main():
    policy = load_policy()
    report = base_report(policy)
    if sys.argv[1:] == ["--initialize-report"]:
        report["state"] = "not-run"
        report["failure"] = {"stage": "workflow-preflight", "code": "SURVEY_NOT_RUN"}
        write_report(report, policy)
        return 0
    if sys.argv[1:]:
        report["state"] = "failed-closed"
        report["failure"] = {"stage": "arguments", "code": "NO_COMMAND_LINE_OVERRIDES"}
        write_report(report, policy)
        return 2
    stage = "policy-and-helper-contracts"
    temporary = None
    temporary_path = None
    archive_path = None
    try:
        base_pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes(), object_pairs_hook=AUDIT._unique)
        observed = observed_python_profile()
        selected_python, pins = select_runtime_pins(base_pins, observed)
        source, _, _, _, _, _ = dependencies(policy, pins)
        if pins["source"].get("sha256") != policy["source"]["archiveSHA256"]:
            fail("REVIEWED_SOURCE_OR_PROFILE_MISMATCH")
        stage = "hosted-runtime"
        CONTROLLER.assert_hosted(pins)
        if os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true" or os.environ.get("GITHUB_RUN_ATTEMPT") != "1":
            fail("ONE_AUTHORIZED_FIRST_ATTEMPT_REQUIRED")
        CONTROLLER.source_identity(pins["source"])
        report["hostedRuntime"] = {"baseProfile": base_pins["python"],
                                    "selectedProfile": selected_python,
                                    "observedProfile": observed,
                                    "selectionEvidence": {"sameBinary": base_pins["pythonIdentityObservation"]["sameBinary"],
                                                          "acceptedImageVersions": base_pins["pythonIdentityObservation"]["acceptedImageVersions"]}}
        stage = "publisher-metadata"
        report["publisherMetadata"] = CONTROLLER.verify_metadata(pins["source"], pins["bounds"])
        temporary = tempfile.TemporaryDirectory(prefix="cd-nonchalc-feasibility-")
        temporary_path = Path(temporary.name)
        report["cleanup"]["temporaryDirectoryCreated"] = True
        archive_path = temporary_path / "source.zip"
        stage = "exact-source-acquisition"
        report["acquisition"] = CONTROLLER.acquire(pins["source"], archive_path)
        with zipfile.ZipFile(archive_path, "r") as archive:
            entry = CONTROLLER.normalization.inspect_archive(archive, pins["bounds"], pins["source"]["archiveEntry"])
            with archive.open(entry, "r") as body:
                stage = "label-blind-membership-and-availability"
                report["survey"] = survey_records(CONTROLLER.normalization.iter_records(body, pins["bounds"]),
                                                   policy, pins)
        report["publicReferenceExclusion"]["snapshotHits"] = report["survey"]["knownPublicReferenceIDsInSnapshot"]
        report["publicReferenceExclusion"]["domainCandidateHits"] = report["survey"]["knownPublicReferenceCandidatesExcluded"]
        report["state"] = "succeeded-feasibility-only"
    except Exception as error:
        report["state"] = "failed-closed"
        report["survey"] = None
        if isinstance(error, (FeasibilityError, AUDIT.AuditError, PANELS.PanelError, SURVEY.SurveyError, BRIDGE.BridgeError)):
            failure_code = error.code
        else:
            failure_code = CONTROLLER.safe_failure(error, stage)["code"]
        report["failure"] = {"stage": stage, "code": failure_code}
    finally:
        if temporary is not None:
            temporary.cleanup()
            report["cleanup"]["temporaryDirectoryRemoved"] = not temporary_path.exists()
        if archive_path is not None:
            report["cleanup"]["archivePayloadRemoved"] = not archive_path.exists()
    write_report(report, policy)
    return 0 if report["state"] == "succeeded-feasibility-only" else 2


if __name__ == "__main__":
    raise SystemExit(main())
