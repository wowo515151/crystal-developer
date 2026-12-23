#!/usr/bin/env python3
"""Acquire only the reviewed QFT RHF/STO-3G core subset on the Pages runner."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import re

ROOT = Path(__file__).resolve().parents[1]
PIN_MANIFEST = ROOT / "solver-pipeline" / "qft-rhf-sto3g-runtime.json"
UPSTREAM_PREFIX = "qft-c82e243ed7324d488d46ab55031cff3575680d55"
OUTPUT = ROOT / ".runtime" / f"qft-rhf-staged-{UPSTREAM_PREFIX}"
MAX_REPORT_BYTES = 64 * 1024


def hosted_gate() -> None:
    sha = os.environ.get("GITHUB_SHA", "")
    verification = (
        os.environ.get("GITHUB_WORKFLOW_REF") == "wowo515151/crystal-developer/.github/workflows/dataviewer-public-full-verify.yml@refs/heads/main"
        and os.environ.get("PUBLIC_PROFILE_VERIFY") == "true"
        and os.environ.get("DATAVIEWER_PUBLIC_RIGHTS_PROFILE") == "al-only-v1"
        and re.fullmatch(r"[a-f0-9]{40}", sha) is not None
        and os.environ.get("EXPECTED_SOURCE_COMMIT") == sha
    )
    expected = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux",
        "HOSTED_EXECUTION_AUTHORIZED": "true",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_WORKFLOW_REF": ("wowo515151/crystal-developer/.github/workflows/dataviewer-public-full-verify.yml@refs/heads/main" if verification
                                else "wowo515151/crystal-developer/.github/workflows/dataviewer-pages.yml@refs/heads/main"),
    }
    for key, value in expected.items():
        if os.environ.get(key) != value:
            raise RuntimeError("Pages QFT acquisition gate rejected")
    if os.environ.get("CAMPAIGN_DEPLOYMENT_HOLD") == "true":
        raise RuntimeError("campaign deployment hold is active")
    sha = os.environ.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or os.environ.get("EXPECTED_SOURCE_COMMIT") != sha:
        raise RuntimeError("Pages source commit identity mismatch")


def load_first_party_stage_helpers():
    path = ROOT / "scripts" / "qft-numeric-trial-stage.py"
    spec = importlib.util.spec_from_file_location("qft_reviewed_pin_helpers", path)
    if spec is None or spec.loader is None:
        raise RuntimeError("reviewed pin helpers unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def safe_runtime_parent() -> Path:
    parent = ROOT / ".runtime"
    if parent.exists():
        if not parent.is_dir() or parent.is_symlink():
            raise RuntimeError("runtime staging parent is not a regular directory")
    else:
        parent.mkdir()
    if OUTPUT.exists() or OUTPUT.is_symlink():
        raise RuntimeError("immutable QFT staging directory already exists")
    return parent


def main() -> int:
    hosted_gate()
    helpers = load_first_party_stage_helpers()
    inspector = helpers.load_inspector()
    pin = json.loads(PIN_MANIFEST.read_text(encoding="utf-8"))
    if pin.get("schema") != 1 or pin.get("id") != "qft-rhf-sto3g":
        raise RuntimeError("QFT runtime pin manifest schema or identity mismatch")
    if pin.get("commit") != inspector.COMMIT or pin.get("tree") != inspector.TREE:
        raise RuntimeError("QFT runtime pin does not match the reviewed commit and tree")
    files = pin.get("files")
    core_order = pin.get("coreImportOrder")
    if not isinstance(files, list) or len(files) != 12 or not isinstance(core_order, list) or len(core_order) != 12:
        raise RuntimeError("QFT runtime file set must match the fixed 12-module trial")
    by_path = {entry.get("path"): entry for entry in files if isinstance(entry, dict)}
    if len(by_path) != 12 or list(by_path) != core_order:
        raise RuntimeError("QFT source manifest order or paths are inconsistent")
    for relative in core_order:
        if relative not in helpers.CORE_ALLOWLIST or relative not in inspector.FILES:
            raise RuntimeError("QFT source path is outside the exact approved subset")
        if by_path[relative].get("blobSha") != inspector.FILES[relative][0] or by_path[relative].get("bytes") != inspector.FILES[relative][1]:
            raise RuntimeError("QFT source pin differs from the reviewed hosted trial")
    license_pin = pin.get("license", {})
    if license_pin != {"path": "LICENSE", "spdx": "MIT", "bytes": 1065, "sha256": "7b6d7d5ceee7d437dbbeb7fe78954f7c693b985f4ca6c176ef8eddc24cf31750"}:
        raise RuntimeError("QFT original license identity differs from the reviewed hosted trial")

    if len(inspector.FILES) != inspector.MAX_FILES or sum(size for _sha, size in inspector.FILES.values()) > inspector.MAX_TOTAL_SOURCE_BYTES:
        raise RuntimeError("reviewed QFT pin table exceeds its established bound")
    commit = json.loads(inspector.api_get(f"{inspector.API_ROOT}/git/commits/{inspector.COMMIT}", 128 * 1024, "commit-metadata").decode("utf-8"))
    if commit.get("sha") != inspector.COMMIT or commit.get("tree", {}).get("sha") != inspector.TREE:
        raise RuntimeError("upstream commit and tree identity mismatch")
    tree = json.loads(inspector.api_get(f"{inspector.API_ROOT}/git/trees/{inspector.TREE}?recursive=1", inspector.MAX_TREE_BYTES, "tree-metadata").decode("utf-8"))
    if tree.get("sha") != inspector.TREE or tree.get("truncated") is True or len(tree.get("tree", [])) > 5000:
        raise RuntimeError("upstream tree identity is invalid or exceeds its bound")
    indexed = {entry.get("path"): entry for entry in tree["tree"] if isinstance(entry, dict)}
    worker, worker_record = helpers.verified_blob(inspector, indexed, "js/worker.js")
    observed_order = helpers.ordered_core_imports(worker.decode("utf-8", errors="strict"), set(inspector.FILES))
    if observed_order != core_order:
        raise RuntimeError("pinned worker core import order changed from the reviewed 12-file trial")
    payloads = {}
    source_files = []
    for relative in core_order:
        content, _ = helpers.verified_blob(inspector, indexed, relative)
        entry = by_path[relative]
        if len(content) != entry["bytes"] or hashlib.sha1(b"blob " + str(len(content)).encode("ascii") + b"\0" + content).hexdigest() != entry["blobSha"]:
            raise RuntimeError("QFT core blob identity check failed")
        payloads[relative] = content
        source_files.append({"path": relative, "blobSha": entry["blobSha"], "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()})
    license_bytes, license_record = helpers.verified_blob(inspector, indexed, "LICENSE")
    license_sha256 = hashlib.sha256(license_bytes).hexdigest()
    if len(license_bytes) != license_pin["bytes"] or license_sha256 != license_pin["sha256"]:
        raise RuntimeError("QFT original MIT license SHA-256 mismatch")

    runtime_parent = safe_runtime_parent()
    output = OUTPUT
    output.mkdir(exist_ok=False)
    assets = output / "assets" / "solvers" / UPSTREAM_PREFIX
    (assets / "js").mkdir(parents=True, exist_ok=False)
    for relative, content in payloads.items():
        (assets / relative).write_bytes(content)
    (assets / "LICENSE").write_bytes(license_bytes)
    manifest = {
        "schema": 1,
        "kind": "qft-rhf-sto3g-browser-runtime",
        "sourceCommit": os.environ["GITHUB_SHA"],
        "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
        "upstream": {"repository": pin["repository"], "commit": pin["commit"], "tree": pin["tree"],
            "application": pin["application"], "commitURL": f"{pin['repository']}/tree/{pin['commit']}"},
        "method": {"name": "Restricted Hartree-Fock", "basis": "STO-3G", "scope": "neutral singlet small molecules; single point only"},
        "license": {"path": "LICENSE", "spdx": "MIT", "upstreamBytes": license_record["bytes"], "sha256": license_sha256,
            "publishedPath": f"assets/solvers/{UPSTREAM_PREFIX}/LICENSE"},
        "coreImportOrder": core_order,
        "files": [{**item, "publishedPath": f"assets/solvers/{UPSTREAM_PREFIX}/{item['path']}"} for item in source_files],
        "workerSourcePin": worker_record,
        "limits": {"files": len(source_files), "maxFiles": 12, "sourceBytes": sum(item["bytes"] for item in source_files), "maxSourceBytes": 512 * 1024},
        "security": {"sourceAcquiredOnHostedPagesWorkflowOnly": True, "sourcePersistedOnlyForVersionedSiteStaging": True,
            "sourceEvaluatedDuringAcquisition": False, "sourceURLs": [pin["repository"], pin["application"]]},
    }
    encoded = json.dumps(manifest, indent=2, ensure_ascii=True).encode("utf-8") + b"\n"
    if len(encoded) > MAX_REPORT_BYTES:
        raise RuntimeError("runtime metadata manifest exceeds its bound")
    (assets / "runtime-manifest.json").write_bytes(encoded)
    if output.resolve().parent != runtime_parent.resolve():
        raise RuntimeError("QFT runtime stage escaped its guarded parent")
    print(json.dumps({"status": "staged", "engineCommit": pin["commit"], "moduleCount": len(source_files), "licenseSha256": license_sha256}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
