"""Hosted metadata-only audit of split IDs in one pinned ALIGNN archive.

This script reuses the reviewed first-party acquisition, redirect, ZIP member,
and hosted-runtime guards. It reads only ids_train_val_test.json and never
extracts files, imports archive content, or loads checkpoint tensors.
"""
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
POLICY_PATH = ROOT / "model-pipeline/alignn-split-overlap-policy.json"
REPORT_PATH = ROOT / "alignn-split-overlap-evidence/report.json"
INSPECTOR_PATH = ROOT / "model-pipeline/alignn-formation-inspection.py"
WORKFLOW_REF = "wowo515151/crystal-developer/.github/workflows/alignn-split-overlap.yml@refs/heads/main"
MAX_REPORT_BYTES = 30000
MAX_ID_MEMBER_BYTES = 1_048_576
MAX_IDS_PER_SPLIT = 100_000
ID_PATTERN = re.compile(r"JVASP-[1-9][0-9]{0,9}\Z")
EXPECTED_KEYS = ("id_train", "id_val", "id_test")


def _load_inspector():
    spec = importlib.util.spec_from_file_location("alignn_inspector", INSPECTOR_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


INSPECTOR = _load_inspector()


def fail(code):
    INSPECTOR.fail(code)


def _reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail("SPLIT_JSON_DUPLICATE_KEY")
        result[key] = value
    return result


def _reject_constant(_value):
    fail("SPLIT_JSON_NONFINITE_NUMBER")


def _sha_ids(values):
    canonical = json.dumps(values, ensure_ascii=True, separators=(",", ":")).encode("ascii")
    return hashlib.sha256(canonical).hexdigest()


def summarize_splits(raw, expected_keys=EXPECTED_KEYS):
    try:
        decoded = json.loads(raw.decode("utf-8"), object_pairs_hook=_reject_duplicate_keys,
                             parse_constant=_reject_constant)
    except json.JSONDecodeError:
        fail("SPLIT_JSON_INVALID")
    if not isinstance(decoded, dict) or tuple(sorted(decoded)) != tuple(sorted(expected_keys)):
        fail("SPLIT_KEYS_UNRECOGNIZED")
    observed_keys = list(decoded)
    split_values = {}
    summary = {}
    for key in expected_keys:
        values = decoded[key]
        if not isinstance(values, list) or len(values) > MAX_IDS_PER_SPLIT:
            fail("SPLIT_ARRAY_INVALID")
        if any(not isinstance(value, str) or not ID_PATTERN.fullmatch(value) for value in values):
            fail("SPLIT_ID_INVALID")
        unique = set(values)
        split_values[key] = unique
        summary[key] = {"count": len(values), "uniqueCount": len(unique),
                        "duplicateCount": len(values) - len(unique),
                        "orderedSHA256": _sha_ids(values),
                        "sortedSetSHA256": _sha_ids(sorted(unique))}
    intersections = {}
    for left_index, left in enumerate(expected_keys):
        for right in expected_keys[left_index + 1:]:
            intersections[f"{left}∩{right}"] = len(split_values[left] & split_values[right])
    union = set().union(*(split_values[key] for key in expected_keys))
    return {"observedKeys": observed_keys, "splits": summary,
            "pairwiseIntersectionCounts": intersections, "unionCount": len(union),
            "rawIdsRetained": False}


def _read_split_member(archive_path, policy):
    with zipfile.ZipFile(archive_path, "r") as archive:
        infos = archive.infolist()
        if not infos or len(infos) > INSPECTOR.MAX_MEMBERS:
            fail("ARCHIVE_MEMBER_COUNT_LIMIT")
        names = set()
        total = 0
        target = None
        for info in infos:
            name = INSPECTOR.safe_name(info)
            if name in names:
                fail("ARCHIVE_DUPLICATE_MEMBER")
            names.add(name)
            if info.file_size < 0 or info.compress_size < 0:
                fail("ARCHIVE_MEMBER_SIZE_INVALID")
            total += info.file_size
            if total > INSPECTOR.MAX_UNCOMPRESSED_BYTES:
                fail("ARCHIVE_EXPANSION_LIMIT")
            if name == policy["modelArchive"]["idMember"]:
                target = info
        if target is None or target.is_dir():
            fail("SPLIT_MEMBER_MISSING")
        if target.file_size > MAX_ID_MEMBER_BYTES:
            fail("SPLIT_MEMBER_SIZE_LIMIT")
        with archive.open(target, "r") as member:
            raw = member.read(MAX_ID_MEMBER_BYTES + 1)
            if len(raw) > MAX_ID_MEMBER_BYTES or member.read(1):
                fail("SPLIT_MEMBER_INFLATE_LIMIT")
        if len(raw) != policy["modelArchive"]["idMemberBytes"]:
            fail("SPLIT_MEMBER_LENGTH_MISMATCH")
        return raw, {"member": policy["modelArchive"]["idMember"], "bytes": len(raw),
                     "sha256": hashlib.sha256(raw).hexdigest(), "archiveMembersRead": 1,
                     "archiveMembersExtracted": False, "checkpointTensorsRead": False}


def _base_report(policy):
    return {"schema": 1, "task": "ALIGNN split ID overlap metadata audit",
            "state": "running", "sourceRepository": os.environ.get("GITHUB_REPOSITORY"),
            "sourceCommit": os.environ.get("GITHUB_SHA"), "sourceRef": os.environ.get("GITHUB_REF"),
            "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
            "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
            "sourceHashes": INSPECTOR.source_hashes(),
            "archivePin": {"modelId": policy["modelArchive"]["modelId"],
                           "fileId": policy["modelArchive"]["fileId"],
                           "bytes": policy["modelArchive"]["bytes"],
                           "md5": policy["modelArchive"]["md5"],
                           "sha256Expected": policy["modelArchive"]["sha256"],
                           "sha256EvidenceRunId": policy["modelArchive"]["sha256EvidenceRunId"],
                           "rights": policy["modelArchive"]["rights"]},
            "hostedRuntime": None, "archive": None, "splitAudit": None,
            "cleanup": {"temporaryDirectoryCreated": False, "temporaryDirectoryRemoved": None,
                        "archivePayloadCreated": False, "archivePayloadRemoved": None},
            "failure": None,
            "limitations": ["Archive metadata and split IDs only; no tensor, source-code, model, or label inspection.",
                            "ID disjointness does not establish structure, composition, or scientific independence.",
                            "No frozen-cohort comparison, model qualification, or scientific admission."]}


def write_report(report):
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(report, sort_keys=True, indent=2) + "\n"
    if len(encoded.encode("utf-8")) > MAX_REPORT_BYTES:
        report["state"] = "failed-closed"
        report["archive"] = None
        report["splitAudit"] = None
        report["failure"] = {"stage": "report-bound", "code": "REPORT_SIZE_LIMIT"}
        encoded = json.dumps(report, sort_keys=True, indent=2) + "\n"
    temporary = REPORT_PATH.with_suffix(".tmp")
    temporary.write_text(encoded, encoding="utf-8")
    temporary.replace(REPORT_PATH)


def main():
    policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
    report = _base_report(policy)
    if sys.argv[1:] == ["--initialize-report"]:
        report["state"] = "not-run"
        report["failure"] = {"stage": "workflow-preflight", "code": "SPLIT_AUDIT_NOT_RUN"}
        write_report(report)
        return 0
    if sys.argv[1:]:
        report["state"] = "failed-closed"
        report["failure"] = {"stage": "arguments", "code": "ARGUMENTS_REJECTED"}
        write_report(report)
        return 2
    stage = "policy-validation"
    try:
        model = policy["modelArchive"]
        if (model["modelId"] != "jv_formation_energy_peratom_alignn" or
                model["fileId"] != 31458679 or model["filename"] != "jv_formation_energy_peratom_alignn.zip" or
                model["downloadURL"] != "https://ndownloader.figshare.com/files/31458679" or
                model["bytes"] != INSPECTOR.MAX_ARCHIVE_BYTES or
                model["md5"] != "3de8105dfd5bfb8f9b70b00158a00b35" or
                model["sha256"] != "d80f5e067c0b0b0f569b8158ecfeeeb68472bebe2ceb27ff787dcfcc68948e20"):
            fail("POLICY_ARTIFACT_IDENTITY_MISMATCH")
        stage = "hosted-environment"
        INSPECTOR.verify_hosted(policy, report, WORKFLOW_REF)
        temporary_context = tempfile.TemporaryDirectory(prefix="cd057-alignn-splits-")
        temporary_path = Path(temporary_context.name)
        report["cleanup"]["temporaryDirectoryCreated"] = True
        archive_path = temporary_path / "model.zip"
        try:
            with temporary_context as private_dir:
                archive_path = Path(private_dir) / "model.zip"
                os.chmod(private_dir, 0o700)
                try:
                    stage = "download-and-checksum"
                    hashes = INSPECTOR.download_verified(model, archive_path)
                    hashes["sha256"] = INSPECTOR.sha256_file(archive_path)
                    if hashes["sha256"] != model["sha256"]:
                        fail("ARCHIVE_SHA256_MISMATCH")
                    stage = "split-member-metadata"
                    raw, member_meta = _read_split_member(archive_path, policy)
                    report["archive"] = {**hashes, "splitMember": member_meta}
                    stage = "split-json-audit"
                    report["splitAudit"] = summarize_splits(raw, model["keys"])
                    report["state"] = "audited-unqualified"
                finally:
                    payload_created = archive_path.exists()
                    report["cleanup"]["archivePayloadCreated"] = payload_created
                    if payload_created:
                        archive_path.unlink()
                    report["cleanup"]["archivePayloadRemoved"] = (not archive_path.exists()) if payload_created else None
        finally:
            report["cleanup"]["temporaryDirectoryRemoved"] = not temporary_path.exists()
        report["failure"] = None
    except Exception as error:
        report["state"] = "failed-closed"
        report["archive"] = None
        report["splitAudit"] = None
        report["failure"] = {"stage": stage, "code": INSPECTOR._error_code(error)}
    finally:
        write_report(report)
    return 0 if report["state"] == "audited-unqualified" else 2


if __name__ == "__main__":
    raise SystemExit(main())
