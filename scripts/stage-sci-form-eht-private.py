#!/usr/bin/env python3
"""Verify and stage only the reviewed sci-form EHT runtime on hosted Actions."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PIN_PATH = ROOT / "solver-pipeline" / "sci-form-eht-private" / "source-pin.json"
STAGE = ROOT / ".runtime" / "sci-form-eht-private"
REPOSITORY = "jigonzalez930209/sci-form"
NPM_HOST = "registry.npmjs.org"
GITHUB_HOST = "api.github.com"
MAX_RESPONSE = 24_000_000
MAX_REPORT = 48 * 1024
HEX40 = re.compile(r"^[0-9a-f]{40}$")


class StageError(RuntimeError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        raise StageError("redirect_rejected")


OPENER = urllib.request.build_opener(NoRedirect())


def require(test: bool, code: str) -> None:
    if not test:
        raise StageError(code)


def hosted_gate() -> dict:
    expected = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux",
        "HOSTED_EXECUTION_AUTHORIZED": "true",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "DEFAULT_BRANCH": "main",
        "EXPECTED_UPSTREAM_COMMIT": "3088b479680b0a7802a3f6883936052c08771470",
        "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/sci-form-eht-private-trial.yml@refs/heads/main",
    }
    require(all(os.environ.get(key) == value for key, value in expected.items()), "hosted_identity_rejected")
    project_sha = os.environ.get("GITHUB_SHA", "")
    require(HEX40.fullmatch(project_sha) is not None and os.environ.get("EXPECTED_SOURCE_COMMIT") == project_sha, "project_source_identity_rejected")
    try:
        checkout_sha = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, check=True, capture_output=True,
            text=True, timeout=10, shell=False,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        raise StageError("project_checkout_identity_unavailable") from None
    require(checkout_sha == project_sha, "project_checkout_identity_mismatch")
    run_id, attempt = os.environ.get("GITHUB_RUN_ID", ""), os.environ.get("GITHUB_RUN_ATTEMPT", "")
    require(run_id.isdigit() and attempt.isdigit(), "run_identity_rejected")
    return {"repository": expected["GITHUB_REPOSITORY"], "projectCommit": project_sha, "runId": run_id, "runAttempt": attempt}


def get_bytes(url: str, host: str, path: str, limit: int, token: str | None = None) -> bytes:
    from urllib.parse import urlsplit

    parsed = urlsplit(url)
    require(parsed.scheme == "https" and parsed.netloc == host and parsed.path == path and not parsed.query and not parsed.fragment and not parsed.username and not parsed.password, "endpoint_not_allowlisted")
    headers = {"User-Agent": "CrystalDeveloper-sci-form-eht-hosted-stage/1", "Accept": "application/octet-stream" if host == NPM_HOST else "application/vnd.github+json"}
    if token is not None:
        require(0 < len(token) <= 4096 and "\r" not in token and "\n" not in token, "github_token_shape_invalid")
        headers["Authorization"] = "Bearer " + token
        headers["X-GitHub-Api-Version"] = "2022-11-28"
    request = urllib.request.Request(url, headers=headers)
    try:
        with OPENER.open(request, timeout=45) as response:
            require(response.geturl() == url and response.status == 200, "response_identity_rejected")
            length = response.headers.get("Content-Length")
            require(not length or int(length) <= limit, "response_length_rejected")
            data = response.read(limit + 1)
    except (urllib.error.URLError, TimeoutError, OSError):
        raise StageError("network_transport_failed") from None
    require(len(data) <= limit, "response_size_rejected")
    return data


def checked_license(pin: dict, token: str) -> bytes:
    license_pin = pin["license"]
    blob_sha = license_pin["sourceGitBlob"]
    require(HEX40.fullmatch(blob_sha) is not None, "license_blob_pin_invalid")
    path = f"/repos/{REPOSITORY}/git/blobs/{blob_sha}"
    url = f"https://{GITHUB_HOST}{path}"
    meta = json.loads(get_bytes(url, GITHUB_HOST, path, 32 * 1024, token).decode("utf-8"))
    require(meta.get("sha") == blob_sha and meta.get("encoding") == "base64", "license_blob_metadata_mismatch")
    raw = base64.b64decode(re.sub(r"\s+", "", meta.get("content", "")), validate=True)
    git_blob_sha = hashlib.sha1(b"blob " + str(len(raw)).encode("ascii") + b"\0" + raw).hexdigest()
    require(len(raw) == license_pin["sourceBytes"] and git_blob_sha == blob_sha, "license_blob_content_mismatch")
    require(hashlib.sha256(raw).hexdigest() == license_pin["sourceSha256"], "license_sha256_mismatch")
    return raw


def assert_safe_stage_parent() -> None:
    runtime = ROOT / ".runtime"
    if runtime.exists():
        require(runtime.is_dir() and not runtime.is_symlink(), "runtime_parent_not_regular")
    else:
        runtime.mkdir()
    require(not STAGE.exists() and not STAGE.is_symlink(), "stage_already_exists")
    require(STAGE.parent.resolve() == runtime.resolve(), "stage_parent_mismatch")


def stage_package(pin: dict) -> tuple[list[dict], dict, dict[str, bytes]]:
    npm = pin["npm"]
    url = npm["url"]
    path = "/sci-form-wasm/-/sci-form-wasm-2.3.0.tgz"
    raw = get_bytes(url, NPM_HOST, path, npm["archiveBytesMaximum"])
    digest = hashlib.sha512(raw).digest()
    require(hashlib.sha512(raw).hexdigest() == npm["sha512Hex"], "npm_sha512_mismatch")
    require("sha512-" + base64.b64encode(digest).decode("ascii") == npm["integrity"], "npm_sri_mismatch")
    expected = {item["path"]: item for item in npm["runtimeFiles"]}
    expected[npm["packageJson"]["path"]] = npm["packageJson"]
    files: dict[str, bytes] = {}
    members = set()
    total = 0
    regular_count = 0
    try:
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
            for member in archive:
                name = member.name
                safe = PurePosixPath(name)
                require(not safe.is_absolute() and ".." not in safe.parts and name.startswith("package/") and name not in members, "tar_member_path_rejected")
                members.add(name)
                if member.isdir():
                    require(member.size == 0, "tar_directory_has_payload")
                    continue
                require(member.isfile(), "tar_member_type_rejected")
                regular_count += 1
                require(regular_count <= 64, "tar_member_count_limit")
                total += member.size
                require(member.size >= 0 and total <= npm["unpackedBytesMaximum"], "tar_unpacked_limit")
                stream = archive.extractfile(member)
                require(stream is not None, "tar_member_unavailable")
                data = stream.read(member.size + 1)
                require(len(data) == member.size, "tar_member_size_mismatch")
                if name in expected:
                    record = expected[name]
                    require(len(data) == record["bytes"] and hashlib.sha256(data).hexdigest() == record["sha256"], "reviewed_member_hash_mismatch")
                    files[name] = data
    except (tarfile.TarError, OSError, ValueError):
        raise StageError("tar_archive_parse_failed") from None
    require(regular_count == npm["expectedMemberCount"] and set(files) == set(expected), "reviewed_member_set_mismatch")
    require(len(raw) == npm["archiveBytes"] and total == npm["unpackedBytes"], "archive_size_metadata_mismatch")
    manifest_bytes = files[npm["packageJson"]["path"]]
    manifest = json.loads(manifest_bytes.decode("utf-8", "strict"))
    require(manifest.get("name") == npm["name"] and manifest.get("version") == npm["version"], "package_identity_mismatch")
    require(manifest.get("main") == "sci_form_wasm.js" and manifest.get("types") == "sci_form_wasm.d.ts", "package_entrypoints_mismatch")
    require(manifest.get("license") == pin["license"]["spdx"], "package_license_mismatch")
    js = files["package/sci_form_wasm.js"].decode("utf-8", "strict")
    dts = files["package/sci_form_wasm.d.ts"].decode("utf-8", "strict")
    helper = files["package/snippets/wasm-bindgen-rayon-38edf6e439f6d70d/src/workerHelpers.js"].decode("utf-8", "strict")
    require('"./snippets/wasm-bindgen-rayon-38edf6e439f6d70d/src/workerHelpers.js"' in js or "'./snippets/wasm-bindgen-rayon-38edf6e439f6d70d/src/workerHelpers.js'" in js, "generated_import_closure_changed")
    require(bool(re.search(r"export\s+function\s+eht_calculate\s*\(", js)) and bool(re.search(r"export\s+function\s+solve_eht\s*\(", js)) and bool(re.search(r"export\s*\{[^}]*\binitSync\b", js)) and bool(re.search(r"export\s*\{[^}]*__wbg_init\s+as\s+default", js)), "generated_exports_changed")
    require(bool(re.search(r"export\s+default\s+function\s+__wbg_init\s*\(", dts)) and bool(re.search(r"export\s+function\s+initSync\s*\([^)]{0,512}\)\s*:\s*InitOutput", dts)) and bool(re.search(r"export\s+function\s+eht_calculate\s*\(\s*elements:\s*string\s*,\s*coords_flat:\s*string\s*,\s*k:\s*number\s*\)\s*:\s*string", dts)) and bool(re.search(r"export\s+function\s+solve_eht\s*\(\s*elements:\s*string\s*,\s*coords_flat:\s*string\s*,\s*k:\s*number\s*\)\s*:\s*string", dts)), "generated_declaration_changed")
    has_start_workers_export = bool(re.search(r"\bexport\s+(?:async\s+)?function\s+startWorkers\s*\(", helper)) or bool(re.search(r"\bexport\s*\{[^}]*\bstartWorkers(?:\s+as\s+[A-Za-z_$][\w$]*)?\s*[,}]", helper))
    require(has_start_workers_export, "generated_helper_export_changed")
    return [{"path": item["path"].removeprefix("package/"), "bytes": item["bytes"], "sha256": item["sha256"]} for item in npm["runtimeFiles"]], {"name": manifest["name"], "version": manifest["version"], "license": manifest["license"], "main": manifest["main"], "types": manifest["types"], "memberCount": regular_count, "unpackedBytes": total, "archiveBytes": len(raw), "sha512Hex": npm["sha512Hex"], "integrity": npm["integrity"]}, files


def stage_locked_renderer() -> dict:
    lock_path = ROOT / "package-lock.json"
    require(lock_path.is_file() and not lock_path.is_symlink() and lock_path.stat().st_size <= 4 * 1024 * 1024, "workspace_lock_missing_or_oversized")
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    record = (lock.get("packages") or {}).get("node_modules/3dmol")
    require(isinstance(record, dict) and record.get("version") == "3.0.0" and record.get("license") == "BSD-3-Clause", "renderer_lock_identity_mismatch")
    require(record.get("integrity") == "sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==", "renderer_lock_integrity_mismatch")
    package = ROOT / "node_modules" / "3dmol"
    require(package.is_dir() and not package.is_symlink(), "renderer_package_directory_rejected")
    manifest_path = package / "package.json"
    require(manifest_path.is_file() and not manifest_path.is_symlink() and manifest_path.stat().st_size <= 256 * 1024, "renderer_manifest_rejected")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    require(manifest.get("name") == "3dmol" and manifest.get("version") == record["version"] and manifest.get("license") == record["license"], "renderer_manifest_identity_mismatch")
    bundle = package / "build" / "3Dmol-min.js"
    license_path = package / "LICENSE"
    for file, maximum in ((bundle, 8 * 1024 * 1024), (license_path, 128 * 1024)):
        require(file.is_file() and not file.is_symlink() and file.stat().st_nlink == 1 and 0 < file.stat().st_size <= maximum, "renderer_file_rejected")
    renderer_dir = STAGE / "site" / "vendor"
    renderer_dir.mkdir(parents=True, exist_ok=False)
    out_bundle = renderer_dir / "3Dmol-min.js"
    out_license = renderer_dir / "3Dmol-LICENSE"
    out_bundle.write_bytes(bundle.read_bytes())
    out_license.write_bytes(license_path.read_bytes())
    return {"package": "3dmol", "version": record["version"], "integrity": record["integrity"], "license": record["license"], "bundleBytes": out_bundle.stat().st_size, "bundleSha256": hashlib.sha256(out_bundle.read_bytes()).hexdigest(), "licenseBytes": out_license.stat().st_size, "licenseSha256": hashlib.sha256(out_license.read_bytes()).hexdigest()}


def main() -> int:
    identity = hosted_gate()
    pin = json.loads(PIN_PATH.read_text(encoding="utf-8"))
    require(pin.get("repository") == REPOSITORY and pin.get("commit") == "3088b479680b0a7802a3f6883936052c08771470" and pin.get("tree") == "16697a21f3939afdc9ea395139d3fc3c328c0772", "upstream_pin_identity_mismatch")
    assert_safe_stage_parent()
    STAGE.mkdir(exist_ok=False)
    (STAGE / "upstream").mkdir(exist_ok=False)
    (STAGE / "site").mkdir(exist_ok=False)
    package_files, package_meta, package_bytes = stage_package(pin)
    for item in pin["npm"]["runtimeFiles"]:
        rel = PurePosixPath(item["path"].removeprefix("package/"))
        require(not rel.is_absolute() and ".." not in rel.parts, "runtime_path_invalid")
        destination = STAGE / "upstream" / Path(*rel.parts)
        destination.parent.mkdir(parents=True, exist_ok=True)
        require(not destination.is_symlink(), "runtime_file_symlink_rejected")
        data = package_bytes[item["path"]]
        require(hashlib.sha256(data).hexdigest() == item["sha256"], "runtime_stage_hash_mismatch")
        destination.write_bytes(data)
    license_bytes = checked_license(pin, os.environ.get("GH_API_TOKEN", ""))
    (STAGE / "upstream" / "LICENSE").write_bytes(license_bytes)
    renderer_meta = stage_locked_renderer()
    report = {
        "schema": "crystaldeveloper.sci-form-eht-private-stage.v1", "status": "staged_verified_runtime",
        "project": identity,
        "upstream": {"repository": REPOSITORY, "tag": pin["tag"], "commit": pin["commit"], "tree": pin["tree"], "npm": package_meta, "runtimeFiles": package_files,
                     "license": {"spdx": pin["license"]["spdx"], "path": pin["license"]["sourcePath"], "gitBlobSha1": pin["license"]["sourceGitBlob"], "bytes": len(license_bytes), "sha256": hashlib.sha256(license_bytes).hexdigest()}},
        "renderer": renderer_meta, "sourceExecutionDuringStaging": False, "npmLifecycleScripts": "not used; workspace npm ci is ignore-scripts",
        "runtimeScope": "only generated ESM glue, its pinned helper import, and the exact ESM WASM payload are executed in the later browser step",
    }
    encoded = (json.dumps(report, indent=2, sort_keys=True) + "\n").encode("utf-8")
    require(len(encoded) <= MAX_REPORT, "stage_report_oversized")
    (STAGE / "stage-report.json").write_bytes(encoded)
    print(json.dumps({"status": report["status"], "runtimeFileCount": len(package_files), "reportBytes": len(encoded)}))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception as error:
        # Do not disclose exception text, URLs with credentials, or raw upstream data.
        code = error.args[0] if isinstance(error, StageError) and error.args and re.fullmatch(r"[a-z0-9_]{1,80}", str(error.args[0])) else "stage_failed"
        try:
            if STAGE.parent.exists() and STAGE.parent.is_dir() and not STAGE.parent.is_symlink():
                if not STAGE.exists():
                    STAGE.mkdir()
                report_file = STAGE / "stage-report.json"
                if not report_file.exists():
                    report_file.write_text(json.dumps({"schema": "crystaldeveloper.sci-form-eht-private-stage.v1", "status": "failed", "failureCategory": code}, indent=2) + "\n", encoding="utf-8")
        except Exception:
            pass
        print(json.dumps({"status": "failed", "failureCategory": code}))
        raise SystemExit(2)
