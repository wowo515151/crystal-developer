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
import subprocess
import urllib.parse
import urllib.request
import urllib.error
import zipfile

ROOT = Path(__file__).resolve().parent.parent
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("cd_normalization", HERE / "normalization.py")
normalization = importlib.util.module_from_spec(spec)
spec.loader.exec_module(normalization)
REPORT = ROOT / "data-normalization-evidence/report.json"
REDIRECT_HOST = "44c1cec316ec56bca76dfd65d2882b20.r2.cloudflarestorage.com"
REDIRECT_PATH = "/figshare-com-storage/64391379/jdft_3d9242025.json.zip"


class PipelineError(ValueError):
    """Only constant first-party codes cross the report boundary; never HTTP messages/URLs."""
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def fail(code):
    raise PipelineError(code)


def safe_failure(error, stage):
    if isinstance(error, (PipelineError, normalization.Rejected)):
        code = error.code
    elif isinstance(error, urllib.error.HTTPError):
        code = "HTTP_RESPONSE_REJECTED"
    elif isinstance(error, urllib.error.URLError):
        code = "HTTP_TRANSPORT_FAILED"
    elif isinstance(error, TimeoutError):
        code = "HTTP_TIMEOUT"
    elif isinstance(error, subprocess.TimeoutExpired):
        code = "NATIVE_VALIDATION_TIMEOUT"
    elif isinstance(error, json.JSONDecodeError):
        code = "JSON_PARSE_FAILED"
    elif isinstance(error, zipfile.BadZipFile):
        code = "ARCHIVE_INVALID"
    elif isinstance(error, UnicodeError):
        code = "UTF8_INVALID"
    else:
        code = "PIPELINE_UNEXPECTED_FAILURE"
    return {"stage": stage, "code": code}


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
            fail("HOSTED_ENVIRONMENT_GUARD")
    if not re.fullmatch(r"[0-9a-f]{40}", os.environ.get("GITHUB_SHA", "")):
        fail("SOURCE_COMMIT_INVALID")
    if platform.system() != "Linux" or platform.machine() != "x86_64" or not sys.flags.isolated or not sys.flags.dont_write_bytecode:
        fail("INTERPRETER_MODE_INVALID")
    pin = pins.get("python")
    if not isinstance(pin, dict):
        fail("INTERPRETER_PIN_REQUIRED")
    # venv executable may be a symlink to the same reviewed preinstalled binary.
    observed = {"version": platform.python_version(), "implementation": sys.implementation.name,
                "cacheTag": sys.implementation.cache_tag,
                "binarySHA256": digest_file(Path(sys.executable).resolve(strict=True)),
                "imageOS": os.environ.get("ImageOS"), "imageVersion": os.environ.get("ImageVersion")}
    if pin != observed:
        fail("INTERPRETER_PIN_MISMATCH")


def source_identity(source):
    expected = {"id": "jarvis-dft-6815699-v11", "origin": "first_principles", "metadataURL": "https://api.figshare.com/v2/articles/6815699/versions/11",
                "doi": "10.6084/m9.figshare.6815699.v11", "version": 11, "fileId": 64391379,
                "filename": "jdft_3d-9-24-2025.json.zip", "url": "https://ndownloader.figshare.com/files/64391379",
                "bytes": 48447610, "md5": "c3179161ef0d029cf1fa70da463aac6e", "license": "CC BY 4.0",
                "licenseURL": "https://creativecommons.org/licenses/by/4.0/"}
    if any(source.get(key) != value for key, value in expected.items()):
        fail("PUBLISHER_IDENTITY_MISMATCH")
    if source.get("acquisitionApproved") is not True:
        fail("ACQUISITION_NOT_REVIEWED")


def allowed_redirect(url):
    try:
        value = urllib.parse.urlsplit(url)
        return (value.scheme == "https" and value.hostname == REDIRECT_HOST
                and value.port in (None, 443) and value.username is None and value.password is None
                and value.path == REDIRECT_PATH
                and not any(part in (".", "..") for part in urllib.parse.unquote(value.path).split("/"))
                and not value.fragment)
    except ValueError:
        return False


class BoundedRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, allow_data):
        super().__init__()
        self.count = 0
        self.allow_data = allow_data

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self.count += 1
        if not self.allow_data:
            fail("METADATA_REDIRECT_FORBIDDEN")
        if self.count > 3:
            fail("REDIRECT_COUNT_BOUND")
        if not allowed_redirect(newurl):
            fail("REDIRECT_DESTINATION_UNREVIEWED")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def open_public(url, data=False):
    if url not in ("https://api.figshare.com/v2/articles/6815699/versions/11", "https://ndownloader.figshare.com/files/64391379"):
        fail("INITIAL_URL_UNREVIEWED")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), BoundedRedirect(data))
    return opener.open(urllib.request.Request(url, headers={"Accept": "application/octet-stream" if data else "application/json",
                       "User-Agent": "CrystalDeveloper-CD038-data/1"}), timeout=60)


def verify_metadata(source, bounds):
    with open_public(source["metadataURL"]) as response:
        if response.status != 200 or response.headers.get_content_type() != "application/json":
            fail("METADATA_RESPONSE_INVALID")
        raw = response.read(bounds["metadataBytes"] + 1)
    if len(raw) > bounds["metadataBytes"]:
        fail("METADATA_BYTE_BOUND")
    data = json.loads(raw, object_pairs_hook=normalization.no_duplicates)
    if data["doi"] != source["doi"] or data["version"] != source["version"]:
        fail("PUBLISHER_SNAPSHOT_MISMATCH")
    if data["license"]["name"] != source["license"] or data["license"]["url"] != source["licenseURL"]:
        fail("PUBLISHER_LICENSE_MISMATCH")
    matches = [item for item in data["files"] if item["id"] == source["fileId"]]
    if len(matches) != 1:
        fail("PUBLISHER_FILE_AMBIGUOUS")
    item = matches[0]
    for key, expected in {"name": source["filename"], "size": source["bytes"], "computed_md5": source["md5"], "download_url": source["url"]}.items():
        if item.get(key) != expected:
            fail("PUBLISHER_FILE_METADATA_MISMATCH")
    return {"url": source["metadataURL"], "responseSHA256": hashlib.sha256(raw).hexdigest(), "rights": source["license"],
            "doi": source["doi"], "fileId": source["fileId"]}


def acquire(source, destination):
    sha = hashlib.sha256()
    md5 = hashlib.md5(usedforsecurity=False)
    count = 0
    with open_public(source["url"], data=True) as response, destination.open("xb") as output:
        if response.status != 200:
            fail("DATA_RESPONSE_INVALID")
        length = response.headers.get("Content-Length")
        if length is not None and (not re.fullmatch(r"[0-9]{1,12}", length) or int(length) != source["bytes"]):
            fail("DATA_DECLARED_LENGTH_MISMATCH")
        for chunk in iter(lambda: response.read(1024 * 1024), b""):
            count += len(chunk)
            if count > source["bytes"]:
                fail("DATA_BYTE_BOUND")
            sha.update(chunk)
            md5.update(chunk)
            output.write(chunk)
    if count != source["bytes"] or md5.hexdigest() != source["md5"]:
        fail("DATA_BYTES_OR_MD5_MISMATCH")
    digest = sha.hexdigest()
    if source["sha256"] is not None and digest != source["sha256"]:
        fail("DATA_SHA256_MISMATCH")
    return {"bytes": count, "sha256": digest, "publisherMD5": md5.hexdigest(),
            "sha256State": "matches-reviewed-pin" if source["sha256"] else "observed-pending-independent-review",
            "note": "Publisher MD5 is a corruption check; first observed SHA256 requires separate review before normalization."}


def inspect_records(archive, entry, bounds):
    counts = Counter()
    atom_counts = Counter()
    numeric = Counter()
    nonfinite = Counter()
    functionals = Counter()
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
            nonfinite.update(summary["sourceNonfinitePaths"])
            functionals[summary["structureFunctionalCategory"]] += 1
            if len(counts) > 1024 or len(atom_counts) > 128 or len(nonfinite) > 1024:
                fail("FIELD_SUMMARY_BOUND")
            jid = record.get("jid")
            if isinstance(jid, str) and re.fullmatch(r"JVASP-[1-9][0-9]{0,9}", jid):
                if jid in ids:
                    duplicates.add(jid)
                ids.add(jid)
    return {"rawRecords": raw_count, "fieldTypes": dict(counts), "atomFieldTypes": dict(atom_counts),
            "finiteNumericCoverage": dict(numeric), "sourceNonfinitePaths": dict(nonfinite),
            "sourceNonfiniteCount": sum(nonfinite.values()), "structureFunctionalCategories": dict(functionals),
            "duplicateSourceIDs": len(duplicates)}, duplicates


def normalize_archive(archive, entry, pins, digest, retrieved_at, duplicates, output, publish_packs=False):
    if not pins["source"]["sha256"] or digest != pins["source"]["sha256"] or not pins["source"]["archiveEntry"]:
        fail("NORMALIZATION_DATA_PINS_REQUIRED")
    elements = set(json.loads((ROOT / "packages/contracts/schemas/v1/Element.schema.json").read_text(encoding="utf-8"))["enum"])
    accepted = 0
    rejected = Counter()
    missing = Counter()
    samples = []
    sample_bytes = 0
    sample_omitted = 0
    output_bytes = 0
    with archive.open(entry) as handle, output.open("x", encoding="utf-8") as target:
        for record in normalization.iter_records(handle, pins["bounds"]):
            try:
                if record.get("jid") in duplicates:
                    normalization.reject("DUPLICATE_SOURCE_ID")
                result = normalization.normalize_record(record, pins, elements, digest, retrieved_at)
                encoded = json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n"
                encoded_bytes = len(encoded.encode("utf-8"))
                if encoded_bytes > 16 * 1024 * 1024:
                    normalization.reject("CURATED_LINE_BOUND")
                if output_bytes + encoded_bytes > 2 * 1024 * 1024 * 1024:
                    fail("CURATED_FILE_BOUND")
                target.write(encoded)
                output_bytes += encoded_bytes
                accepted += 1
                missing.update(result["propertyRejections"])
                if len(samples) < pins["bounds"]["sampleRecords"] and sample_bytes + encoded_bytes <= 1024 * 1024:
                    samples.append(result)
                    sample_bytes += encoded_bytes
                else:
                    sample_omitted += 1
            except normalization.Rejected as error:
                rejected[error.code] += 1
    curated_hash = digest_file(output)
    native_validation = validate_all_native(output, curated_hash, accepted)
    publication = build_reviewed_packs(output, curated_hash, accepted) if publish_packs else None
    return {"acceptedStructures": accepted, "rejectedRecords": sum(rejected.values()), "rejectionReasons": dict(rejected),
            "propertyRejections": dict(missing), "curatedJSONLSHA256": curated_hash, "samples": samples,
            "nativeValidation": native_validation,
            "packPublication": publication,
            "sampleBytes": sample_bytes, "sampleOmittedForCountOrBytes": sample_omitted,
            "phaseMappings": "Source-owned IDs only; external phase mappings unresolved.",
            "curatedDataDisposition": "Hosted temporary file only; not included in evidence artifact."}


def validate_all_native(output, digest, accepted):
    # Invoke only this reviewed first-party controller, never anything from the source archive/artifact.
    # It imports actual generated/native validators after its own exact hosted/Node/extension guards.
    receipt = output.parent / "native-validation.json"
    with receipt.open("xb") as target:
        result = subprocess.run(["node", str(HERE / "validate-records.mjs"), str(output), digest, str(accepted)],
                                cwd=ROOT, stdout=target, stderr=subprocess.DEVNULL, timeout=600, check=False)
    if receipt.stat().st_size > 64 * 1024:
        fail("NATIVE_RECEIPT_BYTE_BOUND")
    observed = json.loads(receipt.read_bytes())
    if result.returncode != 0 or observed.get("state") != "passed":
        fail("NATIVE_RECORD_VALIDATION_FAILED")
    if observed.get("sha256") != digest or observed.get("records") != accepted:
        fail("NATIVE_RECORD_RECEIPT_MISMATCH")
    return observed


def build_reviewed_packs(output, digest, accepted):
    # Fixed reviewed curation only: no URLs, commands, code or arbitrary policy paths from data/CLI.
    result = subprocess.run(["node", str(HERE / "build-packs.mjs"), str(output), digest, str(accepted)],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=600, check=False)
    receipt = ROOT / "pack-publication-evidence/report.json"
    if result.returncode != 0 or not receipt.is_file() or receipt.stat().st_size > 4 * 1024 * 1024:
        fail("REVIEWED_PACK_PUBLICATION_FAILED")
    observed = json.loads(receipt.read_bytes())
    if observed.get("state") not in ("passed", "source-pack-build-passed-recipes-pending-CD039"):
        fail("REVIEWED_PACK_RECEIPT_REJECTED")
    if observed.get("input", {}).get("sha256") != digest or observed.get("input", {}).get("records") != accepted:
        fail("REVIEWED_PACK_RECEIPT_MISMATCH")
    return {"state": observed["state"], "reportSHA256": digest_file(receipt), "index": observed["index"],
            "packs": [{"id": pack["id"], "version": pack["version"], "manifestSHA256": pack["manifestSHA256"], "records": pack["records"]} for pack in observed["packs"]]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["inspect", "normalize", "check-environment"])
    parser.add_argument("--publish-packs", action="store_true", help="Build only the fixed reviewed immutable curation while validated temporary data remains alive")
    args = parser.parse_args()
    if args.publish_packs and args.command != "normalize":
        parser.error("--publish-packs requires normalize")
    report = {"schema": 1, "task": "CD-038", "stage": args.command, "startedAt": utc(),
              "sourceRepository": os.environ.get("GITHUB_REPOSITORY"), "sourceCommit": os.environ.get("GITHUB_SHA"),
              "sourceRef": os.environ.get("GITHUB_REF"), "workflowRunId": os.environ.get("GITHUB_RUN_ID"),
              "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"), "state": "running"}
    failure_stage = "pins"
    try:
        pins_bytes = (HERE / "reviewed-pins.json").read_bytes()
        pins = json.loads(pins_bytes)
        failure_stage = "environment"
        assert_hosted(pins)
        report["pinsSHA256"] = hashlib.sha256(pins_bytes).hexdigest()
        report["python"] = pins["python"]
        if args.command != "check-environment":
            failure_stage = "source_identity"
            source_identity(pins["source"])
            failure_stage = "publisher_metadata"
            report["publisherMetadata"] = verify_metadata(pins["source"], pins["bounds"])
            with tempfile.TemporaryDirectory(prefix="cd038-") as temporary:
                path = Path(temporary) / "numeric.zip"
                failure_stage = "acquisition"
                report["acquisition"] = acquire(pins["source"], path)
                failure_stage = "archive_policy"
                with zipfile.ZipFile(path) as archive:
                    entry = normalization.inspect_archive(archive, pins["bounds"], pins["source"]["archiveEntry"])
                    report["archive"] = {"entry": entry.filename, "uncompressedBytes": entry.file_size, "compressedBytes": entry.compress_size}
                    failure_stage = "record_inspection"
                    report["inspection"], duplicates = inspect_records(archive, entry, pins["bounds"])
                    if args.command == "normalize":
                        failure_stage = "normalization"
                        report["normalization"] = normalize_archive(archive, entry, pins, report["acquisition"]["sha256"], report["startedAt"], duplicates, Path(temporary) / "curated.jsonl", publish_packs=args.publish_packs)
                        if report["inspection"]["rawRecords"] != report["normalization"]["acceptedStructures"] + report["normalization"]["rejectedRecords"]:
                            fail("RECORD_COUNT_CONSERVATION")
        report["state"] = "passed" if args.command != "inspect" else "inspected-pending-mapping-review"
        result = 0
    except Exception as error:
        # URLs can contain temporary publisher signatures; never echo exception messages from HTTP clients.
        report.update({"state": "failed", "error": safe_failure(error, failure_stage)})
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
