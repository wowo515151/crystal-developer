"""Data-only projection of explicitly reviewed source paths. No networking or scientific validation."""
import hashlib
import json
import math
from pathlib import Path
import re
from collections import Counter


class Rejected(ValueError):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def fail(code):
    raise Rejected(code)


FORBIDDEN = {"__proto__", "prototype", "constructor"}
FIELD = re.compile(r"[A-Za-z_][A-Za-z0-9_.:-]{0,63}\Z")
FORMULA = re.compile(r"[A-Za-z0-9().\[\]·+\-^δΔ]{1,256}\Z")
IDENTITY = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}\Z")
DOI = re.compile(r"10\.[0-9]{4,9}/[A-Za-z0-9._;()/:+\-]{1,200}\Z", re.IGNORECASE)
PRIVATE_FIELD = re.compile(r"(?:paragraph|sentence|abstract|contact|email|author|address|password|token|secret)", re.IGNORECASE)
ELEMENTS = set(json.loads((Path(__file__).resolve().parent.parent / "packages/contracts/schemas/v1/Element.schema.json").read_text(encoding="utf-8"))["enum"])
NUMERIC_LITERAL = re.compile(r"(?:0|[1-9][0-9]{0,39})(?:\.[0-9]{1,39})?(?:/[1-9][0-9]{0,39})?\Z")
UNIT_LABEL = re.compile(r"[A-Za-z0-9°μµ_/*().^ -]{1,32}\Z")


def factual_formula(value):
    if not isinstance(value, str) or not FORMULA.fullmatch(value):
        return False
    tokens = re.findall(r"[A-Z][a-z]?", value)
    if not tokens or any(token not in ELEMENTS for token in tokens):
        return False
    # x/y/z and delta labels remain ambiguous source facts for the native parser, not exact composition.
    remaining = re.sub(r"[A-Z][a-z]?", "", value)
    return re.fullmatch(r"[0-9().\[\]·+\-^δΔxyz]*", remaining) is not None


def at(record, path):
    if not isinstance(path, list) or not path or len(path) > 8:
        fail("MAPPING_PATH_INVALID")
    value = record
    for key in path:
        if not isinstance(key, str) or not FIELD.fullmatch(key) or key in FORBIDDEN or PRIVATE_FIELD.search(key):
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


def semantic_shape(record):
    """Observed v3 structured paths only; these observations do not authorize interpretation."""
    counts, sample = Counter(), {}
    doi = record.get("doi")
    if isinstance(doi, str) and DOI.fullmatch(doi):
        sample["doi"] = doi
    for side in ("left_side", "right_side"):
        projected = []
        raw = record.get("reaction", {}).get(side, [])
        if isinstance(raw, list):
            for term in raw[:16]:
                if not isinstance(term, dict):
                    continue
                amount, material = term.get("amount"), term.get("material")
                literal = isinstance(amount, str) and NUMERIC_LITERAL.fullmatch(amount) is not None
                counts["reaction/" + side + "/amount/" + ("literal" if literal else "symbolic-or-unsupported")] += 1
                projected.append({"material": material if factual_formula(material) else None, "amount": amount if literal else None})
        sample[side] = projected
    operations = []
    for operation in record.get("operations", [])[:32]:
        if not isinstance(operation, dict):
            continue
        kind = operation.get("type")
        kind = kind if isinstance(kind, str) and re.fullmatch(r"[A-Za-z_ -]{1,48}", kind) else "<unsupported-label>"
        counts["operation-type/" + kind] += 1
        conditions, projected = operation.get("conditions"), {}
        if isinstance(conditions, dict):
            for key in ("heating_temperature", "heating_time"):
                values = conditions.get(key, [])
                if not isinstance(values, list):
                    counts["condition/" + key + "/nonarray"] += 1
                    continue
                entries = []
                for value in values[:16]:
                    if not isinstance(value, dict):
                        counts["condition/" + key + "/nonobject"] += 1
                        continue
                    clean = {}
                    for field, item in value.items():
                        safe_field = field if isinstance(field, str) and FIELD.fullmatch(field) else "<non-field-key>"
                        counts["condition/" + key + "/field/" + safe_field + "/" + type(item).__name__] += 1
                        if field == "units" and isinstance(item, str) and UNIT_LABEL.fullmatch(item):
                            clean[field] = item
                            counts["condition/" + key + "/units/" + item] += 1
                        elif field in ("min_value", "max_value") and (item is None or not isinstance(item, bool) and isinstance(item, (int, float)) and math.isfinite(item) and abs(item) <= 1e15):
                            clean[field] = item
                        elif field == "values" and isinstance(item, list) and len(item) <= 32 and all(not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v) and abs(v) <= 1e15 for v in item):
                            clean[field] = item
                    entries.append(clean)
                projected[key] = entries
        operations.append({"i": operation.get("i") if isinstance(operation.get("i"), int) else None, "type": kind, "conditions": projected})
    sample["operations"] = operations
    material = record.get("target", {})
    if isinstance(material, dict):
        sample["targetFormula"] = material.get("material_formula") if factual_formula(material.get("material_formula")) else None
        sample["targetVariableAnnotationsPresent"] = bool(material.get("amounts_vars") or material.get("elements_vars") or material.get("oxygen_deficiency"))
        composition = []
        for part in material.get("composition", [])[:16]:
            if isinstance(part, dict):
                elements = part.get("elements", {})
                clean = {k: v for k, v in elements.items() if k in ELEMENTS and isinstance(v, str) and NUMERIC_LITERAL.fullmatch(v)} if isinstance(elements, dict) else {}
                composition.append({"formula": part.get("formula") if factual_formula(part.get("formula")) else None, "amount": part.get("amount") if isinstance(part.get("amount"), str) and NUMERIC_LITERAL.fullmatch(part["amount"]) else None, "elements": clean})
        sample["targetComposition"] = composition
    return dict(counts), sample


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
        if not isinstance(name, str) or not FIELD.fullmatch(name) or name in names or name in FORBIDDEN or PRIVATE_FIELD.search(name):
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
            if kind == "formula" and not factual_formula(value):
                fail("NONFORMULA_TEXT_REJECTED")
            if kind == "source-id" and ("://" in value or re.match(r"[A-Za-z]:/", value)):
                fail("PRIVATE_PATH_REJECTED")
            value.encode("utf-8", errors="strict")
            if kind == "source-id":
                source_ids.append(value)
        elif kind == "formula-list":
            if not isinstance(value, list) or not 1 <= len(value) <= 64 or any(not factual_formula(s) for s in value):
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
