"""Hosted-only pinned recipe metadata/shape controller; no package/source install or payload publication."""
import argparse
from collections import Counter
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
HERE = Path(__file__).resolve().parent
def local_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
shared = local_module("cd_recipe_shared", ROOT / "data-pipeline/pipeline.py")
adapter = local_module("cd_recipe_adapter", HERE / "adapter.py")
semantic = local_module("cd_recipe_semantic", HERE / "solid_state_v3.py")
# Share first-party rejection identity; no caller-supplied module or callback is loaded.
semantic.helpers = adapter
REPORT = ROOT / "recipe-evidence/report.json"
META = "https://api.figshare.com/v2/articles/9722159/versions/3"
DATA = "https://ndownloader.figshare.com/files/17412674"


def fail(code):
    shared.fail(code)


def iter_recipe_records(binary, bounds):
    """Reuse bounded syntax parsing, then enforce the separately reviewed recipe JSON profile.

    JARVIS may decode source-only nonfinite Enum markers. No such meaning is reviewed for recipes,
    including fields omitted by later projection, so markers never leave this record boundary.
    The shared parser already enforces record bytes/depth/array/object/count bounds.
    """
    for record in shared.normalization.iter_records(binary, bounds):
        pending = [record]
        while pending:
            value = pending.pop()
            if isinstance(value, shared.normalization.SourceNonfinite):
                fail("RECIPE_SOURCE_NONFINITE_FORBIDDEN")
            if isinstance(value, float) and not math.isfinite(value):
                fail("RECIPE_SOURCE_NONFINITE_FORBIDDEN")
            if isinstance(value, dict):
                pending.extend(value.values())
            elif isinstance(value, list):
                pending.extend(value)
        yield record


def identity(source):
    expected = {"id": "solid-state-recipes-9722159-v3", "metadataURL": META, "doi": "10.6084/m9.figshare.9722159.v3", "version": 3,
                "fileId": 17412674, "filename": "solid-state_dataset_2019-06-27_upd.json", "url": DATA, "bytes": 91373699,
                "md5": "a60a0107a784c0cc3f564ace5b136676", "license": "CC BY 4.0", "licenseURL": "https://creativecommons.org/licenses/by/4.0/"}
    if any(source.get(key) != value for key, value in expected.items()):
        fail("RECIPE_PUBLISHER_IDENTITY_MISMATCH")


def public_destination(url):
    try:
        value = urllib.parse.urlsplit(url)
        decoded = urllib.parse.unquote(value.path)
        if (value.scheme != "https" or value.port not in (None, 443) or value.username is not None or value.password is not None
                or not value.hostname or len(value.hostname) > 253 or value.fragment or len(value.path) > 1024
                or "@" in decoded or any(part in (".", "..") for part in decoded.split("/"))):
            fail("REDIRECT_SHAPE_REJECTED")
        return {"host": value.hostname.lower(), "path": value.path}
    except ValueError:
        fail("REDIRECT_SHAPE_REJECTED")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ReviewedRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, pins):
        super().__init__()
        self.pins = pins
        self.count = 0
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self.count += 1
        if self.count > self.pins["bounds"]["redirects"]:
            fail("REDIRECT_COUNT_BOUND")
        destination = public_destination(newurl)
        if destination not in self.pins["source"]["redirectDestinations"]:
            fail("RECIPE_REDIRECT_DESTINATION_UNREVIEWED")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def opener(handler):
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), handler)


def metadata(pins):
    request = urllib.request.Request(META, headers={"Accept": "application/json", "User-Agent": "CrystalDeveloper-CD039-metadata/1"})
    with opener(NoRedirect()).open(request, timeout=30) as response:
        if response.status != 200 or response.geturl() != META or response.headers.get_content_type() != "application/json":
            fail("RECIPE_METADATA_RESPONSE_INVALID")
        raw = response.read(pins["bounds"]["metadataBytes"] + 1)
    if len(raw) > pins["bounds"]["metadataBytes"]:
        fail("RECIPE_METADATA_BYTE_BOUND")
    data = json.loads(raw, object_pairs_hook=shared.normalization.no_duplicates, parse_constant=lambda _: fail("METADATA_NONFINITE"))
    shared.normalization.inspect_value(data)
    source = pins["source"]
    if data.get("doi") != source["doi"] or data.get("version") != 3 or data.get("license", {}).get("name") != source["license"] or data.get("license", {}).get("url") != source["licenseURL"]:
        fail("RECIPE_METADATA_SNAPSHOT_OR_RIGHTS_MISMATCH")
    files = [f for f in data.get("files", []) if f.get("id") == source["fileId"]]
    if len(files) != 1:
        fail("RECIPE_FILE_ID_AMBIGUOUS")
    file = files[0]
    for key, expected in {"name": source["filename"], "size": source["bytes"], "computed_md5": source["md5"], "download_url": DATA}.items():
        if file.get(key) != expected:
            fail("RECIPE_FILE_METADATA_MISMATCH")
    return {"metadataURL": META, "responseSHA256": hashlib.sha256(raw).hexdigest(), "datasetDOI": source["doi"], "version": 3,
            "fileId": source["fileId"], "filename": source["filename"], "bytes": source["bytes"], "publisherMD5": source["md5"],
            "license": source["license"], "licenseURL": source["licenseURL"], "scope": "Only fixed publisher identity/rights/file metadata projected; no authors, contacts or prose"}


def head_observation():
    request = urllib.request.Request(DATA, method="HEAD", headers={"User-Agent": "CrystalDeveloper-CD039-metadata/1"})
    try:
        with opener(NoRedirect()).open(request, timeout=30) as response:
            if response.status != 200 or response.geturl() != DATA:
                fail("RECIPE_HEAD_STATUS")
            return {"method": "HEAD", "status": 200, "sourceURL": DATA, "followed": False, "dataBodyRequested": False, "destinationReview": "No redirect observed; payload still requires explicit review"}
    except urllib.error.HTTPError as error:
        if error.code not in (301, 302, 303, 307, 308) or not error.headers.get("Location"):
            fail("RECIPE_HEAD_STATUS")
        destination = public_destination(urllib.parse.urljoin(DATA, error.headers["Location"]))
        error.close()
        return {"method": "HEAD", "status": error.code, "sourceURL": DATA, "destination": destination, "followed": False, "dataBodyRequested": False,
                "signedQueryOmitted": True, "destinationReview": "Observed public destination only; not approved or requested"}


def acquire(pins, path):
    if pins["source"].get("acquisitionReviewed") is not True:
        fail("RECIPE_ACQUISITION_REVIEW_REQUIRED")
    if not pins["source"]["redirectDestinations"]:
        fail("RECIPE_EXACT_REDIRECT_REVIEW_REQUIRED")
    sha, md5, count = hashlib.sha256(), hashlib.md5(usedforsecurity=False), 0
    request = urllib.request.Request(DATA, headers={"Accept": "application/json", "User-Agent": "CrystalDeveloper-CD039-data/1"})
    with opener(ReviewedRedirect(pins)).open(request, timeout=60) as response, path.open("xb") as target:
        if response.status != 200:
            fail("RECIPE_DATA_RESPONSE_INVALID")
        length = response.headers.get("Content-Length")
        if length is not None and (not re.fullmatch(r"[0-9]{1,12}", length) or int(length) != pins["source"]["bytes"]):
            fail("RECIPE_DECLARED_BYTE_MISMATCH")
        for chunk in iter(lambda: response.read(1024 * 1024), b""):
            count += len(chunk)
            if count > pins["source"]["bytes"]:
                fail("RECIPE_DATA_BYTE_BOUND")
            sha.update(chunk)
            md5.update(chunk)
            target.write(chunk)
    digest = sha.hexdigest()
    if count != pins["source"]["bytes"] or md5.hexdigest() != pins["source"]["md5"]:
        fail("RECIPE_DATA_BYTES_OR_MD5_MISMATCH")
    if pins["source"]["sha256"] is not None and pins["source"]["sha256"] != digest:
        fail("RECIPE_DATA_SHA256_MISMATCH")
    return {"bytes": count, "sha256": digest, "publisherMD5": md5.hexdigest(), "retrievedAt": shared.utc(), "sha256Review": "matches-reviewed-pin" if pins["source"]["sha256"] else "observed-pending-independent-review"}


def inspect_file(path, pins):
    with path.open("rb") as source:
        first = source.read(65536).lstrip(b" \t\r\n")[:1]
    if first != b"[":
        return {"state": "unreviewed-root-container", "rootKind": "object" if first == b"{" else "unsupported", "rawRecords": None,
                "acceptedRecords": 0, "quarantinedRecords": None, "note": "Record container mapping requires another observed-shape review; no source keys or JSON validity inferred"}
    types, lengths, semantic, samples, sample_bytes, raw = Counter(), {}, Counter(), [], 0, 0
    with path.open("rb") as source:
        for record in iter_recipe_records(source, pins["bounds"]):
            raw += 1
            fields, arrays = adapter.field_types(record, pins["bounds"])
            types.update(fields)
            facts, sample = adapter.semantic_shape(record)
            semantic.update(facts)
            size = len(json.dumps(sample, ensure_ascii=True).encode())
            if len(samples) < pins["bounds"]["normalizedSamples"] and sample_bytes + size <= pins["bounds"]["normalizedSampleBytes"]:
                samples.append(sample)
                sample_bytes += size
            for key, (low, high) in arrays.items():
                old = lengths.get(key, [low, high])
                lengths[key] = [min(old[0], low), max(old[1], high)]
            if len(types) > pins["bounds"]["summaryPaths"] or len(lengths) > pins["bounds"]["summaryPaths"] or len(semantic) > pins["bounds"]["summaryPaths"]:
                fail("RECIPE_SHAPE_SUMMARY_BOUND")
    return {"state": "generic-shape-only-pending-field-review", "rootKind": "array", "rawRecords": raw, "acceptedRecords": 0, "quarantinedRecords": raw,
            "fieldTypeCounts": dict(sorted(types.items())), "arrayLengthRanges": dict(sorted(lengths.items())), "genericShapeValuesProjected": False,
            "structuredSemanticTypes": dict(sorted(semantic.items())), "structuredSamples": samples,
            "samplePolicy": "At most8 DOI/formula/numeric-unit facts; no paragraph/string/material_string/reaction_string, contacts or source code"}


def normalize_file(path, pins, digest, retrieved_at=None):
    if not re.fullmatch(r"[0-9a-f]{64}", pins["source"].get("sha256") or "") or pins["source"]["sha256"] != digest:
        fail("RECIPE_REVIEWED_SHA256_REQUIRED")
    structured = pins["mapping"].get("state") == "reviewed-solid-state-v3-structured"
    if structured:
        semantic.validate_mapping(pins["mapping"])
    else:
        adapter.validate_mapping(pins["mapping"])
    retrieved_at = retrieved_at or shared.utc()
    raw, accepted, rejected = 0, 0, Counter()
    samples, sample_bytes, ids = [], 0, set()
    destination = ROOT / "recipe-evidence/normalized-source-metadata.jsonl"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with path.open("rb") as source, destination.open("x", encoding="utf-8") as target:
        for ordinal, record in enumerate(iter_recipe_records(source, pins["bounds"])):
            raw += 1
            try:
                result = semantic.normalize(record, pins, digest, ordinal, retrieved_at) if structured else adapter.normalize_record(record, pins, digest, ordinal)
                if result["id"] in ids:
                    adapter.fail("DUPLICATE_SOURCE_ID")
                ids.add(result["id"])
                text = json.dumps(result, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
                target.write(text + "\n")
                accepted += 1
                sample = ({"id": result["id"], "doi": result["source"]["paperDOI"], "targetFormula": result["target"]["formula"],
                           "equation": {side: [{"formula": term["formula"], "amountStatus": term["amount"]["status"], "amount": term["amount"].get("value")} for term in result["reaction"][side]] for side in ("reactants", "products")},
                           "operations": [{"ordinal": operation["ordinal"], "sourceIndex": operation["sourceIndex"], "sourceType": operation["sourceType"], "nativeOperation": operation["nativeOperation"], "chronology": operation["chronology"],
                                           "temperatures": [{"status": entry["status"], "canonical": entry.get("canonical")} for entry in operation["temperatures"]], "times": [{"status": entry["status"], "canonical": entry.get("canonical")} for entry in operation["times"]]} for operation in result["operations"]], "quality": result["quality"]}
                          if structured else {"id": result["id"], "fieldKinds": {key: value["kind"] for key, value in result["fields"].items()}, "quality": result["quality"]})
                size = len(json.dumps(sample, ensure_ascii=True).encode())
                if len(samples) < pins["bounds"]["normalizedSamples"] and sample_bytes + size <= pins["bounds"]["normalizedSampleBytes"]:
                    samples.append(sample)
                    sample_bytes += size
            except adapter.Rejected as error:
                rejected[error.code] += 1
    return {"rawRecords": raw, "acceptedSearchMetadata": accepted, "rejectedProjection": sum(rejected.values()), "rejectionCodes": dict(rejected),
            "quarantinedPlannerRecords": raw, "executablePlannerInputs": 0, "samples": samples, "normalizedSHA256": shared.digest_file(destination),
            "publication": "No planner activation or source-payload artifact; all metadata remains text_mined/unreviewed/unresolved"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["metadata", "inspect", "normalize"])
    args = parser.parse_args()
    report = {"schema": 1, "task": "CD-039", "command": args.command, "startedAt": shared.utc(),
              **{key: __import__("os").environ.get(env) for key, env in [("sourceRepository", "GITHUB_REPOSITORY"), ("sourceCommit", "GITHUB_SHA"), ("sourceRef", "GITHUB_REF"), ("workflowRunId", "GITHUB_RUN_ID"), ("workflowRunAttempt", "GITHUB_RUN_ATTEMPT")]},
              "limitations": ["Data-only reviewed projection; no executable source/package/model acquisition", "Text mining is not source/process/phase validation; no recipe automatically becomes a planner input", "No raw paragraphs, contacts, signed redirect queries or payload values in the bounded evidence report"]}
    stage = "environment"
    try:
        pins = json.loads((HERE / "reviewed-pins.json").read_text(encoding="utf-8"))
        shared_pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_text(encoding="utf-8"))
        shared.assert_hosted(shared_pins)
        report["python"] = shared_pins["python"]
        identity(pins["source"])
        report["sourceHashes"] = {str(path.relative_to(ROOT)): shared.digest_file(path) for path in [HERE / "pipeline.py", HERE / "adapter.py", HERE / "solid_state_v3.py", HERE / "native-review.ts", HERE / "semantic-review.ts", HERE / "reviewed-pins.json", ROOT / "data-pipeline/pipeline.py", ROOT / "data-pipeline/normalization.py", ROOT / "data-pipeline/reviewed-pins.json"]}
        stage = "metadata"
        report["publisher"] = metadata(pins)
        if args.command == "metadata":
            stage = "head"
            report["redirectObservation"] = head_observation()
            report["state"] = "metadata-observed-pending-acquisition-review"
            report["payloadDownloaded"] = False
        else:
            with tempfile.TemporaryDirectory(prefix="crystal-recipes-") as temporary:
                payload = Path(temporary) / "source.json"
                stage = "acquire"
                report["acquisition"] = acquire(pins, payload)
                stage = "shape"
                report["inspection"] = inspect_file(payload, pins)
                if args.command == "normalize":
                    stage = "normalize"
                    report["normalization"] = normalize_file(payload, pins, report["acquisition"]["sha256"], report["acquisition"]["retrievedAt"])
                    if report["normalization"]["rawRecords"] != pins["source"]["payloadReview"]["rawArrayRecords"]:
                        fail("RECIPE_RAW_RECORD_COUNT_MISMATCH")
            report["payloadDownloaded"] = True
            report["state"] = "inspected-pending-mapping-review" if args.command == "inspect" else "normalized-source-metadata-only"
        result = 0
    except Exception as error:
        report["state"] = "failed"
        report["failure"] = {"stage": stage, "code": error.code if isinstance(error, adapter.Rejected) else shared.safe_failure(error, stage)["code"]}
        result = 1
    report["finishedAt"] = shared.utc()
    text = json.dumps(report, indent=2, allow_nan=False) + "\n"
    if len(text.encode()) > 512 * 1024:
        raise RuntimeError("RECIPE_REPORT_BOUND")
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(text, encoding="utf-8")
    return result


if __name__ == "__main__":
    sys.exit(main())
