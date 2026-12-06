#!/usr/bin/env python3
"""Gated, in-memory metadata inspection for one pinned GANSU-Lite tree.

This tool is designed for a future, separately authorized GitHub-hosted run.
It never writes upstream text, executes it, compiles it, or fetches runtime/WASM
payloads. Its JSON output contains bounded identifiers and integrity metadata.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

OWNER = "Yasuaki-Ito"
REPO = "GANSU-Lite"
COMMIT = "58237bc616e9795f393b3d5272805ecef6d377ad"
TREE = "9798eac61315517255e05cc1faac9a2c8c477434"
API_ROOT = f"https://api.github.com/repos/{OWNER}/{REPO}"
TREE_ENTRY_COUNT = 247
MAX_TREE_BYTES = 2 * 1024 * 1024
MAX_FILES = 12
MAX_FILE_BYTES = 128 * 1024
MAX_TOTAL_SOURCE_BYTES = 256 * 1024
MAX_REPORT_BYTES = 64 * 1024
MAX_RESPONSE_BYTES = MAX_FILE_BYTES * 2 + 8192
TIMEOUT_SECONDS = 20

# Exact regular text files selected from the pinned tree metadata. The worker
# bundle and WASM identities are reported as un-fetched metadata only below.
FILES: dict[str, tuple[str, int]] = {
    "LICENSE": ("61618c53386a9834e13107cfcd521b65dab154a3", 1498),
    "README.md": ("65c89b93088a57951c74facc424220100c91f1a0", 9712),
    "package.json": ("f9f2bc4b2abd9f208b446c78c6b47055be014c35", 412),
    "src/ui/app.ts": ("47a798fecb2f953f2244b53ae7d792165248c0b5", 111690),
    "src/core/scfWorker.ts": ("321cfae9dc71236088fc4eafa959bc4509efc860", 33508),
    "src/core/eriWasm.ts": ("83e54d652d1c9c9e387b83911ce6bcf0a224dd41", 39637),
    "src/core/basisSet.ts": ("b5066eae02b37b9c3f842f4cf840e7e57dc73905", 4930),
    "src/core/types.ts": ("62933d3ccffc5fe402716869179c0a02c9d0f87e", 637),
    "vite.config.ts": ("6ae27c4887eb1dbdcbf6bcd67c6d959a2eaad314", 822),
    "wasm-eri/Cargo.toml": ("3640ff00670297562aef421be933632efc9c9ac1", 175),
    "wasm-eri/Cargo.lock": ("a84cf63b6fff80b56330ccd619d9b65f46e05d4e", 2981),
}

UNFETCHED_ASSETS = {
    "docs/assets/scfWorker-DAwE98cC.js": {
        "blobSha": "12abad7da0324589d51b96698e1ee4ff765ca763",
        "bytes": 626607,
        "fetched": False,
        "reason": "compiled bundle excluded from this source-text inspection",
    },
    "docs/wasm/wasm_eri.js": {
        "blobSha": "b8e58f5b2af20c64a158ff5b4971f309a3193aae",
        "bytes": 26760,
        "fetched": False,
        "reason": "compiled WASM JavaScript glue excluded from this source-text inspection",
    },
    "docs/wasm/wasm_eri_bg.wasm": {
        "blobSha": "00622ef17da091692d6ddb298f1433ba3ea36eb1",
        "bytes": 492780,
        "fetched": False,
        "reason": "WASM payload excluded; identity is not needed to inspect source interfaces",
    },
    "docs/wasm/wasm_eri_simd_bg.wasm": {
        "blobSha": "820eeafbd8dc701659217c5781b9341f91e3b9e3",
        "bytes": 499944,
        "fetched": False,
        "reason": "SIMD WASM payload excluded; identity is not needed to inspect source interfaces",
    },
}

IMPORT_RE = re.compile(r"(?m)^\s*import\s+(?:[^;\n]*?\s+from\s*)?['\"]([^'\"]+)['\"]")
EXPORT_RE = re.compile(r"(?m)^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)")
FUNCTION_RE = re.compile(r"(?m)^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]{0,500})\)")
DATA_FIELD_RE = re.compile(r"\b(?:event|e|message|msg)\.data(?:\.([A-Za-z_$][\w$]*)|\[['\"]([A-Za-z_$][\w$]*)['\"]\])")
MESSAGE_TYPE_RE = re.compile(r"(?:\btype\s*:\s*|\bcase\s+)(['\"])([A-Za-z0-9_.:-]{1,64})\1")
POST_OBJECT_RE = re.compile(r"\.postMessage\s*\(\s*\{([^{}]{0,4096})\}", re.S)
KEY_RE = re.compile(r"(?:^|,)\s*(?:['\"]([A-Za-z_$][\w$]*)['\"]|([A-Za-z_$][\w$]*))\s*:")
WORKER_RE = re.compile(r"new\s+Worker\s*\(\s*(?:new\s+URL\s*\(\s*)?['\"]([^'\"]{1,256})['\"]")
IDENTIFIER_RE = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]{0,63}$")
IMPORT_SPECIFIER_RE = re.compile(r"^(?:\.{1,2}/)?[A-Za-z0-9@_./-]{1,128}$")
PACKAGE_NAME_RE = re.compile(r"^@?[A-Za-z0-9][A-Za-z0-9@._/-]{0,99}$")
VERSION_RE = re.compile(r"^[0-9A-Za-z][0-9A-Za-z.+-]{0,49}$")
STATE: dict[str, object] = {"phase": "startup", "path": None, "httpStatus": None, "verified": []}


class InspectionError(Exception):
    def __init__(self, category: str, status: int | None = None):
        super().__init__(category)
        self.category = category
        self.status = status


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, file_pointer, code, message, headers, new_url):
        raise InspectionError("REDIRECT_REFUSED")


def hosted_gate(env: dict[str, str] | None = None) -> None:
    values = os.environ if env is None else env
    required = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux",
        "HOSTED_EXECUTION_AUTHORIZED": "true",
        "INSPECT_GANSU_LITE": "true",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/gansu-lite-inert-inspection.yml@refs/heads/main",
        "EXPECTED_DEFAULT_BRANCH": "main",
    }
    if any(values.get(key) != expected for key, expected in required.items()):
        raise RuntimeError("hosted authorization gate rejected")
    if values.get("CAMPAIGN_DEPLOYMENT_HOLD", "").lower() == "true":
        raise RuntimeError("campaign deployment hold is active")
    sha = values.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or values.get("EXPECTED_SOURCE_COMMIT") != sha:
        raise RuntimeError("first-party source identity rejected")
    if not re.fullmatch(r"[0-9]{1,20}", values.get("GITHUB_RUN_ID", "")):
        raise RuntimeError("hosted run identity rejected")
    if not re.fullmatch(r"[0-9]{1,8}", values.get("GITHUB_RUN_ATTEMPT", "")):
        raise RuntimeError("hosted attempt identity rejected")
    actual_head = subprocess.run(
        ["git", "rev-parse", "HEAD"], check=True, capture_output=True, text=True, timeout=5
    ).stdout.strip()
    if actual_head != sha:
        raise RuntimeError("checked-out first-party HEAD mismatch")


def api_get(url: str, maximum: int, phase: str, path: str | None = None) -> bytes:
    STATE.update(phase=phase, path=path, httpStatus=None)
    parsed = urllib.parse.urlsplit(url)
    allowed = {
        (f"/repos/{OWNER}/{REPO}/git/commits/{COMMIT}", ""),
        (f"/repos/{OWNER}/{REPO}/git/trees/{TREE}", "recursive=1"),
    }
    allowed.update((f"/repos/{OWNER}/{REPO}/git/blobs/{sha}", "") for sha, _size in FILES.values())
    if (
        parsed.scheme != "https"
        or parsed.netloc != "api.github.com"
        or parsed.username
        or parsed.password
        or parsed.fragment
        or parsed.port not in (None, 443)
        or (parsed.path, parsed.query) not in allowed
    ):
        raise InspectionError("API_ORIGIN_OR_PATH_REFUSED")
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "CrystalDeveloper-GANSU-Lite-inert-inspector/1"}
    token = os.environ.get("GH_API_TOKEN", "")
    if token:
        if len(token) > 4096 or "\r" in token or "\n" in token:
            raise InspectionError("API_TOKEN_SHAPE_INVALID")
        headers["Authorization"] = "Bearer " + token
    try:
        opener = urllib.request.build_opener(NoRedirect())
        with opener.open(urllib.request.Request(url, headers=headers), timeout=TIMEOUT_SECONDS) as response:
            if response.geturl() != url:
                raise InspectionError("API_RESPONSE_URL_MISMATCH")
            STATE["httpStatus"] = response.getcode()
            declared = response.headers.get("Content-Length")
            if declared and int(declared) > maximum:
                raise InspectionError("API_RESPONSE_TOO_LARGE")
            body = response.read(maximum + 1)
    except urllib.error.HTTPError as error:
        STATE["httpStatus"] = error.code
        if error.code in {401, 403, 429}:
            category = "API_AUTH_OR_RATE_LIMIT"
        elif error.code == 404:
            category = "PINNED_RESOURCE_NOT_FOUND"
        else:
            category = "API_HTTP_ERROR"
        raise InspectionError(category, error.code) from None
    except (TimeoutError, urllib.error.URLError, OSError):
        raise InspectionError("API_TRANSPORT_ERROR") from None
    if len(body) > maximum:
        raise InspectionError("API_RESPONSE_TOO_LARGE")
    return body


def verify_blob(path: str, entry: dict[str, object], blob: dict[str, object]) -> bytes:
    expected_sha, expected_size = FILES[path]
    if entry.get("type") != "blob" or entry.get("mode") != "100644":
        raise InspectionError("PINNED_FILE_NOT_REGULAR_BLOB")
    if entry.get("sha") != expected_sha or entry.get("size") != expected_size:
        raise InspectionError("PINNED_TREE_BLOB_MISMATCH")
    if blob.get("sha") != expected_sha or blob.get("encoding") != "base64":
        raise InspectionError("GITHUB_BLOB_METADATA_MISMATCH")
    try:
        payload = base64.b64decode(re.sub(r"\s+", "", str(blob.get("content", ""))), validate=True)
    except (binascii.Error, ValueError):
        raise InspectionError("GITHUB_BLOB_BASE64_INVALID") from None
    actual_sha = hashlib.sha1(b"blob " + str(len(payload)).encode("ascii") + b"\0" + payload).hexdigest()
    if len(payload) != expected_size or actual_sha != expected_sha:
        raise InspectionError("GITHUB_BLOB_CONTENT_IDENTITY_MISMATCH")
    return payload


def validate_unfetched_asset_identities(entries: dict[str, dict[str, object]]) -> None:
    """Check tree metadata for excluded assets without retrieving their payloads."""
    for path, expected in UNFETCHED_ASSETS.items():
        entry = entries.get(path)
        if (
            not entry
            or entry.get("type") != "blob"
            or entry.get("mode") != "100644"
            or entry.get("sha") != expected.get("blobSha")
            or entry.get("size") != expected.get("bytes")
        ):
            raise InspectionError("UNFETCHED_ASSET_TREE_IDENTITY_MISMATCH")


def safe_names(values: set[str], maximum: int = 40) -> list[str]:
    return sorted(value for value in values if IDENTIFIER_RE.fullmatch(value))[:maximum]


def safe_specifiers(values: set[str], maximum: int = 48) -> list[str]:
    return sorted(value for value in values if IMPORT_SPECIFIER_RE.fullmatch(value))[:maximum]


def safe_package_names(values: set[str], maximum: int = 64) -> list[str]:
    return sorted(value for value in values if PACKAGE_NAME_RE.fullmatch(value))[:maximum]


def balanced_object(text: str, start: int, maximum: int = 8192) -> str | None:
    """Return one bounded JS object literal without interpreting or executing it."""
    if start >= len(text) or text[start] != "{":
        return None
    depth = 0
    quote = None
    escaped = False
    line_comment = False
    block_comment = False
    end = min(len(text), start + maximum)
    index = start
    while index < end:
        char = text[index]
        next_char = text[index + 1] if index + 1 < end else ""
        if line_comment:
            if char in "\r\n":
                line_comment = False
        elif block_comment:
            if char == "*" and next_char == "/":
                block_comment = False
                index += 1
        elif quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
        elif char == "/" and next_char == "/":
            line_comment = True
            index += 1
        elif char == "/" and next_char == "*":
            block_comment = True
            index += 1
        elif char in "'\"`":
            quote = char
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[start:index + 1]
        index += 1
    return None


def object_property_names(literal: str) -> list[str]:
    """Collect only bounded object member names, including shorthand/nested keys."""
    names: set[str] = set()
    quote = None
    escaped = False
    line_comment = False
    block_comment = False
    index = 0
    while index < len(literal):
        char = literal[index]
        next_char = literal[index + 1] if index + 1 < len(literal) else ""
        if line_comment:
            if char in "\r\n":
                line_comment = False
            index += 1
            continue
        if block_comment:
            if char == "*" and next_char == "/":
                block_comment = False
                index += 2
            else:
                index += 1
            continue
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            index += 1
            continue
        if char == "/" and next_char == "/":
            line_comment = True
            index += 2
            continue
        if char == "/" and next_char == "*":
            block_comment = True
            index += 2
            continue
        if char in "'\"`":
            quote = char
            index += 1
            continue
        if char in "{,":
            cursor = index + 1
            while cursor < len(literal) and literal[cursor].isspace():
                cursor += 1
            if cursor < len(literal) and literal[cursor] in "'\"":
                key_quote = literal[cursor]
                key_end = cursor + 1
                key_escaped = False
                while key_end < len(literal):
                    key_char = literal[key_end]
                    if key_escaped:
                        key_escaped = False
                    elif key_char == "\\":
                        key_escaped = True
                    elif key_char == key_quote:
                        break
                    key_end += 1
                key = literal[cursor + 1:key_end]
                after = key_end + 1
            else:
                key_match = re.match(r"[A-Za-z_$][A-Za-z0-9_$]{0,63}", literal[cursor:cursor + 64])
                if not key_match:
                    index += 1
                    continue
                key = key_match.group(0)
                after = cursor + len(key)
            while after < len(literal) and literal[after].isspace():
                after += 1
            if IDENTIFIER_RE.fullmatch(key) and after < len(literal) and literal[after] in ":,}":
                names.add(key)
        index += 1
    return sorted(names)[:64]


def post_message_object_keys(text: str) -> list[str]:
    names: set[str] = set()
    for match in re.finditer(r"\.postMessage\s*\(\s*\{", text):
        opening = text.find("{", match.start(), match.end())
        literal = balanced_object(text, opening)
        if literal:
            names.update(object_property_names(literal))
    return sorted(names)[:64]


def event_data_destructured_fields(text: str) -> set[str]:
    fields: set[str] = set()
    pattern = re.compile(r"\b(?:const|let|var)\s*\{([^{}]{0,1024})\}\s*=\s*(?:event|e|message|msg)\.data\b")
    for match in pattern.finditer(text):
        for segment in match.group(1).split(","):
            item = segment.strip()
            field = re.match(r"([A-Za-z_$][A-Za-z0-9_$]{0,63})(?:\s*:\s*[A-Za-z_$][A-Za-z0-9_$]{0,63})?(?:\s*=.*)?$", item)
            if field:
                fields.add(field.group(1))
    return fields


def inspect_text(path: str, payload: bytes) -> dict[str, object]:
    """Return bounded structural metadata only; never return source text."""
    text = payload.decode("utf-8", errors="strict")
    row: dict[str, object] = {"path": path, "bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()}
    if path == "LICENSE":
        row["licenseMarkers"] = {
            "copyrightPresent": "Copyright" in text,
            "bsdClauseMarkers": [name for name, marker in (("redistribution", "Redistribution and use"), ("disclaimer", "AS IS")) if marker in text],
            "licenseBodyNotReturned": True,
        }
    if path.endswith((".ts", ".tsx")):
        row["imports"] = safe_specifiers(set(IMPORT_RE.findall(text)))
        row["exports"] = safe_names(set(EXPORT_RE.findall(text)))
        row["functions"] = [
            {"name": name, "parameterNames": safe_names(set(re.findall(r"([A-Za-z_$][\w$]*)\s*(?:\??\s*:|,|$)", args)))}
            for name, args in FUNCTION_RE.findall(text)[:32]
            if IDENTIFIER_RE.fullmatch(name)
        ]
        if "Worker" in path or path.endswith("app.ts"):
            keys = set()
            for object_body in POST_OBJECT_RE.findall(text):
                keys.update(left or right for left, right in KEY_RE.findall(object_body))
            keys.update(post_message_object_keys(text))
            row["workerInterface"] = {
                "workerUrlLiterals": safe_specifiers(set(WORKER_RE.findall(text)), 24),
                "eventDataPropertyNames": safe_names({left or right for left, right in DATA_FIELD_RE.findall(text)} | event_data_destructured_fields(text)),
                "postMessageObjectKeyNames": safe_names(keys),
                "messageTypeLiterals": sorted({value for _quote, value in MESSAGE_TYPE_RE.findall(text)})[:32],
                "scanIsHeuristic": True,
            }
        row["scientificRouteTokens"] = sorted(
            token for token in ("RHF", "Hartree-Fock", "STO-3G", "sto-3g", "H2", "hydrogen") if token in text
        )[:8]
    if path == "package.json":
        manifest = json.loads(text)
        raw_name = manifest.get("name")
        raw_version = manifest.get("version")
        row["packageMetadata"] = {
            "name": raw_name if isinstance(raw_name, str) and PACKAGE_NAME_RE.fullmatch(raw_name) else None,
            "version": raw_version if isinstance(raw_version, str) and VERSION_RE.fullmatch(raw_version) else None,
            "scriptNames": safe_names(set((manifest.get("scripts") or {}).keys())) if isinstance(manifest.get("scripts", {}), dict) else [],
            "dependencyNames": safe_package_names(set((manifest.get("dependencies") or {}).keys())) if isinstance(manifest.get("dependencies", {}), dict) else [],
        }
    if path.endswith("Cargo.toml"):
        row["cargoManifestMetadata"] = {"packageDeclarationPresent": "[package]" in text, "dependencySectionNames": sorted(set(re.findall(r"(?m)^\[([A-Za-z0-9_.-]{1,80})\]$", text)))[:16]}
    if path.endswith("Cargo.lock"):
        names = sorted(set(re.findall(r'(?m)^name\s*=\s*"([A-Za-z0-9_.+-]{1,80})"', text)))
        row["cargoLockMetadata"] = {"packageCount": len(names), "packageNames": names[:64], "omitted": max(0, len(names) - 64)}
    return row


def inspect() -> dict[str, object]:
    phase = "commit-metadata"
    commit_doc = json.loads(api_get(f"{API_ROOT}/git/commits/{COMMIT}", 128 * 1024, phase).decode("utf-8"))
    if commit_doc.get("sha") != COMMIT or commit_doc.get("tree", {}).get("sha") != TREE:
        raise InspectionError("PINNED_COMMIT_TREE_MISMATCH")
    phase = "tree-metadata"
    tree_doc = json.loads(api_get(f"{API_ROOT}/git/trees/{TREE}?recursive=1", MAX_TREE_BYTES, phase).decode("utf-8"))
    records = tree_doc.get("tree")
    if tree_doc.get("sha") != TREE or tree_doc.get("truncated") is not False or not isinstance(records, list) or len(records) != TREE_ENTRY_COUNT:
        raise InspectionError("PINNED_TREE_SHAPE_MISMATCH")
    entries = {entry.get("path"): entry for entry in records if isinstance(entry, dict)}
    if len(entries) != TREE_ENTRY_COUNT:
        raise InspectionError("PINNED_TREE_DUPLICATE_OR_INVALID_PATH")
    validate_unfetched_asset_identities(entries)
    if len(FILES) > MAX_FILES or sum(size for _sha, size in FILES.values()) > MAX_TOTAL_SOURCE_BYTES:
        raise InspectionError("STATIC_SELECTION_BUDGET_EXCEEDED")
    report_files = []
    verified = []
    total = 0
    for path, (expected_sha, expected_size) in FILES.items():
        STATE.update(phase="pinned-blob", path=path)
        pure = PurePosixPath(path)
        if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts) or expected_size > MAX_FILE_BYTES:
            raise InspectionError("PINNED_PATH_OR_SIZE_REFUSED")
        entry = entries.get(path)
        if not entry:
            raise InspectionError("PINNED_FILE_MISSING_FROM_TREE")
        blob_doc = json.loads(api_get(f"{API_ROOT}/git/blobs/{expected_sha}", MAX_RESPONSE_BYTES, "blob-read", path).decode("utf-8"))
        payload = verify_blob(path, entry, blob_doc)
        total += len(payload)
        if total > MAX_TOTAL_SOURCE_BYTES:
            raise InspectionError("TOTAL_SOURCE_BYTE_BUDGET_EXCEEDED")
        metadata = inspect_text(path, payload)
        report_files.append(metadata)
        verified.append({"path": path, "gitBlobSha": expected_sha, "bytes": expected_size})
        STATE["verified"] = verified[-MAX_FILES:]
        del payload, blob_doc
    return {
        "schema": "crystaldeveloper.gansu-lite-inert-inspection.v1",
        "state": "inspected",
        "projectSourceCommit": os.environ["GITHUB_SHA"],
        "runId": os.environ["GITHUB_RUN_ID"],
        "runAttempt": os.environ["GITHUB_RUN_ATTEMPT"],
        "upstream": {"repository": f"https://github.com/{OWNER}/{REPO}", "commit": COMMIT, "tree": TREE, "treeEntryCount": TREE_ENTRY_COUNT},
        "scope": {"selectedFiles": len(report_files), "sourceBytesRead": total, "maxFiles": MAX_FILES, "maxTotalSourceBytes": MAX_TOTAL_SOURCE_BYTES, "maxReportBytes": MAX_REPORT_BYTES},
        "unfetchedAssets": UNFETCHED_ASSETS,
        "security": {"inMemoryTextInspectionOnly": True, "sourceBodiesReturned": False, "sourceBodiesPersisted": False, "sourceExecuted": False, "compiled": False, "dependenciesInstalled": False, "browserStarted": False, "wasmFetched": False},
        "files": report_files,
        "note": "Static identifiers and message fields are heuristic metadata, not a supported public API. No runtime behavior or source-to-bundle equivalence is established.",
    }


def write_report(report: dict[str, object], output_path: str) -> None:
    path = Path(output_path)
    runner_temp = os.environ.get("RUNNER_TEMP", "")
    if not runner_temp:
        raise RuntimeError("RUNNER_TEMP missing")
    temp_root = Path(runner_temp).resolve()
    path_parent = path.parent.resolve()
    if path_parent != temp_root or not re.fullmatch(r"gansu-lite-inert-[0-9]{1,20}-[0-9]{1,8}\.json", path.name):
        raise RuntimeError("report path is outside the fresh runner-temp slot")
    payload = json.dumps(report, indent=2, ensure_ascii=True).encode("utf-8") + b"\n"
    if len(payload) > MAX_REPORT_BYTES:
        raise RuntimeError("report byte cap exceeded")
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        output.write(payload)


def main() -> int:
    hosted_gate()
    try:
        report = inspect()
    except Exception as error:
        report = {
            "schema": "crystaldeveloper.gansu-lite-inert-inspection.v1",
            "state": "failed",
            "projectSourceCommit": os.environ.get("GITHUB_SHA"),
            "runId": os.environ.get("GITHUB_RUN_ID"),
            "runAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
            "upstream": {"repository": f"https://github.com/{OWNER}/{REPO}", "commit": COMMIT, "tree": TREE},
            "failure": {"phase": STATE.get("phase"), "category": error.category if isinstance(error, InspectionError) else "INSPECTION_ERROR", "httpStatus": error.status if isinstance(error, InspectionError) else STATE.get("httpStatus"), "path": STATE.get("path")},
            "verifiedBlobs": STATE.get("verified", [])[:MAX_FILES],
            "security": {"sourceBodiesReturned": False, "sourceBodiesPersisted": False, "sourceExecuted": False, "compiled": False, "wasmFetched": False},
        }
    output = os.environ.get("GANSU_REPORT_PATH", "")
    write_report(report, output)
    print(json.dumps({"state": report["state"], "upstreamCommit": COMMIT, "verifiedBlobCount": len(STATE.get("verified", []))}, separators=(",", ":")))
    return 0 if report.get("state") == "inspected" else 1


if __name__ == "__main__":
    raise SystemExit(main())
