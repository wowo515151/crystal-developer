"""Stage exact public webgpu-q source blobs inertly on an authorized hosted runner."""

from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import urllib.error
import urllib.request
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
PIN_PATH = ROOT / "solver-pipeline" / "webgpu-q-runtime" / "source-pin.json"
STAGE = ROOT / ".runtime" / "webgpu-q-runtime"
MAX_RESPONSE = 2_000_000
MAX_FILE_BYTES = 40_000
MAX_TOTAL_SOURCE_BYTES = 250_000
REPOSITORY = "abgnydn/webgpu-q"
SHA_RE = re.compile(r"^[0-9a-f]{40}$")


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


NO_REDIRECT_OPENER = urllib.request.build_opener(NoRedirectHandler())


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def github_json(url: str, token: str, allowed_urls: set[str]) -> dict:
    parsed = urlsplit(url)
    require(parsed.scheme == "https" and parsed.netloc == "api.github.com", "github_api_host_rejected")
    require(parsed.username is None and parsed.password is None and url in allowed_urls, "github_api_endpoint_rejected")
    request = urllib.request.Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "CrystalDeveloper-private-webgpu-q-stage/1",
        },
    )
    with NO_REDIRECT_OPENER.open(request, timeout=20) as response:
        require(response.status == 200, "github_http_status")
        data = response.read(MAX_RESPONSE + 1)
    require(len(data) <= MAX_RESPONSE, "github_response_too_large")
    value = json.loads(data)
    require(isinstance(value, dict), "github_json_shape")
    return value


def main() -> int:
    require(os.environ.get("GITHUB_ACTIONS") == "true", "not_actions")
    require(os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted", "not_github_hosted")
    require(os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch", "wrong_event")
    require(os.environ.get("GITHUB_REPOSITORY") == "wowo515151/crystal-developer", "wrong_repository")
    require(os.environ.get("GITHUB_REF") == f"refs/heads/{os.environ.get('DEFAULT_BRANCH', '')}", "not_default_branch")
    require(os.environ.get("HOSTED_EXECUTION_AUTHORIZED") == "true", "hosted_execution_not_authorized")
    project_commit = os.environ.get("EXPECTED_SOURCE_COMMIT", "")
    require(SHA_RE.fullmatch(project_commit) is not None and project_commit == os.environ.get("GITHUB_SHA"), "project_commit_mismatch")
    token = os.environ.get("GH_API_TOKEN", "")
    require(bool(token), "missing_github_token")
    expected_upstream_commit = os.environ.get("EXPECTED_UPSTREAM_COMMIT", "")
    require(SHA_RE.fullmatch(expected_upstream_commit) is not None, "invalid_expected_upstream_commit")

    pin = json.loads(PIN_PATH.read_text(encoding="utf-8"))
    require(pin.get("repository") == REPOSITORY, "pin_repository_mismatch")
    require(pin.get("commit") == expected_upstream_commit, "source_commit_mismatch")
    require(pin.get("tree") == "4ed1706d8af12277af211b50732df3f2675ba9a8", "source_tree_pin_mismatch")
    files = pin.get("files")
    require(isinstance(files, list) and 1 <= len(files) <= 32, "source_file_list_invalid")
    pinned_sizes = [item.get("bytes") for item in files if isinstance(item, dict)]
    require(len(pinned_sizes) == len(files) and all(isinstance(size, int) and 0 < size <= MAX_FILE_BYTES for size in pinned_sizes), "pinned_file_size_out_of_bounds")
    require(sum(pinned_sizes) <= MAX_TOTAL_SOURCE_BYTES, "pinned_total_source_size_out_of_bounds")
    require(len({item.get("path") for item in files}) == len(files), "duplicate_pinned_source_paths")

    commit_url = f"https://api.github.com/repos/{REPOSITORY}/git/commits/{expected_upstream_commit}"
    commit = github_json(commit_url, token, {commit_url})
    require(commit.get("sha") == expected_upstream_commit, "api_commit_mismatch")
    tree_sha = (commit.get("tree") or {}).get("sha")
    require(tree_sha == pin["tree"], "api_tree_mismatch")

    tree_url = f"https://api.github.com/repos/{REPOSITORY}/git/trees/{tree_sha}?recursive=1"
    tree = github_json(
        tree_url, token, {tree_url}
    )
    entries = tree.get("tree")
    require(tree.get("sha") == tree_sha and tree.get("truncated") is False, "api_tree_incomplete")
    require(isinstance(entries, list), "api_tree_shape_invalid")
    by_path = {item.get("path"): item for item in entries if isinstance(item, dict)}
    require(len(by_path) == len(entries), "api_tree_duplicate_paths")

    allowed_blob_urls = {
        f"https://api.github.com/repos/{REPOSITORY}/git/blobs/{item['blobSha']}" for item in files
    }
    checked = []
    verified_sources = []
    total_source_bytes = 0
    for item in files:
        rel = item.get("path", "")
        posix = PurePosixPath(rel)
        require(rel and not posix.is_absolute() and ".." not in posix.parts and "\\" not in rel, "unsafe_source_path")
        require(SHA_RE.fullmatch(item.get("blobSha", "")) is not None, "invalid_blob_pin")
        entry = by_path.get(rel)
        require(isinstance(entry, dict) and entry.get("type") == "blob", "pinned_blob_missing")
        require(entry.get("sha") == item["blobSha"] and entry.get("size") == item["bytes"], "tree_blob_pin_mismatch")
        blob_url = f"https://api.github.com/repos/{REPOSITORY}/git/blobs/{item['blobSha']}"
        payload = github_json(blob_url, token, allowed_blob_urls)
        require(payload.get("sha") == item["blobSha"] and payload.get("encoding") == "base64", "blob_api_identity_mismatch")
        encoded = payload.get("content")
        require(isinstance(encoded, str) and len(encoded) <= item["bytes"] * 2 + 4096, "blob_encoded_size_invalid")
        raw = base64.b64decode(encoded, validate=False)
        git_blob = b"blob " + str(len(raw)).encode("ascii") + b"\0" + raw
        require(len(raw) == item["bytes"], "blob_size_mismatch")
        require(len(raw) <= MAX_FILE_BYTES, "blob_file_size_out_of_bounds")
        require(hashlib.sha1(git_blob).hexdigest() == item["blobSha"], "blob_content_hash_mismatch")
        total_source_bytes += len(raw)
        require(total_source_bytes <= MAX_TOTAL_SOURCE_BYTES, "blob_total_size_out_of_bounds")
        verified_sources.append((posix, raw))
        checked.append({"path": rel, "bytes": len(raw), "gitBlobSha": item["blobSha"], "licenseNote": item.get("license", "")})

    for posix, raw in verified_sources:
        target = STAGE / "upstream" / Path(*posix.parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        require(not target.is_symlink(), "staging_symlink_rejected")
        target.write_bytes(raw)

    lock_path = ROOT / "package-lock.json"
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    renderer = (lock.get("packages") or {}).get("node_modules/3dmol")
    require(isinstance(renderer, dict), "locked_3dmol_missing")
    require(renderer.get("version") == "3.0.0", "locked_3dmol_version_mismatch")
    require(renderer.get("integrity") == "sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==", "locked_3dmol_integrity_mismatch")
    package_root = ROOT / "node_modules" / "3dmol"
    bundle = package_root / "build" / "3Dmol-min.js"
    license_path = package_root / "LICENSE"
    require(bundle.is_file() and license_path.is_file(), "locked_3dmol_files_missing")
    require(bundle.stat().st_size <= 5_000_000 and license_path.stat().st_size <= 100_000, "locked_3dmol_file_too_large")
    public_vendor = STAGE / "render-public" / "vendor"
    public_vendor.mkdir(parents=True, exist_ok=True)
    for source, name in ((bundle, "3Dmol-min.js"), (license_path, "3Dmol-LICENSE")):
        destination = public_vendor / name
        require(not destination.is_symlink(), "renderer_staging_symlink_rejected")
        destination.write_bytes(source.read_bytes())

    report = {
        "schema": "crystaldeveloper.webgpu-q-hosted-stage.v1",
        "status": "staged_inert_source",
        "source": {"repository": REPOSITORY, "release": pin["release"], "commit": expected_upstream_commit, "tree": tree_sha, "verifiedNontruncatedTreeEntryCount": len(entries)},
        "project": {"repository": os.environ["GITHUB_REPOSITORY"], "commit": project_commit},
        "files": checked,
        "renderer": {"package": "3dmol", "version": renderer["version"], "integrity": renderer["integrity"], "bundleBytes": bundle.stat().st_size, "licenseBytes": license_path.stat().st_size},
        "sourceExecution": False,
        "upstreamInstallOrBuild": False,
    }
    output = ROOT / ".runtime" / "webgpu-q-runtime" / "stage-report.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    encoded_report = json.dumps(report, indent=2) + "\n"
    require(len(encoded_report.encode("utf-8")) <= 48_000, "stage_report_oversize")
    output.write_text(encoded_report, encoding="utf-8")
    print(json.dumps({"status": report["status"], "sourceCommit": expected_upstream_commit, "fileCount": len(checked), "sourceBytes": total_source_bytes, "reportBytes": len(encoded_report.encode("utf-8"))}))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except (OSError, ValueError, urllib.error.URLError, RuntimeError, KeyError, TypeError):
        print(json.dumps({"status": "stage_failed", "failureCategory": "guard_or_pinned_fetch_failure"}))
        raise SystemExit(2)
