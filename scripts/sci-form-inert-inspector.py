#!/usr/bin/env python3
"""Bounded hosted-runner inspection of pinned sci-form source and npm bytes.

This script treats upstream files and the npm archive as inert data. It never
extracts files, imports a package, invokes a compiler, or executes acquired code.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import PurePosixPath
import re
import tarfile
import urllib.error
import urllib.parse
import urllib.request

OWNER = "jigonzalez930209"
REPO = "sci-form"
COMMIT = "3088b479680b0a7802a3f6883936052c08771470"
TREE = "16697a21f3939afdc9ea395139d3fc3c328c0772"
API_ROOT = f"https://api.github.com/repos/{OWNER}/{REPO}"
PACKAGE_URL = "https://registry.npmjs.org/sci-form-wasm/-/sci-form-wasm-2.3.0.tgz"
PACKAGE_SHA512_HEX = "ad96adfd4a043d8f1fb7a52d9e727863b0b1b408029c3ccc49a293077201a41b9a3705755a1bb8ec85c51c78bf2ed14c0e36c67fd9c179d3d044b5dbc2642238"
PACKAGE_INTEGRITY = "sha512-rZat/UoEPY8ft6UtnnJ4Y7CxtAgCnDzMSaKTB3IBpBuaNwV1Whu47IXFHHi/LtFMDjbGf9nBedPQRLXbwmQiOA=="
OUTPUT = ".runtime/sci-form-inert-inspection.json"
MAX_FILE = 128 * 1024
MAX_SOURCE = 512 * 1024
MAX_TREE = 2 * 1024 * 1024
MAX_API = 256 * 1024
MAX_TARBALL = 24 * 1024 * 1024
MAX_UNPACKED = 20 * 1024 * 1024
MAX_FILES = 64
TIMEOUT = 25

# Git blob hashes and byte lengths from the official recursive tree at COMMIT.
FILES = {
    "LICENSE": ("62ee113ab7cd33140253484823645b3302005508", 1083),
    "Cargo.toml": ("d7b52239d7552c535e71761c71175e799a0b2788", 7121),
    "Cargo.lock": ("54ce47e9cdfc78be442a41cf459bf53cc9e075df", 67427),
    ".github/workflows/release.yml": ("0551d70522baa5b8c661ae0a434f613b3e0cf43f", 15660),
    "crates/wasm/Cargo.toml": ("b8399d0bbd414c5e1beb6ff8022880f65f17a432", 4248),
    "crates/wasm/src/lib.rs": ("25900998e89dc73379ec3a0bfec25afb9a50508d", 1801),
    "crates/wasm/src/eht.rs": ("979fd1dc7a67a080d00b16f5fc19d2141da171ed", 37689),
    "src/eht/mod.rs": ("8cd101a98d783fd80e4776445eacecf0ea28ea19", 1446),
    "src/eht/params.rs": ("d894860e60d4d0c9bfdd1050c3b9dee03f5af9f9", 28282),
    "src/eht/basis.rs": ("8bf97121cc4b630012924297e0f8087d4814200a", 15739),
    "src/eht/overlap.rs": ("d72cd80e1b60b1c6fab61a2dc43107f18e26c8be", 7052),
    "src/eht/hamiltonian.rs": ("dd90d5823dd32c965900880f82cb8e6f9651bbcb", 3723),
    "src/eht/solver.rs": ("55d1dbdc8c728c73e8d248800667dffbc1609b7c", 17763),
}


class InspectionError(RuntimeError):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, file_pointer, code, message, headers, new_url):
        raise InspectionError("redirect refused")


def gate() -> None:
    expected = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux", "HOSTED_EXECUTION_AUTHORIZED": "true",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_REF": "refs/heads/main", "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/sci-form-inert-inspection.yml@refs/heads/main",
    }
    if any(os.environ.get(k) != v for k, v in expected.items()):
        raise InspectionError("hosted workflow gate rejected")
    sha = os.environ.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or os.environ.get("EXPECTED_SOURCE_COMMIT") != sha:
        raise InspectionError("first-party source commit gate rejected")


def get_bytes(url: str, allowed_host: str, allowed_path: str, limit: int, use_token: bool = False, allowed_query: str = "") -> bytes:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != allowed_host or parsed.path != allowed_path or parsed.query != allowed_query or parsed.fragment or parsed.username or parsed.password:
        raise InspectionError("URL not allowlisted")
    headers = {"User-Agent": "CrystalDeveloper-sci-form-inert-inspector/1.0"}
    token = os.environ.get("GH_API_TOKEN", "") if use_token else ""
    if token:
        if len(token) > 4096 or "\r" in token or "\n" in token:
            raise InspectionError("token shape invalid")
        headers["Authorization"] = "Bearer " + token
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(urllib.request.Request(url, headers=headers), timeout=TIMEOUT) as response:
            if response.geturl() != url:
                raise InspectionError("response URL mismatch")
            length = response.headers.get("Content-Length")
            if length and int(length) > limit:
                raise InspectionError("response too large")
            body = response.read(limit + 1)
    except (urllib.error.URLError, TimeoutError, OSError):
        raise InspectionError("network transport failed") from None
    if len(body) > limit:
        raise InspectionError("response too large")
    return body


def api_json(path: str, query: str = "", limit: int = MAX_API) -> dict:
    url = API_ROOT + path + (("?" + query) if query else "")
    raw = get_bytes(url, "api.github.com", urllib.parse.urlparse(url).path, limit, True, query)
    return json.loads(raw.decode("utf-8"))


def source_inspection() -> dict:
    if len(FILES) > 20 or sum(n for _sha, n in FILES.values()) > MAX_SOURCE:
        raise InspectionError("reviewed source selection exceeds bounds")
    commit = api_json(f"/git/commits/{COMMIT}", limit=128 * 1024)
    if commit.get("sha") != COMMIT or commit.get("tree", {}).get("sha") != TREE:
        raise InspectionError("pinned commit/tree mismatch")
    tree = api_json(f"/git/trees/{TREE}", "recursive=1", MAX_TREE)
    entries = tree.get("tree")
    if tree.get("sha") != TREE or tree.get("truncated") is True or not isinstance(entries, list) or len(entries) > 5000:
        raise InspectionError("pinned tree invalid or truncated")
    indexed = {x.get("path"): x for x in entries if isinstance(x, dict)}
    blobs: dict[str, str] = {}
    for path, (sha, size) in FILES.items():
        p = PurePosixPath(path)
        entry = indexed.get(path)
        if p.is_absolute() or ".." in p.parts or not entry or entry.get("type") != "blob" or entry.get("mode") != "100644" or entry.get("sha") != sha or entry.get("size") != size or size > MAX_FILE:
            raise InspectionError("pinned blob tree metadata mismatch")
        blob = api_json(f"/git/blobs/{sha}", limit=MAX_API)
        if blob.get("sha") != sha or blob.get("encoding") != "base64":
            raise InspectionError("blob metadata mismatch")
        data = base64.b64decode(re.sub(r"\s+", "", blob.get("content", "")), validate=True)
        gitsha = hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()
        if len(data) != size or gitsha != sha:
            raise InspectionError("blob content hash mismatch")
        blobs[path] = data.decode("utf-8", "strict")
    params = blobs["src/eht/params.rs"]
    basis = blobs["src/eht/basis.rs"]
    overlap = blobs["src/eht/overlap.rs"]
    wasm = blobs["crates/wasm/src/eht.rs"]
    solver = blobs["src/eht/solver.rs"]
    entry = blobs["crates/wasm/src/lib.rs"]
    license_text = blobs["LICENSE"]

    # Extract small literal records only; no source text is retained in the report.
    h_match = re.search(r"static\s+H_ORBITALS\s*:[^=]+?=\s*\[(.*?)\];", params, re.S)
    orbital = {}
    if h_match:
        fields = {}
        for field, quoted, number in re.findall(r"(n|l|label|vsip|zeta)\s*:\s*(?:\"([^\"]*)\"|([-+0-9.eE]+))", h_match.group(1)):
            fields[field] = quoted if quoted else number
        orbital = fields
    gaussian = []
    # Only capture the hydrogen 1s STO-3G tuple list and its typed values.
    sto = re.search(r"static\s+STO3G_1S\s*:[^=]+?=\s*\[(.*?)\];", basis, re.S)
    if sto:
        gaussian = [{"coefficient": float(c), "exponentBohrMinus2": float(a)}
                    for c, a in re.findall(r"\(\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*\)", sto.group(1))]
    wasm_exports = sorted(set(re.findall(r"#\[wasm_bindgen\][\s\S]{0,220}?pub\s+(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]{0,500})\)", wasm)))
    entry_exports = sorted(set(re.findall(r"#\[wasm_bindgen\][\s\S]{0,180}?pub\s+(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)", entry)))
    result_block = re.search(r"(?:pub\s+)?struct\s+EhtResult\s*\{([^}]{0,8192})\}", solver, re.S)
    result_fields = sorted(set(re.findall(r"(?m)^\s*pub\s+([A-Za-z_][A-Za-z0-9_]*)\s*:", result_block.group(1)))) if result_block else []
    promote = re.search(r"for\s+key\s+in\s*\[([^]]{0,2048})\]", wasm)
    promoted_keys = sorted(set(re.findall(r'"([a-z][a-z0-9_]*)"', promote.group(1)))) if promote else []
    attribution = sorted(set(re.findall(r"(?m)^\s*//[^\n]*(?:Hehre|Hoffmann|Ammeter|Alvarez|Stewart|Pople)[^\n]*", wasm + params + basis, re.I)))[:40]
    signature_records = rust_wasm_signatures(wasm)
    targeted_names = {"eht_calculate", "solve_eht", "eht_orbital_mesh", "version", "default"}
    return {
        "status": "source-inspected", "repository": f"https://github.com/{OWNER}/{REPO}",
        "commit": COMMIT, "tree": TREE, "commitTreeVerified": True,
        "verifiedBlobs": [{"path": p, "url": f"https://github.com/{OWNER}/{REPO}/blob/{COMMIT}/{p}", "gitBlobSha1": sha, "bytes": size} for p, (sha, size) in FILES.items()],
        "license": {"path": "LICENSE", "sha256": hashlib.sha256(blobs["LICENSE"].encode()).hexdigest(), "mitPermissionMarker": "Permission is hereby granted, free of charge" in license_text},
        "h1Orbital": orbital,
        "defaultK": (lambda m: float(m.group(1)) if m else None)(re.search(r"(?:pub\s+)?const\s+DEFAULT_K\s*:\s*f64\s*=\s*([-+0-9.eE]+)", params)),
        "sto3gLiteralPrimitives": gaussian,
        "basisNormalization": {
            "primitiveCoefficientComment": "pre-normalized" in basis,
            "sPrimitiveNormalizesAsTwoAlphaOverPiToThreeQuarters": "(2α/π)^{3/4}" in basis,
            "cartesianNormFunctionExported": "pub fn gaussian_cartesian_norm" in basis,
            "h1PositionInputAngstromConvertedToBohr": "ang_to_bohr = 1.0 / 0.529177249" in basis,
        },
        "h2OracleCompatibility": {
            "candidate": "predeclared H2 EHT reference; H 1s alpha=-13.6 eV, zeta=1.3, K=1.75, normalized unit-STO-3G 1s overlap model",
            "h1ParametersMatch": orbital.get("vsip") == "-13.6" and orbital.get("zeta") == "1.3",
            "defaultKMatches": (lambda m: bool(m and float(m.group(1)) == 1.75))(re.search(r"(?:pub\s+)?const\s+DEFAULT_K\s*:\s*f64\s*=\s*([-+0-9.eE]+)", params)),
            "solverBasisUsesCandidateContractedGaussian": overlap_basis_evidence(overlap, basis, solver)["basisNormalizationEvidence"]["usesContractedSto3gInEhtSolver"],
            "overlapDiagonalContract": overlap_basis_evidence(overlap, basis, solver)["diagonalContract"],
            "selection": "compatible-only-if-H1-K-and-contracted-basis-and-diagonal-evidence-all-match; otherwise keep unknown; no solver output fitting",
            "currentConclusion": "not-selected-by-inspector; independent reference model must be compared to pinned algorithm semantics before a numerical trial",
        },
        "sto3gExtractionNote": "Empty means the conservative literal scan did not match; inspect the pinned source before using a numerical oracle.",
        "wasmEhtFunctionSignatures": signature_records[:80],
        "wasmEhtFunctionSignaturesOmitted": max(0, len(signature_records) - 80),
        "targetedWasmBindings": {name: any(record["name"] == name for record in signature_records) for name in sorted(targeted_names)},
        "ehtResultStructPublicFieldNames": result_fields[:64],
        "ehtResultStructFieldsOmitted": max(0, len(result_fields) - 64),
        "ehtWorkflowPromotedJsonKeys": promoted_keys[:32],
        "ehtWorkflowPromotedJsonKeysOmitted": max(0, len(promoted_keys) - 32),
        "resultFieldScanIsHeuristic": True,
        "wasmInitExports": entry_exports,
        "ehtOverlapAndBasisEvidence": overlap_basis_evidence(overlap, basis, solver),
        "ehtSourceAttributionMarkers": attribution,
        "apiShapeScanIsHeuristic": True,
    }


def read_uleb(buf: bytes, pos: int, max_bits: int = 32) -> tuple[int, int]:
    value = 0
    max_bytes = (max_bits + 6) // 7
    for index in range(max_bytes):
        if pos >= len(buf):
            break
        byte = buf[pos]
        pos += 1
        payload = byte & 0x7f
        shift = index * 7
        if shift >= max_bits or payload >= (1 << min(7, max_bits - shift)):
            raise InspectionError("wasm LEB128 overflow")
        value |= payload << shift
        if not byte & 0x80:
            return value, pos
    raise InspectionError("invalid wasm LEB128")


def wasm_name(buf: bytes, pos: int, end: int) -> tuple[str, int]:
    size, pos = read_uleb(buf, pos)
    if size > 4096 or pos + size > end:
        raise InspectionError("invalid wasm name")
    try:
        value = buf[pos:pos + size].decode("utf-8", "strict")
    except UnicodeDecodeError:
        raise InspectionError("invalid wasm name") from None
    return value, pos + size


def wasm_limits(buf: bytes, pos: int, end: int, memory: bool) -> tuple[dict, int]:
    flags, pos = read_uleb(buf, pos)
    allowed = 0x07 if memory else 0x01
    if flags & ~allowed:
        raise InspectionError("unknown wasm limits flags")
    wide = memory and bool(flags & 0x04)
    bits = 64 if wide else 32
    minimum, pos = read_uleb(buf, pos, bits)
    maximum = None
    if flags & 0x01:
        maximum, pos = read_uleb(buf, pos, bits)
        if maximum < minimum:
            raise InspectionError("invalid wasm memory limits")
    shared = memory and bool(flags & 0x02)
    if shared and maximum is None:
        raise InspectionError("shared wasm memory lacks maximum")
    return {"minimumPages": minimum, "maximumPages": maximum, "shared": shared, "memory64": wide}, pos


def wasm_module_metadata(data: bytes) -> dict:
    if not data.startswith(b"\0asm\x01\0\0\0"):
        return {"magicValid": False, "exports": [], "importedMemories": [], "definedMemories": []}
    names = []
    imported_memories = []
    defined_memories = []
    section_pos = 8
    while section_pos < len(data):
        section_id = data[section_pos]
        section_pos += 1
        section_length, section_pos = read_uleb(data, section_pos)
        section_end = section_pos + section_length
        if section_end > len(data):
            raise InspectionError("invalid wasm section length")
        if section_id == 2:
            count, cursor = read_uleb(data, section_pos)
            if count > 4096:
                raise InspectionError("wasm import count cap exceeded")
            for _ in range(count):
                module, cursor = wasm_name(data, cursor, section_end)
                field, cursor = wasm_name(data, cursor, section_end)
                if cursor >= section_end:
                    raise InspectionError("invalid wasm import entry")
                kind = data[cursor]
                cursor += 1
                if kind == 0:
                    _type_index, cursor = read_uleb(data, cursor)
                elif kind == 1:
                    if cursor >= section_end:
                        raise InspectionError("invalid wasm table import")
                    cursor += 1
                    _table_limits, cursor = wasm_limits(data, cursor, section_end, False)
                elif kind == 2:
                    limits, cursor = wasm_limits(data, cursor, section_end, True)
                    imported_memories.append({"module": module, "name": field, **limits})
                elif kind == 3:
                    if cursor + 2 > section_end:
                        raise InspectionError("invalid wasm global import")
                    cursor += 2
                elif kind == 4:
                    _attribute, cursor = read_uleb(data, cursor)
                    _type_index, cursor = read_uleb(data, cursor)
                else:
                    raise InspectionError("unknown wasm import kind")
            if cursor != section_end:
                raise InspectionError("wasm import section length mismatch")
        elif section_id == 5:
            count, cursor = read_uleb(data, section_pos)
            if count > 128:
                raise InspectionError("wasm memory count cap exceeded")
            for index in range(count):
                limits, cursor = wasm_limits(data, cursor, section_end, True)
                defined_memories.append({"index": index, **limits})
            if cursor != section_end:
                raise InspectionError("wasm memory section length mismatch")
        elif section_id == 7:
            count, cursor = read_uleb(data, section_pos)
            if count > 4096:
                raise InspectionError("wasm export count cap exceeded")
            for _ in range(count):
                name, cursor = wasm_name(data, cursor, section_end)
                if cursor >= section_end:
                    raise InspectionError("invalid wasm export entry")
                cursor += 1  # external kind
                _index, cursor = read_uleb(data, cursor)
                names.append(name)
            if cursor != section_end:
                raise InspectionError("wasm export section length mismatch")
        section_pos = section_end
    shared = any(item["shared"] for item in imported_memories + defined_memories)
    return {
        "magicValid": True,
        "exports": sorted(set(names)),
        "importedMemories": imported_memories,
        "definedMemories": defined_memories,
        "sharedMemoryPresent": shared,
        "crossOriginIsolation": "shared-memory-declared-browser-origin-policy-review-needed" if shared else "not-required-by-wasm-memory-types",
        "crossOriginIsolationScope": "Static memory-type evidence only; do not infer deployment compatibility without the actual JavaScript initialization and browser-origin checks"
    }


def wasm_exports(data: bytes) -> list[str]:
    return wasm_module_metadata(data)["exports"]


def compact_type(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip())[:512]


def split_typed_parameters(value: str) -> list[dict]:
    """Split a Rust/TypeScript parameter list without treating generic commas as separators."""
    out = []
    start = 0
    depth = 0
    quote = ""
    escaped = False
    for index, char in enumerate(value):
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = ""
            continue
        if char in "\"`":
            quote = char
        elif char in "([{<":
            depth += 1
        elif char in ")]}>" and depth:
            depth -= 1
        elif char == "," and depth == 0:
            piece = value[start:index].strip()
            if piece:
                out.append(piece)
            start = index + 1
    tail = value[start:].strip()
    if tail:
        out.append(tail)
    result = []
    for piece in out[:64]:
        if ":" in piece:
            name, typ = piece.split(":", 1)
            result.append({"name": name.strip().lstrip("&"), "type": compact_type(typ)})
        else:
            result.append({"name": piece[:128], "type": None})
    return result


def rust_wasm_signatures(source: str) -> list[dict]:
    """Capture declaration-only binding signatures; function bodies are not inspected."""
    records = []
    pattern = re.compile(r"#\[wasm_bindgen\][\s\S]{0,300}?\bpub\s+(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(")
    for match in pattern.finditer(source):
        cursor = match.end()
        begin = cursor
        depth = 1
        while cursor < len(source) and cursor - begin <= 4096 and depth:
            if source[cursor] == "(":
                depth += 1
            elif source[cursor] == ")":
                depth -= 1
            cursor += 1
        if depth:
            continue
        args = source[begin:cursor - 1]
        suffix = source[cursor:cursor + 512]
        return_match = re.match(r"\s*->\s*([^\{;]+)", suffix)
        records.append({"name": match.group(1), "parameters": split_typed_parameters(args),
                        "returnType": compact_type(return_match.group(1)) if return_match else "()"})
        if len(records) >= 256:
            break
    return sorted(records, key=lambda item: item["name"])


def js_export_metadata(source: str) -> dict:
    """Report declared JS export names and aliases, without evaluating generated glue."""
    names = set(re.findall(r"(?m)^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)", source))
    aliases = []
    for block in re.findall(r"(?m)^\s*export\s*\{([^}]{0,8192})\}\s*(?:from\s*['\"][^'\"]+['\"])?\s*;?", source):
        for part in block.split(","):
            fields = re.split(r"\s+as\s+", part.strip())
            if fields and re.fullmatch(r"[A-Za-z_$][\w$]*", fields[0]):
                local = fields[0]
                exported = fields[1] if len(fields) == 2 else local
                if re.fullmatch(r"[A-Za-z_$][\w$]*", exported):
                    names.add(exported)
                    aliases.append({"local": local, "exported": exported})
    default_local = re.search(r"(?m)^\s*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?", source)
    if re.search(r"(?m)^\s*export\s+default\s+(?:async\s+)?function\b", source):
        names.add("default")
    default_alias = default_local.group(1) if default_local else None
    if default_alias:
        names.add("default")
    return {"names": sorted(names), "aliases": aliases[:256], "aliasesOmitted": max(0, len(aliases) - 256),
            "defaultLocal": default_alias}


def declaration_signatures(source: str, wanted: set[str]) -> list[dict]:
    """Capture bounded .d.ts function signatures for named package API entries."""
    records = []
    for match in re.finditer(r"\bexport\s+(?:declare\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(", source):
        name = match.group(1)
        if name not in wanted:
            continue
        start = match.end()
        cursor = start
        depth = 1
        while cursor < len(source) and cursor - start <= 4096 and depth:
            if source[cursor] == "(":
                depth += 1
            elif source[cursor] == ")":
                depth -= 1
            cursor += 1
        if depth:
            continue
        args = source[start:cursor - 1]
        return_match = re.match(r"\s*:\s*([^;\n]+)", source[cursor:cursor + 1024])
        records.append({"name": name, "parameters": split_typed_parameters(args),
                        "returnType": compact_type(return_match.group(1)) if return_match else None})
    default_match = re.search(r"\bexport\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(", source)
    if default_match and ("default" in wanted or default_match.group(1) in wanted):
        start = default_match.end()
        cursor = start
        depth = 1
        while cursor < len(source) and cursor - start <= 4096 and depth:
            if source[cursor] == "(":
                depth += 1
            elif source[cursor] == ")":
                depth -= 1
            cursor += 1
        if not depth:
            return_match = re.match(r"\s*:\s*([^;\n]+)", source[cursor:cursor + 1024])
            records.append({"name": "default", "localName": default_match.group(1), "parameters": split_typed_parameters(source[start:cursor - 1]),
                            "returnType": compact_type(return_match.group(1)) if return_match else None})
    return sorted(records, key=lambda item: item["name"])


def overlap_basis_evidence(overlap: str, basis: str, solver: str) -> dict:
    """Conservative source facts; absence of a narrow pattern remains explicitly unknown."""
    overlap_names = sorted(set(re.findall(r"(?m)^\s*(?:pub\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(", overlap)))
    solver_names = sorted(set(re.findall(r"(?m)^\s*(?:pub\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(", solver)))
    normalized_diag = bool(re.search(r"(?is)(?:if\s+\w+\s*==\s*\w+|if\s+\w+\s*!=\s*\w+)[^;]{0,500}(?:return|=)\s*(?:1(?:\.0*)?|1\.0)\b", overlap))
    self_overlap_norm = bool(re.search(r"(?is)\b(?:s_ii|sii|self_overlap|overlap\w*)\b[^;{}]{0,300}(?:sqrt|powf|powi)[^;{}]{0,300}", overlap))
    calls = sorted(set(re.findall(r"\b([A-Za-z_][A-Za-z0-9_]*)\s*\(", solver)) & set(overlap_names))
    uses_sto3g = "STO3G_1S" in solver or "STO3G_1S" in overlap
    return {
        "overlapFunctionNames": overlap_names[:64], "solverFunctionNames": solver_names[:64],
        "solverCallsOverlapFunctions": calls,
        "solverOrOverlapReferencesSTO3G1S": uses_sto3g,
        "unitDiagonalExplicitPattern": normalized_diag,
        "selfOverlapRenormalizationPattern": self_overlap_norm,
        "diagonalContract": "explicit-unit-diagonal-pattern-found" if normalized_diag else "unknown-from-conservative-pattern-scan",
        "basisNormalizationEvidence": {
            "coefficientSourceMentionsPreNormalized": "pre-normalized" in basis,
            "primitiveGaussianNormalizationFormulaMentioned": "(2α/π)^{3/4}" in basis,
            "usesContractedSto3gInEhtSolver": uses_sto3g,
            "solverBasisConclusion": "contracted-STO-3G-reference-compatible" if uses_sto3g else "not-established; STO-3G literal alone does not prove EHT solver uses that basis",
        },
        "scanIsHeuristic": True,
    }


def self_test() -> None:
    assert read_uleb(b"\x85\x01", 0) == (133, 2)
    tiny_wasm = b"\0asm\x01\0\0\0\x07\x05\x01\x01x\0\0"
    assert wasm_exports(tiny_wasm) == ["x"]
    # Synthetic section 2: one imported shared memory, min 1 / max 4 pages.
    shared_import = bytes.fromhex("0061736d01000000020b0103656e76016d02030104")
    shared_info = wasm_module_metadata(shared_import)
    assert shared_info["sharedMemoryPresent"] is True
    assert shared_info["importedMemories"] == [{"module": "env", "name": "m", "minimumPages": 1, "maximumPages": 4, "shared": True, "memory64": False}]
    defined_memory = bytes.fromhex("0061736d01000000050401010205")
    defined_info = wasm_module_metadata(defined_memory)
    assert defined_info["definedMemories"] == [{"index": 0, "minimumPages": 2, "maximumPages": 5, "shared": False, "memory64": False}]
    assert defined_info["crossOriginIsolation"] == "not-required-by-wasm-memory-types"
    js = "export function initSync(module) {}\nconst start = async (input) => input;\nexport { start as init, initSync };\nexport default start;"
    js_info = js_export_metadata(js)
    assert {"init", "initSync", "default"}.issubset(js_info["names"])
    assert {"local": "start", "exported": "init"} in js_info["aliases"]
    assert js_info["defaultLocal"] == "start"
    declarations = "export function eht_calculate(elements: string, coords_flat: string, k?: number): EhtResult;\nexport function init(module_or_path?: InitInput): Promise<InitOutput>;\nexport function initSync(module: SyncInitInput): InitOutput;\nexport default init;"
    dts = declaration_signatures(declarations, {"eht_calculate", "init", "initSync"})
    assert dts == [
        {"name": "eht_calculate", "parameters": [{"name": "elements", "type": "string"}, {"name": "coords_flat", "type": "string"}, {"name": "k?", "type": "number"}], "returnType": "EhtResult"},
        {"name": "init", "parameters": [{"name": "module_or_path?", "type": "InitInput"}], "returnType": "Promise<InitOutput>"},
        {"name": "initSync", "parameters": [{"name": "module", "type": "SyncInitInput"}], "returnType": "InitOutput"},
    ], dts
    typed = rust_wasm_signatures("#[wasm_bindgen]\npub fn eht_calculate(elements: String, coords_flat: String, k: f64) -> Result<JsValue, JsValue> { }\n")
    assert typed == [{"name": "eht_calculate", "parameters": [{"name": "elements", "type": "String"}, {"name": "coords_flat", "type": "String"}, {"name": "k", "type": "f64"}], "returnType": "Result<JsValue, JsValue>"}], typed
    overlap_fixture = "pub fn overlap_matrix() {}\nif i == j { return 1.0; }"
    basis_fixture = "// pre-normalized; (2α/π)^{3/4}\nstatic STO3G_1S: () = ();"
    solver_fixture = "pub fn solve() { overlap_matrix(); }"
    evidence = overlap_basis_evidence(overlap_fixture, basis_fixture, solver_fixture)
    assert evidence["diagonalContract"] == "explicit-unit-diagonal-pattern-found"
    assert evidence["solverCallsOverlapFunctions"] == ["overlap_matrix"]
    assert evidence["basisNormalizationEvidence"]["usesContractedSto3gInEhtSolver"] is False
    h_text = 'static H_ORBITALS: [OrbitalDef; 1] = [OrbitalDef { n: 1, l: 0, label: "1s", vsip: -13.6, zeta: 1.3 }];'
    block = re.search(r"static\s+H_ORBITALS\s*:[^=]+?=\s*\[(.*?)\];", h_text, re.S)
    assert block
    got = {k: (quoted or number) for k, quoted, number in re.findall(r'(n|l|label|vsip|zeta)\s*:\s*(?:"([^"]*)"|([-+0-9.eE]+))', block.group(1))}
    assert got == {"n": "1", "l": "0", "label": "1s", "vsip": "-13.6", "zeta": "1.3"}, got
    basis = "static STO3G_1S: [(f64, f64); 3] = [(0.154329, 2.227660), (0.535328, 0.405771), (0.444635, 0.109818)];"
    sto = re.search(r"static\s+STO3G_1S\s*:[^=]+?=\s*\[(.*?)\];", basis, re.S)
    vals = [(float(c), float(a)) for c, a in re.findall(r"\(\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*\)", sto.group(1))]
    assert vals == [(0.154329, 2.227660), (0.535328, 0.405771), (0.444635, 0.109818)]


def package_inspection(source_result: dict | None) -> dict:
    raw = get_bytes(PACKAGE_URL, "registry.npmjs.org", "/sci-form-wasm/-/sci-form-wasm-2.3.0.tgz", MAX_TARBALL)
    digest = hashlib.sha512(raw).digest()
    actual_hex = digest.hex()
    actual_sri = "sha512-" + base64.b64encode(digest).decode("ascii")
    if actual_hex != PACKAGE_SHA512_HEX or actual_sri != PACKAGE_INTEGRITY:
        raise InspectionError("npm archive integrity mismatch")
    members = []
    total = 0
    payload_summary = []
    seen = set()
    declarations: dict[str, str] = {}
    wasm_memory_records = []
    try:
        archive = tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz")
        for item in archive:
            name = item.name
            path = PurePosixPath(name)
            if path.is_absolute() or ".." in path.parts or not name.startswith("package/") or name in seen or item.size < 0:
                raise InspectionError("npm archive path/type/count rejected")
            seen.add(name)
            if item.isdir():
                if item.size != 0:
                    raise InspectionError("npm directory entry has data")
                continue
            if not item.isfile() or len(members) >= MAX_FILES:
                raise InspectionError("npm archive path/type/count rejected")
            total += item.size
            if total > MAX_UNPACKED:
                raise InspectionError("npm unpacked byte cap exceeded")
            stream = archive.extractfile(item)
            if stream is None:
                raise InspectionError("npm member unavailable")
            data = stream.read(item.size + 1)
            if len(data) != item.size:
                raise InspectionError("npm member size mismatch")
            rel = name[len("package/"):]
            rec = {"path": rel, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
            if rel == "package.json":
                manifest = json.loads(data.decode("utf-8", "strict"))
                rec["metadata"] = {"name": manifest.get("name"), "version": manifest.get("version"), "main": manifest.get("main"), "module": manifest.get("module"), "types": manifest.get("types"), "exportsDeclared": "exports" in manifest, "dependencyCount": len(manifest.get("dependencies", {})), "scripts": sorted(manifest.get("scripts", {}).keys())[:24]}
            if rel.lower().endswith(".wasm"):
                metadata = wasm_module_metadata(data)
                all_exports = metadata["exports"]
                rec["wasmMagicValid"] = metadata["magicValid"]
                rec["wasmExports"] = all_exports[:128]
                rec["wasmExportsOmitted"] = max(0, len(all_exports) - 128)
                rec["targetedWasmExports"] = {name: name in all_exports for name in ("eht_calculate", "solve_eht", "eht_orbital_mesh", "version", "default")}
                rec["wasmMemory"] = {"imported": metadata["importedMemories"], "defined": metadata["definedMemories"], "sharedMemoryPresent": metadata["sharedMemoryPresent"], "crossOriginIsolation": metadata["crossOriginIsolation"], "scope": metadata["crossOriginIsolationScope"]}
                wasm_memory_records.append({"path": rel, **rec["wasmMemory"]})
            if rel.lower().endswith(".d.ts"):
                declarations[rel] = data.decode("utf-8", "strict")
                rec["targetedDeclarationSignatures"] = declaration_signatures(declarations[rel], {"eht_calculate", "solve_eht", "init", "initSync"})
                rec["defaultDeclaration"] = bool(re.search(r"(?m)^\s*export\s+default\b", declarations[rel]))
            if rel.rsplit("/", 1)[-1].upper().startswith("LICENSE"):
                text = data.decode("utf-8", "replace")
                rec["licenseMarkers"] = {
                    "mitPermission": "Permission is hereby granted, free of charge" in text,
                    "apacheLicense": "Apache License" in text,
                    "copyright": "Copyright" in text,
                    "sha256": hashlib.sha256(data).hexdigest(),
                }
            if rel.lower().endswith((".js", ".mjs", ".cjs")):
                text = data.decode("utf-8", "strict")
                js_meta = js_export_metadata(text)
                all_exports = js_meta["names"]
                all_imports = sorted(set(re.findall(r"(?m)^\s*(?:import|export)\s+(?:[^'\"]*?\s+from\s*)?['\"]([^'\"]+)['\"]", text)))
                target_names = ("eht_calculate", "solve_eht", "eht_orbital_mesh", "version", "init", "initSync", "default")
                rec["exports"] = all_exports[:80]
                rec["exportsOmitted"] = max(0, len(all_exports) - 80)
                rec["targetedExports"] = {name: name in all_exports for name in target_names}
                rec["exportAliases"] = js_meta["aliases"]
                rec["exportAliasesOmitted"] = js_meta["aliasesOmitted"]
                rec["defaultExportLocal"] = js_meta["defaultLocal"]
                rec["targetedDeclarationSignatures"] = declaration_signatures(declarations.get("sci_form_wasm.d.ts", ""), {"eht_calculate", "solve_eht", "init", "initSync"}) if rel == "sci_form_wasm.js" else []
                rec["imports"] = all_imports[:80]
                rec["importsOmitted"] = max(0, len(all_imports) - 80)
                rec["cspRelevantCapabilities"] = {
                    "webAssembly": bool(re.search(r"\bWebAssembly\b", text)),
                    "dynamicCodeEval": bool(re.search(r"\b(?:eval|new\s+Function)\s*\(", text)),
                    "fetch": bool(re.search(r"\bfetch\s*\(", text)),
                    "worker": bool(re.search(r"\b(?:Worker|SharedWorker)\s*\(", text)),
                    "importScripts": bool(re.search(r"\bimportScripts\s*\(", text)),
                    "blobUrl": "blob:" in text,
                }
                rec["wasmConcurrencyMarkers"] = {"sharedArrayBuffer": "SharedArrayBuffer" in text, "atomics": bool(re.search(r"\bAtomics\.", text)), "crossOriginIsolated": "crossOriginIsolated" in text}
                rec["capabilityScanIsHeuristic"] = True
            payload_summary.append(rec)
            members.append(rel)
        archive.close()
    except (tarfile.TarError, OSError, ValueError, json.JSONDecodeError):
        raise InspectionError("npm archive parse failed") from None
    if len(members) != 19:
        raise InspectionError("npm archive member count differs from reviewed metadata")
    main_js = next((rec for rec in payload_summary if rec.get("path") == "sci_form_wasm.js"), None)
    if main_js is not None:
        main_js["targetedDeclarationSignatures"] = declaration_signatures(declarations.get("sci_form_wasm.d.ts", ""), {"eht_calculate", "solve_eht", "init", "initSync", "default"})
    js_capability_evidence = {"sharedArrayBuffer": False, "atomics": False, "crossOriginIsolated": False}
    for rec in payload_summary:
        if rec.get("path") == "sci_form_wasm.js":
            # The package bytes remain in memory only; summarize selected runtime primitives.
            # This field is populated during the bounded JS scan below.
            js_capability_evidence = rec.get("wasmConcurrencyMarkers", js_capability_evidence)
    return {
        "status": "package-inspected-as-inert-bytes", "url": PACKAGE_URL,
        "name": "sci-form-wasm", "version": "2.3.0", "sha512Hex": actual_hex,
        "integrity": actual_sri, "archiveBytes": len(raw), "unpackedBytes": total,
        "publisherProvenanceClaim": {"repository": f"https://github.com/{OWNER}/{REPO}", "tag": "v2.3.0", "sourceCommit": COMMIT, "tagSignatureStatus": "annotated tag unsigned per reviewed metadata; no signature verification asserted by this inspector"},
        "memberCount": len(members), "members": payload_summary,
        "wasmMemorySummary": {"modules": wasm_memory_records, "sharedMemoryPresent": any(module["sharedMemoryPresent"] for module in wasm_memory_records), "jsConcurrencyMarkers": js_capability_evidence, "interpretation": "Static shared-memory declarations and JavaScript markers only. Review actual initialization and target browser-origin behavior before deciding deployment compatibility; this inspector does not execute that compatibility test."},
        "runtimeExecutionPerformed": False, "archiveExtractionPerformed": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=("source", "package", "final", "self-test"))
    args = parser.parse_args()
    if args.phase == "self-test":
        self_test()
        return 0
    gate()
    out = os.path.abspath(OUTPUT)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    try:
        if args.phase == "source":
            result = {"schema": "crystaldeveloper.sci-form-inert-inspection.v1", "phase": "source", "projectSource": os.environ["GITHUB_SHA"], "upstream": source_inspection()}
        elif args.phase == "package":
            result = {"schema": "crystaldeveloper.sci-form-inert-inspection.v1", "phase": "package", "projectSource": os.environ["GITHUB_SHA"], "package": package_inspection(None)}
        else:
            # Final assembly reads only our own bounded JSON receipts, never upstream code.
            source_path = os.path.abspath(".runtime/sci-form-inert-inspection-source.json")
            package_path = os.path.abspath(".runtime/sci-form-inert-inspection-package.json")
            with open(source_path, "rb") as fh:
                src = json.loads(fh.read(64 * 1024).decode("utf-8"))
            with open(package_path, "rb") as fh:
                pkg = json.loads(fh.read(48 * 1024).decode("utf-8"))
            result = {"schema": "crystaldeveloper.sci-form-inert-inspection.v1", "status": "inspected", "phase": "final", "projectSource": os.environ["GITHUB_SHA"], "source": src.get("upstream"), "package": pkg.get("package")}
        encoded = (json.dumps(result, indent=2, sort_keys=True) + "\n").encode("utf-8")
        if len(encoded) > 96 * 1024:
            raise InspectionError("report byte cap exceeded")
        if args.phase == "final":
            target = out
        else:
            target = out.replace(".json", f"-{args.phase}.json")
        with open(target, "wb") as fh:
            fh.write(encoded)
        return 0
    except Exception as error:
        # Always leave a small, categorical receipt; never serialize exception text.
        if isinstance(error, InspectionError):
            category = str(error)
        elif isinstance(error, json.JSONDecodeError):
            category = "JSON_INVALID"
        elif isinstance(error, OSError):
            category = "IO_FAILURE"
        else:
            category = "INSPECTOR_ERROR"
        failure = {"schema": "crystaldeveloper.sci-form-inert-inspection.v1", "status": "failed", "phase": args.phase, "category": category, "projectSource": os.environ.get("GITHUB_SHA"), "upstreamCommit": COMMIT, "upstreamTree": TREE}
        with open(out, "wb") as fh:
            fh.write((json.dumps(failure, indent=2, sort_keys=True) + "\n").encode("utf-8"))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
