"""Data-only projection of explicitly reviewed source paths. No networking or scientific validation."""
import hashlib
import json
import math
import re
from collections import Counter


class Rejected(ValueError):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def fail(code):
    raise Rejected(code)


FORBIDDEN = {"__proto__", "prototype", "constructor"}
FIELD = re.compile(r"[A-Za-z_][A-Za-z0-9_ .:-]{0,63}\Z")
FORMULA = re.compile(r"[A-Za-z0-9().\[\]·+\-^δΔ]{1,256}\Z")
IDENTITY = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}\Z")
DOI = re.compile(r"10\.[0-9]{4,9}/[A-Za-z0-9._;()/:+\-]{1,200}\Z", re.IGNORECASE)


def at(record, path):
    if not isinstance(path, list) or not path or len(path) > 8:
        fail("MAPPING_PATH_INVALID")
    value = record
    for key in path:
        if not isinstance(key, str) or not FIELD.fullmatch(key) or key in FORBIDDEN:
            fail("MAPPING_KEY_INVALID")
        if not isinstance(value, dict) or key not in value:
            return None
        value = value[key]
    return value


def field_types(record, bounds):
    """Only key paths/types/array lengths cross this boundary; never source string values."""
    counts = Counter()
    lengths = {}
    def visit(value, path, depth):
        if depth > bounds["summaryDepth"]:
            return
        kind = ("null" if value is None else "boolean" if isinstance(value, bool) else
                "number" if isinstance(value, (int, float)) else "string" if isinstance(value, str) else
                "array" if isinstance(value, list) else "object" if isinstance(value, dict) else "unsupported")
        counts[path + ":" + kind] += 1
        if len(counts) > bounds["summaryPaths"]:
            fail("SHAPE_PATH_BOUND")
        if isinstance(value, dict):
            for key, child in value.items():
                safe = key if isinstance(key, str) and FIELD.fullmatch(key) and key not in FORBIDDEN and "@" not in key else "<non-field-key>"
                visit(child, path + "/" + safe, depth + 1)
        elif isinstance(value, list):
            old = lengths.get(path, [len(value), len(value)])
            lengths[path] = [min(old[0], len(value)), max(old[1], len(value))]
            for child in value[:bounds["arraySamples"]]:
                visit(child, path + "/[]", depth + 1)
    visit(record, "$", 0)
    return dict(counts), lengths


def validate_mapping(mapping):
    if (not isinstance(mapping, dict) or set(mapping) != {"state", "recordContainer", "fields", "mappingReview"}
            or mapping["state"] != "reviewed-structured-fields-v1" or mapping["recordContainer"] != "top-level-array"
            or not isinstance(mapping["mappingReview"], str) or not IDENTITY.fullmatch(mapping["mappingReview"])):
        fail("REVIEWED_MAPPING_REQUIRED")
    fields = mapping["fields"]
    if not isinstance(fields, list) or not 1 <= len(fields) <= 32:
        fail("MAPPING_FIELDS_BOUND")
    names = set()
    for field in fields:
        if (not isinstance(field, dict) or set(field) - {"name", "path", "kind", "unit", "basis", "required"}
                or not {"name", "path", "kind", "required"} <= set(field)):
            fail("MAPPING_FIELD_INVALID")
        name, kind = field["name"], field["kind"]
        if not isinstance(name, str) or not FIELD.fullmatch(name) or name in names or name in FORBIDDEN:
            fail("MAPPING_NAME_INVALID")
        names.add(name)
        if kind not in ("source-id", "doi", "formula", "formula-list", "number", "number-range", "operation-label") or not isinstance(field["required"], bool):
            fail("MAPPING_KIND_INVALID")
        # Validate paths without reading a source value.
        at({}, field["path"])
        if kind in ("number", "number-range"):
            if not isinstance(field.get("unit"), str) or not re.fullmatch(r"[A-Za-z0-9_/*().-]{1,64}", field["unit"]):
                fail("NUMERIC_UNIT_REVIEW_REQUIRED")
        elif "unit" in field or "basis" in field:
            fail("NONNUMERIC_UNIT_FORBIDDEN")
        if "basis" in field and (not isinstance(field["basis"], str) or not IDENTITY.fullmatch(field["basis"])):
            fail("NUMERIC_BASIS_INVALID")
    if not any(f["kind"] == "source-id" and f["required"] for f in fields):
        fail("EXPLICIT_SOURCE_ID_MAPPING_REQUIRED")


def normalize_record(record, pins, sha256, ordinal):
    """Reviewed mapping does not confer scientific/phase review or planner authority."""
    validate_mapping(pins["mapping"])
    if not isinstance(record, dict) or not re.fullmatch(r"[0-9a-f]{64}", sha256):
        fail("SOURCE_RECORD_OR_HASH_INVALID")
    projected, missing, source_ids = {}, [], []
    for field in pins["mapping"]["fields"]:
        value = at(record, field["path"])
        if value is None:
            if field["required"]:
                fail("REQUIRED_STRUCTURED_FIELD_MISSING")
            missing.append(field["name"])
            continue
        kind = field["kind"]
        if kind in ("source-id", "doi", "formula", "operation-label"):
            pattern = {"source-id": IDENTITY, "doi": DOI, "formula": FORMULA,
                       "operation-label": re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}\Z")}[kind]
            if not isinstance(value, str) or not pattern.fullmatch(value) or "@" in value:
                fail("FACTUAL_STRING_REJECTED")
            value.encode("utf-8", errors="strict")
            if kind == "source-id":
                source_ids.append(value)
        elif kind == "formula-list":
            if not isinstance(value, list) or not 1 <= len(value) <= 64 or any(not isinstance(s, str) or not FORMULA.fullmatch(s) for s in value):
                fail("FORMULA_LIST_REJECTED")
        elif kind in ("number", "number-range"):
            values = value if kind == "number-range" else [value]
            if (not isinstance(values, list) or len(values) != (2 if kind == "number-range" else 1)
                    or any(isinstance(n, bool) or not isinstance(n, (int, float)) or not math.isfinite(n) or abs(n) > 1e15 for n in values)
                    or kind == "number-range" and values[0] > values[1]):
                fail("STRUCTURED_NUMBER_REJECTED")
            value = {"value" if kind == "number" else "range": value, "unit": field["unit"], **({"basis": field["basis"]} if "basis" in field else {})}
        projected[field["name"]] = {"kind": kind, "data": value}
    identity = hashlib.sha256(json.dumps(source_ids, separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()
    return {"id": pins["source"]["id"] + ":" + identity, "sourceOrdinal": ordinal,
            "source": {"datasetDOI": pins["source"]["doi"], "version": pins["source"]["version"], "fileId": pins["source"]["fileId"], "sha256": sha256,
                       "license": pins["source"]["license"], "licenseURL": pins["source"]["licenseURL"], "originalIds": source_ids},
            "fields": projected, "missingFields": missing,
            "quality": {"extraction": "text_mined", "review": "unreviewed", "targetPhaseMatch": "unresolved", "planning": "quarantined"},
            "limitations": ["Structured source extraction only; source prose/contacts are excluded.", "Formula/stoichiometry/process/phase validation and independent source review remain required; no executable recipe or scientific feasibility claim."]}
