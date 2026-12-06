#!/usr/bin/env python3
"""Hosted-only, inert notice inventory for the pinned sci-form Cargo.lock.

Only locked registry archives are fetched, checksum-verified in memory, and
queried for license/notice/copyright text files. No crate member is written,
compiled, imported, installed, or executed. Reports contain metadata and hashes
only; the normal runtime publisher must later collect full original texts.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
from pathlib import PurePosixPath
import re
import subprocess
import sys
import tarfile
import time
import tomllib
import zlib
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

REPOSITORY = "wowo515151/crystal-developer"
WORKFLOW_PATH = ".github/workflows/sci-form-notice-inspection.yml"
UPSTREAM_REPOSITORY = "jigonzalez930209/sci-form"
UPSTREAM_COMMIT = "3088b479680b0a7802a3f6883936052c08771470"
UPSTREAM_TREE = "16697a21f3939afdc9ea395139d3fc3c328c0772"
CARGO_LOCK_GIT_BLOB = "54ce47e9cdfc78be442a41cf459bf53cc9e075df"
CARGO_LOCK_BYTES = 67427
ROOT_LICENSE_GIT_BLOB = "62ee113ab7cd33140253484823645b3302005508"
ROOT_LICENSE_BYTES = 1083
ROOT_LICENSE_SHA256 = "29e6f8acc4fa849b4b784c75ef26a86729169e6a7f843a92364f50901a90a63b"
EXPECTED_HELPER = ("wasm-bindgen-rayon", "1.3.0")
REGISTRY_SOURCE = "registry+https://github.com/rust-lang/crates.io-index"
ALLOWED_HOSTS = frozenset({"raw.githubusercontent.com", "static.crates.io"})
MAX_REPORT_BYTES = 2 * 1024 * 1024
MAX_LOCK_PACKAGES = 640
MAX_ARCHIVE_BYTES = 32 * 1024 * 1024
MAX_TOTAL_ARCHIVE_BYTES = 768 * 1024 * 1024
MAX_ARCHIVE_DECLARED_MEMBER_BYTES = 256 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 50_000
MAX_LICENSE_BYTES = 2 * 1024 * 1024
MAX_TOTAL_LICENSE_BYTES = 256 * 1024 * 1024
HTTP_TIMEOUT_SECONDS = 20
REQUEST_GAP_SECONDS = 0.25
HEX40 = re.compile(r"^[a-f0-9]{40}$")
HEX64 = re.compile(r"^[a-f0-9]{64}$")
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.+-]{0,100}$")
VERSION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.+_-]{0,100}$")
LICENSE_BASENAME = re.compile(r"^(?:license(?:[-_.][A-Za-z0-9_.-]+)?|copying(?:[-_.][A-Za-z0-9_.-]+)?|notice(?:[-_.][A-Za-z0-9_.-]+)?|copyright(?:[-_.][A-Za-z0-9_.-]+)?)$", re.I)


class InventoryFailure(Exception):
    def __init__(self, phase: str, code: str, package: dict | None = None):
        super().__init__(code)
        self.phase = phase
        self.code = code
        self.package = package


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def git_blob_sha1(data: bytes) -> str:
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data).hexdigest()


def assert_hosted_manual_identity(env: dict[str, str], repo_root: str | None = None) -> dict[str, str]:
    if env.get("GITHUB_ACTIONS") != "true" or env.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise InventoryFailure("identity", "hosted_runner_required")
    if env.get("RUNNER_OS") != "Linux" or env.get("HOSTED_EXECUTION_AUTHORIZED") != "true":
        raise InventoryFailure("identity", "standard_hosted_linux_authorization_required")
    if env.get("GITHUB_EVENT_NAME") != "workflow_dispatch":
        raise InventoryFailure("identity", "manual_event_required")
    if env.get("GITHUB_REPOSITORY") != REPOSITORY:
        raise InventoryFailure("identity", "exact_project_repository_required")
    event_path = env.get("GITHUB_EVENT_PATH", "")
    if not event_path or not os.path.isabs(event_path):
        raise InventoryFailure("identity", "workflow_event_path_invalid")
    try:
        with open(event_path, "rb") as stream:
            event = json.load(stream)
    except (OSError, ValueError):
        raise InventoryFailure("identity", "workflow_event_unreadable") from None
    event_repo = event.get("repository")
    branch = event_repo.get("default_branch") if isinstance(event_repo, dict) else None
    if not isinstance(branch, str) or not re.fullmatch(r"[A-Za-z0-9._/-]{1,120}", branch):
        raise InventoryFailure("identity", "default_branch_missing")
    if env.get("GITHUB_REF") != f"refs/heads/{branch}":
        raise InventoryFailure("identity", "default_branch_ref_required")
    expected_workflow_ref = f"{REPOSITORY}/{WORKFLOW_PATH}@refs/heads/{branch}"
    if env.get("GITHUB_WORKFLOW_REF") != expected_workflow_ref:
        raise InventoryFailure("identity", "exact_workflow_ref_required")
    source_commit = env.get("GITHUB_SHA", "").lower()
    if not HEX40.fullmatch(source_commit) or env.get("EXPECTED_SOURCE_COMMIT", "").lower() != source_commit:
        raise InventoryFailure("identity", "project_source_commit_mismatch")
    runner_temp = env.get("RUNNER_TEMP", "")
    if not runner_temp or not os.path.isabs(runner_temp):
        raise InventoryFailure("identity", "hosted_runner_temp_required")
    if not re.fullmatch(r"\d+", env.get("GITHUB_RUN_ID", "")) or not re.fullmatch(r"\d+", env.get("GITHUB_RUN_ATTEMPT", "")):
        raise InventoryFailure("identity", "workflow_run_identity_invalid")
    if repo_root is not None:
        try:
            head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo_root, check=True, capture_output=True, text=True, timeout=5).stdout.strip().lower()
        except (OSError, subprocess.SubprocessError):
            raise InventoryFailure("identity", "project_head_unavailable") from None
        if head != source_commit:
            raise InventoryFailure("identity", "project_head_commit_mismatch")
    return {
        "repository": REPOSITORY,
        "branch": branch,
        "sourceCommit": source_commit,
        "runId": env["GITHUB_RUN_ID"],
        "runAttempt": env["GITHUB_RUN_ATTEMPT"],
    }


class PinnedFetcher:
    def __init__(self):
        self.opener = build_opener(NoRedirect())
        self.total_bytes = 0
        self.requests = 0
        self.last_request = 0.0

    def fetch(self, url: str, cap: int) -> bytes:
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.netloc not in ALLOWED_HOSTS or parts.username or parts.password or parts.query or parts.fragment:
            raise InventoryFailure("fetch", "pinned_https_host_rejected")
        self.requests += 1
        if self.requests > MAX_LOCK_PACKAGES + 2:
            raise InventoryFailure("fetch", "request_quota_exceeded")
        delay = REQUEST_GAP_SECONDS - (time.monotonic() - self.last_request)
        if delay > 0:
            time.sleep(delay)
        self.last_request = time.monotonic()
        request = Request(url, headers={"User-Agent": "CrystalDeveloper-inert-license-inventory/1", "Accept": "application/octet-stream"})
        try:
            with self.opener.open(request, timeout=HTTP_TIMEOUT_SECONDS) as response:
                if response.status != 200 or response.geturl() != url:
                    raise InventoryFailure("fetch", "unexpected_http_response")
                chunks = []
                count = 0
                while True:
                    part = response.read(min(64 * 1024, cap + 1 - count))
                    if not part:
                        break
                    count += len(part)
                    if count > cap:
                        raise InventoryFailure("fetch", "response_byte_cap_exceeded")
                    chunks.append(part)
        except InventoryFailure:
            raise
        except HTTPError:
            raise InventoryFailure("fetch", "http_status_or_redirect_rejected") from None
        except (URLError, TimeoutError, OSError):
            raise InventoryFailure("fetch", "network_request_failed") from None
        data = b"".join(chunks)
        self.total_bytes += len(data)
        if self.total_bytes > MAX_TOTAL_ARCHIVE_BYTES + CARGO_LOCK_BYTES + ROOT_LICENSE_BYTES:
            raise InventoryFailure("quota", "total_download_bytes_exceeded")
        return data


def pinned_metadata(fetcher: PinnedFetcher) -> tuple[bytes, bytes]:
    base = f"https://raw.githubusercontent.com/{UPSTREAM_REPOSITORY}/{UPSTREAM_COMMIT}"
    lock = fetcher.fetch(f"{base}/Cargo.lock", CARGO_LOCK_BYTES)
    if len(lock) != CARGO_LOCK_BYTES or git_blob_sha1(lock) != CARGO_LOCK_GIT_BLOB:
        raise InventoryFailure("pinned-metadata", "cargo_lock_git_blob_mismatch")
    license_data = fetcher.fetch(f"{base}/LICENSE", ROOT_LICENSE_BYTES)
    if len(license_data) != ROOT_LICENSE_BYTES or git_blob_sha1(license_data) != ROOT_LICENSE_GIT_BLOB or hashlib.sha256(license_data).hexdigest() != ROOT_LICENSE_SHA256:
        raise InventoryFailure("pinned-metadata", "upstream_mit_license_pin_mismatch")
    return lock, license_data


def parse_locked_packages(lock: bytes) -> tuple[list[dict], list[dict]]:
    try:
        document = tomllib.loads(lock.decode("utf-8"))
    except (UnicodeDecodeError, tomllib.TOMLDecodeError):
        raise InventoryFailure("lock-parse", "cargo_lock_invalid_toml") from None
    packages = document.get("package")
    if not isinstance(packages, list) or not packages or len(packages) > MAX_LOCK_PACKAGES:
        raise InventoryFailure("lock-parse", "locked_package_count_out_of_bounds")
    registry = []
    non_registry = []
    for package in packages:
        if not isinstance(package, dict) or not NAME.fullmatch(str(package.get("name", ""))) or not VERSION.fullmatch(str(package.get("version", ""))):
            raise InventoryFailure("lock-parse", "locked_package_identity_invalid")
        source = package.get("source")
        if source == REGISTRY_SOURCE:
            checksum = package.get("checksum")
            if not isinstance(checksum, str) or not HEX64.fullmatch(checksum):
                raise InventoryFailure("lock-parse", "registry_checksum_missing_or_invalid")
            registry.append({"name": package["name"], "version": package["version"], "checksum": checksum})
        elif source is None:
            non_registry.append({"name": package["name"], "version": package["version"], "sourceKind": "workspace-or-path; no remote fetched"})
        elif isinstance(source, str) and source.startswith("git+"):
            details = {"name": package["name"], "version": package["version"], "sourceKind": "git; no remote fetched", "sourceIdentitySha256": hashlib.sha256(source.encode("utf-8")).hexdigest()}
            git_url = source[4:]
            parsed = urlsplit(git_url)
            if parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password:
                details["sourceHost"] = parsed.hostname
                details["sourcePath"] = parsed.path[:240]
                fragment = parsed.fragment
                if fragment:
                    details["lockedRevision"] = fragment if HEX40.fullmatch(fragment.lower()) else None
                    details["revisionReferenceSha256"] = hashlib.sha256(fragment.encode("utf-8")).hexdigest()
            non_registry.append(details)
        else:
            non_registry.append({"name": package["name"], "version": package["version"], "sourceKind": "unsupported-or-non-registry; no remote fetched", "sourceIdentitySha256": hashlib.sha256(str(source).encode("utf-8")).hexdigest()})
    keys = [(entry["name"], entry["version"]) for entry in registry]
    if len(keys) != len(set(keys)):
        raise InventoryFailure("lock-parse", "duplicate_locked_registry_package")
    if EXPECTED_HELPER not in keys:
        raise InventoryFailure("lock-parse", "wasm_bindgen_rayon_lock_entry_missing")
    return registry, non_registry


def license_candidate(path: str) -> bool:
    basename = PurePosixPath(path).name
    return bool(LICENSE_BASENAME.fullmatch(basename))


def safe_member_path(member_name: str) -> bool:
    if not member_name or "\\" in member_name or "\0" in member_name or any(ord(char) < 32 or ord(char) == 127 for char in member_name) or len(member_name) > 512:
        return False
    value = PurePosixPath(member_name)
    return not value.is_absolute() and all(part not in ("", ".", "..") for part in value.parts)


def inspect_crate_archive(data: bytes, expected_name: str, expected_version: str, expected_checksum: str) -> dict:
    actual_checksum = hashlib.sha256(data).hexdigest()
    if actual_checksum != expected_checksum:
        raise InventoryFailure("archive-verify", "cargo_lock_archive_checksum_mismatch")
    if len(data) > MAX_ARCHIVE_BYTES:
        raise InventoryFailure("archive-verify", "crate_archive_too_large")
    licenses = []
    member_count = 0
    text_bytes = 0
    declared_member_bytes = 0
    try:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:*") as archive:
            for member in archive:
                member_count += 1
                if member_count > MAX_ARCHIVE_MEMBERS:
                    raise InventoryFailure("archive-inspect", "crate_member_count_exceeded")
                if not safe_member_path(member.name):
                    raise InventoryFailure("archive-inspect", "crate_member_path_rejected")
                if member.isfile():
                    if member.size < 0:
                        raise InventoryFailure("archive-inspect", "crate_member_size_invalid")
                    declared_member_bytes += member.size
                    if declared_member_bytes > MAX_ARCHIVE_DECLARED_MEMBER_BYTES:
                        raise InventoryFailure("archive-inspect", "crate_declared_unpacked_byte_quota_exceeded")
                if not member.isfile() or not license_candidate(member.name):
                    continue
                if member.size < 0 or member.size > MAX_LICENSE_BYTES:
                    licenses.append({"path": member.name, "bytes": member.size, "category": "license_candidate_size_out_of_bounds"})
                    continue
                extracted = archive.extractfile(member)
                if extracted is None:
                    licenses.append({"path": member.name, "bytes": member.size, "category": "license_candidate_unreadable"})
                    continue
                text = extracted.read(MAX_LICENSE_BYTES + 1)
                if len(text) != member.size or len(text) > MAX_LICENSE_BYTES:
                    licenses.append({"path": member.name, "bytes": len(text), "category": "license_candidate_length_mismatch"})
                    continue
                text_bytes += len(text)
                if text_bytes > MAX_TOTAL_LICENSE_BYTES:
                    raise InventoryFailure("archive-inspect", "crate_license_text_quota_exceeded")
                try:
                    decoded = text.decode("utf-8-sig", errors="strict")
                    category = "text_candidate"
                except UnicodeDecodeError:
                    decoded = ""
                    category = "non_utf8_candidate"
                licenses.append({
                    "path": member.name, "bytes": len(text), "sha256": hashlib.sha256(text).hexdigest(), "category": category,
                    "contentMarkers": {
                        "apacheLicenseVersion2": bool(re.search(r"Apache License.{0,100}Version 2\.0", decoded, re.I | re.S)),
                        "mitPermissionMarker": "Permission is hereby granted, free of charge" in decoded,
                        "copyrightMarker": "copyright" in decoded.lower(),
                    },
                })
    except InventoryFailure:
        raise
    except (tarfile.TarError, OSError, EOFError, ValueError, zlib.error):
        raise InventoryFailure("archive-inspect", "crate_archive_format_invalid") from None
    if not licenses:
        missing = "no_license_notice_or_copyright_file"
    elif not any(record.get("category") == "text_candidate" for record in licenses):
        missing = "no_utf8_license_text_candidate"
    elif expected_name == EXPECTED_HELPER[0] and expected_version == EXPECTED_HELPER[1] and not any(
        record.get("contentMarkers", {}).get("apacheLicenseVersion2") for record in licenses
    ):
        missing = "required_apache_2_license_marker_not_found"
    else:
        missing = None
    return {
        "name": expected_name,
        "version": expected_version,
        "cargoLockChecksumSha256": expected_checksum,
        "archiveBytes": len(data),
        "archiveSha256": actual_checksum,
        "archiveMemberCount": member_count,
        "licenseCandidates": licenses,
        "missingLicenseCategory": missing,
    }


def crate_url(name: str, version: str) -> str:
    return f"https://static.crates.io/crates/{quote(name, safe='._+-')}/{quote(name + '-' + version + '.crate', safe='._+-')}"


def build_report(env: dict[str, str], report: dict) -> dict:
    report.update({
        "schema": "crystaldeveloper.sci-form-cargo-lock-notice-inventory.v1",
        "status": "running",
        "upstream": {
            "repository": UPSTREAM_REPOSITORY,
            "tag": "v2.3.0",
            "commit": UPSTREAM_COMMIT,
            "tree": UPSTREAM_TREE,
            "cargoLockGitBlobSha1": CARGO_LOCK_GIT_BLOB,
            "cargoLockBytes": CARGO_LOCK_BYTES,
            "rootLicenseGitBlobSha1": ROOT_LICENSE_GIT_BLOB,
            "rootLicenseBytes": ROOT_LICENSE_BYTES,
            "rootLicenseSha256": ROOT_LICENSE_SHA256,
            "requestedInventoryScope": "all crates.io registry entries in the exact Cargo.lock; non-registry entries are reported separately and not fetched",
        },
        "limits": {
            "maxPackages": MAX_LOCK_PACKAGES,
            "maxArchiveBytesEach": MAX_ARCHIVE_BYTES,
            "maxTotalArchiveBytes": MAX_TOTAL_ARCHIVE_BYTES,
            "maxDeclaredUnpackedBytesEach": MAX_ARCHIVE_DECLARED_MEMBER_BYTES,
            "maxMembersEach": MAX_ARCHIVE_MEMBERS,
            "maxLicenseBytesEach": MAX_LICENSE_BYTES,
            "requestTimeoutSeconds": HTTP_TIMEOUT_SECONDS,
            "redirectsAllowed": False,
            "allowedDownloadHosts": sorted(ALLOWED_HOSTS),
            "archivesWrittenToDisk": False,
            "codeBuildInstallOrExecution": False,
            "sourceArchiveOrLicenseTextReturned": False,
        },
        "rootLicense": None,
        "registryPackages": [],
        "nonRegistryPackages": [],
        "summary": {},
    })
    fetcher = PinnedFetcher()
    lock, root_license = pinned_metadata(fetcher)
    decoded_root_license = root_license.decode("utf-8", errors="strict")
    report["rootLicense"] = {
        "path": "LICENSE", "bytes": len(root_license), "sha256": hashlib.sha256(root_license).hexdigest(), "spdxFromPinnedManifest": "MIT",
        "mitPermissionMarker": "Permission is hereby granted, free of charge" in decoded_root_license,
    }
    registry, non_registry = parse_locked_packages(lock)
    report["upstream"]["lockedRegistryPackageCount"] = len(registry)
    report["upstream"]["nonRegistryPackageCount"] = len(non_registry)
    report["nonRegistryPackages"] = non_registry
    report["registryPackages"] = []
    total = 0
    for index, package in enumerate(registry, 1):
        try:
            url = crate_url(package["name"], package["version"])
            archive = fetcher.fetch(url, MAX_ARCHIVE_BYTES)
            total += len(archive)
            if total > MAX_TOTAL_ARCHIVE_BYTES:
                raise InventoryFailure("quota", "total_crate_archive_bytes_exceeded")
            inspected = inspect_crate_archive(archive, package["name"], package["version"], package["checksum"])
        except InventoryFailure as failure:
            failure.package = {"name": package["name"], "version": package["version"], "index": index}
            report["downloadSummary"] = {"requestCount": fetcher.requests, "totalBytes": fetcher.total_bytes, "crateArchiveBytes": total}
            raise
        inspected["packageIndex"] = index
        inspected["lockedPackageCount"] = len(registry)
        inspected["source"] = "https://static.crates.io/crates/{name}/{name}-{version}.crate"
        report["registryPackages"].append(inspected)
        if package["name"] == EXPECTED_HELPER[0] and package["version"] == EXPECTED_HELPER[1]:
            report["requiredHelperFound"] = True
    report["downloadSummary"] = {"requestCount": fetcher.requests, "totalBytes": fetcher.total_bytes, "crateArchiveBytes": total}
    report["completion"] = {
        "plannedRegistryPackages": len(registry),
        "inspectedRegistryPackages": len(report["registryPackages"]),
        "allRegistryPackagesInspected": len(report["registryPackages"]) == len(registry),
        "nonRegistryEntriesNotFetched": len(non_registry),
        "completeLockfileLicenseSupersetClaimed": False,
        "fullLicenseTextsReturned": False,
        "acquisitionComplete": True,
    }
    missing = [item for item in report["registryPackages"] if item["missingLicenseCategory"]]
    candidate_count = sum(len(item["licenseCandidates"]) for item in report["registryPackages"])
    report["summary"] = {
        "lockedRegistryPackagesInspected": len(report["registryPackages"]),
        "nonRegistryEntriesNotFetched": len(non_registry),
        "licenseTextCandidates": candidate_count,
        "packagesWithoutUtf8LicenseTextCandidate": len(missing),
        "missingLicenseCategories": {category: sum(item["missingLicenseCategory"] == category for item in missing) for category in sorted({item["missingLicenseCategory"] for item in missing})},
        "allInspectedRegistryChecksumsMatchedCargoLock": all(item.get("cargoLockChecksumSha256") == item.get("archiveSha256") for item in report["registryPackages"]),
        "wasmBindgenRayonIncluded": report.get("requiredHelperFound", False),
    }
    report["status"] = "inspected_metadata_only"
    return report


def write_bounded_report(path: str, report: dict) -> None:
    data = (json.dumps(report, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
    if len(data) > MAX_REPORT_BYTES:
        raise InventoryFailure("report", "report_byte_cap_exceeded")
    with open(path, "xb") as stream:
        stream.write(data)


def canonical_report_path(output: str, runner_temp: str) -> str:
    temp = Path(runner_temp)
    target = Path(output)
    if not temp.is_absolute() or not target.is_absolute():
        raise InventoryFailure("identity", "report_path_must_be_absolute")
    if any(".." in path.parts for path in (temp, target)):
        raise InventoryFailure("identity", "report_path_parent_component_rejected")
    for parent in (temp, *temp.parents):
        if parent.is_symlink():
            raise InventoryFailure("identity", "runner_temp_symlink_parent_rejected")
    try:
        resolved_temp = temp.resolve(strict=True)
        relative = target.relative_to(temp)
    except (OSError, ValueError):
        raise InventoryFailure("identity", "report_path_outside_runner_temp") from None
    if not resolved_temp.is_dir() or relative.parts != ("sci-form-notice-inventory", "report.json"):
        raise InventoryFailure("identity", "report_path_must_use_private_inventory_location")
    parent = resolved_temp
    for part in relative.parts[:-1]:
        parent = parent / part
        if parent.is_symlink():
            raise InventoryFailure("identity", "report_path_symlink_parent_rejected")
        if parent.exists():
            if not parent.is_dir():
                raise InventoryFailure("identity", "report_path_parent_not_directory")
            try:
                canonical_parent = parent.resolve(strict=True)
                canonical_parent.relative_to(resolved_temp)
            except (OSError, ValueError):
                raise InventoryFailure("identity", "report_path_parent_escape_rejected") from None
            parent = canonical_parent
        else:
            parent.mkdir()
    result = parent / relative.parts[-1]
    if result.is_symlink() or result.exists():
        raise InventoryFailure("identity", "report_path_must_be_new_regular_file")
    try:
        result.resolve(strict=False).relative_to(resolved_temp)
    except ValueError:
        raise InventoryFailure("identity", "canonical_report_path_escape_rejected") from None
    return str(result)


def finalize_report_failure(report: dict, identity: dict[str, str], failure: InventoryFailure) -> dict:
    report["status"] = "failed"
    report["project"] = identity
    report["failureCategory"] = "acquisition_or_validation"
    report["failurePhase"] = failure.phase
    report["failureCode"] = failure.code
    report["failedPackage"] = failure.package
    report["rawExceptionIncluded"] = False
    report["archivesOrSourceIncluded"] = False
    report["licenseTextIncluded"] = False
    registry = report.get("registryPackages", [])
    upstream = report.get("upstream", {})
    planned = upstream.get("lockedRegistryPackageCount")
    non_registry = report.get("nonRegistryPackages", [])
    report["completion"] = {
        "plannedRegistryPackages": planned,
        "inspectedRegistryPackages": len(registry),
        "allRegistryPackagesInspected": isinstance(planned, int) and len(registry) == planned,
        "nonRegistryEntriesNotFetched": len(non_registry),
        "completeLockfileLicenseSupersetClaimed": False,
        "fullLicenseTextsReturned": False,
        "acquisitionComplete": False,
    }
    missing = [item for item in registry if item.get("missingLicenseCategory")]
    report["summary"] = {
        "plannedRegistryPackages": planned,
        "inspectedRegistryPackages": len(registry),
        "packagesWithMissingLicenseTextCandidates": len(missing),
        "missingLicenseCategories": {category: sum(item.get("missingLicenseCategory") == category for item in missing) for category in sorted({item.get("missingLicenseCategory") for item in missing})},
        "allInspectedRegistryChecksumsMatchedCargoLock": all(item.get("cargoLockChecksumSha256") == item.get("archiveSha256") for item in registry),
        "missingNoticesAreSeparateFromAcquisitionFailure": True,
    }
    return report


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--preflight", action="store_true")
    parser.add_argument("--output")
    args = parser.parse_args()
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    try:
        identity = assert_hosted_manual_identity(dict(os.environ), root)
        if args.preflight:
            print(json.dumps({"status": "identity_verified", **identity}, separators=(",", ":")))
            return 0
        if not args.output:
            raise InventoryFailure("identity", "report_must_be_under_this_RUNNER_TEMP")
        report_path = canonical_report_path(args.output, os.environ["RUNNER_TEMP"])
        report = {"schema": "crystaldeveloper.sci-form-cargo-lock-notice-inventory.v1", "registryPackages": [], "nonRegistryPackages": [], "upstream": {}}
        report["project"] = identity
        try:
            build_report(dict(os.environ), report)
            report["project"] = identity
            write_bounded_report(report_path, report)
            return 0
        except InventoryFailure as failure:
            if not report.get("upstream"):
                report["upstream"] = {"repository": UPSTREAM_REPOSITORY, "tag": "v2.3.0", "commit": UPSTREAM_COMMIT, "tree": UPSTREAM_TREE, "cargoLockGitBlobSha1": CARGO_LOCK_GIT_BLOB}
            finalize_report_failure(report, identity, failure)
            write_bounded_report(report_path, report)
            return 1
    except InventoryFailure as failure:
        print(json.dumps({"status": "identity_rejected", "failurePhase": failure.phase, "failureCode": failure.code}, separators=(",", ":")), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
