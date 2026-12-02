"""Hosted, inert metadata inspection of one official ALIGNN checkpoint archive.

Never imports checkpoint code, deserializes tensors, extracts archive members,
installs packages, or retains archive/model payloads in the evidence report.
"""
import datetime
import hashlib
import json
import math
import os
from pathlib import Path
import platform
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile


ROOT = Path(__file__).resolve().parents[1]
POLICY_PATH = ROOT / "model-pipeline/alignn-formation-inspection-policy.json"
REPORT_PATH = ROOT / "alignn-formation-inspection-evidence/report.json"
SOURCE_HASH_PATHS = (
    "model-pipeline/alignn-formation-inspection.py",
    "model-pipeline/alignn-formation-inspection-policy.json",
    "tests/model-training/test_alignn_formation_inspection.py",
    ".github/workflows/alignn-formation-inspection.yml",
    "model-pipeline/alignn-split-overlap.py",
    "model-pipeline/alignn-split-overlap-policy.json",
    "tests/model-training/test_alignn_split_overlap.py",
    ".github/workflows/alignn-split-overlap.yml",
    ".gitignore",
)
MAX_ARCHIVE_BYTES = 47_501_164
MAX_MEMBERS = 64
MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024
MAX_CONFIG_BYTES = 256 * 1024
MAX_REDIRECTS = 3
INSPECTION_WORKFLOW_REF = "wowo515151/crystal-developer/.github/workflows/alignn-formation-inspection.yml@refs/heads/main"
FOLLOWUP_WORKFLOW_REF = "wowo515151/crystal-developer/.github/workflows/alignn-split-overlap.yml@refs/heads/main"
ALLOWED_WORKFLOW_REFS = {INSPECTION_WORKFLOW_REF, FOLLOWUP_WORKFLOW_REF}
CONFIG_NAMES = {"config.json", "model_config.json"}
SAFE_KEYS = {
    "model", "model_name", "model_type", "name", "target", "target_name", "target_units",
    "dataset", "dataset_name", "dataset_url", "version", "atom_features",
    "neighbor_strategy", "id_tag", "cutoff", "max_neighbors", "hidden_dim", "embedding_dim",
    "alignn_layers", "gcn_layers", "atom_input_features", "edge_input_features",
    "triplet_input_features", "embedding_features", "hidden_features", "output_features",
    "grad_multiplier", "force_mult_natoms", "calculate_gradient", "atomwise_output_features",
    "graphwise_weight", "gradwise_weight", "stresswise_weight", "atomwise_weight",
    "link", "zero_inflated", "use_cutoff_function", "energy_mult_natoms", "classification",
    "stress_multiplier", "random_seed", "target_multiplication_factor", "train_ratio", "val_ratio",
    "criterion", "optimizer", "scheduler", "classification_threshold",
    "hidden_dim", "embedding_dim", "output_dim", "epochs", "batch_size",
    "learning_rate", "weight_decay", "seed", "n_train", "n_val", "n_test",
    "train_ids", "val_ids", "test_ids", "train_id", "validation_id", "test_id",
    "train", "validation", "test", "training", "model_config", "target_config",
}
ID_KEYS = {"train_ids", "val_ids", "test_ids", "train_id", "validation_id", "test_id"}
NESTED_KEYS = {"model", "train", "validation", "test", "training", "model_config", "target_config"}


class InspectionError(ValueError):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def fail(code):
    raise InspectionError(code)


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def sha256_file(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def source_hashes():
    result = {}
    for relative in SOURCE_HASH_PATHS:
        path = ROOT / relative
        result[relative] = sha256_file(path)
    return result


def verify_host_profile(expected, observed):
    if observed != expected:
        fail("INTERPRETER_PIN_MISMATCH")


def check_hosted_context(env, expected_workflow_ref):
    if expected_workflow_ref not in ALLOWED_WORKFLOW_REFS:
        fail("WORKFLOW_REF_NOT_REVIEWED")
    expected_env = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main",
        "GITHUB_WORKFLOW_REF": expected_workflow_ref,
        "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1",
    }
    if any(env.get(key) != value for key, value in expected_env.items()):
        fail("HOSTED_ENVIRONMENT_GUARD")
    if not re.fullmatch(r"[0-9a-f]{40}", env.get("GITHUB_SHA", "")):
        fail("SOURCE_COMMIT_INVALID")


def verify_hosted(policy, report, expected_workflow_ref=INSPECTION_WORKFLOW_REF):
    observed = {
        "version": platform.python_version(), "implementation": sys.implementation.name,
        "cacheTag": sys.implementation.cache_tag,
        "binarySHA256": sha256_file(Path(sys.executable).resolve(strict=True)),
        "imageOS": os.environ.get("ImageOS"), "imageVersion": os.environ.get("ImageVersion"),
    }
    report["hostedRuntime"] = {
        "expectedProfile": policy["hostProfile"], "observedProfile": observed,
        "workflowRef": os.environ.get("GITHUB_WORKFLOW_REF"),
        "runAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
        "authorizationFlagObserved": os.environ.get("HOSTED_EXECUTION_AUTHORIZED") == "true",
    }
    check_hosted_context(os.environ, expected_workflow_ref)
    if platform.system() != "Linux" or platform.machine() != "x86_64":
        fail("HOST_PLATFORM_MISMATCH")
    if not sys.flags.isolated or not sys.flags.dont_write_bytecode:
        fail("INTERPRETER_MODE_INVALID")
    verify_host_profile(policy["hostProfile"], observed)
    return observed


def redirect_allowed(url):
    parts = urllib.parse.urlsplit(url)
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or parts.username or parts.password or parts.port not in (None, 443):
        return False
    if host == "ndownloader.figshare.com":
        return parts.path == "/files/31458679"
    # Figshare currently serves public files from its tenant R2 storage. Limit
    # redirects to that HTTPS storage namespace and the expected archive path.
    return (host.endswith(".r2.cloudflarestorage.com") and
            parts.path.startswith("/figshare-com-storage/") and
            parts.path.endswith("/jv_formation_energy_peratom_alignn.zip") and
            ".." not in parts.path.split("/"))


class CheckedRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self):
        super().__init__()
        self.seen = 0

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self.seen += 1
        if self.seen > MAX_REDIRECTS or not redirect_allowed(newurl):
            fail("DOWNLOAD_REDIRECT_REJECTED")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download_verified(policy, destination):
    if not redirect_allowed(policy["downloadURL"]):
        fail("DOWNLOAD_URL_POLICY_MISMATCH")
    redirect = CheckedRedirect()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), redirect)
    request = urllib.request.Request(policy["downloadURL"], headers={"User-Agent": "CD057-inert-inspection/1"})
    md5, sha256, size = hashlib.md5(), hashlib.sha256(), 0
    with opener.open(request, timeout=30) as response, Path(destination).open("xb") as out:
        length = response.headers.get("Content-Length")
        if length is None or not length.isdecimal() or int(length) != policy["bytes"]:
            fail("DOWNLOAD_LENGTH_HEADER_MISMATCH")
        content_type = response.headers.get_content_type()
        if content_type not in ("application/zip", "application/octet-stream"):
            fail("DOWNLOAD_CONTENT_TYPE_REJECTED")
        while True:
            block = response.read(1024 * 1024)
            if not block:
                break
            size += len(block)
            if size > MAX_ARCHIVE_BYTES:
                fail("DOWNLOAD_SIZE_LIMIT")
            md5.update(block)
            sha256.update(block)
            out.write(block)
    if size != policy["bytes"]:
        fail("DOWNLOAD_SIZE_MISMATCH")
    if md5.hexdigest() != policy["md5"]:
        fail("DOWNLOAD_MD5_MISMATCH")
    return {"bytes": size, "md5": md5.hexdigest(), "sha256": sha256.hexdigest()}


def _reject_duplicate_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail("CONFIG_DUPLICATE_KEY")
        result[key] = value
    return result


def _reject_constant(_value):
    fail("CONFIG_NONFINITE_NUMBER")


def safe_name(info):
    name = info.filename
    if (not name or "\x00" in name or "\\" in name or name.startswith("/") or
            re.match(r"^[A-Za-z]:", name) or any(part in ("", ".", "..") for part in name.rstrip("/").split("/"))):
        fail("ARCHIVE_MEMBER_PATH_REJECTED")
    encoded = name.encode("utf-8", "strict")
    if len(encoded) > 240 or any(ord(ch) < 32 or ord(ch) > 126 for ch in name):
        fail("ARCHIVE_MEMBER_NAME_REJECTED")
    mode = (info.external_attr >> 16) & 0xFFFF
    if (mode & 0o170000) == 0o120000:
        fail("ARCHIVE_SYMLINK_REJECTED")
    if info.flag_bits & 0x1:
        fail("ARCHIVE_ENCRYPTION_REJECTED")
    return name


def _json_depth(value, depth=0):
    if depth > 16:
        fail("CONFIG_DEPTH_LIMIT")
    if isinstance(value, dict):
        if len(value) > 4096:
            fail("CONFIG_OBJECT_LIMIT")
        for key, child in value.items():
            if not isinstance(key, str) or len(key) > 128:
                fail("CONFIG_KEY_LIMIT")
            _json_depth(child, depth + 1)
    elif isinstance(value, list):
        if len(value) > 100000:
            fail("CONFIG_ARRAY_LIMIT")
        for child in value:
            _json_depth(child, depth + 1)
    elif isinstance(value, str) and len(value) > 4096:
        fail("CONFIG_STRING_LIMIT")


def _sanitize_scalar(value):
    if value is None or type(value) is bool:
        return value
    if type(value) is int:
        return value if abs(value) <= 10**12 else "integer-out-of-range"
    if type(value) is float:
        return value if math.isfinite(value) and abs(value) <= 10**12 else "number-out-of-range"
    if isinstance(value, str):
        return re.sub(r"[^\x20-\x7e]", "?", value[:160])
    if isinstance(value, list):
        return {"kind": "array", "items": len(value)}
    if isinstance(value, dict):
        return {"kind": "object", "keys": len(value)}
    return "unsupported"


def project_config(value, depth=0):
    if not isinstance(value, dict):
        fail("CONFIG_ROOT_NOT_OBJECT")
    if depth > 4:
        return {"kind": "object", "keys": len(value)}
    projected = {}
    for key in sorted(value):
        if key not in SAFE_KEYS:
            continue
        item = value[key]
        if key in ID_KEYS and isinstance(item, (list, str, int)) and not isinstance(item, bool):
            id_values = item if isinstance(item, list) else [item]
            identities = []
            for candidate in id_values:
                if not isinstance(candidate, (str, int)) or isinstance(candidate, bool):
                    fail("CONFIG_ID_LIST_INVALID")
                item_text = str(candidate)
                if len(item_text) > 256:
                    fail("CONFIG_ID_LIMIT")
                identities.append(item_text)
            canonical = json.dumps(identities, ensure_ascii=True, separators=(",", ":")).encode("ascii")
            projected[key] = {"count": len(identities), "orderedSHA256": hashlib.sha256(canonical).hexdigest(),
                              "idsRetained": False}
        elif key in NESTED_KEYS and isinstance(item, dict):
            projected[key] = project_config(item, depth + 1)
        elif isinstance(item, (list, dict)):
            projected[key] = _sanitize_scalar(item)
        else:
            projected[key] = _sanitize_scalar(item)
    return projected


def inspect_archive(path):
    inventory = []
    configs = []
    names = set()
    with zipfile.ZipFile(path, "r") as archive:
        infos = archive.infolist()
        if not infos or len(infos) > MAX_MEMBERS:
            fail("ARCHIVE_MEMBER_COUNT_LIMIT")
        total = 0
        for info in infos:
            name = safe_name(info)
            if name in names:
                fail("ARCHIVE_DUPLICATE_MEMBER")
            names.add(name)
            if info.file_size < 0 or info.compress_size < 0:
                fail("ARCHIVE_MEMBER_SIZE_INVALID")
            total += info.file_size
            if total > MAX_UNCOMPRESSED_BYTES:
                fail("ARCHIVE_EXPANSION_LIMIT")
            inventory.append({"name": name, "bytes": info.file_size,
                              "compressedBytes": info.compress_size,
                              "directory": info.is_dir()})
        for info in infos:
            if info.is_dir() or Path(info.filename).name.lower() not in CONFIG_NAMES:
                continue
            if info.file_size > MAX_CONFIG_BYTES:
                fail("CONFIG_SIZE_LIMIT")
            # ZipExtFile.read(n) bounds the amount inflated even if the member's
            # central-directory size is dishonest or the compression ratio is extreme.
            with archive.open(info, "r") as member:
                raw = member.read(MAX_CONFIG_BYTES + 1)
                if len(raw) > MAX_CONFIG_BYTES:
                    fail("CONFIG_INFLATE_LIMIT")
                if member.read(1):
                    fail("CONFIG_INFLATE_LIMIT")
            try:
                decoded = json.loads(raw.decode("utf-8"), object_pairs_hook=_reject_duplicate_keys,
                                     parse_constant=_reject_constant)
            except json.JSONDecodeError:
                fail("CONFIG_JSON_INVALID")
            _json_depth(decoded)
            configs.append({"name": info.filename, "bytes": len(raw),
                            "sha256": hashlib.sha256(raw).hexdigest(),
                            "metadata": project_config(decoded)})
    return {"memberCount": len(inventory), "uncompressedBytes": total,
            "members": inventory, "configMetadata": configs,
            "inspectionLimits": {"members": MAX_MEMBERS, "uncompressedBytes": MAX_UNCOMPRESSED_BYTES,
                                 "configBytes": MAX_CONFIG_BYTES,
                                 "tensorPayloadsRead": False, "archiveMembersExtracted": False}}


def _error_code(error):
    if isinstance(error, InspectionError):
        return error.code
    if isinstance(error, urllib.error.HTTPError):
        return "HTTP_RESPONSE_REJECTED"
    if isinstance(error, urllib.error.URLError):
        return "HTTP_TRANSPORT_FAILED"
    if isinstance(error, TimeoutError):
        return "HTTP_TIMEOUT"
    if isinstance(error, zipfile.BadZipFile):
        return "ARCHIVE_INVALID"
    if isinstance(error, UnicodeError):
        return "UTF8_INVALID"
    if isinstance(error, OSError):
        return "IO_FAILURE"
    return "INSPECTION_UNEXPECTED_FAILURE"


def base_report(policy):
    return {"schema": 1, "task": "CD-057-alignn-archive-inert-inspection", "state": "running",
            "observedUTC": utc_now(), "sourceRepository": os.environ.get("GITHUB_REPOSITORY"),
            "sourceCommit": os.environ.get("GITHUB_SHA"), "sourceRef": os.environ.get("GITHUB_REF"),
            "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
            "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
            "sourceHashes": source_hashes(),
            "candidate": {"modelId": policy["modelId"], "articleDOI": policy["articleDOI"],
                          "articleVersion": policy["articleVersion"], "fileId": policy["fileId"],
                          "filename": policy["filename"], "bytesExpected": policy["bytes"],
                          "md5Expected": policy["md5"], "articleLicense": policy["articleLicense"],
                          "attribution": policy["attribution"],
                          "licenseScope": "Listed archive file only; not code, runtime, training data, or scientific qualification."},
            "hostProfileEvidence": policy.get("hostProfileEvidence"),
            "hostedRuntime": None,
            "cleanup": {"temporaryDirectoryCreated": False, "temporaryDirectoryRemoved": None,
                        "archivePayloadCreated": False, "archivePayloadRemoved": None},
            "archive": None, "failure": None,
            "limitations": ["Inert metadata inspection only; checkpoint tensors are never loaded or retained.",
                            "Archive configuration does not prove model-to-code version, data rights, split identity, or independence.",
                            "No model inference, training, package installation, scientific qualification, or deployment admission."]}


def write_report(report):
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(report, sort_keys=True, indent=2) + "\n"
    if len(encoded.encode("utf-8")) > 30000:
        report["state"] = "failed-closed"
        report["archive"] = None
        report["failure"] = {"stage": "report-bound", "code": "REPORT_SIZE_LIMIT"}
        encoded = json.dumps(report, sort_keys=True, indent=2) + "\n"
    temporary = REPORT_PATH.with_suffix(".tmp")
    temporary.write_text(encoded, encoding="utf-8")
    temporary.replace(REPORT_PATH)


def main():
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    policy = {"modelId": "jv_formation_energy_peratom_alignn", "articleDOI": "10.6084/m9.figshare.17005681.v9",
              "articleVersion": 9, "fileId": 31458679, "filename": "jv_formation_energy_peratom_alignn.zip",
              "bytes": MAX_ARCHIVE_BYTES, "md5": "3de8105dfd5bfb8f9b70b00158a00b35",
              "articleLicense": "CC BY 4.0",
              "attribution": "Kamal Choudhary, ALIGNN models on JARVIS-DFT dataset, DOI 10.6084/m9.figshare.17005681.v9; CC BY 4.0 applies to the listed archive file."}
    report = base_report(policy)
    if sys.argv[1:] == ["--initialize-report"]:
        report["state"] = "not-run"
        report["failure"] = {"stage": "workflow-preflight", "code": "INSPECTION_NOT_RUN"}
        write_report(report)
        return 0
    if sys.argv[1:]:
        report["state"] = "failed-closed"
        report["failure"] = {"stage": "arguments", "code": "ARGUMENTS_REJECTED"}
        write_report(report)
        return 2
    stage = "policy-load"
    try:
        loaded_policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
        policy = loaded_policy
        report["candidate"] = base_report(policy)["candidate"]
        report["hostProfileEvidence"] = policy["hostProfileEvidence"]
        stage = "policy-validation"
        if (policy.get("modelId") != "jv_formation_energy_peratom_alignn" or
                policy.get("fileId") != 31458679 or
                policy.get("filename") != "jv_formation_energy_peratom_alignn.zip" or
                policy.get("downloadURL") != "https://ndownloader.figshare.com/files/31458679" or
                policy.get("bytes") != MAX_ARCHIVE_BYTES or
                policy.get("md5") != "3de8105dfd5bfb8f9b70b00158a00b35"):
            fail("POLICY_ARTIFACT_IDENTITY_MISMATCH")
        stage = "hosted-environment"
        verify_hosted(policy, report)
        stage = "download-and-checksum"
        temporary_context = tempfile.TemporaryDirectory(prefix="cd057-alignn-")
        temporary_path = Path(temporary_context.name)
        report["cleanup"]["temporaryDirectoryCreated"] = True
        archive_path = temporary_path / "model.zip"
        try:
            with temporary_context as private_dir:
                archive_path = Path(private_dir) / "model.zip"
                os.chmod(private_dir, 0o700)
                try:
                    hashes = download_verified(policy, archive_path)
                    stage = "archive-inert-inspection"
                    inspected = inspect_archive(archive_path)
                    report["archive"] = {**hashes, **inspected}
                    report["state"] = "inspected-unqualified"
                finally:
                    payload_created = archive_path.exists()
                    report["cleanup"]["archivePayloadCreated"] = payload_created
                    if payload_created:
                        archive_path.unlink()
                    report["cleanup"]["archivePayloadRemoved"] = (not archive_path.exists()) if payload_created else None
        finally:
            report["cleanup"]["temporaryDirectoryRemoved"] = not temporary_path.exists()
            payload_created = report["cleanup"]["archivePayloadCreated"]
            report["cleanup"]["archivePayloadRemoved"] = (not archive_path.exists()) if payload_created else None
        report["failure"] = None
    except Exception as error:
        report["state"] = "failed-closed"
        report["failure"] = {"stage": stage, "code": _error_code(error)}
    finally:
        write_report(report)
    return 0 if report["state"] == "inspected-unqualified" else 2


if __name__ == "__main__":
    raise SystemExit(main())
