#!/usr/bin/env python3
"""Stage the pinned JSmol browser runtime on a hosted runner only.

No archive paths are trusted for extraction. Selected member bytes are written
under a fixed private trial directory after source/hash/member checks. No source
or executable artifact is uploaded by the workflow.
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile

RELEASE_URL = (
    "https://downloads.sourceforge.net/project/jmol/Jmol/Version%2016.5/"
    "Jmol%2016.5.7/Jmol-16.5.7-binary.zip"
)
EXPECTED_ARCHIVE_SHA256 = "a561bda7751c82e1a4e1979e107bfa72ceb3fc744658cd729b270ba30c8be982"
EXPECTED_ARCHIVE_BYTES = 82_995_324
MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
MAX_NESTED_BYTES = 80 * 1024 * 1024
MAX_EXPANDED_BYTES = 150 * 1024 * 1024
MAX_MEMBERS = 10_000
MAX_FILES_STAGED = 3_000
MAX_FILE_BYTES = 16 * 1024 * 1024
MAX_STAGED_BYTES = 100 * 1024 * 1024
MAX_LICENSE_BYTES = 512 * 1024
LICENSE_RE = re.compile(r"(?:^|/)(?:license|licence|copying|notice|readme)(?:[._-].*)?$", re.I)
J2S_DATA_SUFFIXES = {".txt", ".csv", ".json", ".dat", ".prm", ".params", ".properties"}


def require_hosted() -> None:
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("RUNNER_OS") != "Linux":
        raise RuntimeError("JSmol staging is allowed only on a standard GitHub-hosted Linux runner")
    if os.environ.get("HOSTED_EXECUTION_AUTHORIZED") != "true":
        raise RuntimeError("HOSTED_EXECUTION_AUTHORIZED must be true")
    if os.environ.get("GITHUB_REPOSITORY") != "wowo515151/crystal-developer":
        raise RuntimeError("unexpected repository")


def is_sourceforge(url: str) -> bool:
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower().rstrip(".")
    return parsed.scheme == "https" and (host == "sourceforge.net" or host.endswith(".sourceforge.net"))


class RedirectGuard(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_sourceforge(newurl):
            raise RuntimeError("download redirect escaped HTTPS SourceForge hosts")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_archive(destination: Path) -> tuple[str, int, str]:
    opener = urllib.request.build_opener(RedirectGuard())
    request = urllib.request.Request(RELEASE_URL, headers={"User-Agent": "CrystalDeveloper-JSmol-pilot/1.0"})
    digest = hashlib.sha256()
    size = 0
    with opener.open(request, timeout=60) as response, destination.open("xb") as target:
        final_url = response.geturl()
        if not is_sourceforge(final_url):
            raise RuntimeError("final release URL is outside HTTPS SourceForge")
        declared = response.headers.get("Content-Length")
        if declared and int(declared) > MAX_ARCHIVE_BYTES:
            raise RuntimeError("release ZIP exceeds the 100 MiB cap")
        while True:
            block = response.read(1024 * 1024)
            if not block:
                break
            size += len(block)
            if size > MAX_ARCHIVE_BYTES:
                raise RuntimeError("release ZIP exceeds the 100 MiB cap")
            digest.update(block)
            target.write(block)
    hexdigest = digest.hexdigest()
    if size != EXPECTED_ARCHIVE_BYTES or hexdigest != EXPECTED_ARCHIVE_SHA256:
        raise RuntimeError("Jmol 16.5.7 release ZIP size or SHA-256 mismatch")
    return hexdigest, size, final_url


def safe_name(name: str) -> bool:
    if not name or "\\" in name or "\x00" in name:
        return False
    path = PurePosixPath(name)
    return not path.is_absolute() and all(part not in ("", ".", "..") for part in path.parts)


def safe_infos(archive: zipfile.ZipFile) -> tuple[list[zipfile.ZipInfo], int]:
    infos = archive.infolist()
    if len(infos) > MAX_MEMBERS:
        raise RuntimeError("nested ZIP member-count limit exceeded")
    expanded = 0
    for info in infos:
        expanded += info.file_size
        if expanded > MAX_EXPANDED_BYTES:
            raise RuntimeError("nested ZIP uncompressed-byte limit exceeded")
        if not safe_name(info.filename):
            raise RuntimeError("unsafe archive member path refused")
        if info.file_size < 0 or info.file_size > MAX_FILE_BYTES:
            raise RuntimeError("archive member exceeds the per-file limit")
        unix_mode = (info.external_attr >> 16) & 0o170000
        if unix_mode == 0o120000:
            raise RuntimeError("symbolic-link member refused")
    return infos, expanded


def license_metadata(name: str, content: bytes) -> dict[str, object]:
    text = content.decode("utf-8", errors="replace")
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    title_lines = []
    for line in lines[:32]:
        if re.search(r"license|licence|copyright|gnu general public|lesser general public|jmol|jsmol", line, re.I):
            title_lines.append(line[:180])
        if len(title_lines) >= 8:
            break
    versions = sorted(set(re.findall(r"\b(?:version\s+)?[123](?:\.\d+)?(?:-or-later|-only)?\b", "\n".join(lines[:64]), re.I)))
    identifiers = sorted(set(re.findall(r"\b(?:GNU (?:LESSER |LIBRARY )?GENERAL PUBLIC LICENSE|LGPL|GPL|BSD|MIT|Apache|MPL|EPL|CC0)\b", text, re.I)))
    return {
        "path": name[:260],
        "bytes": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
        "licenseMarkers": identifiers[:12],
        "titleVersionLines": title_lines,
        "versionTokens": versions[:12],
        "fullOriginalTextStaged": True,
        "textExcerptOmittedFromArtifact": True,
    }


def write_member(root: Path, relative: str, content: bytes) -> None:
    if not safe_name(relative) or len(content) > MAX_FILE_BYTES:
        raise RuntimeError("unsafe staged path or oversized member")
    destination = (root / Path(*PurePosixPath(relative).parts)).resolve()
    if root.resolve() not in destination.parents:
        raise RuntimeError("member destination escaped the fixed stage root")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("xb") as target:
        target.write(content)


def copy_first_party_trial(source_root: Path, destination_root: Path) -> None:
    for filename in ("jsmol-trial.html", "jsmol-trial.css", "jsmol-trial.mjs", "jsmol-csp-observer.js"):
        source = source_root / "scripts" / filename
        if not source.is_file() or source.is_symlink() or source.stat().st_size > 128_000:
            raise RuntimeError("missing, linked, or oversized first-party trial file")
        write_member(destination_root, filename, source.read_bytes())


def main() -> int:
    require_hosted()
    workspace = Path(os.environ["GITHUB_WORKSPACE"]).resolve()
    destination = workspace / "dist" / "jsmol-trial"
    if destination.exists():
        raise RuntimeError("refusing to overwrite an existing trial directory")
    destination.mkdir(parents=True, exist_ok=False)
    runtime_root = destination / "runtime"
    runtime_root.mkdir()
    copy_first_party_trial(workspace, destination)
    source_commit = os.environ.get("GITHUB_SHA", "")
    if not re.fullmatch(r"[0-9a-f]{40}", source_commit):
        raise RuntimeError("full source commit SHA missing")
    staged: list[dict[str, object]] = []
    license_records: list[dict[str, object]] = []
    total_staged = 0
    with tempfile.TemporaryDirectory(prefix="jsmol-runtime-stage-") as temporary:
        outer_path = Path(temporary) / "jmol-16.5.7-binary.zip"
        archive_hash, archive_bytes, final_url = fetch_archive(outer_path)
        with zipfile.ZipFile(outer_path) as outer:
            outer_infos = outer.infolist()
            if len(outer_infos) > 100 or sum(info.file_size for info in outer_infos) > MAX_EXPANDED_BYTES:
                raise RuntimeError("outer ZIP metadata exceeds limits")
            nested = [info for info in outer_infos if safe_name(info.filename) and info.filename.lower().endswith("jsmol.zip")]
            outer_licenses = [info for info in outer_infos if safe_name(info.filename) and LICENSE_RE.search(info.filename)]
            if len(nested) != 1 or nested[0].file_size > MAX_NESTED_BYTES:
                raise RuntimeError("expected one bounded nested JSmol archive")
            for info in outer_licenses:
                if info.file_size > MAX_LICENSE_BYTES:
                    continue
                content = outer.read(info)
                if len(content) != info.file_size or b"\x00" in content:
                    continue
                relative = "runtime/licenses/outer/" + PurePosixPath(info.filename).name
                write_member(destination, relative, content)
                license_records.append(license_metadata(info.filename, content))
            nested_bytes = outer.read(nested[0])
            if len(nested_bytes) != nested[0].file_size:
                raise RuntimeError("nested ZIP size mismatch")
            nested_archive_bytes = len(nested_bytes)
        with zipfile.ZipFile(__import__("io").BytesIO(nested_bytes)) as inner:
            infos, expanded_bytes = safe_infos(inner)
            license_candidates = [info for info in infos if LICENSE_RE.search(info.filename) and not info.is_dir()]
            runtime_candidates = [
                info for info in infos if not info.is_dir() and (
                    info.filename == "jsmol/JSmol.min.js"
                    or info.filename == "jsmol/js/JSmol.js"
                    or (info.filename.startswith("jsmol/j2s/") and info.filename.lower().endswith(".js"))
                    or (info.filename.startswith("jsmol/j2s/") and PurePosixPath(info.filename).suffix.lower() in J2S_DATA_SUFFIXES)
                )
            ]
            forcefield_resources = [
                info for info in runtime_candidates
                if info.filename.startswith("jsmol/j2s/") and PurePosixPath(info.filename).suffix.lower() in J2S_DATA_SUFFIXES
            ]
            if not any(info.filename == "jsmol/JSmol.min.js" for info in runtime_candidates):
                raise RuntimeError("missing JSmol.min.js")
            if not any(info.filename == "jsmol/j2s/core/package.js" for info in runtime_candidates):
                raise RuntimeError("missing J2S core loader")
            if len(runtime_candidates) > MAX_FILES_STAGED:
                raise RuntimeError("runtime file-count limit exceeded")
            for info in runtime_candidates:
                relative = PurePosixPath(info.filename).relative_to("jsmol").as_posix()
                content = inner.read(info)
                if len(content) != info.file_size:
                    raise RuntimeError("runtime member byte count mismatch")
                write_member(runtime_root, relative, content)
                total_staged += len(content)
                if total_staged > MAX_STAGED_BYTES:
                    raise RuntimeError("staged runtime exceeds byte limit")
                staged.append({"path": relative, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()})
            for info in license_candidates[:24]:
                if info.file_size > MAX_LICENSE_BYTES:
                    continue
                content = inner.read(info)
                if len(content) != info.file_size or b"\x00" in content:
                    continue
                relative = "licenses/nested/" + PurePosixPath(info.filename).relative_to("jsmol").as_posix()
                write_member(destination, "runtime/" + relative, content)
                license_records.append(license_metadata(info.filename, content))
        del nested_bytes

    manifest = {
        "schema": "crystaldeveloper.jsmol-runtime-stage.v1",
        "release": "Jmol/JSmol 16.5.7",
        "sourceCommit": source_commit,
        "archiveURL": RELEASE_URL,
        "finalURLHost": urllib.parse.urlparse(final_url).hostname,
        "archiveBytes": archive_bytes,
        "archiveSHA256": archive_hash,
        "publishedChecksumValidated": False,
        "archiveMethod": "official SourceForge HTTPS archive, pinned to the first hosted-inspection SHA256; no independent official ZIP checksum was located",
        "runtimeSelection": "JSmol minified browser bootstrap, official JSmol.js helper, JavaScript and allowlisted text/data resources under j2s, plus bounded original license/readme files",
        "nestedJsmolZipBytes": nested_archive_bytes,
        "j2sExpandedDirectoryBytes": expanded_bytes,
        "runtimeFileCount": len(staged),
        "runtimeBytes": total_staged,
        "forceFieldResourceCount": len(forcefield_resources),
        "forceFieldResourcePaths": [PurePosixPath(info.filename).relative_to("jsmol").as_posix() for info in forcefield_resources[:64]],
        "forceFieldResourcePathsOmitted": max(0, len(forcefield_resources) - 64),
        "runtimeFiles": staged,
        "licenseFiles": license_records[:32],
        "licenseFilesOmitted": max(0, len(license_records) - 32),
        "stagedAtUTC": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    manifest_path = destination / "runtime-stage.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"state": "jsmol-runtime-staged-hosted-only", "archiveSHA256": archive_hash, "runtimeFileCount": len(staged), "runtimeBytes": total_staged, "licenseFileCount": len(license_records)}))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({"state": "jsmol-runtime-stage-failed", "errorType": type(error).__name__}))
        raise SystemExit(1)
