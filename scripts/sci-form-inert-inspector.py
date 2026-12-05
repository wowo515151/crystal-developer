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
    signature_records = [{"name": n, "parameters": [x.strip().split(":", 1)[0].strip() for x in args.split(",") if x.strip()]} for n, args in wasm_exports]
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
        "ehtSourceAttributionMarkers": attribution,
        "apiShapeScanIsHeuristic": True,
    }


def read_uleb(buf: bytes, pos: int) -> tuple[int, int]:
    value = shift = 0
    while pos < len(buf) and shift < 35:
        byte = buf[pos]
        pos += 1
        value |= (byte & 0x7f) << shift
        if not byte & 0x80:
            return value, pos
        shift += 7
    raise InspectionError("invalid wasm LEB128")


def wasm_exports(data: bytes) -> list[str]:
    if not data.startswith(b"\0asm\x01\0\0\0"):
        return []
    names = []
    pos = 8
    while pos < len(data):
        section_id = data[pos]
        pos += 1
        length, pos = read_uleb(data, pos)
        end = pos + length
        if end > len(data):
            raise InspectionError("invalid wasm section length")
        if section_id == 7:
            count, cursor = read_uleb(data, pos)
            if count > 4096:
                raise InspectionError("wasm export count cap exceeded")
            for _ in range(count):
                n, cursor = read_uleb(data, cursor)
                if cursor + n + 1 > end:
                    raise InspectionError("invalid wasm export entry")
                try:
                    names.append(data[cursor:cursor+n].decode("utf-8", "strict"))
                except UnicodeDecodeError:
                    raise InspectionError("invalid wasm export name") from None
                cursor += n + 1  # name plus external kind; index is LEB, skipped below
                _index, cursor = read_uleb(data, cursor)
            break
        pos = end
    return sorted(set(names))


def self_test() -> None:
    assert read_uleb(b"\x85\x01", 0) == (133, 2)
    tiny_wasm = b"\0asm\x01\0\0\0\x07\x05\x01\x01x\0\0"
    assert wasm_exports(tiny_wasm) == ["x"]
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
                all_exports = wasm_exports(data)
                rec["wasmMagicValid"] = data.startswith(b"\0asm\x01\0\0\0")
                rec["wasmExports"] = all_exports[:128]
                rec["wasmExportsOmitted"] = max(0, len(all_exports) - 128)
                rec["targetedWasmExports"] = {name: name in all_exports for name in ("eht_calculate", "solve_eht", "eht_orbital_mesh", "version", "default")}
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
                all_exports = sorted(set(re.findall(r"(?m)^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)", text)))
                all_imports = sorted(set(re.findall(r"(?m)^\s*(?:import|export)\s+(?:[^'\"]*?\s+from\s*)?['\"]([^'\"]+)['\"]", text)))
                target_names = ("eht_calculate", "solve_eht", "eht_orbital_mesh", "version", "init", "initSync", "default")
                rec["exports"] = all_exports[:80]
                rec["exportsOmitted"] = max(0, len(all_exports) - 80)
                rec["targetedExports"] = {name: (name in all_exports) or (name == "default" and bool(re.search(r"(?m)^\s*export\s+default\b", text))) for name in target_names}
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
                rec["capabilityScanIsHeuristic"] = True
            payload_summary.append(rec)
            members.append(rel)
        archive.close()
    except (tarfile.TarError, OSError, ValueError, json.JSONDecodeError):
        raise InspectionError("npm archive parse failed") from None
    if len(members) != 19:
        raise InspectionError("npm archive member count differs from reviewed metadata")
    return {
        "status": "package-inspected-as-inert-bytes", "url": PACKAGE_URL,
        "name": "sci-form-wasm", "version": "2.3.0", "sha512Hex": actual_hex,
        "integrity": actual_sri, "archiveBytes": len(raw), "unpackedBytes": total,
        "publisherProvenanceClaim": {"repository": f"https://github.com/{OWNER}/{REPO}", "tag": "v2.3.0", "sourceCommit": COMMIT, "tagSignatureStatus": "annotated tag unsigned per reviewed metadata; no signature verification asserted by this inspector"},
        "memberCount": len(members), "members": payload_summary,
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
