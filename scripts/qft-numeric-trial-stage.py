#!/usr/bin/env python3
"""Stage the reviewed QFT core subset on an authorized hosted runner only."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
import os
import re
from pathlib import Path, PurePosixPath
import re

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".runtime" / "qft-numeric-trial"
LICENSE_SHA256 = "7b6d7d5ceee7d437dbbeb7fe78954f7c693b985f4ca6c176ef8eddc24cf31750"
MAX_REPORT = 48 * 1024
CORE_ALLOWLIST = {
    "js/basis.js", "js/basis631.js", "js/integrals.js", "js/eri.js", "js/linalg.js",
    "js/scf.js", "js/uhf.js", "js/props.js", "js/optimize.js", "js/fci2.js",
    "js/vib.js", "js/localize.js", "js/geometries.js", "js/provenance.js", "js/engine.js",
}
IMPORT_CALL = re.compile(r"\bimportScripts\s*\(([^)]{0,4096})\)")
STRING_ARG = re.compile(r"(['\"])([^'\"]{1,256})\1")


def load_inspector():
    path = ROOT / "scripts" / "qft-inert-api-inspector.py"
    spec = importlib.util.spec_from_file_location("qft_pinned_inert_inspector", path)
    if spec is None or spec.loader is None:
        raise RuntimeError("pinned inspector could not be loaded")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def hosted_gate() -> None:
    expected = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux",
        "HOSTED_EXECUTION_AUTHORIZED": "true",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/qft-numeric-trial.yml@refs/heads/main",
    }
    for key, value in expected.items():
        if os.environ.get(key) != value:
            raise RuntimeError("numeric-trial hosted gate rejected")
    sha = os.environ.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or os.environ.get("EXPECTED_SOURCE_COMMIT") != sha:
        raise RuntimeError("numeric-trial source commit gate rejected")


def ordered_core_imports(worker_text: str, known_paths: set[str]) -> list[str]:
    result = []
    for call in IMPORT_CALL.finditer(worker_text):
        for _quote, raw_path in STRING_ARG.findall(call.group(1)):
            pure = PurePosixPath(raw_path.replace("\\", "/"))
            if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
                continue
            relative = pure.as_posix()
            if not relative.startswith("js/"):
                relative = (PurePosixPath("js") / relative).as_posix()
            if relative in CORE_ALLOWLIST and relative in known_paths and relative not in result:
                result.append(relative)
    if "js/engine.js" not in result:
        raise RuntimeError("pinned worker import order did not include the approved engine module")
    return result


def render_worker_imports(stage_paths: list[str]) -> str:
    if not stage_paths or any(path not in CORE_ALLOWLIST for path in stage_paths):
        raise RuntimeError("worker import list exceeds the explicit core allowlist")
    imports = ",\n  ".join(json.dumps("./qft/" + PurePosixPath(path).name) for path in stage_paths)
    return "self.App = self.App || {};\nimportScripts(\n  " + imports + "\n);"


def verified_blob(inspector, indexed: dict[str, dict], relative: str) -> tuple[bytes, dict[str, object]]:
    expected_sha, expected_size = inspector.FILES[relative]
    entry = indexed.get(relative)
    if not entry or entry.get("type") != "blob" or entry.get("mode") != "100644":
        raise RuntimeError("a requested pinned file is not a regular blob")
    if entry.get("sha") != expected_sha or entry.get("size") != expected_size or expected_size > inspector.MAX_FILE_BYTES:
        raise RuntimeError("a requested blob differs from its reviewed exact pin")
    url = f"{inspector.API_ROOT}/git/blobs/{expected_sha}"
    blob = json.loads(inspector.api_get(url, inspector.MAX_RESPONSE_BYTES, "pinned-blob-content", relative, expected_sha).decode("utf-8"))
    if blob.get("sha") != expected_sha or blob.get("encoding") != "base64":
        raise RuntimeError("GitHub returned unexpected pinned blob metadata")
    content = base64.b64decode(re.sub(r"\s+", "", blob.get("content", "")), validate=True)
    git_sha = hashlib.sha1(b"blob " + str(len(content)).encode("ascii") + b"\0" + content).hexdigest()
    if len(content) != expected_size or git_sha != expected_sha:
        raise RuntimeError("pinned Git blob content hash or size mismatch")
    return content, {"path": relative, "blobSha": expected_sha, "bytes": len(content)}


def main() -> int:
    hosted_gate()
    inspector = load_inspector()
    if len(inspector.FILES) != inspector.MAX_FILES or sum(size for _sha, size in inspector.FILES.values()) > inspector.MAX_TOTAL_SOURCE_BYTES:
        raise RuntimeError("reviewed QFT pin set exceeds its established bound")
    commit = json.loads(inspector.api_get(f"{inspector.API_ROOT}/git/commits/{inspector.COMMIT}", 128 * 1024, "commit-metadata").decode("utf-8"))
    if commit.get("sha") != inspector.COMMIT or commit.get("tree", {}).get("sha") != inspector.TREE:
        raise RuntimeError("pinned QFT commit and tree identity mismatch")
    tree = json.loads(inspector.api_get(f"{inspector.API_ROOT}/git/trees/{inspector.TREE}?recursive=1", inspector.MAX_TREE_BYTES, "tree-metadata").decode("utf-8"))
    if tree.get("sha") != inspector.TREE or tree.get("truncated") is True or len(tree.get("tree", [])) > 5000:
        raise RuntimeError("pinned QFT tree is invalid or exceeds its reviewed bound")
    indexed = {entry.get("path"): entry for entry in tree["tree"] if isinstance(entry, dict)}
    worker_bytes, worker_record = verified_blob(inspector, indexed, "js/worker.js")
    order = ordered_core_imports(worker_bytes.decode("utf-8", errors="strict"), set(inspector.FILES))
    stage_paths = [path for path in order if path in CORE_ALLOWLIST]
    if len(stage_paths) > len(CORE_ALLOWLIST):
        raise RuntimeError("approved core subset exceeds its fixed allowlist")
    staged = []
    contents = {}
    for relative in stage_paths:
        contents[relative], record = verified_blob(inspector, indexed, relative)
        staged.append(record)
    license_bytes, license_record = verified_blob(inspector, indexed, "LICENSE")
    if hashlib.sha256(license_bytes).hexdigest() != LICENSE_SHA256:
        raise RuntimeError("pinned license SHA-256 differs from reviewed value")

    source_root = ROOT / "scripts" / "qft-numeric-trial-page"
    if not source_root.is_dir() or source_root.is_symlink():
        raise RuntimeError("first-party trial source directory is missing or linked")
    runtime_parent = ROOT / ".runtime"
    if runtime_parent.exists():
        parent_stat = runtime_parent.lstat()
        if not runtime_parent.is_dir() or runtime_parent.is_symlink():
            raise RuntimeError("private trial parent is not a regular directory")
    else:
        runtime_parent.mkdir()
    if OUTPUT.exists() or OUTPUT.is_symlink():
        raise RuntimeError("refusing to overwrite an existing private QFT trial stage")
    OUTPUT.mkdir(exist_ok=False)
    if OUTPUT.resolve().parent != runtime_parent.resolve():
        raise RuntimeError("private trial output escaped the guarded runtime directory")
    (OUTPUT / "qft").mkdir(exist_ok=False)
    for relative, content in contents.items():
        (OUTPUT / "qft" / PurePosixPath(relative).name).write_bytes(content)
    (OUTPUT / "LICENSE").write_bytes(license_bytes)
    for first_party in ("index.html", "trial.mjs", "qft-worker.js", "csp-observer.js"):
        source = source_root / first_party
        if source.is_symlink() or not source.is_file() or source.stat().st_size > 128 * 1024:
            raise RuntimeError("first-party trial asset is missing, linked, or oversized")
        content = source.read_text(encoding="utf-8")
        if first_party == "qft-worker.js":
            content = content.replace("/* QFT_CORE_IMPORTS */", render_worker_imports(stage_paths))
            if "/* QFT_CORE_IMPORTS */" in content:
                raise RuntimeError("first-party worker import placeholder was not replaced")
        (OUTPUT / first_party).write_text(content, encoding="utf-8", newline="\n")
    manifest = {
        "schema": 1,
        "kind": "private-qft-browser-trial-stage",
        "upstream": {"repository": f"https://github.com/{inspector.OWNER}/{inspector.REPO}", "commit": inspector.COMMIT, "tree": inspector.TREE},
        "workerImportOrderObserved": [PurePosixPath(path).name for path in stage_paths],
        "stagedCoreFiles": staged,
        "workerSourcePin": worker_record,
        "license": {**license_record, "sha256": LICENSE_SHA256},
        "limits": {"reviewedPinFiles": inspector.MAX_FILES, "reviewedSourceBytes": inspector.MAX_TOTAL_SOURCE_BYTES, "stagedCoreFiles": len(staged)},
    }
    manifest_bytes = json.dumps(manifest, indent=2).encode("utf-8") + b"\n"
    if len(manifest_bytes) > MAX_REPORT:
        raise RuntimeError("staging manifest exceeds bounded metadata limit")
    (OUTPUT / "stage-manifest.json").write_bytes(manifest_bytes)
    print(json.dumps({"status": "staged", "coreCount": len(staged), "licenseSha256": LICENSE_SHA256}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
