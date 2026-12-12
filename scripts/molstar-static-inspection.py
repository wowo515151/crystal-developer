#!/usr/bin/env python3
"""Inert proposal: bounded Mol* package metadata/import scan on hosted CI only."""
from __future__ import annotations

import base64
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request

REPOSITORY = "wowo515151/crystal-developer"
WORKFLOW_PATH = ".github/workflows/molstar-static-inspection.yml"
PACKAGE_NAME = "molstar"
PACKAGE_VERSION = "5.13.0"
PACKAGE_URL = "https://registry.npmjs.org/molstar/-/molstar-5.13.0.tgz"
PACKAGE_SRI = "sha512-pMXXhPGkbjYeZwPbHSTvQmUJ+wXpLVphDF0n90piy1OtYrUCCr6Z3MFqWjV6Kjcd44hU0U2myQMnPulb4MC1FQ=="
EXPECTED_FILE_COUNT = 6508
EXPECTED_UNPACKED_BYTES = 84399386
MAX_TARBALL_BYTES = 48 * 1024 * 1024
MAX_EXPANDED_TAR_BYTES = 96 * 1024 * 1024
MAX_TAR_MEMBERS = 14000
MAX_MEMBER_BYTES = 24 * 1024 * 1024
MAX_SELECTED_MEMBER_BYTES = 4 * 1024 * 1024
MAX_PACKAGE_JSON_BYTES = 1024 * 1024
MAX_LICENSE_FILES = 128
MAX_LICENSE_FILE_BYTES = 512 * 1024
MAX_LICENSE_TOTAL_BYTES = 2 * 1024 * 1024
MAX_MODULES = 512
MAX_MODULE_TOTAL_BYTES = 24 * 1024 * 1024
MAX_IMPORT_EDGES = 4096
MAX_REPORT_BYTES = 4 * 1024 * 1024
HTTP_TIMEOUT_SECONDS = 25
REQUEST_DEADLINE_SECONDS = 90
CHUNK_BYTES = 64 * 1024

ENTRY_PATHS = (
    "lib/mol-math/linear-algebra/3d/tm-align.js",
    "lib/mol-model/structure/structure/util/tm-align.js",
)
PINNED_FILE_INTEGRITY = {
    "package.json": "sha256-a1S/oQ2Q4rqmNG4hgmeJUxu8B0ZPaqH7eCO5VSjizWg=",
    "LICENSE": "sha256-qkKQDG6nv88i0lpMNpAl4BpSbGZQH9kZP5qK7O56B1M=",
    "lib/mol-math/linear-algebra/3d/tm-align.js": "sha256-t6YHjkqut0CjeV90yIGad9c2RzfYQEJzQjlOZgwhucg=",
    "lib/mol-model/structure/structure/util/tm-align.js": "sha256-rgwr9PjxqgdPnF/+hC9BNRxWgcdTSP1Xd2dt3OcBRyQ=",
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
EXPORT_DECL_RE = re.compile(r"(?m)^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)")
EXPORT_BLOCK_RE = re.compile(r"(?m)^\s*export\s*\{([^}]{0,8192})\}\s*(?:from\s*[\"'][^\"']+[\"'])?\s*;?")
DEFAULT_EXPORT_RE = re.compile(r"(?m)^\s*export\s+default\b")
SPDX_RE = re.compile(r"SPDX-License-Identifier:\s*([A-Za-z0-9.+-]+)", re.I)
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
            or parsed.path != "/molstar/-/molstar-5.13.0.tgz"
            or parsed.query or parsed.fragment or parsed.username or parsed.password):
        raise InspectionError("package_url_not_pinned")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    request = urllib.request.Request(PACKAGE_URL, headers={
        "User-Agent": "CrystalDeveloper-Molstar-static-inspector/1.0",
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
    subpaths = (
        "./lib/mol-math/linear-algebra/3d/tm-align",
        "./lib/mol-model/structure/structure/util/tm-align",
    )
    exports = manifest_map(manifest.get("exports")) or {}
    selected_exports = {
        path: export_projection(exports[path]) if path in exports else {"status": "not-declared"}
        for path in subpaths
    }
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
        if key in manifest and (not isinstance(raw_value, dict)) and (key == "exports" or raw_value is None):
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
    export_unresolved = sum(
        int(value.get("unresolvedCount", 0)) + int(value.get("status") == "unresolved")
        for value in selected_exports.values()
    )
    return {
        "name": PACKAGE_NAME,
        "version": PACKAGE_VERSION,
        "license": license_record,
        "paths": paths,
        "exportsDeclared": "exports" in manifest,
        "selectedSubpathExports": selected_exports,
        "dependencies": deps,
        "peerDependencies": peers,
        "unresolvedMetadataCount": (deps["unresolvedCount"] + peers["unresolvedCount"]
                                     + sum(v.get("status") == "unresolved" for v in paths.values())
                                     + export_unresolved + int(license_record.get("status") == "unresolved")
                                     + shape_unresolved),
        "unresolvedMetadataSamples": shape_samples,
        "metadataProjectionComplete": False,
        "metadataProjectionScope": "fixed identity, license, entry paths, selected exports and dependency fields only",
        "packageScriptsReturned": False,
    }


def exported_names(source: str) -> list[str]:
    names = set(EXPORT_DECL_RE.findall(source))
    for block in EXPORT_BLOCK_RE.findall(source):
        for part in block.split(","):
            fields = re.split(r"\s+as\s+", part.strip())
            if fields and re.fullmatch(r"[A-Za-z_$][\w$]*", fields[-1]):
                names.add(fields[-1])
    if DEFAULT_EXPORT_RE.search(source):
        names.add("default")
    return sorted(names)[:256]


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


def resolve_relative(owner: str, specifier: str, member_paths: set[str]) -> tuple[str | None, str]:
    if (not specifier.startswith(("./", "../")) or "\\" in specifier
            or "?" in specifier or "#" in specifier):
        return None, "relative_specifier_shape_rejected"
    target = posixpath.normpath(posixpath.join(posixpath.dirname(owner), specifier))
    if target.startswith("../") or target == ".." or target.startswith("/"):
        return None, "relative_path_escapes_package"
    candidates = [target]
    if not PurePosixPath(target).suffix:
        candidates.extend((target + ".js", target + ".mjs", target + ".cjs", target + "/index.js"))
    matches = [value for value in candidates if value in member_paths]
    if len(matches) == 1:
        return matches[0], "relative-package-module"
    if len(matches) > 1:
        return None, "relative_path_ambiguous"
    return None, "relative_target_missing"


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


def build_import_graph(members: dict[str, tarfile.TarInfo], archive: tarfile.TarFile,
                       manifest: dict[str, object], entries: tuple[str, ...] = ENTRY_PATHS):
    available = set(members)
    dependencies = dependency_projection(manifest.get("dependencies"))["entries"]
    peers = dependency_projection(manifest.get("peerDependencies"), manifest.get("peerDependenciesMeta"))["entries"]
    exports = manifest.get("exports") if isinstance(manifest.get("exports"), dict) else {}
    queue = list(entries)
    visited: dict[str, dict[str, object]] = {}
    internal_edges: list[dict[str, str]] = []
    external_edges: list[dict[str, object]] = []
    unresolved: list[dict[str, object]] = []
    total_bytes = 0
    edge_count = 0
    while queue:
        path = queue.pop(0)
        if path in visited:
            continue
        if path not in available:
            unresolved.append({"from": "<entry>", "specifier": path, "reason": "entry_or_module_missing"})
            continue
        if len(visited) >= MAX_MODULES:
            unresolved.append({"from": path, "specifier": "", "reason": "module_count_limit"})
            break
        try:
            raw = read_member_bytes(archive, members, path, MAX_SELECTED_MEMBER_BYTES)
            source = raw.decode("utf-8", errors="strict")
        except (InspectionError, UnicodeDecodeError) as exc:
            code = exc.code if isinstance(exc, InspectionError) else "module_not_utf8"
            unresolved.append({"from": path, "specifier": "", "reason": code})
            continue
        total_bytes += len(raw)
        if total_bytes > MAX_MODULE_TOTAL_BYTES:
            unresolved.append({"from": path, "specifier": "", "reason": "module_total_byte_limit"})
            break
        visited[path] = {
            "path": path,
            "bytes": len(raw),
            "sha256": hashlib.sha256(raw).hexdigest(),
            "exportNames": exported_names(source),
            "sourceBodyIncluded": False,
        }
        imports, parse_issues = source_imports(source)
        unresolved.extend({"from": path, **issue} for issue in parse_issues)
        for kind, specifier in imports:
            edge_count += 1
            if edge_count > MAX_IMPORT_EDGES:
                unresolved.append({"from": path, "kind": kind, "reason": "import_edge_limit"})
                queue.clear()
                break
            parsed_specifier = canonical_import_specifier(specifier)
            if parsed_specifier is None:
                unresolved.append({
                    "from": path, "kind": kind, "reason": "unsupported-import-specifier",
                    "specifierMetadata": redacted_value(specifier, "unsupported-import-specifier"),
                })
                continue
            category, safe_specifier, package = parsed_specifier
            if category == "relative":
                target, reason = resolve_relative(path, specifier, available)
                if target is None:
                    unresolved.append({
                        "from": path, "kind": kind, "reason": reason,
                        "specifierMetadata": redacted_value(specifier, reason),
                    })
                elif not target.lower().endswith((".js", ".mjs", ".cjs")):
                    unresolved.append({
                        "from": path, "kind": kind, "reason": "non_javascript_internal_resource",
                        "specifier": safe_specifier,
                    })
                else:
                    internal_edges.append({"from": path, "specifier": safe_specifier, "kind": kind, "to": target})
                    if target not in visited:
                        queue.append(target)
            elif package == PACKAGE_NAME:
                subpath = "." if safe_specifier == PACKAGE_NAME else "./" + safe_specifier[len(PACKAGE_NAME) + 1:]
                target = None
                if subpath in exports:
                    export_value = exports[subpath]
                    choices = [export_value] if isinstance(export_value, str) else [
                        export_value[key] for key in ("import", "default", "require", "browser", "types")
                        if isinstance(export_value, dict) and key in export_value
                    ]
                    for choice in choices:
                        candidate = canonical_package_path(choice)
                        if candidate is not None and candidate in available:
                            target = candidate
                            break
                if target:
                    internal_edges.append({"from": path, "specifier": safe_specifier, "kind": kind, "to": target})
                    if target not in visited:
                        queue.append(target)
                else:
                    unresolved.append({
                        "from": path, "specifier": safe_specifier, "kind": kind,
                        "reason": "self_package_path_unresolved_or_not_exported",
                    })
            else:
                external_edges.append({
                    "from": path,
                    "specifier": safe_specifier,
                    "kind": kind,
                    "packageName": package,
                    "declaredProductionDependency": package in dependencies,
                    "declaredPeerDependency": package in peers,
                    "fetched": False,
                })
    external_edges.sort(key=lambda row: (str(row["packageName"]), str(row["specifier"]), str(row["from"])))
    internal_edges.sort(key=lambda row: (row["from"], row["specifier"], row["to"]))
    unresolved.sort(key=lambda row: (str(row.get("from", "")), str(row.get("reason", "")), str(row.get("kind", ""))))
    return {
        "entryPaths": list(entries),
        "modules": [visited[path] for path in sorted(visited)],
        "moduleCount": len(visited),
        "moduleBytesScanned": total_bytes,
        "internalEdges": internal_edges,
        "externalImportsUnresolved": external_edges,
        "unresolvedEdges": unresolved,
        "internalTraversalNoReportedUnresolvedEdges": not unresolved and len(visited) > 0,
        "completenessBasis": "bounded-regex-analysis; not proof of complete JavaScript parsing",
        "externalDependencyClosureComplete": False,
        "scanner": "bounded-regex-edge-discovery; not a complete JavaScript parser",
        "sourceBodiesIncluded": False,
    }


def inspect_package_bytes(raw: bytes, *, expected_sri: str = PACKAGE_SRI,
                          expected_file_count: int = EXPECTED_FILE_COUNT,
                          expected_unpacked_bytes: int = EXPECTED_UNPACKED_BYTES,
                          member_size_cap: int = MAX_MEMBER_BYTES,
                          selected_entries: tuple[str, ...] = ENTRY_PATHS,
                          pinned_integrity: dict[str, str] | None = None) -> dict[str, object]:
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
        closure = build_import_graph(members, archive, package_json, selected_entries)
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
            "schema": "crystaldeveloper.molstar-static-package-inspection.v1",
            "state": "captured-static-metadata-only-not-runtime-qualified",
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
            "importClosure": closure,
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
    workspace_text = os.environ.get("GITHUB_WORKSPACE", "")
    if not workspace_text or not Path(workspace_text).is_absolute():
        raise InspectionError("workspace_path_invalid")
    workspace = Path(workspace_text).resolve()
    output_root = workspace / ".runtime" / "molstar-static-inspection"
    output_root.mkdir(parents=True, exist_ok=False)
    deadline = time.monotonic() + REQUEST_DEADLINE_SECONDS
    try:
        raw = fetch_pinned_archive(deadline)
        report = inspect_package_bytes(raw)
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
            "schema": "crystaldeveloper.molstar-static-package-inspection.v1",
            "state": "bounded-inspection-failed",
            "errorCode": code,
            "runIdentity": identity,
            "packageCodeExecuted": False,
            "packageInstalled": False,
            "sourceBodiesIncluded": False,
        }
        write_report(output_root, failure)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
