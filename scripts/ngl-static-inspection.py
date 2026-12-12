#!/usr/bin/env python3
"""Inert proposal: bounded NGL package metadata/export/import scan on hosted CI only."""
from __future__ import annotations

import base64
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request

REPOSITORY = "wowo515151/crystal-developer"
WORKFLOW_PATH = ".github/workflows/ngl-static-inspection.yml"
PACKAGE_NAME = "ngl"
PACKAGE_VERSION = "2.5.0"
PACKAGE_URL = "https://registry.npmjs.org/ngl/-/ngl-2.5.0.tgz"
PACKAGE_SRI = "sha512-7pvmhCxBTBb9dxMVrqDMR4Lb2ijrXFckokM0z16vZ0pO36x+j5wV8fGJJQSAK4hpQEzpawk+BHu0bJAFSkXOCA=="
EXPECTED_FILE_COUNT = 310
EXPECTED_UNPACKED_BYTES = 22994154
MAX_TARBALL_BYTES = 48 * 1024 * 1024
MAX_EXPANDED_TAR_BYTES = 96 * 1024 * 1024
MAX_TAR_MEMBERS = 14000
MAX_MEMBER_BYTES = 24 * 1024 * 1024
MAX_SELECTED_MEMBER_BYTES = 4 * 1024 * 1024
MAX_PACKAGE_JSON_BYTES = 1024 * 1024
MAX_LICENSE_FILES = 128
MAX_LICENSE_FILE_BYTES = 512 * 1024
MAX_LICENSE_TOTAL_BYTES = 2 * 1024 * 1024
MAX_IMPORT_EDGES = 4096
MAX_REPORT_BYTES = 4 * 1024 * 1024
MAX_EXPORT_SCAN_BYTES = 4 * 1024 * 1024
MAX_EXPORT_NAMES = 512
MAX_EXPORT_TOKENS = 2048
MAX_EXPORT_IDENTIFIER_BYTES = 128
MAX_OVERSIZED_EXPORT_SAMPLES = 16
HTTP_TIMEOUT_SECONDS = 25
REQUEST_DEADLINE_SECONDS = 90
CHUNK_BYTES = 64 * 1024

ENTRY_PATHS = ("dist/ngl.esm.js",)
PINNED_FILE_INTEGRITY = {
    "LICENSE": "sha256-cog3dJkLxGh9QQqvrHZ8rOqKPreP4sDH9n2Tf3fbet0=",
    "dist/ngl.esm.js": "sha256-EEqL7BdHeJr/H8gqoG32qdJi0ZUXAPbLPJkppA8+8MY=",
}
LICENSE_NAME_RE = re.compile(
    r"^(?:licen[cs]e|copying|notice|copyright|third[-_ ]?party(?:[-_ ]?(?:notices?|licenses?|licences?))?)(?:[._ -].*)?$",
    re.I,
)
NESTED_ARCHIVE_RE = re.compile(r"\.(?:zip|jar|tgz|tar|tar\.gz)$", re.I)
STATIC_IMPORT_RE = re.compile(
    r"(?:^|\n)\s*(?:import|export)\s+(?:(?:[^;'\"]*?)\s+from\s*)?([\"'])([^\"']+)\1\s*;?",
    re.M,
)
DYNAMIC_IMPORT_RE = re.compile(r"\bimport\s*\(\s*([\"'])([^\"']+)\1\s*\)|\bimport\s*\(\s*([^)]{0,512})\s*\)")
REQUIRE_RE = re.compile(r"\brequire\s*\(\s*([\"'])([^\"']+)\1\s*\)|\brequire\s*\(\s*([^)]{0,512})\s*\)")
SPDX_RE = re.compile(r"SPDX-License-Identifier:\s*([A-Za-z0-9.+-]+)", re.I)
EXPORT_DECLARATION_RE = re.compile(r"(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)")
NPM_SEGMENT_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,212}$")
PATH_SEGMENT_RE = re.compile(r"^[A-Za-z0-9@._+-]{1,128}$")
IMPORT_PATH_SEGMENT_RE = re.compile(r"^[a-z0-9@._+-]{1,128}$")
SEMVER_VERSION = r"(?:0|[1-9][0-9]{0,8}|[xX*])(?:\.(?:0|[1-9][0-9]{0,8}|[xX*])){0,2}(?:-[0-9A-Za-z.-]{1,64})?(?:\+[0-9A-Za-z.-]{1,64})?"
SEMVER_ATOM_RE = re.compile(r"^(?:(?:<=|>=|<|>|=|\^|~))?" + SEMVER_VERSION + r"$")
NODE_BUILTIN_RE = re.compile(r"^node:[a-z][a-z0-9_]*(?:/[a-z][a-z0-9_-]*)*$")
KNOWN_SPDX_IDS = frozenset({"MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "MPL-2.0", "Unlicense"})


class InspectionError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise InspectionError("redirect_refused")


def hosted_gate(env: dict[str, str] | None = None) -> dict[str, str]:
    env = os.environ if env is None else env
    expected = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux",
        "GITHUB_REPOSITORY": REPOSITORY,
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_WORKFLOW_REF": f"{REPOSITORY}/{WORKFLOW_PATH}@refs/heads/main",
        "HOSTED_EXECUTION_AUTHORIZED": "true",
        "CONFIRM_METADATA_ONLY": "true",
    }
    if any(env.get(key) != value for key, value in expected.items()):
        raise InspectionError("hosted_manual_identity_gate")
    source_sha = env.get("GITHUB_SHA", "").lower()
    if not re.fullmatch(r"[a-f0-9]{40}", source_sha) or env.get("EXPECTED_SOURCE_COMMIT", "").lower() != source_sha:
        raise InspectionError("source_commit_gate")
    return {"repository": REPOSITORY, "sourceCommit": source_sha, "workflowRef": expected["GITHUB_WORKFLOW_REF"]}


def normal_directory(path: Path, expected_parent: Path | None = None) -> Path:
    try:
        info = path.lstat()
    except OSError:
        raise InspectionError("directory_unavailable") from None
    attrs = getattr(info, "st_file_attributes", 0)
    reparse_flag = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    if stat.S_ISLNK(info.st_mode) or attrs & reparse_flag or not stat.S_ISDIR(info.st_mode):
        raise InspectionError("directory_not_normal")
    try:
        resolved = path.resolve(strict=True)
    except OSError:
        raise InspectionError("directory_resolution_failed") from None
    if expected_parent is not None and resolved.parent != expected_parent:
        raise InspectionError("directory_parent_mismatch")
    return resolved


def actual_repository_root(script_file: Path) -> Path:
    script_path = script_file.absolute()
    try:
        info = script_path.lstat()
    except OSError:
        raise InspectionError("script_location_unavailable") from None
    attrs = getattr(info, "st_file_attributes", 0)
    reparse_flag = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    if stat.S_ISLNK(info.st_mode) or attrs & reparse_flag or not stat.S_ISREG(info.st_mode):
        raise InspectionError("script_location_not_normal")
    scripts_directory = normal_directory(script_path.parent)
    repository_root = normal_directory(script_path.parent.parent)
    try:
        resolved_script = script_path.resolve(strict=True)
    except OSError:
        raise InspectionError("script_location_resolution_failed") from None
    if scripts_directory.parent != repository_root or resolved_script.parent != scripts_directory:
        raise InspectionError("script_repository_layout_mismatch")
    return repository_root


def resolve_workspace_root(workspace_text: str, repository_root: Path) -> Path:
    if not isinstance(workspace_text, str) or not workspace_text:
        raise InspectionError("workspace_path_missing")
    workspace_input = Path(workspace_text)
    if not workspace_input.is_absolute():
        raise InspectionError("workspace_path_not_absolute")
    root = normal_directory(repository_root)
    try:
        workspace = workspace_input.resolve(strict=True)
    except OSError:
        raise InspectionError("workspace_path_resolution_failed") from None
    workspace = normal_directory(workspace)
    if workspace != root:
        raise InspectionError("workspace_repository_root_mismatch")
    return root


def prepare_output_directory(workspace_root: Path) -> Path:
    root = normal_directory(workspace_root)
    runtime = root / ".runtime"
    if os.path.lexists(runtime):
        runtime_root = normal_directory(runtime, root)
    else:
        try:
            runtime.mkdir(exist_ok=False)
        except OSError:
            raise InspectionError("runtime_directory_create_failed") from None
        runtime_root = normal_directory(runtime, root)
    output = runtime_root / "ngl-static-inspection"
    if os.path.lexists(output):
        raise InspectionError("output_directory_already_exists")
    try:
        output.mkdir(exist_ok=False)
    except OSError:
        raise InspectionError("output_directory_create_failed") from None
    output_root = normal_directory(output, runtime_root)
    try:
        output_root.relative_to(root)
    except ValueError:
        raise InspectionError("output_directory_escaped_workspace") from None
    return output_root


def sri_matches(data: bytes, expected_sri: str = PACKAGE_SRI) -> bool:
    if not expected_sri.startswith("sha512-"):
        raise InspectionError("sri_algorithm_rejected")
    supplied = expected_sri[7:]
    try:
        decoded = base64.b64decode(supplied, validate=True)
    except ValueError:
        raise InspectionError("sri_encoding_rejected") from None
    if len(decoded) != 64 or base64.b64encode(decoded).decode("ascii") != supplied:
        raise InspectionError("sri_encoding_rejected")
    actual = hashlib.sha512(data).digest()
    return actual == decoded


def fetch_pinned_archive(deadline: float) -> bytes:
    parsed = urllib.parse.urlsplit(PACKAGE_URL)
    if (parsed.scheme != "https" or parsed.netloc != "registry.npmjs.org"
            or parsed.path != "/ngl/-/ngl-2.5.0.tgz"
            or parsed.query or parsed.fragment or parsed.username or parsed.password):
        raise InspectionError("package_url_not_pinned")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request(PACKAGE_URL, headers={
        "User-Agent": "CrystalDeveloper-NGL-static-inspector/1.0",
        "Accept": "application/octet-stream",
        "Accept-Encoding": "identity",
    })
    try:
        response = opener.open(request, timeout=HTTP_TIMEOUT_SECONDS)
    except urllib.error.HTTPError as exc:
        raise InspectionError("http_status_or_redirect_rejected") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise InspectionError("network_request_failed") from None
    started = time.monotonic()
    with response:
        if response.status != 200 or response.geturl() != PACKAGE_URL:
            raise InspectionError("unexpected_http_response")
        content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
        if content_type not in {"application/octet-stream", "application/x-gzip", "application/gzip"}:
            raise InspectionError("package_content_type_rejected")
        encoding = response.headers.get("Content-Encoding", "identity").strip().lower()
        if encoding not in ("", "identity"):
            raise InspectionError("package_content_encoding_rejected")
        declared = response.headers.get("Content-Length")
        if declared is not None:
            if not declared.isdecimal() or int(declared) > MAX_TARBALL_BYTES:
                raise InspectionError("package_size_limit")
        body = bytearray()
        while True:
            block = response.read(CHUNK_BYTES)
            if not block:
                break
            body.extend(block)
            if len(body) > MAX_TARBALL_BYTES:
                raise InspectionError("package_size_limit")
            if time.monotonic() - started > REQUEST_DEADLINE_SECONDS or time.monotonic() > deadline:
                raise InspectionError("package_request_deadline")
        if declared is not None and len(body) != int(declared):
            raise InspectionError("package_length_mismatch")
    return bytes(body)


def bounded_gzip_expand(raw: bytes, maximum: int = MAX_EXPANDED_TAR_BYTES) -> bytes:
    expanded = io.BytesIO()
    total = 0
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(raw), mode="rb") as stream:
            while True:
                block = stream.read(CHUNK_BYTES)
                if not block:
                    break
                total += len(block)
                if total > maximum:
                    raise InspectionError("expanded_tar_size_limit")
                expanded.write(block)
    except InspectionError:
        raise
    except (OSError, EOFError, gzip.BadGzipFile):
        raise InspectionError("gzip_stream_invalid") from None
    return expanded.getvalue()


def safe_member_path(name: str) -> str:
    if (not name or len(name) > 512 or "\\" in name or "\x00" in name
            or any(ord(ch) < 32 or ord(ch) == 127 for ch in name)):
        raise InspectionError("archive_path_rejected")
    normalized = name[:-1] if name.endswith("/") else name
    if (not normalized or normalized.startswith("/") or re.match(r"^[A-Za-z]:", normalized)
            or any(part in ("", ".", "..") for part in normalized.split("/"))):
        raise InspectionError("archive_path_rejected")
    parts = normalized.split("/")
    if parts[0] != "package" or len(parts) > 32:
        raise InspectionError("archive_path_rejected")
    if any(not PATH_SEGMENT_RE.fullmatch(part) for part in parts):
        raise InspectionError("archive_path_rejected")
    return "/".join(parts[1:])


def index_tar_members(tar_data: bytes, expected_files: int = EXPECTED_FILE_COUNT,
                      expected_unpacked_bytes: int = EXPECTED_UNPACKED_BYTES,
                      member_count_cap: int = MAX_TAR_MEMBERS,
                      member_size_cap: int = MAX_MEMBER_BYTES):
    members: dict[str, tarfile.TarInfo] = {}
    seen_paths: set[str] = set()
    total_files = 0
    total_bytes = 0
    total_members = 0
    nested_archives: list[str] = []
    archive = None
    try:
        archive = tarfile.open(fileobj=io.BytesIO(tar_data), mode="r:")
        for member in archive:
            total_members += 1
            if total_members > member_count_cap:
                raise InspectionError("archive_member_count_limit")
            relative = safe_member_path(member.name)
            normalized = "package/" + relative if relative else "package"
            if normalized in seen_paths:
                raise InspectionError("archive_duplicate_path")
            seen_paths.add(normalized)
            if member.isdir():
                if member.size != 0:
                    raise InspectionError("archive_directory_size_rejected")
                continue
            if not member.isfile() or not relative:
                raise InspectionError("archive_special_member_rejected")
            if relative in members:
                raise InspectionError("archive_duplicate_path")
            if member.size < 0 or member.size > member_size_cap:
                raise InspectionError("archive_member_size_limit")
            members[relative] = member
            total_files += 1
            total_bytes += member.size
            if NESTED_ARCHIVE_RE.search(relative):
                nested_archives.append(relative)
            if total_bytes > expected_unpacked_bytes:
                raise InspectionError("archive_unpacked_size_limit")
    except InspectionError:
        if archive is not None:
            archive.close()
        raise
    except (tarfile.TarError, OSError, EOFError, ValueError):
        if archive is not None:
            archive.close()
        raise InspectionError("tar_stream_invalid") from None
    if total_files != expected_files or total_bytes != expected_unpacked_bytes:
        archive.close()
        raise InspectionError("npm_file_inventory_mismatch")
    return archive, members, {
        "memberCount": total_members,
        "fileCount": total_files,
        "unpackedBytes": total_bytes,
        "nestedArchivePathCount": len(nested_archives),
        "nestedArchivePaths": sorted(nested_archives)[:128],
        "nestedArchivePathsTruncated": len(nested_archives) > 128,
        "nestedArchiveContentsInspected": False,
    }


def read_member_bytes(archive: tarfile.TarFile, members: dict[str, tarfile.TarInfo],
                      relative: str, cap: int) -> bytes:
    info = members.get(relative)
    if info is None:
        raise InspectionError("required_member_missing")
    if info.size > cap:
        raise InspectionError("selected_member_size_limit")
    stream = archive.extractfile(info)
    if stream is None:
        raise InspectionError("selected_member_unreadable")
    with stream:
        data = stream.read(cap + 1)
    if len(data) != info.size or len(data) > cap:
        raise InspectionError("selected_member_size_mismatch")
    return data


def sha256_sri(data: bytes) -> str:
    return "sha256-" + base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


def file_record(path: str, data: bytes, expected_integrity: str | None = None) -> dict[str, object]:
    return {
        "path": path,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "unpkgPerFileIntegrity": expected_integrity,
        "unpkgPerFileIntegrityMatches": (sha256_sri(data) == expected_integrity) if expected_integrity else None,
        "digestScope": "single-file-only-not-whole-package-attestation",
    }


def legal_file_candidate(path: str) -> bool:
    return bool(LICENSE_NAME_RE.fullmatch(PurePosixPath(path).name))


def legal_metadata(path: str, data: bytes) -> dict[str, object]:
    try:
        text = data.decode("utf-8-sig", errors="strict")
        utf8 = True
    except UnicodeDecodeError:
        text = ""
        utf8 = False
    found_ids = sorted(set(SPDX_RE.findall(text)))
    ids = sorted(value for value in found_ids if value in KNOWN_SPDX_IDS)
    unresolved_ids = [redacted_value(value, "unrecognized-spdx-token") for value in found_ids if value not in KNOWN_SPDX_IDS][:16]
    return {
        **file_record(path, data, PINNED_FILE_INTEGRITY.get(path)),
        "utf8Text": utf8,
        "spdxIdentifiersObserved": ids,
        "unresolvedSpdxIdentifierCount": sum(value not in KNOWN_SPDX_IDS for value in found_ids),
        "unresolvedSpdxIdentifierSamples": unresolved_ids,
        "mitPermissionMarkerPresent": "Permission is hereby granted, free of charge" in text,
        "apacheLicenseMarkerPresent": "Apache License" in text,
        "copyrightMarkerPresent": "copyright" in text.lower(),
        "fullTextIncluded": False,
        "licenseApplicability": "unresolved-metadata-only",
    }


def value_type(value: object) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, str):
        return "string"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    return "unsupported"


def value_bytes(value: object) -> bytes:
    if isinstance(value, str):
        return value.encode("utf-8", errors="replace")
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",", ":")).encode("utf-8")


def redacted_value(value: object, reason: str) -> dict[str, object]:
    raw = value_bytes(value)
    return {
        "status": "unresolved",
        "reason": reason,
        "valueType": value_type(value),
        "utf8Bytes": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
    }


def canonical_package_name(value: object) -> str | None:
    if not isinstance(value, str) or len(value.encode("utf-8", errors="replace")) > 214:
        return None
    if value.startswith("@"):
        parts = value[1:].split("/")
        if len(parts) == 2 and all(NPM_SEGMENT_RE.fullmatch(part) for part in parts):
            return "@" + parts[0] + "/" + parts[1]
        return None
    return value if NPM_SEGMENT_RE.fullmatch(value) else None


def canonical_package_path(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    raw = value.encode("utf-8", errors="replace")
    if not raw or len(raw) > 512 or any(byte < 32 or byte == 127 for byte in raw):
        return None
    if "\\" in value or "?" in value or "#" in value or value.startswith("/"):
        return None
    relative = value[2:] if value.startswith("./") else value
    parts = relative.split("/")
    if (not relative or len(parts) > 32 or any(part in ("", ".", "..") for part in parts)
            or any(not PATH_SEGMENT_RE.fullmatch(part) for part in parts)
            or not re.search(r"\.[A-Za-z0-9]{1,12}$", parts[-1])):
        return None
    return "/".join(parts)


def canonical_semver_range(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    raw = value.encode("utf-8", errors="replace")
    if not raw or len(raw) > 256 or any(byte < 32 or byte == 127 for byte in raw):
        return None
    alternatives = value.split("||")
    if not alternatives or len(alternatives) > 16:
        return None
    normalized = []
    for alternative in alternatives:
        tokens = alternative.strip().split()
        if not tokens or len(tokens) > 16 or any(not SEMVER_ATOM_RE.fullmatch(token) for token in tokens):
            return None
        normalized.append(" ".join(tokens))
    return " || ".join(normalized)


def path_projection(value: object) -> dict[str, object]:
    path = canonical_package_path(value)
    if path is not None:
        return {"status": "resolved", "path": path}
    reason = "non-string-path" if not isinstance(value, str) else "unsupported-or-oversized-path"
    return redacted_value(value, reason)


def manifest_map(value: object) -> dict[str, object] | None:
    return value if isinstance(value, dict) else None


def dependency_projection(value: object, optional_meta: object = None) -> dict[str, object]:
    deps = manifest_map(value)
    meta = manifest_map(optional_meta) or {}
    resolved: dict[str, object] = {}
    unresolved: list[dict[str, object]] = []
    unresolved_count = 0
    if deps is None:
        if value is not None:
            unresolved.append(redacted_value(value, "dependency-map-not-object"))
            unresolved_count = 1
        return {"entries": resolved, "unresolvedCount": unresolved_count, "unresolvedSamples": unresolved}
    for raw_name, raw_range in sorted(deps.items(), key=lambda item: str(item[0]))[:512]:
        name = canonical_package_name(raw_name)
        version_range = canonical_semver_range(raw_range)
        if name is None or version_range is None:
            unresolved_count += 1
            if len(unresolved) < 64:
                unresolved.append({
                    "name": redacted_value(raw_name, "invalid-package-key"),
                    "range": redacted_value(raw_range, "unsupported-semver-range"),
                })
            continue
        record: dict[str, object] = {"range": version_range}
        if optional_meta:
            peer_record = meta.get(raw_name)
            if isinstance(peer_record, dict):
                optional = peer_record.get("optional", False)
                if isinstance(optional, bool):
                    record["optional"] = optional
                else:
                    record["optionalStatus"] = redacted_value(optional, "optional-flag-not-boolean")
                    unresolved_count += 1
            elif peer_record is not None:
                record["optionalStatus"] = redacted_value(peer_record, "peer-metadata-not-object")
                unresolved_count += 1
            else:
                record["optional"] = False
        resolved[name] = record
    if len(deps) > 512:
        unresolved_count += len(deps) - 512
    return {"entries": resolved, "unresolvedCount": unresolved_count, "unresolvedSamples": unresolved}


def export_projection(value: object) -> dict[str, object]:
    if isinstance(value, str):
        return path_projection(value)
    if not isinstance(value, dict):
        return redacted_value(value, "export-target-not-string-or-condition-map")
    allowed = {"types", "import", "default", "require", "browser"}
    conditions: dict[str, object] = {}
    unresolved = []
    unresolved_count = 0
    for raw_key, raw_target in sorted(value.items(), key=lambda item: str(item[0]))[:32]:
        if raw_key not in allowed:
            unresolved_count += 1
            if len(unresolved) < 32:
                unresolved.append(redacted_value([raw_key, raw_target], "unsupported-export-condition"))
            continue
        conditions[raw_key] = path_projection(raw_target)
        if conditions[raw_key].get("status") != "resolved":
            unresolved_count += 1
    if len(value) > 32:
        unresolved_count += len(value) - 32
    return {"status": "condition-map", "conditions": conditions,
            "unresolvedCount": unresolved_count, "unresolvedSamples": unresolved}


def package_projection(manifest: dict[str, object]) -> dict[str, object]:
    if manifest.get("name") != PACKAGE_NAME or manifest.get("version") != PACKAGE_VERSION:
        raise InspectionError("package_identity_mismatch")
    raw_exports = manifest.get("exports")
    selected_exports: dict[str, object] = {}
    export_unresolved = 0
    export_samples: list[dict[str, object]] = []
    if isinstance(raw_exports, str):
        selected_exports["."] = path_projection(raw_exports)
        export_unresolved += int(selected_exports["."].get("status") != "resolved")
    elif isinstance(raw_exports, dict):
        export_items = sorted(raw_exports.items(), key=lambda item: str(item[0]))
        for raw_key, raw_target in export_items[:32]:
            key = "." if raw_key == "." else canonical_package_path(raw_key)
            if key is None:
                export_unresolved += 1
                if len(export_samples) < 8:
                    export_samples.append(redacted_value(raw_key, "unsupported-export-subpath"))
                continue
            projected = export_projection(raw_target)
            selected_exports[key] = projected
            export_unresolved += int(projected.get("status") == "unresolved") + int(projected.get("unresolvedCount", 0))
        if len(export_items) > 32:
            export_unresolved += len(export_items) - 32
    elif raw_exports is not None:
        export_unresolved = 1
        export_samples.append(redacted_value(raw_exports, "exports-map-not-string-or-object"))
    raw_license = manifest.get("license")
    if raw_license == "MIT":
        license_record: dict[str, object] = {"status": "recognized-exact-id", "licenseId": "MIT"}
    else:
        license_record = redacted_value(raw_license, "license-not-exact-mit-id")
    paths = {key: path_projection(manifest[key]) if key in manifest else {"status": "not-declared"}
             for key in ("main", "module", "types")}
    deps = dependency_projection(manifest.get("dependencies"))
    peers = dependency_projection(manifest.get("peerDependencies"), manifest.get("peerDependenciesMeta"))
    shape_unresolved = 0
    shape_samples = []
    for key in ("dependencies", "peerDependencies", "exports"):
        raw_value = manifest.get(key)
        valid_shape = isinstance(raw_value, (dict, str)) if key == "exports" else isinstance(raw_value, dict)
        if key in manifest and not valid_shape and (key == "exports" or raw_value is None):
            shape_unresolved += 1
            if len(shape_samples) < 8:
                shape_samples.append(redacted_value(raw_value, "manifest-field-not-object"))
    raw_peer_meta = manifest.get("peerDependenciesMeta")
    if "peerDependenciesMeta" in manifest and not isinstance(raw_peer_meta, dict):
        shape_unresolved += 1
        if len(shape_samples) < 8:
            shape_samples.append(redacted_value(raw_peer_meta, "peer-metadata-not-object"))
    peer_meta_map = manifest_map(raw_peer_meta) or {}
    peer_map = manifest_map(manifest.get("peerDependencies")) or {}
    for raw_key, raw_value in peer_meta_map.items():
        if raw_key not in peer_map:
            shape_unresolved += 1
            if len(shape_samples) < 8:
                shape_samples.append(redacted_value([raw_key, raw_value], "orphan-peer-metadata"))
    return {
        "name": PACKAGE_NAME,
        "version": PACKAGE_VERSION,
        "license": license_record,
        "paths": paths,
        "exportsDeclared": "exports" in manifest,
        "exportsTruncated": isinstance(raw_exports, dict) and len(raw_exports) > 32,
        "selectedSubpathExports": selected_exports,
        "dependencies": deps,
        "peerDependencies": peers,
        "unresolvedMetadataCount": (deps["unresolvedCount"] + peers["unresolvedCount"]
                                     + sum(v.get("status") == "unresolved" for v in paths.values())
                                     + export_unresolved + int(license_record.get("status") == "unresolved")
                                     + shape_unresolved),
        "unresolvedMetadataSamples": (shape_samples + export_samples)[:16],
        "metadataProjectionComplete": False,
        "metadataProjectionScope": "fixed identity, license, entry paths, selected exports and dependency fields only",
        "packageScriptsReturned": False,
    }


def exported_names(source: str) -> dict[str, object]:
    """Return bounded identifier evidence, not source text or a complete parse."""
    raw_size = len(source.encode("utf-8", errors="strict"))
    if raw_size > MAX_EXPORT_SCAN_BYTES:
        return {"scanState": "source-byte-limit", "exportNameCountObserved": 0,
                "exportTokenCountObserved": 0, "exportScanTruncated": True,
                "exportNames": [], "exportNamesTruncated": False,
                "oversizedExportNameCountObserved": 0, "oversizedExportNameSamples": [],
                "oversizedExportNameSamplesTruncated": False,
                "superpositionIdentifierObserved": None, "superposeIdentifierObserved": None,
                "unresolvedExportCount": 1, "exportParseComplete": False,
                "parser": "bounded-token-scan-not-a-complete-ecmascript-parser", "sourceBodyIncluded": False}
    masked = list(source)
    unresolved = 0
    i = 0
    n = len(source)
    last_sig_char = ""
    last_word = ""

    def slash_can_start_regex() -> bool:
        if not last_sig_char or last_sig_char in "=(:,[!&|?{;>\n\r":
            return True
        return last_word in {"return", "throw", "case", "delete", "void", "typeof", "instanceof", "in", "of", "yield", "await"}

    while i < n:
        ch = source[i]
        if ch in ("'", '"', '`'):
            quote = ch
            start = i
            i += 1
            while i < n:
                if source[i] == "\\":
                    i += 2
                    continue
                if source[i] == quote:
                    i += 1
                    break
                i += 1
            else:
                unresolved += 1
            for j in range(start, min(i, n)):
                if source[j] not in "\r\n":
                    masked[j] = " "
            last_sig_char = "literal"
            last_word = ""
            continue
        if ch == "/" and i + 1 < n and source[i + 1] in ("/", "*"):
            start = i
            if source[i + 1] == "/":
                i += 2
                while i < n and source[i] not in "\r\n":
                    i += 1
            else:
                close = source.find("*/", i + 2)
                if close < 0:
                    i = n
                    unresolved += 1
                else:
                    i = close + 2
            for j in range(start, min(i, n)):
                if source[j] not in "\r\n":
                    masked[j] = " "
            continue
        if ch == "/" and slash_can_start_regex():
            start = i
            i += 1
            in_class = False
            closed = False
            while i < n:
                if source[i] == "\\":
                    i += 2
                    continue
                if source[i] in "\r\n":
                    break
                if source[i] == "[":
                    in_class = True
                elif source[i] == "]":
                    in_class = False
                elif source[i] == "/" and not in_class:
                    i += 1
                    while i < n and source[i].isalpha():
                        i += 1
                    closed = True
                    break
                i += 1
            if not closed:
                unresolved += 1
            for j in range(start, min(i, n)):
                if source[j] not in "\r\n":
                    masked[j] = " "
            last_sig_char = "literal"
            last_word = ""
            continue
        if (ch.isascii() and ch.isalpha()) or ch in "_$":
            start = i
            i += 1
            while i < n and ((source[i].isascii() and source[i].isalnum()) or source[i] in "_$"):
                i += 1
            last_sig_char = "identifier"
            last_word = source[start:i]
            continue
        if not ch.isspace():
            last_sig_char = ch
            last_word = ""
        i += 1
    code = "".join(masked)
    names: set[str] = set()
    oversized_names: set[tuple[int, str]] = set()
    oversized_samples: list[dict[str, object]] = []
    export_token_count = 0
    malformed = 0
    token_scan_truncated = False

    def add_export_name(name: str) -> None:
        encoded = name.encode("ascii")
        if len(encoded) > MAX_EXPORT_IDENTIFIER_BYTES:
            descriptor = (len(encoded), hashlib.sha256(encoded).hexdigest())
            if descriptor not in oversized_names:
                oversized_names.add(descriptor)
                if len(oversized_samples) < MAX_OVERSIZED_EXPORT_SAMPLES:
                    oversized_samples.append({"status": "redacted-overlong-export-identifier",
                                              "utf8Bytes": descriptor[0], "sha256": descriptor[1]})
            return
        names.add(name)

    for match in re.finditer(r"(?<![A-Za-z0-9_$])export\b", code, re.ASCII):
        if export_token_count >= MAX_EXPORT_TOKENS:
            token_scan_truncated = True
            malformed += 1
            break
        export_token_count += 1
        pos = match.end()
        while pos < n and code[pos].isspace():
            pos += 1
        if code.startswith("default", pos) and (pos + 7 == n or not re.match(r"[A-Za-z0-9_$]", code[pos + 7])):
            add_export_name("default")
            continue
        if code.startswith("async", pos) and (pos + 5 == n or not re.match(r"[A-Za-z0-9_$]", code[pos + 5])):
            pos += 5
            while pos < n and code[pos].isspace():
                pos += 1
        declaration = EXPORT_DECLARATION_RE.match(code, pos)
        if declaration:
            add_export_name(declaration.group(1))
            continue
        if pos >= n or code[pos] != "{":
            malformed += 1
            continue
        close = code.find("}", pos + 1, min(n, pos + 65537))
        if close < 0:
            malformed += 1
            continue
        block = code[pos + 1:close]
        for part in block.split(","):
            token = part.strip()
            if not token:
                continue
            fields = re.split(r"\s+as\s+", token)
            if len(fields) in (1, 2) and all(re.fullmatch(r"[A-Za-z_$][A-Za-z0-9_$]*", field.strip()) for field in fields):
                add_export_name(fields[-1].strip())
            else:
                malformed += 1
    ordered = sorted(names)
    return {
        "scanState": "partial-export-token-evidence" if export_token_count and not (malformed or unresolved or token_scan_truncated)
                     else "partial-or-not-found-unknown",
        "exportTokenCountObserved": export_token_count,
        "exportScanTruncated": token_scan_truncated,
        "exportNameCountObserved": len(ordered) + len(oversized_names),
        "exportNames": ordered[:MAX_EXPORT_NAMES],
        "exportNamesTruncated": len(ordered) > MAX_EXPORT_NAMES,
        "oversizedExportNameCountObserved": len(oversized_names),
        "oversizedExportNameSamples": oversized_samples,
        "oversizedExportNameSamplesTruncated": len(oversized_names) > len(oversized_samples),
        "superpositionIdentifierObserved": True if "Superposition" in names else None,
        "superposeIdentifierObserved": True if "superpose" in names else None,
        "unresolvedExportCount": malformed + unresolved,
        "exportParseComplete": False,
        "parser": "bounded-token-scan-not-a-complete-ecmascript-parser",
        "sourceBodyIncluded": False,
    }


def source_imports(source: str) -> tuple[list[tuple[str, str]], list[dict[str, str]]]:
    imports: list[tuple[str, str]] = []
    unresolved: list[dict[str, str]] = []
    seen = set()
    static_match_count = 0
    for match in STATIC_IMPORT_RE.finditer(source):
        static_match_count += 1
        specifier = match.group(2)
        key = ("static", specifier)
        if key not in seen:
            imports.append(key)
            seen.add(key)
    for match in DYNAMIC_IMPORT_RE.finditer(source):
        if match.group(2):
            key = ("dynamic", match.group(2))
            if key not in seen:
                imports.append(key)
                seen.add(key)
        else:
            unresolved.append({"kind": "dynamic", "reason": "nonliteral-dynamic-import"})
    for match in REQUIRE_RE.finditer(source):
        if match.group(2):
            key = ("require", match.group(2))
            if key not in seen:
                imports.append(key)
                seen.add(key)
        else:
            unresolved.append({"kind": "require", "reason": "nonliteral-require"})
    dynamic_count = len(re.findall(r"\bimport\s*\(", source))
    if dynamic_count > len(list(DYNAMIC_IMPORT_RE.finditer(source))):
        unresolved.append({"kind": "dynamic", "reason": "unparsed-dynamic-import-syntax"})
    require_count = len(re.findall(r"\brequire\s*\(", source))
    if require_count > len(list(REQUIRE_RE.finditer(source))):
        unresolved.append({"kind": "require", "reason": "unparsed-require-syntax"})
    static_lines = [line for line in source.splitlines()
                    if re.match(r"^\s*import\b", line) and not re.match(r"^\s*import\s*(?:\(|\.)", line)]
    if len(static_lines) > static_match_count:
        unresolved.append({"kind": "static", "reason": "unparsed-static-import-syntax"})
    reexport_lines = [line for line in source.splitlines()
                      if re.match(r"^\s*export\b", line) and re.search(r"\bfrom\s*[\"']", line)]
    parsed_reexports = re.findall(r"(?m)^\s*export\b[^;'\"]*\bfrom\s*[\"'][^\"']+[\"']", source)
    if len(reexport_lines) > len(parsed_reexports):
        unresolved.append({"kind": "static", "reason": "unparsed-reexport-syntax"})
    return imports, unresolved


def canonical_import_specifier(specifier: object) -> tuple[str, str, str | None] | None:
    if not isinstance(specifier, str):
        return None
    raw = specifier.encode("utf-8", errors="replace")
    if not raw or len(raw) > 512 or any(byte < 32 or byte == 127 for byte in raw):
        return None
    if "\\" in specifier or "?" in specifier or "#" in specifier:
        return None
    if specifier.startswith(("./", "../")):
        parts = specifier.split("/")
        leading = 1 if parts[0] == "." else 0
        if parts[0] == "..":
            while leading < len(parts) and parts[leading] == "..":
                leading += 1
        tail = parts[leading:]
        if (len(parts) > 32 or not tail or any(not IMPORT_PATH_SEGMENT_RE.fullmatch(part) or part in (".", "..")
                                               for part in tail)):
            return None
        return "relative", specifier, None
    if NODE_BUILTIN_RE.fullmatch(specifier):
        return "external", specifier, specifier.split("/", 1)[0]
    parts = specifier.split("/")
    if specifier.startswith("@"):
        if len(parts) < 2:
            return None
        name = canonical_package_name("/".join(parts[:2]))
        subpath_parts = parts[2:]
    else:
        name = canonical_package_name(parts[0])
        subpath_parts = parts[1:]
    if name is None or len(subpath_parts) > 30:
        return None
    if any(not IMPORT_PATH_SEGMENT_RE.fullmatch(part) or part in (".", "..") for part in subpath_parts):
        return None
    package = name
    return "external", specifier, package


def inspect_selected_entry(members: dict[str, tarfile.TarInfo], archive: tarfile.TarFile,
                           manifest: dict[str, object], entry: str) -> dict[str, object]:
    """Inspect one selected bundle only; relative imports are recorded but never read."""
    if entry not in members:
        return {"entryPath": entry, "state": "entry-missing", "sourceBodyIncluded": False,
                "externalImports": [], "internalImportsNotRead": [], "unresolvedEdges": [],
                "externalDependencyClosureComplete": False}
    try:
        raw = read_member_bytes(archive, members, entry, MAX_SELECTED_MEMBER_BYTES)
        source = raw.decode("utf-8", errors="strict")
    except (InspectionError, UnicodeDecodeError) as exc:
        code = exc.code if isinstance(exc, InspectionError) else "module_not_utf8"
        return {"entryPath": entry, "state": code, "sourceBodyIncluded": False,
                "externalImports": [], "internalImportsNotRead": [], "unresolvedEdges": [],
                "externalDependencyClosureComplete": False}
    dependencies = dependency_projection(manifest.get("dependencies"))["entries"]
    peers = dependency_projection(manifest.get("peerDependencies"), manifest.get("peerDependenciesMeta"))["entries"]
    imports, parse_issues = source_imports(source)
    truncated = len(imports) > MAX_IMPORT_EDGES
    external: list[dict[str, object]] = []
    internal: list[dict[str, object]] = []
    unresolved: list[dict[str, object]] = []
    unresolved_count = len(parse_issues)
    unresolved_count_complete = True
    for issue in parse_issues[:64]:
        unresolved.append({"kind": issue.get("kind", "unknown"), "reason": issue.get("reason", "unparsed-import")})
    for kind, specifier in imports[:MAX_IMPORT_EDGES]:
        parsed = canonical_import_specifier(specifier)
        if parsed is None:
            unresolved_count += 1
            unresolved.append({"kind": kind, "reason": "unsupported-import-specifier",
                               "specifierMetadata": redacted_value(specifier, "unsupported-import-specifier")})
        else:
            category, safe_specifier, package = parsed
            if category == "relative":
                internal.append({"kind": kind, "specifier": safe_specifier, "read": False,
                                 "reason": "single-entry-scope"})
            else:
                external.append({"kind": kind, "specifier": safe_specifier, "packageName": package,
                                 "declaredProductionDependency": package in dependencies,
                                 "declaredPeerDependency": package in peers, "fetched": False})
        if len(unresolved) >= 64:
            unresolved_count_complete = False
            break
    if truncated:
        unresolved_count += len(imports) - MAX_IMPORT_EDGES
    external.sort(key=lambda row: (str(row["packageName"]), str(row["specifier"]), str(row["kind"])))
    internal.sort(key=lambda row: (row["specifier"], row["kind"]))
    return {
        "entryPath": entry,
        "state": "one-entry-static-edge-scan",
        "bytes": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "exportFacts": exported_names(source),
        "importCountObserved": min(len(imports), MAX_IMPORT_EDGES),
        "importScanTruncated": truncated,
        "externalImports": external,
        "internalImportsNotRead": internal,
        "unresolvedEdgeCountObserved": unresolved_count,
        "unresolvedEdgeCountComplete": unresolved_count_complete,
        "unresolvedEdgesTruncated": (unresolved_count > len(unresolved) or not unresolved_count_complete),
        "unresolvedEdges": unresolved,
        "sourceBodyIncluded": False,
        "externalDependencyClosureComplete": False,
        "scanner": "bounded-regex-import-and-partial-export-token-evidence; not a complete JavaScript parser",
    }


def projected_target_paths(projected: object) -> list[str]:
    """Extract only already-canonical package paths from a bounded projection."""
    if not isinstance(projected, dict):
        return []
    if projected.get("status") == "resolved" and isinstance(projected.get("path"), str):
        return [projected["path"]]
    if projected.get("status") == "condition-map" and isinstance(projected.get("conditions"), dict):
        result: list[str] = []
        for value in list(projected["conditions"].values())[:8]:
            result.extend(projected_target_paths(value))
        return result
    return []


def inspect_package_bytes(raw: bytes, *, expected_sri: str = PACKAGE_SRI,
                          expected_file_count: int = EXPECTED_FILE_COUNT,
                          expected_unpacked_bytes: int = EXPECTED_UNPACKED_BYTES,
                          member_size_cap: int = MAX_MEMBER_BYTES,
                          selected_entries: tuple[str, ...] = ENTRY_PATHS,
                          pinned_integrity: dict[str, str] | None = None) -> dict[str, object]:
    if selected_entries != ENTRY_PATHS:
        raise InspectionError("selected_entry_scope_rejected")
    if len(raw) > MAX_TARBALL_BYTES:
        raise InspectionError("npm_archive_byte_limit")
    actual_sri = "sha512-" + base64.b64encode(hashlib.sha512(raw).digest()).decode("ascii")
    if actual_sri != expected_sri or not sri_matches(raw, expected_sri):
        raise InspectionError("npm_archive_sri_mismatch")
    expanded = bounded_gzip_expand(raw)
    archive, members, inventory = index_tar_members(
        expanded, expected_files=expected_file_count,
        expected_unpacked_bytes=expected_unpacked_bytes,
        member_size_cap=member_size_cap,
    )
    pinned_integrity = PINNED_FILE_INTEGRITY if pinned_integrity is None else pinned_integrity
    try:
        package_json_bytes = read_member_bytes(archive, members, "package.json", MAX_PACKAGE_JSON_BYTES)
        package_json_record = file_record("package.json", package_json_bytes, pinned_integrity.get("package.json"))
        package_json = json.loads(package_json_bytes.decode("utf-8", errors="strict"))
        if not isinstance(package_json, dict):
            raise InspectionError("package_manifest_shape")
        projected_package = package_projection(package_json)
        entry_records = []
        for path in selected_entries:
            raw_module = read_member_bytes(archive, members, path, MAX_SELECTED_MEMBER_BYTES)
            entry_records.append(file_record(path, raw_module, pinned_integrity.get(path)))
        entry_analysis = inspect_selected_entry(members, archive, package_json, selected_entries[0])
        module_field = projected_package.get("paths", {}).get("module", {})
        module_path = module_field.get("path") if isinstance(module_field, dict) else None
        export_targets = []
        export_map = projected_package.get("selectedSubpathExports", {})
        if isinstance(export_map, dict):
            for value in list(export_map.values())[:32]:
                export_targets.extend(projected_target_paths(value))
        entry_analysis["manifestEntryBinding"] = {
            "moduleFieldMatchesSelectedEntry": (module_path == selected_entries[0]) if isinstance(module_path, str) else None,
            "packageExportTargetMatchesSelectedEntry": True if selected_entries[0] in export_targets else None,
            "selectedEntryPubliclyBound": True if (module_path == selected_entries[0] or selected_entries[0] in export_targets) else None,
            "bindingBasis": "positive-only-package-json-module-or-export-path-match",
        }
        license_paths = sorted(path for path in members if legal_file_candidate(path))
        license_records = []
        license_total = 0
        for path in license_paths[:MAX_LICENSE_FILES]:
            info = members[path]
            if info.size > MAX_LICENSE_FILE_BYTES or license_total + info.size > MAX_LICENSE_TOTAL_BYTES:
                license_records.append({"path": path, "bytes": info.size, "status": "size-limit-unread", "fullTextIncluded": False})
                continue
            raw_document = read_member_bytes(archive, members, path, MAX_LICENSE_FILE_BYTES)
            license_total += len(raw_document)
            license_records.append(legal_metadata(path, raw_document))
        return {
            "schema": "crystaldeveloper.ngl-static-package-inspection.v1",
            "state": "captured-static-metadata-only-not-runtime-qualified",
            "runtimeQualified": False,
            "solverQualified": False,
            "routeAdmitted": False,
            "package": {
                "name": PACKAGE_NAME,
                "version": PACKAGE_VERSION,
                "tarballURL": PACKAGE_URL,
                "expectedSRI": expected_sri,
                "observedSRI": actual_sri,
                "sriMatches": True,
                "archiveBytes": len(raw),
                "archiveSha256": hashlib.sha256(raw).hexdigest(),
                **inventory,
            },
            "packageManifest": {**package_json_record, "projection": projected_package, "bodyIncluded": False},
            "selectedEntryFiles": entry_records,
            "selectedEntryAnalysis": entry_analysis,
            "licenseCandidates": {
                "candidatePathCount": len(license_paths),
                "pathsTruncated": len(license_paths) > MAX_LICENSE_FILES,
                "files": license_records,
                "legalApplicability": "unresolved-package-metadata-only",
                "dependencyNoticesComplete": False,
            },
            "limits": {
                "archiveMembersWrittenToDisk": False,
                "packageCodeExecuted": False,
                "packageInstalled": False,
                "sourceBodiesIncluded": False,
                "declarationBodiesIncluded": False,
                "documentBodiesIncluded": False,
                "unpkgDigestsArePerFileNotWholeArchiveAttestation": True,
                "fullDependencyClosureComplete": False,
                "runtimeOrScientificQualification": False,
                "algorithmSpecificLicenseClaim": "none-inferred; review actual notices and unresolved external imports",
            },
        }
    finally:
        archive.close()


def write_report(output_root: Path, report: dict[str, object]) -> None:
    encoded = json.dumps(report, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
    if len(encoded) > MAX_REPORT_BYTES:
        raise InspectionError("report_byte_limit")
    (output_root / "report.json").write_bytes(encoded)


def main() -> int:
    identity = hosted_gate()
    repository_root = actual_repository_root(Path(__file__))
    workspace = resolve_workspace_root(os.environ.get("GITHUB_WORKSPACE", ""), repository_root)
    output_root = prepare_output_directory(workspace)
    deadline = time.monotonic() + REQUEST_DEADLINE_SECONDS
    try:
        raw = fetch_pinned_archive(deadline)
        report = inspect_package_bytes(
            raw,
            expected_sri=PACKAGE_SRI,
            expected_file_count=EXPECTED_FILE_COUNT,
            expected_unpacked_bytes=EXPECTED_UNPACKED_BYTES,
            member_size_cap=MAX_MEMBER_BYTES,
            selected_entries=ENTRY_PATHS,
            pinned_integrity=PINNED_FILE_INTEGRITY,
        )
        report["focus"] = {
            "purpose": "static-package-export-and-import-metadata-only",
            "targetPublicIdentifiers": ["Superposition", "superpose"],
            "targetIdentifiersNotObservedAreUnknown": True,
            "runtimeQualified": False,
            "solverQualified": False,
            "routeAdmitted": False,
        }
        report["runIdentity"] = identity
        report["retrieval"] = {
            "hostedGitHubRunnerOnly": True,
            "redirectsFollowed": False,
            "rawArchivePersisted": False,
            "packageContentsPersisted": False,
            "archiveDigestVerifiedBeforeDecompression": True,
        }
        write_report(output_root, report)
        return 0
    except Exception as exc:
        code = exc.code if isinstance(exc, InspectionError) else "inspection_failed"
        failure = {
            "schema": "crystaldeveloper.ngl-static-package-inspection.v1",
            "state": "bounded-inspection-failed",
            "errorCode": code,
            "runIdentity": identity,
            "packageCodeExecuted": False,
            "packageInstalled": False,
            "sourceBodiesIncluded": False,
            "declarationBodiesIncluded": False,
            "documentBodiesIncluded": False,
            "runtimeQualified": False,
            "solverQualified": False,
            "routeAdmitted": False,
        }
        write_report(output_root, failure)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
