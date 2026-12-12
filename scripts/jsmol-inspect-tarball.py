#!/usr/bin/env python3
"""Inert V3 proposal: bounded Jmol 16.5.7 tar.gz legal metadata only.

No archive member is written to disk or executed. Selected legal prose is read
in memory; the outer archive is SHA-checked before bounded decompression.
"""
from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile

TARBALL_URL = ("https://downloads.sourceforge.net/project/jmol/Jmol/Version%2016.5/"
               "Jmol%2016.5.7/Jmol-16.5.7-binary.tar.gz")
PUBLISHED_TARBALL_SHA256 = "2f45a5f9f8c02743273c2db9a3d67d20487b055310ea5df1aa9a65df80f0c43d"
EXISTING_ZIP_SHA256 = "a561bda7751c82e1a4e1979e107bfa72ceb3fc744658cd729b270ba30c8be982"
MAX_REDIRECTS = 3
MAX_DOWNLOAD_BYTES = 90 * 1024 * 1024
MAX_EXPANDED_TAR_BYTES = 512 * 1024 * 1024
MAX_MEMBERS = 60_000
MAX_MEMBER_BYTES = 128 * 1024 * 1024
MAX_PATH_CHARS = 1024
MAX_NESTED_ZIP_BYTES = 80 * 1024 * 1024
MAX_LICENSE_BYTES = 256 * 1024
MAX_LICENSE_TOTAL = 2 * 1024 * 1024
MAX_LICENSE_FILES = 32
MAX_README_BYTES = 64 * 1024
MAX_README_FILES = 8
MAX_README_TOTAL = 512 * 1024
MAX_HEADER_BYTES = 8 * 1024
MAX_HEADER_SAMPLES = 8
MAX_SKIPPED_DOCS = 64
MAX_OUTPUT_BYTES = 4 * 1024 * 1024
DEADLINE_SECONDS = 240

LICENSE_BASENAMES = {
    "license", "license.txt", "license.md", "licence", "licence.txt", "licence.md",
    "copying", "copying.txt", "copying.md", "copying.lib", "copying.lesser",
    "copying.gpl", "copying.lgpl", "license.gpl", "license.lgpl", "license.mit",
    "license.apache", "notice", "notice.txt", "notice.md", "notice-third-party.txt",
    "third-party-notices.txt", "third_party_notices.txt",
}
README_BASENAMES = {"readme", "readme.txt", "readme.md"}
CORE_ENTRY_RE = re.compile(r"(?:^|/)(?:JSmol(?:\.min)?\.js|Jmol\.js|j2s/core/package\.js)$", re.I)
J2S_SCRIPT_RE = re.compile(r"(?:^|/)j2s/.*\.js$", re.I)
FENCE_RE = re.compile(r"^\s*(?:\x60{3}|~~~)")
CODE_LINE_RE = re.compile(r"^\s*(?:import\s|export\s|const\s|let\s|var\s|function\s|class\s|#include\b|def\s+\w|fn\s+\w|<script\b|</script\b|\$\(|=>\s*\{)", re.I)
CODE_MARKER_RE = re.compile(r"(?:/\*|\*/|<\s*/?\s*script\b|=>\s*\{|\bfunction\s*\(|\b(?:const|var|let)\s+[A-Za-z_$][\w$]*\s*[=(])", re.I)
SPDX_RE = re.compile(r"SPDX-License-Identifier:\s*([A-Za-z0-9.+-]+)", re.I)
COPYRIGHT_RE = re.compile(r"Copyright(?:\s+\(c\)|\s+©)?\s*((?:19|20)\d{2}(?:\s*[-,]\s*(?:(?:19|20)\d{2}))*)(?:\s+([A-Za-z0-9][A-Za-z0-9 .,&'()-]{0,79}))?", re.I)
LICENSE_LINE_RE = re.compile(r"(?:This (?:software|program|library|project) is (?:licensed|distributed) under|Licensed under(?: the)?)\s+(GNU (?:Lesser|Library|General) Public License(?:,? version)?\s*[0-9.]*|LGPL(?:[- ]?v?[0-9.]+)?|GPL(?:[- ]?v?[0-9.]+)?|Apache License(?:,? Version)?\s*2\.0|MIT License|BSD(?:[- ]?(?:2|3)[- ]Clause)?)(?:\.)?", re.I)
ATTRIBUTION_RE = re.compile(r"[-*]?\s*([A-Za-z][A-Za-z0-9 ._+/-]{0,79})\s+(?:--|:|-)\s*(Apache(?: License)?(?:,? Version| v)?\s*2\.0|MIT(?: License)?|BSD(?:[- ]?(?:2|3)[- ]Clause)?|(?:L?GPL|MPL|EPL)(?:[- ]?v?[0-9.]+)?)\s*", re.I)
CODE_WORDS = {"const", "let", "var", "function", "class", "import", "export", "return", "def", "fn"}
SPDX_ALLOWLIST = {
    "MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause",
    "GPL-2.0", "GPL-2.0-or-later", "GPL-3.0", "GPL-3.0-or-later",
    "LGPL-2.1", "LGPL-2.1-or-later", "LGPL-3.0", "LGPL-3.0-or-later",
    "MPL-2.0", "EPL-2.0",
}
LICENSE_FAMILY_IDS = {
    "MIT": "MIT", "MIT License": "MIT",
    "Apache License Version 2.0": "Apache-2.0", "Apache License 2.0": "Apache-2.0",
    "BSD-2-Clause": "BSD-2-Clause", "BSD 2-Clause": "BSD-2-Clause",
    "BSD-3-Clause": "BSD-3-Clause", "BSD 3-Clause": "BSD-3-Clause",
    "LGPL-2.1": "LGPL-2.1", "LGPL-2.1-or-later": "LGPL-2.1-or-later",
    "LGPL-3.0": "LGPL-3.0", "LGPL-3.0-or-later": "LGPL-3.0-or-later",
    "GPL-2.0": "GPL-2.0", "GPL-2.0-or-later": "GPL-2.0-or-later",
    "GPL-3.0": "GPL-3.0", "GPL-3.0-or-later": "GPL-3.0-or-later",
}


class InspectionError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def check_deadline(deadline: float) -> None:
    if time.monotonic() > deadline:
        raise InspectionError("DEADLINE")


def hosted_gate() -> None:
    if (os.environ.get("GITHUB_ACTIONS") != "true"
            or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or os.environ.get("RUNNER_OS") != "Linux"
            or os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true"
            or os.environ.get("JSMOL_TAR_METADATA_AUTHORIZED") != "true"
            or os.environ.get("GITHUB_REPOSITORY") != "wowo515151/crystal-developer"):
        raise InspectionError("HOSTED_GATE")


def checked_sourceforge_url(url: str) -> str:
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower().rstrip(".")
    host_allowed = host in {"sourceforge.net", "downloads.sourceforge.net"} or host.endswith(".dl.sourceforge.net")
    try:
        port = parsed.port
    except ValueError as exc:
        raise InspectionError("REDIRECT_PORT") from exc
    if (parsed.scheme != "https" or not host_allowed or parsed.username or parsed.password
            or port not in (None, 443)):
        raise InspectionError("REDIRECT_HOST")
    return url


class PinnedRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, deadline: float):
        super().__init__()
        self.deadline = deadline
        self.redirects = 0

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_deadline(self.deadline)
        self.redirects += 1
        if self.redirects > MAX_REDIRECTS:
            raise InspectionError("REDIRECT_LIMIT")
        checked_sourceforge_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download_pinned_tarball(deadline: float) -> tuple[bytes, str]:
    checked_sourceforge_url(TARBALL_URL)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), PinnedRedirectHandler(deadline))
    request = urllib.request.Request(TARBALL_URL, headers={"User-Agent": "CrystalDeveloper-JSmol-license-inspector/3.0"})
    digest = hashlib.sha256()
    chunks: list[bytes] = []
    size = 0
    final_url = ""
    with opener.open(request, timeout=30) as response:
        check_deadline(deadline)
        final_url = checked_sourceforge_url(response.geturl())
        declared = response.headers.get("Content-Length")
        if declared and int(declared) > MAX_DOWNLOAD_BYTES:
            raise InspectionError("DOWNLOAD_SIZE")
        while True:
            check_deadline(deadline)
            block = response.read(256 * 1024)
            if not block:
                break
            size += len(block)
            if size > MAX_DOWNLOAD_BYTES:
                raise InspectionError("DOWNLOAD_SIZE")
            digest.update(block)
            chunks.append(block)
    if digest.hexdigest() != PUBLISHED_TARBALL_SHA256:
        raise InspectionError("TARBALL_SHA256_MISMATCH")
    return b"".join(chunks), final_url


def safe_archive_path(name: str) -> str:
    if len(name) > MAX_PATH_CHARS or "\\" in name or "\x00" in name:
        raise InspectionError("UNSAFE_PATH")
    normalized = name
    while normalized.startswith("./"):
        normalized = normalized[2:]
    if normalized.endswith("/"):
        normalized = normalized[:-1]
    parts = normalized.split("/")
    if (not normalized or normalized.startswith("/")
            or any(part in ("", ".", "..") for part in parts)
            or re.match(r"^[A-Za-z]:", normalized)):
        raise InspectionError("UNSAFE_PATH")
    return PurePosixPath(normalized).as_posix()


def is_prose_text(data: bytes) -> tuple[str | None, str | None]:
    if b"\x00" in data:
        return None, "binary-content"
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return None, "invalid-utf8"
    lines = text.splitlines()
    if any(FENCE_RE.match(line) for line in lines):
        return None, "fenced-code"
    if any(CODE_LINE_RE.match(line) for line in lines) or CODE_MARKER_RE.search(text):
        return None, "source-like-content"
    return text, None


def strict_comment_body(data: bytes) -> str | None:
    try:
        text = data[:MAX_HEADER_BYTES].decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return None
    leading = text.lstrip()
    if leading.startswith("/*"):
        end = leading.find("*/", 2)
        return leading[2:end] if end >= 0 else None
    lines = []
    for line in leading.splitlines():
        stripped = line.lstrip()
        if not stripped.startswith("//"):
            break
        lines.append(stripped[2:].strip())
    return "\n".join(lines) if lines else None


def facts_from_comment_body(body: str) -> list[dict[str, str]]:
    facts: list[dict[str, str]] = []
    for line in body.splitlines():
        value = line.strip().lstrip("*").strip()
        spdx = SPDX_RE.fullmatch(value)
        if spdx and spdx.group(1) in SPDX_ALLOWLIST:
            facts.append({"kind": "SPDX-License-Identifier", "id": spdx.group(1)})
            continue
        copyright_match = COPYRIGHT_RE.fullmatch(value)
        if copyright_match:
            facts.append({"kind": "copyright-years", "years": copyright_match.group(1)})
            continue
        license_match = LICENSE_LINE_RE.fullmatch(value)
        if license_match:
            license_id = normalized_license_id(license_match.group(1))
            if license_id:
                facts.append({"kind": "license-family", "id": license_id})
        if len(facts) >= 12:
            break
    return facts


def legal_facts_from_comment(data: bytes) -> list[dict[str, str]]:
    body = strict_comment_body(data)
    return facts_from_comment_body(body) if body is not None else []


def readme_legal_facts(data: bytes) -> tuple[list[dict[str, str]], str | None]:
    text, error = is_prose_text(data)
    if error:
        return [], error
    facts = facts_from_comment_body(text)
    for line in text.splitlines():
        value = line.strip()
        attribution = ATTRIBUTION_RE.fullmatch(value)
        if attribution:
            component = attribution.group(1).strip()
            license_id = normalized_license_id(attribution.group(2))
            if (license_id and component and len(component) <= 80
                    and all(char.isalnum() or char in " ._+-/" for char in component)
                    and component.split()[0].casefold() not in CODE_WORDS):
                facts.append({"kind": "component-license-attribution",
                              "componentIdentitySha256": hashlib.sha256(component.casefold().encode("utf-8")).hexdigest(),
                              "licenseId": license_id})
        if len(facts) >= 48:
            break
    return facts, None


def document_record(path: str, data: bytes) -> tuple[dict[str, object] | None, str | None]:
    facts: list[dict[str, str]] = []
    text, error = is_prose_text(data)
    if error is None and text is not None:
        facts = facts_from_comment_body(text)
        for line in text.splitlines():
            attribution = ATTRIBUTION_RE.fullmatch(line.strip())
            if not attribution:
                continue
            component = attribution.group(1).strip()
            license_id = normalized_license_id(attribution.group(2))
            if (license_id and component and len(component) <= 80
                    and all(char.isalnum() or char in " ._+-/" for char in component)
                    and component.split()[0].casefold() not in CODE_WORDS):
                facts.append({"kind": "component-license-attribution",
                              "componentIdentitySha256": hashlib.sha256(component.casefold().encode("utf-8")).hexdigest(),
                              "licenseId": license_id})
            if len(facts) >= 48:
                break
    recognized_ids = sorted({fact.get("id") or fact.get("licenseId") for fact in facts
                              if fact.get("id") or fact.get("licenseId")})
    return {"path": path, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
            "status": "recognized-facts" if recognized_ids or facts else "unresolved",
            "licenseIds": recognized_ids, "legalFactsOnly": facts,
            "exceptionFlags": [],
            "fullTextIncluded": False,
            "unclassifiedTermsRemainUnresolved": True}, None


def normalized_license_id(value: str) -> str | None:
    normalized = " ".join(value.split())
    direct = LICENSE_FAMILY_IDS.get(normalized)
    if direct:
        return direct
    lowered = " ".join(normalized.casefold().replace(",", "").split())
    lowered = lowered.replace(" version ", " ")
    aliases = {
        "lgpl version 2.1": "LGPL-2.1", "lgpl version 3.0": "LGPL-3.0",
        "gpl version 2.0": "GPL-2.0", "gpl version 3.0": "GPL-3.0",
        "gnu lesser general public license 2.1": "LGPL-2.1",
        "gnu lesser general public license 3.0": "LGPL-3.0",
        "gnu lesser general public license version 2.1": "LGPL-2.1",
        "gnu lesser general public license version 3.0": "LGPL-3.0",
        "gnu general public license 2.0": "GPL-2.0",
        "gnu general public license 3.0": "GPL-3.0",
        "gnu general public license version 2.0": "GPL-2.0",
        "gnu general public license version 3.0": "GPL-3.0",
        "apache license version 2.0": "Apache-2.0",
        "apache license version 2.0": "Apache-2.0",
        "gnu lesser public license 2.1": "LGPL-2.1",
        "gnu lesser public license 3.0": "LGPL-3.0",
        "gnu library public license 2.1": "LGPL-2.1",
        "gnu library public license 3.0": "LGPL-3.0",
    }
    return aliases.get(lowered)


def add_skipped(rows: list[dict[str, str]], path: str, reason: str) -> None:
    if len(rows) < MAX_SKIPPED_DOCS:
        rows.append({"path": path, "reason": reason})


def read_member(stream, expected_size: int, limit: int, error_code: str) -> bytes:
    if expected_size < 0 or expected_size > limit:
        raise InspectionError(error_code)
    data = stream.read(limit + 1)
    if len(data) != expected_size:
        raise InspectionError("MEMBER_SIZE_MISMATCH")
    return data


def bounded_gzip_to_temporary(raw: bytes, deadline: float):
    expanded = tempfile.TemporaryFile()
    total = 0
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(raw), mode="rb") as compressed:
            while True:
                check_deadline(deadline)
                block = compressed.read(256 * 1024)
                if not block:
                    break
                total += len(block)
                if total > MAX_EXPANDED_TAR_BYTES:
                    raise InspectionError("EXPANDED_TAR_LIMIT")
                expanded.write(block)
        expanded.seek(0)
        return expanded, total
    except Exception:
        expanded.close()
        raise


def collect_metadata_from_tar(expanded_tar, deadline: float) -> tuple[dict[str, object], bytes | None]:
    seen: set[str] = set()
    members = 0
    expanded_headers = 0
    licenses: list[dict[str, object]] = []
    readmes: list[dict[str, object]] = []
    skipped_docs: list[dict[str, str]] = []
    component_paths: list[dict[str, object]] = []
    header_facts: list[dict[str, object]] = []
    nested_candidate_count = 0
    nested_zip_path: str | None = None
    nested_zip_bytes: bytes | None = None
    nested_reason = "no-jsmol-zip-member"
    license_total = 0
    readme_total = 0
    core_headers = 0
    sample_headers = 0
    try:
        with tarfile.open(fileobj=expanded_tar, mode="r|") as archive:
            for member in archive:
                check_deadline(deadline)
                members += 1
                if members > MAX_MEMBERS:
                    raise InspectionError("TAR_MEMBER_COUNT")
                path = safe_archive_path(member.name)
                if path in seen:
                    raise InspectionError("TAR_DUPLICATE_PATH")
                seen.add(path)
                if member.isdir():
                    if member.size != 0:
                        raise InspectionError("TAR_DIRECTORY_SIZE")
                    continue
                if not member.isfile():
                    raise InspectionError("TAR_NONREGULAR_MEMBER")
                if member.size < 0 or member.size > MAX_MEMBER_BYTES:
                    raise InspectionError("TAR_MEMBER_SIZE")
                expanded_headers += member.size
                if expanded_headers > MAX_EXPANDED_TAR_BYTES:
                    raise InspectionError("TAR_EXPANDED_LIMIT")
                base = PurePosixPath(path).name.casefold()
                is_nested = base == "jsmol.zip"
                is_license = base in LICENSE_BASENAMES
                is_readme = base in README_BASENAMES
                doc_like = base.startswith(("license", "licence", "copying", "notice", "readme"))
                if doc_like and not is_license and not is_readme:
                    add_skipped(skipped_docs, path, "unapproved-document-name-or-code-suffix")
                    continue
                is_core = bool(CORE_ENTRY_RE.search(path))
                is_j2s = bool(J2S_SCRIPT_RE.search(path))
                if is_nested:
                    nested_candidate_count += 1
                    if nested_candidate_count > 1:
                        nested_zip_bytes = None
                        nested_reason = "multiple-jsmol-zip-members"
                        continue
                    nested_zip_path = path
                    if member.size > MAX_NESTED_ZIP_BYTES:
                        nested_reason = "nested-zip-size-limit"
                        continue
                    source = archive.extractfile(member)
                    if source is None:
                        raise InspectionError("TAR_NESTED_READ")
                    nested_zip_bytes = read_member(source, member.size, MAX_NESTED_ZIP_BYTES, "NESTED_ZIP_LIMIT")
                    nested_reason = ""
                    continue
                if is_license:
                    if len(licenses) >= MAX_LICENSE_FILES or license_total + member.size > MAX_LICENSE_TOTAL:
                        add_skipped(skipped_docs, path, "license-count-or-total-limit")
                        continue
                    source = archive.extractfile(member)
                    if source is None:
                        raise InspectionError("TAR_LICENSE_READ")
                    data = read_member(source, member.size, MAX_LICENSE_BYTES, "LICENSE_SIZE_LIMIT")
                    license_total += len(data)
                    record, reason = document_record(path, data)
                    if record:
                        record["kind"] = "license-notice"
                        licenses.append(record)
                    else:
                        add_skipped(skipped_docs, path, reason or "document-skipped")
                    continue
                if is_readme:
                    if len(readmes) >= MAX_README_FILES or member.size > MAX_README_BYTES or readme_total + member.size > MAX_README_TOTAL:
                        add_skipped(skipped_docs, path, "readme-size-or-count-limit")
                        continue
                    source = archive.extractfile(member)
                    if source is None:
                        raise InspectionError("TAR_README_READ")
                    data = read_member(source, member.size, MAX_README_BYTES, "README_SIZE_LIMIT")
                    readme_total += len(data)
                    facts, reason = readme_legal_facts(data)
                    readmes.append({"path": path, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                                    "legalFactsOnly": facts, "status": "filtered-prose" if reason is None else "uninspected",
                                    "reason": reason})
                    continue
                if is_core or is_j2s:
                    component_paths.append({"path": path, "bytes": member.size,
                                            "tarHeaderChecksum": member.chksum})
                    if (is_core and core_headers < MAX_HEADER_SAMPLES) or (is_j2s and sample_headers < MAX_HEADER_SAMPLES):
                        source = archive.extractfile(member)
                        if source is None:
                            raise InspectionError("TAR_HEADER_READ")
                        header = source.read(min(member.size, MAX_HEADER_BYTES))
                        core_headers += int(is_core)
                        sample_headers += int(not is_core)
                        facts = legal_facts_from_comment(header)
                        if facts:
                            header_facts.append({"path": path, "core": is_core, "factsOnly": facts,
                                                 "headerBytesInspected": len(header),
                                                 "headerBytesSha256": hashlib.sha256(header).hexdigest()})
        if nested_candidate_count == 0:
            nested_reason = "no-jsmol-zip-member"
        elif nested_candidate_count > 1:
            nested_reason = "multiple-jsmol-zip-members"
        elif nested_zip_bytes is None and not nested_reason:
            nested_reason = "nested-zip-uninspected"
        outer = {"memberCount": members, "expandedMemberBytesFromHeaders": expanded_headers,
                 "licenseDocuments": licenses, "readmeFacts": readmes, "skippedDocuments": skipped_docs,
                 "skippedDocumentsMayBeTruncated": len(skipped_docs) >= MAX_SKIPPED_DOCS,
                 "componentPathMetadata": component_paths[:256],
                 "componentPathCount": len(component_paths),
                 "componentPathMetadataTruncated": len(component_paths) > 256,
                 "headerFactsOnly": header_facts}
        if nested_candidate_count == 1 and nested_zip_bytes is not None:
            outer["nestedZipMemberPath"] = nested_zip_path
            return outer, nested_zip_bytes
        outer["innerContainer"] = {"state": "uninspected", "reason": nested_reason,
                                   "memberPath": nested_zip_path, "candidateCount": nested_candidate_count}
        return outer, None
    except InspectionError:
        raise
    except (tarfile.TarError, OSError, EOFError) as exc:
        raise InspectionError("TAR_PARSE_FAILED") from exc


def zip_kind_allowed(info: zipfile.ZipInfo) -> bool:
    mode = (info.external_attr >> 16) & 0xFFFF
    kind = stat.S_IFMT(mode)
    return kind in (0, stat.S_IFREG, stat.S_IFDIR) and not (info.flag_bits & 0x1)


def collect_metadata_from_zip(raw: bytes, parent_tar_sha256: str, deadline: float) -> dict[str, object]:
    if len(raw) > MAX_NESTED_ZIP_BYTES:
        raise InspectionError("INNER_ZIP_SIZE")
    members = 0
    expanded_headers = 0
    seen: set[str] = set()
    licenses: list[dict[str, object]] = []
    readmes: list[dict[str, object]] = []
    skipped_docs: list[dict[str, str]] = []
    component_paths: list[dict[str, object]] = []
    header_facts: list[dict[str, object]] = []
    nested_archives: list[str] = []
    license_total = 0
    readme_total = 0
    core_headers = 0
    sample_headers = 0
    core_entry_count = 0
    j2s_script_count = 0
    try:
        with zipfile.ZipFile(io.BytesIO(raw), "r") as archive:
            infos = archive.infolist()
            if len(infos) > MAX_MEMBERS:
                raise InspectionError("ZIP_MEMBER_COUNT")
            for info in infos:
                check_deadline(deadline)
                members += 1
                path = safe_archive_path(info.filename)
                if path in seen:
                    raise InspectionError("ZIP_DUPLICATE_PATH")
                seen.add(path)
                if not zip_kind_allowed(info):
                    raise InspectionError("ZIP_LINK_OR_SPECIAL_MEMBER")
                if info.is_dir():
                    if info.file_size != 0:
                        raise InspectionError("ZIP_DIRECTORY_SIZE")
                    continue
                if info.file_size < 0 or info.file_size > MAX_MEMBER_BYTES:
                    raise InspectionError("ZIP_MEMBER_SIZE")
                expanded_headers += info.file_size
                if expanded_headers > MAX_EXPANDED_TAR_BYTES:
                    raise InspectionError("ZIP_EXPANDED_LIMIT")
                base = PurePosixPath(path).name.casefold()
                doc_like = base.startswith(("license", "licence", "copying", "notice", "readme"))
                is_license = base in LICENSE_BASENAMES
                is_readme = base in README_BASENAMES
                if doc_like and not is_license and not is_readme:
                    add_skipped(skipped_docs, path, "unapproved-document-name-or-code-suffix")
                    continue
                if base.endswith(".zip"):
                    nested_archives.append(path)
                    continue
                if is_license:
                    if len(licenses) >= MAX_LICENSE_FILES or license_total + info.file_size > MAX_LICENSE_TOTAL:
                        add_skipped(skipped_docs, path, "license-count-or-total-limit")
                        continue
                    with archive.open(info, "r") as source:
                        data = read_member(source, info.file_size, MAX_LICENSE_BYTES, "LICENSE_SIZE_LIMIT")
                    license_total += len(data)
                    record, reason = document_record(path, data)
                    if record:
                        record["kind"] = "license-notice"
                        licenses.append(record)
                    else:
                        add_skipped(skipped_docs, path, reason or "document-skipped")
                    continue
                if is_readme:
                    if len(readmes) >= MAX_README_FILES or info.file_size > MAX_README_BYTES or readme_total + info.file_size > MAX_README_TOTAL:
                        add_skipped(skipped_docs, path, "readme-size-or-count-limit")
                        continue
                    with archive.open(info, "r") as source:
                        data = read_member(source, info.file_size, MAX_README_BYTES, "README_SIZE_LIMIT")
                    readme_total += len(data)
                    facts, reason = readme_legal_facts(data)
                    readmes.append({"path": path, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                                    "legalFactsOnly": facts, "status": "filtered-prose" if reason is None else "uninspected",
                                    "reason": reason})
                    continue
                is_core = bool(CORE_ENTRY_RE.search(path))
                is_j2s = bool(J2S_SCRIPT_RE.search(path))
                if is_core or is_j2s:
                    component_paths.append({"path": path, "bytes": info.file_size,
                                            "zipCRC32": info.CRC})
                    core_entry_count += int(is_core)
                    j2s_script_count += int(is_j2s)
                    if (is_core and core_headers < MAX_HEADER_SAMPLES) or (is_j2s and sample_headers < MAX_HEADER_SAMPLES):
                        with archive.open(info, "r") as source:
                            header = source.read(min(info.file_size, MAX_HEADER_BYTES))
                        core_headers += int(is_core)
                        sample_headers += int(not is_core)
                        facts = legal_facts_from_comment(header)
                        if facts:
                            header_facts.append({"path": path, "core": is_core, "factsOnly": facts,
                                                 "headerBytesInspected": len(header),
                                                 "headerBytesSha256": hashlib.sha256(header).hexdigest()})
            return {"state": "inspected", "parentTarSha256": parent_tar_sha256,
                    "nestedZipSha256": hashlib.sha256(raw).hexdigest(), "memberCount": members,
                    "expandedMemberBytesFromHeaders": expanded_headers,
                    "licenseDocuments": licenses, "readmeFacts": readmes,
                    "skippedDocuments": skipped_docs,
                    "skippedDocumentsMayBeTruncated": len(skipped_docs) >= MAX_SKIPPED_DOCS,
                    "componentPathMetadata": component_paths[:256],
                    "componentPathCount": len(component_paths),
                    "componentPathMetadataTruncated": len(component_paths) > 256,
                    "coreEntryCount": core_entry_count,
                    "j2sScriptCount": j2s_script_count,
                    "headerFactsOnly": header_facts,
                    "nestedArchiveMembersNotInspected": nested_archives[:32],
                    "nestedArchiveMemberCount": len(nested_archives)}
    except InspectionError:
        raise
    except Exception as exc:
        raise InspectionError("ZIP_PARSE_FAILED") from exc


def add_notice_candidates(inner: dict[str, object]) -> None:
    legal_paths = []
    for doc in inner.get("licenseDocuments", []):
        legal_paths.append({"path": doc["path"], "kind": "license-notice"})
    for doc in inner.get("readmeFacts", []):
        if doc.get("legalFactsOnly"):
            legal_paths.append({"path": doc["path"], "kind": "filtered-readme-attribution"})
    for component in inner.get("componentPathMetadata", []):
        parts = PurePosixPath(str(component["path"])).parts[:-1]
        candidates = []
        for legal in legal_paths:
            legal_parts = PurePosixPath(str(legal["path"])).parts[:-1]
            if len(legal_parts) <= len(parts) and parts[:len(legal_parts)] == legal_parts:
                candidates.append({**legal, "relation": "ancestor-directory-candidate-only"})
        component["possibleNoticeCandidates"] = candidates[:8]


def parse_tar_stream(expanded_tar, expanded_bytes: int, tar_sha256: str, deadline: float) -> dict[str, object]:
    outer, nested_zip = collect_metadata_from_tar(expanded_tar, deadline)
    result: dict[str, object] = {
        "schema": "crystaldeveloper.jsmol-tarball-license-inspection.v3",
        "tarball": {"name": "Jmol-16.5.7-binary.tar.gz", "url": TARBALL_URL,
                    "publishedSHA256": PUBLISHED_TARBALL_SHA256,
                    "observedSHA256": tar_sha256, "sha256MatchesPin": True,
                    "expandedTarStreamBytes": expanded_bytes,
                    "existingZipPinIsDistinct": {"sha256": EXISTING_ZIP_SHA256,
                                                   "officialZipChecksumValidated": False}},
        "outerTarMetadata": outer,
        "innerContainer": outer.get("innerContainer"),
        "sourceCodeReturned": False,
        "memberFilesWritten": False,
        "engineExecution": "not-run",
        "qualification": "not-admitted; metadata only; full legal text, distribution-license applicability, and root review remain unresolved",
    }
    if nested_zip is None:
        result["qualification"] = "stop; inner JSmol ZIP is absent, ambiguous, oversized, or uninspected"
        result["status"] = "outer-only-incomplete"
        return result
    nested_sha = hashlib.sha256(nested_zip).hexdigest()
    nested_path = outer.pop("nestedZipMemberPath", None)
    try:
        inner = collect_metadata_from_zip(nested_zip, tar_sha256, deadline)
        inner["archivePath"] = nested_path
        inner["nestedZipParentMemberSha256"] = nested_sha
        add_notice_candidates(inner)
        result["innerContainer"] = {"state": "inspected", "archivePath": nested_path,
                                    "parentTarSha256": tar_sha256, "nestedZipSha256": nested_sha,
                                    "memberCount": inner["memberCount"],
                                    "expandedMemberBytesFromHeaders": inner["expandedMemberBytesFromHeaders"]}
        result["innerJSmolZipMetadata"] = inner
        if inner.get("nestedArchiveMemberCount", 0):
            result["status"] = "inner-inspected-nested-archive-open"
            result["qualification"] = "stop; nested archives inside JSmol ZIP remain uninspected"
        elif inner.get("componentPathMetadataTruncated"):
            result["status"] = "inner-inspected-component-list-truncated"
            result["qualification"] = "stop; component path inventory was truncated"
        elif outer.get("componentPathMetadataTruncated"):
            result["status"] = "outer-inspected-component-list-truncated"
            result["qualification"] = "stop; outer component path inventory was truncated"
        elif not inner.get("coreEntryCount") or not inner.get("j2sScriptCount"):
            result["status"] = "inner-inspected-components-missing"
            result["qualification"] = "stop; expected JSmol core/J2S paths were not both found"
        elif (outer.get("skippedDocuments") or inner.get("skippedDocuments")
              or any(row.get("status") == "uninspected" for row in outer.get("readmeFacts", []))
              or any(row.get("status") == "uninspected" for row in inner.get("readmeFacts", []))):
            result["status"] = "inner-inspected-document-open"
            result["qualification"] = "stop; one or more outer/inner legal or attribution documents were skipped"
        elif not inner.get("licenseDocuments"):
            result["status"] = "inner-inspected-no-license-documents"
            result["qualification"] = "stop; no bounded license/notice documents were read"
        else:
            result["status"] = "metadata-inspected"
    except InspectionError as exc:
        result["innerContainer"] = {"state": "uninspected", "reason": exc.code,
                                    "archivePath": nested_path, "parentTarSha256": tar_sha256,
                                    "nestedZipSha256": nested_sha}
        result["status"] = "outer-only-incomplete"
        result["qualification"] = "stop; inner JSmol ZIP failed bounded metadata inspection"
    return result


def inspect_tarball_bytes(raw: bytes, final_url: str, source_commit: str, deadline: float) -> dict[str, object]:
    observed_sha256 = hashlib.sha256(raw).hexdigest()
    if observed_sha256 != PUBLISHED_TARBALL_SHA256:
        raise InspectionError("TARBALL_SHA256_MISMATCH")
    checked_sourceforge_url(final_url)
    expanded_tar, expanded_bytes = bounded_gzip_to_temporary(raw, deadline)
    try:
        report = parse_tar_stream(expanded_tar, expanded_bytes, observed_sha256, deadline)
        report["tarball"]["finalURL"] = final_url
        report["sourceCommit"] = source_commit
        return report
    finally:
        expanded_tar.close()


def main() -> int:
    hosted_gate()
    workspace = Path(os.environ["GITHUB_WORKSPACE"]).resolve()
    output_dir = workspace / "jsmol-tar-inspection-evidence"
    output_dir.mkdir(parents=False, exist_ok=False)
    output_path = output_dir / "inspection.json"
    source_commit = os.environ.get("GITHUB_SHA", "")
    deadline = time.monotonic() + DEADLINE_SECONDS
    try:
        if not re.fullmatch(r"[0-9a-f]{40}", source_commit):
            raise InspectionError("SOURCE_COMMIT")
        raw, final_url = download_pinned_tarball(deadline)
        report = inspect_tarball_bytes(raw, final_url, source_commit, deadline)
        encoded = json.dumps(report, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
        if len(encoded) > MAX_OUTPUT_BYTES:
            raise InspectionError("OUTPUT_SIZE")
        output_path.write_bytes(encoded)
        return 0 if report["status"] == "metadata-inspected" else 1
    except Exception as exc:
        code = exc.code if isinstance(exc, InspectionError) else "INSPECTION_FAILED"
        failure = {"schema": "crystaldeveloper.jsmol-tarball-license-inspection.v3",
                   "status": "failed", "sourceCommit": source_commit if re.fullmatch(r"[0-9a-f]{40}", source_commit) else None,
                   "errorCode": code, "rawErrorOmitted": True,
                   "sourceCodeReturned": False, "engineExecution": "not-run"}
        output_path.write_text(json.dumps(failure, separators=(",", ":")), encoding="utf-8")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
