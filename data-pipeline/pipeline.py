"""Hosted-only bounded numeric-data acquisition/inspection/normalization controller."""
import argparse
from collections import Counter
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import sys
import tempfile
import urllib.parse
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent.parent
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("cd_normalization", HERE / "normalization.py")
normalization = importlib.util.module_from_spec(spec)
spec.loader.exec_module(normalization)
REPORT = ROOT / "data-normalization-evidence/report.json"


def utc():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def digest_file(path, algorithm="sha256"):
    digest = hashlib.new(algorithm)
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def assert_hosted(pins):
    for key, value in {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
                       "RUNNER_ARCH": "X64", "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
                       "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main"}.items():
        if os.environ.get(key) != value:
            raise ValueError("Hosted acquisition guard failed: " + key)
    if not re.fullmatch(r"[0-9a-f]{40}", os.environ.get("GITHUB_SHA", "")):
        raise ValueError("Invalid source commit")
    if platform.system() != "Linux" or platform.machine() != "x86_64" or not sys.flags.isolated or not sys.flags.dont_write_bytecode:
        raise ValueError("Isolated Linux x86_64 interpreter with -I -B required")
    pin = pins.get("python")
    if not isinstance(pin, dict):
        raise ValueError("Reviewed hosted Python environment pin required before acquisition or third-party import")
    # venv executable may be a symlink to the same reviewed preinstalled binary.
    observed = {"version": platform.python_version(), "implementation": sys.implementation.name,
                "cacheTag": sys.implementation.cache_tag,
                "binarySHA256": digest_file(Path(sys.executable).resolve(strict=True)),
                "imageOS": os.environ.get("ImageOS"), "imageVersion": os.environ.get("ImageVersion")}
    if pin != observed:
        raise ValueError("Hosted Python/environment identity differs from reviewed pin; reprobe required")


def source_identity(source):
    expected = {"id": "jarvis-dft-6815699-v11", "origin": "first_principles", "metadataURL": "https://api.figshare.com/v2/articles/6815699/versions/11",
                "doi": "10.6084/m9.figshare.6815699.v11", "version": 11, "fileId": 64391379,
                "filename": "jdft_3d-9-24-2025.json.zip", "url": "https://ndownloader.figshare.com/files/64391379",
                "bytes": 48447610, "md5": "c3179161ef0d029cf1fa70da463aac6e", "license": "CC BY 4.0",
                "licenseURL": "https://creativecommons.org/licenses/by/4.0/"}
    if any(source.get(key) != value for key, value in expected.items()):
        raise ValueError("Unreviewed publisher/file identity")
    if source.get("acquisitionApproved") is not True:
        raise ValueError("Exact hosted data acquisition not yet enabled by reviewed committed policy")


def allowed_redirect(url):
    value = urllib.parse.urlsplit(url)
    return (value.scheme == "https" and value.hostname == "s3-eu-west-1.amazonaws.com"
            and value.port in (None, 443) and value.username is None and value.password is None
            and value.path.startswith("/pfigshare-u-files/64391379/")
            and not any(part in (".", "..") for part in urllib.parse.unquote(value.path).split("/"))
            and not value.fragment)


class BoundedRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, allow_data):
        super().__init__()
        self.count = 0
        self.allow_data = allow_data

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self.count += 1
        if not self.allow_data or self.count > 3 or not allowed_redirect(newurl):
            raise ValueError("Unreviewed redirect destination or redirect bound")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def open_public(url, data=False):
    if url not in ("https://api.figshare.com/v2/articles/6815699/versions/11", "https://ndownloader.figshare.com/files/64391379"):
        raise ValueError("Unreviewed initial publisher URL")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), BoundedRedirect(data))
    return opener.open(urllib.request.Request(url, headers={"Accept": "application/octet-stream" if data else "application/json",
                       "User-Agent": "CrystalDeveloper-CD038-data/1"}), timeout=60)


def verify_metadata(source, bounds):
    with open_public(source["metadataURL"]) as response:
        if response.status != 200 or response.headers.get_content_type() != "application/json":
            raise ValueError("Unexpected publisher metadata response")
        raw = response.read(bounds["metadataBytes"] + 1)
    if len(raw) > bounds["metadataBytes"]:
        raise ValueError("Publisher metadata byte bound")
    data = json.loads(raw, object_pairs_hook=normalization.no_duplicates)
    if data["doi"] != source["doi"] or data["version"] != source["version"]:
        raise ValueError("Publisher snapshot differs")
    if data["license"]["name"] != source["license"] or data["license"]["url"] != source["licenseURL"]:
        raise ValueError("Publisher rights declaration differs")
    matches = [item for item in data["files"] if item["id"] == source["fileId"]]
    if len(matches) != 1:
        raise ValueError("Publisher file identity missing/ambiguous")
    item = matches[0]
    for key, expected in {"name": source["filename"], "size": source["bytes"], "computed_md5": source["md5"], "download_url": source["url"]}.items():
        if item.get(key) != expected:
            raise ValueError("Publisher file metadata differs: " + key)
    return {"url": source["metadataURL"], "responseSHA256": hashlib.sha256(raw).hexdigest(), "rights": source["license"],
            "doi": source["doi"], "fileId": source["fileId"]}


def acquire(source, destination):
    sha = hashlib.sha256()
    md5 = hashlib.md5(usedforsecurity=False)
    count = 0
    with open_public(source["url"], data=True) as response, destination.open("xb") as output:
        if response.status != 200:
            raise ValueError("Unexpected dataset response")
        length = response.headers.get("Content-Length")
        if length is not None and int(length) != source["bytes"]:
            raise ValueError("Dataset declared length differs")
        for chunk in iter(lambda: response.read(1024 * 1024), b""):
            count += len(chunk)
            if count > source["bytes"]:
                raise ValueError("Dataset byte bound")
            sha.update(chunk)
            md5.update(chunk)
            output.write(chunk)
    if count != source["bytes"] or md5.hexdigest() != source["md5"]:
        raise ValueError("Dataset bytes/publisher MD5 mismatch")
    digest = sha.hexdigest()
    if source["sha256"] is not None and digest != source["sha256"]:
        raise ValueError("Dataset reviewed SHA256 differs")
    return {"bytes": count, "sha256": digest, "publisherMD5": md5.hexdigest(),
            "sha256State": "matches-reviewed-pin" if source["sha256"] else "observed-pending-independent-review",
            "note": "Publisher MD5 is a corruption check; first observed SHA256 requires separate review before normalization."}


def inspect_records(archive, entry, bounds):
    counts = Counter()
    atom_counts = Counter()
    numeric = Counter()
    raw_count = 0
    ids = set()
    duplicates = set()
    with archive.open(entry) as handle:
        for record in normalization.iter_records(handle, bounds):
            raw_count += 1
            summary = normalization.shape_summary(record)
            counts.update(key + ":" + kind for key, kind in summary["fields"].items())
            atom_counts.update(key + ":" + kind for key, kind in summary["atomFields"].items())
            numeric.update(summary["numericFields"])
            if len(counts) > 1024 or len(atom_counts) > 128:
                raise ValueError("Aggregate field-summary bound")
            jid = record.get("jid")
            if isinstance(jid, str) and re.fullmatch(r"JVASP-[1-9][0-9]{0,9}", jid):
                if jid in ids:
                    duplicates.add(jid)
                ids.add(jid)
    return {"rawRecords": raw_count, "fieldTypes": dict(counts), "atomFieldTypes": dict(atom_counts),
            "finiteNumericCoverage": dict(numeric), "duplicateSourceIDs": len(duplicates)}, duplicates


def normalize_archive(archive, entry, pins, digest, retrieved_at, duplicates, output):
    if not pins["source"]["sha256"] or digest != pins["source"]["sha256"] or not pins["source"]["archiveEntry"]:
        raise ValueError("Reviewed strong data SHA256 and exact archive-entry pin required")
    elements = set(json.loads((ROOT / "packages/contracts/schemas/v1/Element.schema.json").read_text(encoding="utf-8"))["enum"])
    accepted = 0
    rejected = Counter()
    missing = Counter()
    samples = []
    sample_bytes = 0
    sample_omitted = 0
    with archive.open(entry) as handle, output.open("x", encoding="utf-8") as target:
        for record in normalization.iter_records(handle, pins["bounds"]):
            try:
                if record.get("jid") in duplicates:
                    normalization.reject("DUPLICATE_SOURCE_ID")
                result = normalization.normalize_record(record, pins, elements, digest, retrieved_at)
                target.write(json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n")
                accepted += 1
                missing.update(result["propertyRejections"])
                encoded_bytes = len(json.dumps(result, separators=(",", ":"), allow_nan=False).encode("utf-8"))
                if len(samples) < pins["bounds"]["sampleRecords"] and sample_bytes + encoded_bytes <= 1024 * 1024:
                    samples.append(result)
                    sample_bytes += encoded_bytes
                else:
                    sample_omitted += 1
            except normalization.Rejected as error:
                rejected[error.code] += 1
    return {"acceptedStructures": accepted, "rejectedRecords": sum(rejected.values()), "rejectionReasons": dict(rejected),
            "propertyRejections": dict(missing), "curatedJSONLSHA256": digest_file(output), "samples": samples,
            "sampleBytes": sample_bytes, "sampleOmittedForCountOrBytes": sample_omitted,
            "phaseMappings": "Source-owned IDs only; external phase mappings unresolved.",
            "curatedDataDisposition": "Hosted temporary file only; not included in evidence artifact."}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["inspect", "normalize", "check-environment"])
    args = parser.parse_args()
    report = {"schema": 1, "task": "CD-038", "stage": args.command, "startedAt": utc(),
              "sourceRepository": os.environ.get("GITHUB_REPOSITORY"), "sourceCommit": os.environ.get("GITHUB_SHA"),
              "sourceRef": os.environ.get("GITHUB_REF"), "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
              "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"), "state": "running"}
    try:
        pins_bytes = (HERE / "reviewed-pins.json").read_bytes()
        pins = json.loads(pins_bytes)
        assert_hosted(pins)
        report["pinsSHA256"] = hashlib.sha256(pins_bytes).hexdigest()
        report["python"] = pins["python"]
        if args.command != "check-environment":
            source_identity(pins["source"])
            report["publisherMetadata"] = verify_metadata(pins["source"], pins["bounds"])
            with tempfile.TemporaryDirectory(prefix="cd038-") as temporary:
                path = Path(temporary) / "numeric.zip"
                report["acquisition"] = acquire(pins["source"], path)
                with zipfile.ZipFile(path) as archive:
                    entry = normalization.inspect_archive(archive, pins["bounds"], pins["source"]["archiveEntry"])
                    report["archive"] = {"entry": entry.filename, "uncompressedBytes": entry.file_size, "compressedBytes": entry.compress_size}
                    report["inspection"], duplicates = inspect_records(archive, entry, pins["bounds"])
                    if args.command == "normalize":
                        report["normalization"] = normalize_archive(archive, entry, pins, report["acquisition"]["sha256"], report["startedAt"], duplicates, Path(temporary) / "curated.jsonl")
                        if report["inspection"]["rawRecords"] != report["normalization"]["acceptedStructures"] + report["normalization"]["rejectedRecords"]:
                            raise ValueError("Raw/accepted/rejected count conservation failed")
        report["state"] = "passed" if args.command != "inspect" else "inspected-pending-mapping-review"
        result = 0
    except Exception as error:
        # URLs can contain temporary publisher signatures; never echo exception messages from HTTP clients.
        report.update({"state": "failed", "error": {"type": type(error).__name__, "code": error.code if isinstance(error, normalization.Rejected) else "PIPELINE_REJECTED"}})
        result = 1
    report["finishedAt"] = utc()
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(report, indent=2, allow_nan=False) + "\n"
    if len(rendered.encode("utf-8")) > 4 * 1024 * 1024:
        report.pop("normalization", None)
        report.update({"state": "failed", "error": {"code": "REPORT_BYTE_BOUND"}})
        rendered = json.dumps(report, indent=2, allow_nan=False) + "\n"
        result = 1
    REPORT.write_text(rendered, encoding="utf-8")
    return result


if __name__ == "__main__":
    sys.exit(main())
