#!/usr/bin/env python3
"""Inert, bounded metadata inspection of pinned QFT JavaScript modules.

Upstream source bytes are fetched only on the gated GitHub-hosted runner, held
in memory, hash-checked and scanned as text. They are never saved or executed.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
from pathlib import PurePosixPath
import re
import urllib.error
import urllib.parse
import urllib.request

OWNER = "W1neSkin"
REPO = "quantum-field-molecules"
COMMIT = "c82e243ed7324d488d46ab55031cff3575680d55"
TREE = "6e673ed4b3204d12731e4eccae024f35da58df7a"
API_ROOT = f"https://api.github.com/repos/{OWNER}/{REPO}"
MAX_FILES = 20
MAX_FILE_BYTES = 128 * 1024
MAX_TOTAL_SOURCE_BYTES = 512 * 1024
MAX_TREE_BYTES = 2 * 1024 * 1024
MAX_RESPONSE_BYTES = MAX_FILE_BYTES * 2
MAX_REPORT_BYTES = 48 * 1024
TIMEOUT_SECONDS = 20
OUTPUT = ".runtime/qft-inert-api-inspection.json"

# These Git blob SHA-1 values and sizes come from the official tree pinned by
# TREE. The inspector validates both the tree entry and each fetched blob.
FILES = {
    "LICENSE": ("6ed08fdffa53b7981b7335ebb30b7d644ba23f01", 1065),
    "js/engine.js": ("73f337ed36551d859d8a9abf866502c19f81cbef", 3080),
    "js/client.js": ("e7b98049c9b8db39873c1dcbf97e60f7ca7dc69e", 10078),
    "js/client-core.js": ("b58d3005deb07bcc222c815971b953e64f94ad6f", 5637),
    "js/worker.js": ("655b079614b5f8195c4085d68ed1ce9381f7991d", 4126),
    "js/basis.js": ("04fe2058b27af1389ac736b36defe880bc198379", 5577),
    "js/basis631.js": ("b4a5b4a3ef38fa2bf74844e37f4f84d85f092c18", 5293),
    "js/integrals.js": ("35d9233b005ef301cce92f21fd65d2cb60a644f4", 5999),
    "js/eri.js": ("d57b990cf150b944875dce1eda51d80d99fe0119", 4464),
    "js/linalg.js": ("eb356331d5676826da3d0a199d6930a447a9d867", 4481),
    "js/scf.js": ("a925374b2c858899f2824fe47c7b25320781ac27", 5728),
    "js/uhf.js": ("617d447a061c400255218bf1e573edc626d682af", 7578),
    "js/props.js": ("fdfb0c99ca3f6c67770eeaea37092792d366788e", 3536),
    "js/optimize.js": ("d32342d86cc3899ec862eda01f4decacb3c1cfb1", 5662),
    "js/fci2.js": ("a7553b19b6918ee40796d164a6d0f9bc31ab6eaf", 2747),
    "js/vib.js": ("3e2508b927109b4c1e0372801a797f43a0928c04", 6775),
    "js/localize.js": ("4038a41e0c3afc8b0baa4326a3ba1384256390c5", 5563),
    "js/geometries.js": ("eda793d2e93ff6108da96650aa6c31bf293a9f91", 20020),
    "js/provenance.js": ("1876eedb1a1189f7fc3c2156093497ecbfa3568f", 2154),
    "package.json": ("ec02b2d48628083e1f027e2f9da38b86bb48da9a", 443),
}

IMPORT_RE = re.compile(r"(?m)^\s*import\s+(?:[^'\";]*?\s+from\s*)?['\"]([^'\"]+)['\"]")
EXPORT_DECL_RE = re.compile(r"(?m)^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)")
EXPORT_LIST_RE = re.compile(r"(?m)^\s*export\s*\{([^}]{0,1000})\}\s*;?")
FUNCTION_RE = re.compile(r"(?m)^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]{0,300})\)")
ARROW_RE = re.compile(r"(?m)^\s*(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(([^)]{0,300})\)\s*=>")
DATA_READ_RE = re.compile(r"\b(?:event|e|message|msg)\.data(?:\.([A-Za-z_$][\w$]*)|\[['\"]([A-Za-z_$][\w$]*)['\"]\])")
OBJECT_KEY_RE = re.compile(r"\b([A-Za-z_$][\w$]*)\s*:")
IMPORT_SCRIPTS_RE = re.compile(r"\bimportScripts\s*\(([^)]{0,2048})\)")
IMPORT_SCRIPT_PATH_RE = re.compile(r"(['\"])([^'\"]{1,256})\1")
GLOBAL_ASSIGNMENT_RE = re.compile(r"\b([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)\s*=\s*(\{)?")
MESSAGE_TYPE_RE = re.compile(r"(?:\btype\s*:\s*|\bcase\s+)(['\"])([A-Za-z0-9_.:-]{1,80})\1")
STATE: dict[str, object] = {
    "phase": "startup",
    "pinnedPath": None,
    "pinnedBlobSha": None,
    "httpStatus": None,
    "partial": {"verifiedBlobs": [], "modules": []},
}


class InspectionError(Exception):
    def __init__(self, category: str, status: int | None = None):
        super().__init__(category)
        self.category = category
        self.status = status


def mark_phase(phase: str, pinned_path: str | None = None, blob_sha: str | None = None) -> None:
    STATE["phase"] = phase
    STATE["pinnedPath"] = pinned_path
    STATE["pinnedBlobSha"] = blob_sha
    STATE["httpStatus"] = None


def partial() -> dict[str, object]:
    value = STATE.get("partial", {})
    return value if isinstance(value, dict) else {}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, file_pointer, code, message, headers, new_url):
        raise InspectionError("API_REDIRECT_REFUSED")


def hosted_gate() -> None:
    expected = {
        "GITHUB_ACTIONS": "true",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux",
        "HOSTED_EXECUTION_AUTHORIZED": "true",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/qft-inert-api-inspection.yml@refs/heads/main",
    }
    for key, value in expected.items():
        if os.environ.get(key) != value:
            raise RuntimeError("hosted gate rejected")
    sha = os.environ.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or os.environ.get("EXPECTED_SOURCE_COMMIT") != sha:
        raise RuntimeError("first-party source commit gate rejected")


def api_get(url: str, maximum: int, phase: str, pinned_path: str | None = None, blob_sha: str | None = None) -> bytes:
    mark_phase(phase, pinned_path, blob_sha)
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != "api.github.com" or parsed.username or parsed.password or parsed.fragment:
        raise InspectionError("API_URL_REFUSED")
    allowed_paths = {
        f"/repos/{OWNER}/{REPO}/git/commits/{COMMIT}": "",
        f"/repos/{OWNER}/{REPO}/git/trees/{TREE}": "recursive=1",
    }
    allowed_paths.update({f"/repos/{OWNER}/{REPO}/git/blobs/{sha}": "" for sha, _size in FILES.values()})
    if parsed.path not in allowed_paths or parsed.query != allowed_paths[parsed.path]:
        raise InspectionError("API_PATH_REFUSED")
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "CrystalDeveloper-QFT-inert-inspector/1.0",
    }
    token = os.environ.get("GH_API_TOKEN", "")
    if token:
        if len(token) > 4096 or "\r" in token or "\n" in token:
            raise InspectionError("API_TOKEN_SHAPE_INVALID")
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(url, headers=headers)
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
            if response.geturl() != url:
                raise InspectionError("API_RESPONSE_URL_MISMATCH")
            STATE["httpStatus"] = response.getcode()
            declared = response.headers.get("Content-Length")
            if declared and int(declared) > maximum:
                raise InspectionError("API_RESPONSE_TOO_LARGE")
            body = response.read(maximum + 1)
    except urllib.error.HTTPError as error:
        STATE["httpStatus"] = error.code
        if error.code == 401:
            category = "API_AUTHENTICATION_REJECTED"
        elif error.code in {403, 429}:
            category = "API_RATE_OR_AUTH_LIMIT"
        elif error.code == 404:
            category = "PINNED_API_RESOURCE_NOT_FOUND"
        elif error.code >= 500:
            category = "API_UPSTREAM_HTTP_ERROR"
        else:
            category = "API_HTTP_ERROR"
        raise InspectionError(category, error.code) from None
    except (TimeoutError, urllib.error.URLError, OSError):
        raise InspectionError("API_TRANSPORT_ERROR") from None
    if len(body) > maximum:
        raise InspectionError("API_RESPONSE_TOO_LARGE")
    return body


def normalize_parameter_names(parameters: str) -> list[str]:
    names = []
    for segment in parameters.split(","):
        item = segment.strip().lstrip(".")
        match = re.match(r"([A-Za-z_$][\w$]*)", item)
        if match:
            names.append(match.group(1))
    return names[:24]


def balanced_brace_region(text: str, start: int, maximum: int = 8192) -> str | None:
    if start >= len(text) or text[start] != "{":
        return None
    depth = 0
    quote = None
    escaped = False
    end = min(len(text), start + maximum)
    for index in range(start, end):
        char = text[index]
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in "'\"`":
            quote = char
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return text[start:index + 1]
    return None


def split_object_members(body: str) -> list[str]:
    """Split a bounded literal object body at top-level commas only."""
    members = []
    start = 0
    stack = []
    quote = None
    escaped = False
    pairs = {"}": "{", "]": "[", ")": "("}
    for index, char in enumerate(body):
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
            continue
        if char in "'\"`":
            quote = char
        elif char in "{[(":
            stack.append(char)
        elif char in "}])":
            if stack and stack[-1] == pairs[char]:
                stack.pop()
        elif char == "," and not stack:
            members.append(body[start:index].strip())
            start = index + 1
    if body[start:].strip():
        members.append(body[start:].strip())
    return members


def literal_object_fields(literal: str) -> list[str]:
    """Return explicit or shorthand keys from a syntactically literal object."""
    if not literal.startswith("{") or not literal.endswith("}"):
        return []
    fields: set[str] = set()
    for member in split_object_members(literal[1:-1]):
        if member.startswith("..."):
            continue
        explicit = re.match(r"(?:['\"]([A-Za-z_$][\w$]*)['\"]|([A-Za-z_$][\w$]*))\s*:", member)
        if explicit:
            fields.add(explicit.group(1) or explicit.group(2))
            continue
        shorthand = re.fullmatch(r"([A-Za-z_$][\w$]*)", member)
        if shorthand:
            fields.add(shorthand.group(1))
    return sorted(fields)[:48]


def returned_object_fields(text: str, match: re.Match[str], arrow: bool) -> list[str]:
    cursor = match.end()
    if arrow:
        while cursor < len(text) and text[cursor].isspace():
            cursor += 1
        if cursor < len(text) and text[cursor] == "(":
            cursor += 1
            while cursor < len(text) and text[cursor].isspace():
                cursor += 1
    else:
        opening = text.find("{", cursor, min(len(text), cursor + 512))
        if opening < 0:
            return []
        cursor = opening
    body = balanced_brace_region(text, cursor)
    if body is None:
        return []
    fields: set[str] = set()
    for returned in re.finditer(r"\breturn\s*\{", body):
        object_start = returned.end() - 1
        literal = balanced_brace_region(body, object_start)
        if literal:
            fields.update(literal_object_fields(literal))
    if arrow and not re.search(r"\breturn\b", body):
        fields.update(literal_object_fields(body))
    return sorted(fields)[:48]


def global_namespace_assignments(text: str) -> list[dict[str, object]]:
    assignments = []
    local_objects: dict[str, str] = {}
    for declared in re.finditer(r"\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\{", text):
        literal = balanced_brace_region(text, declared.end() - 1)
        if literal:
            local_objects[declared.group(1)] = literal
    for match in GLOBAL_ASSIGNMENT_RE.finditer(text):
        target = match.group(1)
        if target.split(".", 1)[0] in {"window", "self", "globalThis"}:
            target = target.split(".", 1)[1]
        cursor = match.end()
        fields = []
        if match.group(2):
            literal = balanced_brace_region(text, cursor - 1)
            if literal:
                fields = literal_object_fields(literal)
        else:
            identifier = re.match(r"\s*([A-Za-z_$][\w$]*)", text[cursor:cursor + 128])
            if identifier:
                fields = literal_object_fields(local_objects.get(identifier.group(1), ""))
        assignments.append({"target": target, "literalAssignedObjectFields": fields})
    return assignments[:24]


def import_script_paths(text: str) -> list[str]:
    paths: set[str] = set()
    for call in IMPORT_SCRIPTS_RE.finditer(text):
        paths.update(IMPORT_SCRIPT_PATH_RE.findall(call.group(1)))
    # The capture tuple's second value is the path; it is the only retained data.
    return sorted({path for _quote, path in paths})[:48]


def message_type_literals(text: str) -> list[str]:
    return sorted({value for _quote, value in MESSAGE_TYPE_RE.findall(text)})[:48]


def object_keys_after_post_message(text: str) -> list[str]:
    found: set[str] = set()
    assigned_objects: dict[str, set[str]] = {}
    for assignment in re.finditer(r"(?m)^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\{", text):
        tail = text[assignment.end() - 1:assignment.end() + 2048]
        depth = 0
        quote = None
        escaped = False
        end = min(len(tail), 2048)
        for index, char in enumerate(tail[:end]):
            if quote:
                if escaped:
                    escaped = False
                elif char == "\\":
                    escaped = True
                elif char == quote:
                    quote = None
                continue
            if char in "'\"`":
                quote = char
            elif char == "{":
                depth += 1
            elif char == "}":
                depth -= 1
                if depth == 0:
                    end = index + 1
                    break
        assigned_objects[assignment.group(1)] = set(OBJECT_KEY_RE.findall(tail[:end]))
    for match in re.finditer(r"\.postMessage\s*\(", text):
        tail = text[match.end():match.end() + 2048]
        argument = re.match(r"\s*([A-Za-z_$][\w$]*)", tail)
        if argument:
            found.update(assigned_objects.get(argument.group(1), set()))
        brace = tail.find("{")
        if brace < 0 or (argument and argument.start(1) < brace):
            continue
        depth = 0
        quote = None
        escaped = False
        end = min(len(tail), brace + 2048)
        for index in range(brace, end):
            char = tail[index]
            if quote:
                if escaped:
                    escaped = False
                elif char == "\\":
                    escaped = True
                elif char == quote:
                    quote = None
                continue
            if char in "'\"`":
                quote = char
            elif char == "{":
                depth += 1
            elif char == "}":
                depth -= 1
                if depth == 0:
                    end = index + 1
                    break
        fragment = tail[brace:end]
        found.update(OBJECT_KEY_RE.findall(fragment))
    return sorted(found)[:48]


def inspect_module(relative: str, content: bytes) -> dict[str, object]:
    text = content.decode("utf-8", errors="strict")
    imports = sorted({value for value in IMPORT_RE.findall(text) if value.startswith(".")})[:48]
    exports = set(EXPORT_DECL_RE.findall(text))
    for names in EXPORT_LIST_RE.findall(text):
        for item in names.split(","):
            name = item.strip().split(" as ", 1)[-1].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", name):
                exports.add(name)
    functions = []
    for matcher, is_arrow in ((FUNCTION_RE, False), (ARROW_RE, True)):
        for match in matcher.finditer(text):
            name = match.group(1)
            item = {"name": name, "parameters": normalize_parameter_names(match.group(2)), "exported": name in exports}
            if relative in {"js/engine.js", "js/client.js", "js/scf.js"} and (item["exported"] or name in {"compute", "parseXYZ", "runRHF"}):
                item["returnedObjectFieldNames"] = returned_object_fields(text, match, is_arrow)
                item["returnedObjectFieldScanIsHeuristic"] = True
            functions.append(item)
    functions.sort(key=lambda item: (item["name"], item["parameters"]))
    result: dict[str, object] = {"path": relative, "bytes": len(content), "imports": imports}
    if relative == "LICENSE":
        result["licenseMetadata"] = {"sha256": hashlib.sha256(content).hexdigest(), "mitPermissionMarker": "Permission is hereby granted, free of charge" in text, "copyrightMarker": "Copyright" in text}
    if relative.endswith(".js"):
        result["exports"] = sorted(exports)[:48]
        result["exportsOmitted"] = max(0, len(exports) - 48)
        result["functionSignatures"] = functions[:24]
        result["functionSignaturesOmitted"] = max(0, len(functions) - 24)
        result["importScriptsPaths"] = import_script_paths(text)
        result["globalNamespaceAssignments"] = global_namespace_assignments(text)
        result["globalAssignmentScanIsHeuristic"] = True
    if relative in {"js/client.js", "js/client-core.js", "js/worker.js"}:
        result["workerMessageFields"] = {
            "dataPropertiesRead": sorted({left or right for left, right in DATA_READ_RE.findall(text)})[:48],
            "postMessageObjectKeys": object_keys_after_post_message(text),
            "typeLiterals": message_type_literals(text),
            "typeLiteralScanIsHeuristic": True,
        }
    if relative == "package.json":
        manifest = json.loads(text)
        result["packageMetadata"] = {
            "name": manifest.get("name"),
            "version": manifest.get("version"),
            "type": manifest.get("type"),
            "main": manifest.get("main"),
            "module": manifest.get("module"),
            "browser": manifest.get("browser"),
            "exportsDeclared": "exports" in manifest,
            "scripts": sorted(manifest.get("scripts", {}).keys())[:24],
            "dependencyCount": len(manifest.get("dependencies", {})),
            "devDependencyCount": len(manifest.get("devDependencies", {})),
        }
    return result


def inspect() -> dict[str, object]:
    mark_phase("hosted-authorization")
    hosted_gate()
    mark_phase("source-selection-limit")
    if len(FILES) > MAX_FILES or sum(size for _, size in FILES.values()) > MAX_TOTAL_SOURCE_BYTES:
        raise RuntimeError("reviewed source selection exceeds limits")
    commit_url = f"{API_ROOT}/git/commits/{COMMIT}"
    commit = json.loads(api_get(commit_url, 128 * 1024, "commit-metadata").decode("utf-8"))
    if commit.get("sha") != COMMIT or commit.get("tree", {}).get("sha") != TREE:
        raise RuntimeError("pinned upstream commit/tree mismatch")
    partial()["commitMetadata"] = {"commit": COMMIT, "tree": TREE, "verified": True}
    tree_url = f"{API_ROOT}/git/trees/{TREE}?recursive=1"
    tree = json.loads(api_get(tree_url, MAX_TREE_BYTES, "tree-metadata").decode("utf-8"))
    if tree.get("sha") != TREE or tree.get("truncated") is True:
        raise RuntimeError("pinned upstream tree unavailable or truncated")
    if len(tree.get("tree", [])) > 5000:
        raise RuntimeError("upstream tree entry cap exceeded")
    indexed = {entry.get("path"): entry for entry in tree["tree"] if isinstance(entry, dict)}
    partial()["treeMetadata"] = {"tree": TREE, "entryCount": len(indexed), "truncated": False, "verified": True}
    partial()["pinnedTreeEntries"] = [
        {"path": name, "blobSha": indexed[name].get("sha"), "bytes": indexed[name].get("size")}
        for name in FILES if name in indexed
    ]
    modules = []
    total = 0
    for relative, (expected_sha, expected_size) in FILES.items():
        mark_phase("pinned-blob-metadata", relative, expected_sha)
        pure = PurePosixPath(relative)
        if pure.is_absolute() or any(part in {"", ".", ".."} for part in pure.parts):
            raise RuntimeError("unsafe pinned path")
        entry = indexed.get(relative)
        if not entry or entry.get("type") != "blob" or entry.get("mode") != "100644":
            raise RuntimeError("pinned file is missing or not a regular file")
        if entry.get("sha") != expected_sha or entry.get("size") != expected_size:
            raise RuntimeError("pinned upstream blob metadata mismatch")
        if expected_size > MAX_FILE_BYTES:
            raise RuntimeError("pinned file exceeds per-file byte cap")
        blob_url = f"{API_ROOT}/git/blobs/{expected_sha}"
        blob = json.loads(api_get(blob_url, MAX_RESPONSE_BYTES, "pinned-blob-content", relative, expected_sha).decode("utf-8"))
        if blob.get("sha") != expected_sha or blob.get("encoding") != "base64":
            raise RuntimeError("Git blob metadata mismatch")
        encoded = re.sub(r"\s+", "", blob.get("content", ""))
        content = base64.b64decode(encoded, validate=True)
        if len(content) != expected_size:
            raise RuntimeError("Git blob size mismatch")
        git_sha = hashlib.sha1(b"blob " + str(len(content)).encode("ascii") + b"\0" + content).hexdigest()
        if git_sha != expected_sha:
            raise RuntimeError("Git blob content hash mismatch")
        total += len(content)
        if total > MAX_TOTAL_SOURCE_BYTES:
            raise RuntimeError("total inspected source byte cap exceeded")
        verified_record = {"path": relative, "blobSha": expected_sha, "bytes": expected_size}
        partial()["verifiedBlobs"].append(verified_record)
        module = inspect_module(relative, content)
        modules.append(module)
        partial()["modules"].append(module)
    known_paths = set(FILES)
    unresolved = sorted({
        str((PurePosixPath(module["path"]).parent / spec).with_suffix(".js"))
        for module in modules if module["path"].endswith(".js")
        for spec in module.get("imports", [])
        if (PurePosixPath(module["path"]).parent / spec).with_suffix(".js").as_posix() not in known_paths
    })[:48]
    package = next((module.get("packageMetadata") for module in modules if module["path"] == "package.json"), {})
    engine = next((module for module in modules if module["path"] == "js/engine.js"), {})
    client = next((module for module in modules if module["path"] == "js/client.js"), {})
    worker = next((module for module in modules if module["path"] == "js/worker.js"), {})
    source_records = [{"path": name, "blobSha": FILES[name][0], "bytes": FILES[name][1]} for name in FILES]
    mark_phase("complete")
    return {
        "schema": "crystaldeveloper.qft-inert-api-inspection.v1",
        "status": "inspected",
        "projectSource": os.environ["GITHUB_SHA"],
        "runId": os.environ.get("GITHUB_RUN_ID"),
        "upstream": {"repository": f"https://github.com/{OWNER}/{REPO}", "commit": COMMIT, "tree": TREE},
        "security": {"sourceFetchedOnHostedRunnerOnly": True, "sourcePersisted": False, "sourceEvaluated": False, "dependenciesInstalled": False},
        "limits": {"files": len(source_records), "totalSourceBytes": total, "maxFiles": MAX_FILES, "maxTotalSourceBytes": MAX_TOTAL_SOURCE_BYTES, "maxReportBytes": MAX_REPORT_BYTES},
        "pinnedFiles": source_records,
        "phase": "complete",
        "modules": modules,
        "apiAvailability": {
            "packageMetadata": package,
            "engineModuleExports": engine.get("exports", []),
            "clientModuleExports": client.get("exports", []),
            "workerModuleExports": worker.get("exports", []),
            "exportedReturnFieldNamesAreStaticHeuristics": True,
            "packageEntryPointDeclared": bool(package.get("exportsDeclared") or package.get("main") or package.get("module") or package.get("browser")),
            "stableExternalJsonContract": "not established by package metadata; inspect the reported source exports and worker fields",
            "messageFieldScanIsStaticHeuristic": True,
            "unresolvedImportsOutsidePinnedSet": unresolved,
        },
        "note": "Only file identity and static syntax metadata are reported; no source text is included.",
    }


def write_report(report: dict[str, object]) -> None:
    import pathlib

    output = pathlib.Path(OUTPUT)
    output.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(report, indent=2, ensure_ascii=True).encode("utf-8") + b"\n"
    if len(payload) > MAX_REPORT_BYTES:
        raise RuntimeError("bounded JSON report exceeds limit")
    output.write_bytes(payload)


def failure_category(error: Exception) -> str:
    if isinstance(error, InspectionError):
        return error.category
    known = {
        "reviewed source selection exceeds limits": "SOURCE_LIMIT_EXCEEDED",
        "pinned upstream commit/tree mismatch": "UPSTREAM_COMMIT_TREE_MISMATCH",
        "pinned upstream tree unavailable or truncated": "UPSTREAM_TREE_INVALID",
        "upstream tree entry cap exceeded": "UPSTREAM_TREE_ENTRY_LIMIT",
        "pinned file is missing or not a regular file": "PINNED_FILE_METADATA_MISMATCH",
        "pinned upstream blob metadata mismatch": "PINNED_BLOB_METADATA_MISMATCH",
        "pinned file exceeds per-file byte cap": "PINNED_FILE_LIMIT_EXCEEDED",
        "Git blob metadata mismatch": "GIT_BLOB_METADATA_MISMATCH",
        "Git blob size mismatch": "GIT_BLOB_SIZE_MISMATCH",
        "Git blob content hash mismatch": "GIT_BLOB_HASH_MISMATCH",
        "total inspected source byte cap exceeded": "TOTAL_SOURCE_LIMIT_EXCEEDED",
        "bounded JSON report exceeds limit": "REPORT_LIMIT_EXCEEDED",
    }
    if str(error) in known:
        return known[str(error)]
    if isinstance(error, (json.JSONDecodeError, UnicodeDecodeError, binascii.Error)):
        return "API_METADATA_PARSE_ERROR"
    if isinstance(error, (TimeoutError, urllib.error.URLError, OSError)):
        return "API_TRANSPORT_ERROR"
    return "INSPECTION_ERROR"


def failure_partial_metadata() -> dict[str, object]:
    value = partial()
    modules = value.get("modules", [])
    summaries = []
    if isinstance(modules, list):
        for module in modules[:MAX_FILES]:
            if not isinstance(module, dict):
                continue
            summaries.append({
                "path": module.get("path"),
                "imports": module.get("imports", [])[:32],
                "importScriptsPaths": module.get("importScriptsPaths", [])[:48],
                "globalNamespaceAssignments": module.get("globalNamespaceAssignments", [])[:24],
                "exports": module.get("exports", [])[:48],
                "functionMetadata": [
                    {"name": item.get("name"), "exported": item.get("exported"), "returnedObjectFieldNames": item.get("returnedObjectFieldNames", [])[:48]}
                    for item in module.get("functionSignatures", [])[:24] if isinstance(item, dict)
                ],
                "workerMessageFields": module.get("workerMessageFields"),
            })
    return {
        "commitMetadata": value.get("commitMetadata"),
        "treeMetadata": value.get("treeMetadata"),
        "pinnedTreeEntries": value.get("pinnedTreeEntries", [])[:MAX_FILES],
        "verifiedBlobs": value.get("verifiedBlobs", [])[:MAX_FILES],
        "modulesScanned": summaries,
    }


def main() -> int:
    # A workstation invocation exits before it can create even the report file.
    mark_phase("hosted-authorization")
    hosted_gate()
    try:
        report = inspect()
    except Exception as error:
        report = {
            "schema": "crystaldeveloper.qft-inert-api-inspection.v1",
            "status": "failed",
            "projectSource": os.environ.get("GITHUB_SHA"),
            "runId": os.environ.get("GITHUB_RUN_ID"),
            "upstream": {"repository": f"https://github.com/{OWNER}/{REPO}", "commit": COMMIT, "tree": TREE},
            "failure": {
                "phase": STATE.get("phase"),
                "category": failure_category(error),
                "httpStatus": error.status if isinstance(error, InspectionError) else STATE.get("httpStatus"),
                "pinnedPath": STATE.get("pinnedPath"),
                "pinnedBlobSha": STATE.get("pinnedBlobSha"),
            },
            "partialMetadata": failure_partial_metadata(),
            "security": {"sourcePersisted": False, "sourceEvaluated": False, "dependenciesInstalled": False},
            "note": "Failure diagnostics are bounded metadata only; no source text, token, raw URL or raw exception message is retained.",
        }
    write_report(report)
    print(json.dumps({"status": report.get("status"), "commit": COMMIT, "fileCount": report.get("limits", {}).get("files", 0)}, separators=(",", ":")))
    return 0 if report.get("status") == "inspected" else 1


if __name__ == "__main__":
    raise SystemExit(main())
