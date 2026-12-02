"""One hosted, label-blind feasibility survey of the frozen broad element domain."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
POLICY_PATH = ROOT / "model-pipeline/broad-nonchalcogen-feasibility-policy.json"
REPORT_PATH = ROOT / "broad-nonchalcogen-feasibility-evidence/report.json"
SOURCE_HASH_PATHS = (
    "model-pipeline/broad-nonchalcogen-feasibility-policy.json",
    "model-pipeline/broad_nonchalcogen_feasibility.py",
    "tests/model-training/test_broad_nonchalcogen_feasibility.py",
    ".github/workflows/broad-nonchalcogen-feasibility.yml",
)


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


BASE = owned("cd_broad_existing_nonchalc_feasibility", "model-pipeline/nonchalcogen_feasibility.py")
AUDIT = BASE.AUDIT
PANELS = BASE.PANELS
CONTROLLER = BASE.CONTROLLER


class BroadFeasibilityError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def fail(code):
    raise BroadFeasibilityError(code)


def load_broad_policy():
    raw = POLICY_PATH.read_bytes()
    if len(raw) > 65536:
        fail("POLICY_SIZE_BOUND")
    policy = json.loads(raw.decode("utf-8"), object_pairs_hook=AUDIT._unique)
    BASE.validate_policy(policy)
    return policy


def source_hashes():
    paths = tuple(dict.fromkeys(BASE.SOURCE_HASH_PATHS + SOURCE_HASH_PATHS))
    return {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in paths}


def baseline_summary(result):
    return {
        "records": result["domainRecordsAfterReferenceExclusion"],
        "compositions": result["domainCompositionsAfterReferenceExclusion"],
        "chemistries": result["domainChemistriesAfterReferenceExclusion"],
        "membershipSHA256": result["membershipSHA256"],
        "roleCounts": {
            role: {key: result["chemistryRoleCounts"][role][key]
                   for key in ("records", "chemistries", "compositions")}
            for role in BASE.ROLES
        },
    }


def verify_original_baseline(result, expected):
    observed = baseline_summary(result)
    exact = {
        "records": expected["records"],
        "compositions": expected["compositions"],
        "chemistries": expected["chemistries"],
        "membershipSHA256": expected["membershipSHA256"],
        "roleCounts": expected["roleCounts"],
    }
    if observed != exact:
        fail("ORIGINAL_EIGHT_ELEMENT_REPRODUCTION_MISMATCH")
    return observed


def audit_two_studies(original_records, broad_records, original_policy, broad_policy, pins,
                      on_baseline_verified=None):
    """Require exact baseline reproduction before broad-domain counts are computed."""
    baseline = BASE.survey_records(original_records, original_policy, pins)
    expected = broad_policy["study"]["reproduceOriginalEightElementStudyBeforeBroadCounts"]
    verified_baseline = verify_original_baseline(baseline, expected)
    if on_baseline_verified is not None:
        on_baseline_verified(verified_baseline)
    broad = BASE.survey_records(broad_records, broad_policy, pins)
    return verified_baseline, broad


def base_report(policy):
    report = BASE.base_report(policy)
    report["task"] = "broad-nonchalcogen-label-blind-feasibility-survey"
    report["sourceHashes"] = source_hashes()
    report["study"] = policy["study"]
    report["originalEightElementReproduction"] = None
    report["survey"] = None
    return report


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
    policy = load_broad_policy()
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
        original_policy = BASE.load_policy()
        base_pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes(), object_pairs_hook=AUDIT._unique)
        observed = BASE.observed_python_profile()
        selected_python, pins = BASE.select_runtime_pins(base_pins, observed)
        source, _, _, _, _, _ = BASE.dependencies(policy, pins)
        BASE.dependencies(original_policy, pins)
        if pins["source"].get("sha256") != policy["source"]["archiveSHA256"]:
            fail("REVIEWED_SOURCE_OR_PROFILE_MISMATCH")
        stage = "hosted-runtime"
        CONTROLLER.assert_hosted(pins)
        if os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true" or os.environ.get("GITHUB_RUN_ATTEMPT") != "1":
            fail("ONE_AUTHORIZED_FIRST_ATTEMPT_REQUIRED")
        CONTROLLER.source_identity(pins["source"])
        report["hostedRuntime"] = {
            "baseProfile": base_pins["python"], "selectedProfile": selected_python,
            "observedProfile": observed,
            "selectionEvidence": {
                "sameBinary": base_pins["pythonIdentityObservation"]["sameBinary"],
                "acceptedImageVersions": base_pins["pythonIdentityObservation"]["acceptedImageVersions"],
            },
        }
        stage = "publisher-metadata"
        report["publisherMetadata"] = CONTROLLER.verify_metadata(pins["source"], pins["bounds"])
        temporary = tempfile.TemporaryDirectory(prefix="cd-broad-nonchalc-feasibility-")
        temporary_path = Path(temporary.name)
        report["cleanup"]["temporaryDirectoryCreated"] = True
        archive_path = temporary_path / "source.zip"
        stage = "exact-source-acquisition"
        report["acquisition"] = CONTROLLER.acquire(pins["source"], archive_path)
        with zipfile.ZipFile(archive_path, "r") as archive:
            entry = CONTROLLER.normalization.inspect_archive(archive, pins["bounds"], pins["source"]["archiveEntry"])
            stage = "original-study-reproduction"
            with archive.open(entry, "r") as original_body, archive.open(entry, "r") as broad_body:
                original_records = CONTROLLER.normalization.iter_records(original_body, pins["bounds"])
                broad_records = CONTROLLER.normalization.iter_records(broad_body, pins["bounds"])
                report["originalEightElementReproduction"], report["survey"] = audit_two_studies(
                    original_records, broad_records, original_policy, policy, pins,
                    on_baseline_verified=lambda result: report.__setitem__("originalEightElementReproduction", result))
        report["publicReferenceExclusion"]["snapshotHits"] = report["survey"]["knownPublicReferenceIDsInSnapshot"]
        report["publicReferenceExclusion"]["domainCandidateHits"] = report["survey"]["knownPublicReferenceCandidatesExcluded"]
        report["state"] = "succeeded-feasibility-only"
    except Exception as error:
        report["state"] = "failed-closed"
        report["survey"] = None
        if isinstance(error, (BroadFeasibilityError, BASE.FeasibilityError, BASE.AUDIT.AuditError,
                              BASE.PANELS.PanelError, BASE.SURVEY.SurveyError,
                              BASE.BRIDGE.BridgeError)):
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
