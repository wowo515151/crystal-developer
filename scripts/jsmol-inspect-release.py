#!/usr/bin/env python3
"""Bounded, read-only inventory of the official JSmol 16.5.7 release ZIP.

This script never extracts archive members and never executes downloaded bytes.
It is intended to run only in the gated GitHub-hosted workflow.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import sys
import tempfile
import time
import urllib.parse
import urllib.error
import urllib.request
import zipfile

RELEASE_URL = (
    "https://downloads.sourceforge.net/project/jmol/Jmol/Version%2016.5/"
    "Jmol%2016.5.7/Jmol-16.5.7-binary.zip"
)
MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
MAX_NESTED_BYTES = 80 * 1024 * 1024
MAX_MEMBERS = 60_000
MAX_UNCOMPRESSED_BYTES = 750 * 1024 * 1024
MAX_TEXT_MEMBER_BYTES = 512 * 1024
MAX_INSPECTED_JS_BYTES = 12 * 1024 * 1024
TIMEOUT_SECONDS = 60
LICENSE_RE = re.compile(r"(?:^|/)(?:license|licence|copying|notice|readme)(?:[._-].*)?$", re.I)
JS_ENTRY_RE = re.compile(r"(?:^|/)(?:JSmol(?:\.min)?\.js|Jmol\.js)$", re.I)


def assert_hosted_gate() -> None:
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise RuntimeError("inspection is restricted to GitHub Actions")
    if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise RuntimeError("self-hosted and workstation execution are forbidden")
    if os.environ.get("RUNNER_OS") != "Linux":
        raise RuntimeError("this inspection profile requires hosted Linux")
    if os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true":
        raise RuntimeError("HOSTED_EXECUTION_AUTHORIZED must be true")


def allowed_url(url: str) -> bool:
    return url == RELEASE_URL


def sourceforge_host(url: str) -> bool:
    host = (urllib.parse.urlparse(url).hostname or "").lower().rstrip(".")
    return host == "sourceforge.net" or host.endswith(".sourceforge.net") or host.endswith(".dl.sourceforge.net")


class SourceForgeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not sourceforge_host(newurl) or urllib.parse.urlparse(newurl).scheme != "https":
            raise RuntimeError("refused redirect outside HTTPS SourceForge hosts")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url: str, destination: Path) -> tuple[int, str, str]:
    if not allowed_url(url):
        raise RuntimeError("release URL differs from the reviewed 16.5.7 pin")
    opener = urllib.request.build_opener(SourceForgeRedirectHandler())
    request = urllib.request.Request(url, headers={"User-Agent": "CrystalDeveloper-JSmol-inspector/1.0"})
    digest = hashlib.sha256()
    size = 0
    with opener.open(request, timeout=TIMEOUT_SECONDS) as response, destination.open("wb") as target:
        final_url = response.geturl()
        if not sourceforge_host(final_url) or urllib.parse.urlparse(final_url).scheme != "https":
            raise RuntimeError("final download URL is not HTTPS SourceForge")
        declared = response.headers.get("Content-Length")
        if declared and int(declared) > MAX_ARCHIVE_BYTES:
            raise RuntimeError("release archive exceeds byte limit")
        while True:
            block = response.read(1024 * 1024)
            if not block:
                break
            size += len(block)
            if size > MAX_ARCHIVE_BYTES:
                raise RuntimeError("release archive exceeds byte limit")
            digest.update(block)
            target.write(block)
    return size, digest.hexdigest(), final_url


def safe_member_name(name: str) -> bool:
    if "\\" in name or "\x00" in name:
        return False
    path = PurePosixPath(name)
    return not path.is_absolute() and all(part not in ("", ".", "..") for part in path.parts)


def bounded_members(archive: zipfile.ZipFile) -> tuple[list[zipfile.ZipInfo], int, int]:
    infos = archive.infolist()
    if len(infos) > MAX_MEMBERS:
        raise RuntimeError("archive member-count limit exceeded")
    total = 0
    unsafe_names = 0
    for info in infos:
        total += info.file_size
        if total > MAX_UNCOMPRESSED_BYTES:
            raise RuntimeError("archive uncompressed-size limit exceeded")
        if not safe_member_name(info.filename):
            unsafe_names += 1
    return infos, total, unsafe_names


def read_small(archive: zipfile.ZipFile, info: zipfile.ZipInfo) -> bytes | None:
    if info.file_size > MAX_TEXT_MEMBER_BYTES or info.is_dir():
        return None
    data = archive.read(info)
    if len(data) != info.file_size or b"\x00" in data:
        return None
    return data


def license_facts(data: bytes) -> dict[str, object]:
    text = data.decode("utf-8", errors="replace")
    license_ids = sorted(set(re.findall(r"\b(?:LGPL|GPL|BSD|MIT|Apache|MPL|EPL|CC0)(?:[- ]?\d(?:\.\d+)*)?(?:[- ]OR[- ](?:later|any later version))?\b", text, re.I)))
    return {
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "licenseMarkers": license_ids[:12],
        "mentionsJmol": bool(re.search(r"Jmol|JSmol", text, re.I)),
        "textExcerptOmitted": True,
    }


def inspect_zip(raw: bytes, archive_label: str) -> dict[str, object]:
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        infos, total, unsafe = bounded_members(archive)
        selected = []
        licenses: list[dict[str, object]] = []
        license_candidates = [item for item in infos if safe_member_name(item.filename) and LICENSE_RE.search(item.filename)]
        js_entries = []
        for info in infos:
            name = info.filename
            if not safe_member_name(name):
                continue
            lower = name.lower()
            if (
                JS_ENTRY_RE.search(name)
                or lower.endswith("/core/package.js")
                or lower.endswith("/j2s/core/package.js")
                or "jmoljar" in lower
                or "j2s/core" in lower
            ) and len(selected) < 80:
                selected.append({"path": name[:260], "bytes": info.file_size, "compressedBytes": info.compress_size})
            if JS_ENTRY_RE.search(name):
                js_entries.append(info)
        for info in license_candidates[:16]:
            data = read_small(archive, info)
            if data is not None:
                licenses.append({"path": info.filename[:260], **license_facts(data)})

        api_signals = set()
        scanned_js_bytes = 0
        js_eval_signals = set()
        for info in js_entries[:5]:
            if info.file_size > MAX_INSPECTED_JS_BYTES - scanned_js_bytes:
                continue
            content = read_small_for_scan(archive, info, MAX_INSPECTED_JS_BYTES - scanned_js_bytes)
            if content is None:
                continue
            scanned_js_bytes += len(content)
            for token in (b"getPropertyAsArray", b"getPropertyAsJSON", b"getProperty", b"scriptWait", b"script("):
                if token in content:
                    api_signals.add(token.decode("ascii"))
            for token in (b"eval(", b"new Function", b"Function(", b"WebAssembly.instantiate"):
                if token in content:
                    js_eval_signals.add(token.decode("ascii"))
        return {
            "label": archive_label,
            "memberCount": len(infos),
            "uncompressedBytesFromDirectory": total,
            "unsafeMemberNamesSkipped": unsafe,
            "selectedRuntimePaths": selected,
            "licenseFiles": licenses,
            "licenseFilesOmitted": max(0, len(license_candidates) - 16),
            "apiStaticScan": {
                "entryFilesScanned": len([item for item in js_entries[:5] if item.file_size <= MAX_INSPECTED_JS_BYTES]),
                "bytesScanned": scanned_js_bytes,
                "observedTokens": sorted(api_signals),
                "possibleDynamicCodeTokens": sorted(js_eval_signals),
                "notProofOfCSPCompatibility": True,
            },
        }


def read_small_for_scan(archive: zipfile.ZipFile, info: zipfile.ZipInfo, remaining: int) -> bytes | None:
    if info.file_size > remaining or info.file_size > MAX_INSPECTED_JS_BYTES or info.is_dir():
        return None
    data = archive.read(info)
    return data if len(data) == info.file_size else None


def main() -> int:
    assert_hosted_gate()
    output = Path(os.environ.get("GITHUB_WORKSPACE", ".")).resolve() / "jsmol-inspection-evidence" / "jsmol-inspection.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    result: dict[str, object] = {
        "schema": "crystaldeveloper.jsmol-inspection.v1",
        "release": "Jmol/JSmol 16.5.7",
        "officialReleaseURL": RELEASE_URL,
        "publishedZipChecksum": "not located in official metadata during initial primary-source review; computed archive SHA256 is recorded below",
        "acquisition": "read-only hosted inventory; no archive extraction, install, or execution",
        "apiEvidence": [
            {"source": "https://chemapps.stolaf.edu/jmol/docs/", "documented": ["set forcefield MMFF", "MINIMIZE", "MINIMIZE ENERGY", "getProperty minimizationInfo", "getProperty atomInfo"]},
            {"source": "https://chemapps.stolaf.edu/jmol/jsmol/simple2.htm", "demonstrated": ["MMFF94 energy", "drag-minimize", "browser JSmol interface"]},
            {"source": "https://jmol.sourceforge.net/download/", "releaseNotes": ["JSmol is included in the full binary release archive", "browser JavaScript package"]},
        ],
        "policyFinding": {
            "iframeEmbedding": "not accepted for solver integration: it prevents validated local API input/output capture and can require cross-origin or provider-controlled script policy",
            "safeAdapterRequirement": "local vendored static distribution, fixed generated script grammar from validated molecular input only, typed result extraction, worker or isolated same-origin route, and browser proof under current CSP",
            "currentCSPCompatibility": "unknown until exact pinned files are reviewed and hosted browser tested; do not loosen CSP",
        },
        "inspectionStartedAtUTC": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    with tempfile.TemporaryDirectory(prefix="jsmol-inspect-") as temp_dir:
        archive_path = Path(temp_dir) / "jmol-16.5.7-binary.zip"
        try:
            size, digest, final_url = download(RELEASE_URL, archive_path)
            result["download"] = {"bytes": size, "sha256": digest, "finalURL": final_url, "publishedChecksumValidated": False}
            with zipfile.ZipFile(archive_path) as outer:
                infos, uncompressed, unsafe = bounded_members(outer)
                result["outerArchive"] = {
                    "memberCount": len(infos),
                    "uncompressedBytesFromDirectory": uncompressed,
                    "unsafeMemberNamesSkipped": unsafe,
                    "selectedPaths": [
                        {"path": item.filename[:260], "bytes": item.file_size, "compressedBytes": item.compress_size}
                        for item in infos
                        if safe_member_name(item.filename) and ("jsmol.zip" in item.filename.lower() or LICENSE_RE.search(item.filename))
                    ][:60],
                    "licenseFiles": [
                        {"path": item.filename[:260], **license_facts(data)}
                        for item in [entry for entry in infos if safe_member_name(entry.filename) and LICENSE_RE.search(entry.filename)][:16]
                        if (data := read_small(outer, item)) is not None
                    ],
                    "licenseFilesOmitted": max(0, sum(1 for item in infos if safe_member_name(item.filename) and LICENSE_RE.search(item.filename)) - 16),
                }
                nested = [item for item in infos if safe_member_name(item.filename) and item.filename.lower().endswith("jsmol.zip")]
                if not nested:
                    result["nestedJSmolArchive"] = {"status": "not_found"}
                elif len(nested) != 1 or nested[0].file_size > MAX_NESTED_BYTES:
                    raise RuntimeError("nested JSmol ZIP is ambiguous or exceeds memory limit")
                else:
                    raw = outer.read(nested[0])
                    if len(raw) != nested[0].file_size:
                        raise RuntimeError("nested archive size mismatch")
                    result["nestedJSmolArchive"] = inspect_zip(raw, nested[0].filename)
                    del raw
        except (OSError, RuntimeError, zipfile.BadZipFile, urllib.error.URLError, socket.timeout, ValueError) as exc:
            result["inspectionError"] = f"{type(exc).__name__}: {str(exc)[:500]}"
            result["inspectionStatus"] = "failed"
        else:
            result["inspectionStatus"] = "complete"
    output.write_text(json.dumps(result, indent=2, ensure_ascii=True) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=True))
    return 0 if result["inspectionStatus"] == "complete" else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({"inspectionStatus": "refused", "error": f"{type(error).__name__}: {str(error)[:500]}"}, indent=2))
        raise SystemExit(1)
