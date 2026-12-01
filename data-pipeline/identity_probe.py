"""Observe hosted Python identity without installing or contacting dependencies."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
PINS = ROOT / "data-pipeline" / "reviewed-pins.json"
WORKFLOW = ROOT / ".github" / "workflows" / "interpreter-identity.yml"
REPORT = Path("identity-evidence/report.json")
FIELDS = ("version", "implementation", "cacheTag", "binarySHA256", "imageOS", "imageVersion")


def utc():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def run():
    stage = "input-hashes"
    hashes = {"sourceHashes": {}, "dependencyHashes": {}}
    identity = {key: (value[:256] if value is not None else None) for key, value in {
        "sourceRepository": os.environ.get("GITHUB_REPOSITORY"), "sourceCommit": os.environ.get("GITHUB_SHA"),
        "sourceRef": os.environ.get("GITHUB_REF"), "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
        "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT")}.items()}
    scope = "Metadata-only; no installs, acquisition, third-party execution, or adoption."
    try:
        hashes["sourceHashes"]["data-pipeline/identity_probe.py"] = sha256(Path(__file__))
        hashes["sourceHashes"][".github/workflows/interpreter-identity.yml"] = sha256(WORKFLOW)
        hashes["dependencyHashes"]["data-pipeline/reviewed-pins.json"] = sha256(PINS)
        stage = "reviewed-pin"
        expected = json.loads(PINS.read_text(encoding="utf-8")).get("python")
        if not isinstance(expected, dict) or any(key not in expected for key in FIELDS):
            raise ValueError
        stage = "host-guard"
        required = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
                    "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64",
                    "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
                    "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main"}
        if any(os.environ.get(key) != value for key, value in required.items()):
            raise RuntimeError
        if not re.fullmatch(r"[0-9a-f]{40}", os.environ.get("GITHUB_SHA", "")):
            raise RuntimeError
        stage = "platform-guard"
        if platform.system() != "Linux" or platform.machine() != "x86_64":
            raise RuntimeError
        if not sys.flags.isolated or not sys.flags.dont_write_bytecode:
            raise RuntimeError
        stage = "observe"
        observed = {"version": platform.python_version(), "implementation": sys.implementation.name,
                    "cacheTag": sys.implementation.cache_tag,
                    "binarySHA256": sha256(Path(sys.executable).resolve(strict=True)),
                    "imageOS": os.environ.get("ImageOS"), "imageVersion": os.environ.get("ImageVersion")}
        mismatches = [key for key in FIELDS if expected.get(key) != observed.get(key)]
        report = {"schema": 1, "state": "observed-pending-owner-review", "startedAt": started,
                  "finishedAt": utc(), "expected": {key: expected[key] for key in FIELDS},
                  "observed": observed, "matches": not mismatches, "mismatchFields": mismatches,
                  **hashes, **identity, "scope": scope}
    except Exception:
        report = {"schema": 1, "state": "failed", "failure": {"stage": stage, "code": "PROBE_FAILED"},
                  "startedAt": started, "finishedAt": utc(), **hashes, **identity, "scope": scope}
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    encoded = json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(encoded) > 32768:
        report = {"schema": 1, "state": "failed", "failure": {"stage": "report-bound", "code": "REPORT_TOO_LARGE"},
                  "startedAt": started, "finishedAt": utc(), **hashes, **identity, "scope": scope}
        encoded = json.dumps(report, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    REPORT.write_bytes(encoded + b"\n")
    return 0 if report["state"] == "observed-pending-owner-review" else 1


started = utc()
sys.exit(run())
