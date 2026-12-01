"""Pinned v3 structured chemistry/process projection. No text parsing, eval or phase inference."""
import hashlib
import importlib.util
import json
import math
from fractions import Fraction
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("recipe_v3_projection_helpers", HERE / "adapter.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)
def fail(code):
    helpers.fail(code)
LITERAL = re.compile(r"(?:0|[1-9][0-9]{0,39})(?:\.[0-9]{1,39})?(?:/[1-9][0-9]{0,39})?\Z")
SHORT = re.compile(r"[A-Za-z0-9°μµ_+.,() -]{1,64}\Z")
OPERATIONS = {"DryingOperation": "preparation", "HeatingOperation": "thermal-treatment", "LiquidGrinding": "mixing", "Mixing": "mixing", "QuenchingOperation": "thermal-treatment", "ShapingOperation": "preparation", "SolutionMixing": "mixing"}


def validate_mapping(mapping):
    if (mapping.get("state") != "reviewed-solid-state-v3-structured" or mapping.get("recordContainer") != "top-level-array"
            or not isinstance(mapping.get("mappingReview"), str) or not mapping["mappingReview"]
            or mapping.get("operationTypes") != OPERATIONS
            or mapping.get("conditionUnits") != {"temperature": {"C": {"scale": "1", "offset": "273.15", "unit": "K"}}, "time": {"h": {"scale": "3600", "offset": "0", "unit": "s"}}}):
        fail("V3_SEMANTIC_MAPPING_REVIEW_REQUIRED")


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode()).hexdigest()


def amount(value):
    if isinstance(value, str) and LITERAL.fullmatch(value):
        try:
            fraction = Fraction(value)
            if fraction > 0 and len(str(fraction.numerator)) <= 40 and len(str(fraction.denominator)) <= 40:
                return {"status": "exact-nominal", "value": str(fraction), "sourceLiteral": value}
        except (ValueError, ZeroDivisionError):
            pass
    return {"status": "symbolic-or-invalid", "sourceHash": digest(value)}


def formula(value):
    # Formula labels are facts, not parsed/validated composition or phase identity.
    return value if helpers.factual_formula(value) else None


def labels(value, max_count=16):
    if not isinstance(value, list) or len(value) > max_count:
        return {"status": "unsupported", "values": [], "sourceHash": digest(value)}
    accepted = [v for v in value if isinstance(v, str) and SHORT.fullmatch(v) and "@" not in v]
    return {"status": "source-labels" if len(accepted) == len(value) else "partial", "values": accepted, "omitted": len(value) - len(accepted)}


def material(value):
    if not isinstance(value, dict):
        fail("V3_MATERIAL_OBJECT_REQUIRED")
    parts = value.get("composition")
    if not isinstance(parts, list) or not 1 <= len(parts) <= 16:
        fail("V3_COMPOSITION_PART_BOUND")
    composition = []
    for part in parts:
        if not isinstance(part, dict) or not isinstance(part.get("elements"), dict) or len(part["elements"]) > 118:
            fail("V3_COMPOSITION_FIELDS_INVALID")
        elements, unsupported = [], 0
        for key, val in part["elements"].items():
            if key not in helpers.ELEMENTS:
                unsupported += 1
            else:
                elements.append({"element": key, "amount": amount(val if isinstance(val, str) else str(val) if not isinstance(val, bool) and isinstance(val, (int, float)) and math.isfinite(val) else None)})
        composition.append({"formula": formula(part.get("formula")), "formulaHash": digest(part.get("formula")), "amount": amount(part.get("amount")), "elements": sorted(elements, key=lambda v: v["element"]), "unknownElementKeys": unsupported})
    amount_vars, element_vars = value.get("amounts_vars"), value.get("elements_vars")
    if not isinstance(amount_vars, dict) or not isinstance(element_vars, dict) or len(amount_vars) > 32 or len(element_vars) > 32 or not isinstance(value.get("oxygen_deficiency"), bool):
        fail("V3_VARIABLE_METADATA_INVALID")
    variables = []
    for key, val in amount_vars.items():
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-zδΔ]{1,8}", key) or not isinstance(val, dict):
            variables.append({"name": None, "status": "unsupported", "sourceHash": digest([key, val])})
            continue
        numeric = {k: v for k, v in val.items() if k in ("min_value", "max_value") and (v is None or not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v) and abs(v) <= 1e15)}
        raw_values = val.get("values")
        if isinstance(raw_values, list) and len(raw_values) <= 64 and all(not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v) and abs(v) <= 1e15 for v in raw_values):
            numeric["values"] = raw_values
        variables.append({"name": key, "status": "unresolved-variable", "observed": numeric})
    element_variables = []
    for key, val in element_vars.items():
        if isinstance(key, str) and re.fullmatch(r"[A-Za-z]{1,8}", key) and isinstance(val, list) and len(val) <= 118:
            element_variables.append({"name": key, "elements": [v for v in val if isinstance(v, str) and v in helpers.ELEMENTS], "unresolved": True})
        else:
            element_variables.append({"name": None, "elements": [], "unresolved": True})
    lookup = value.get("mp_id")
    lookup = lookup if isinstance(lookup, str) and re.fullmatch(r"mp-[0-9]{1,12}", lookup) else None
    return {"formula": formula(value.get("material_formula")), "formulaHash": digest(value.get("material_formula")), "composition": composition,
            "amountVariables": variables, "elementVariables": element_variables, "oxygenDeficiency": value["oxygen_deficiency"], "additives": labels(value.get("additives", [])),
            "providerPhaseLookup": {"provider": "MaterialsProject-lowest-energy-polymorph", "id": lookup, "match": "unresolved"}}


def condition_series(value, kind, mapping):
    if not isinstance(value, list) or len(value) > 16:
        fail("V3_CONDITION_SERIES_BOUND")
    result = []
    for item in value:
        if not isinstance(item, dict):
            result.append({"status": "unsupported", "sourceHash": digest(item)})
            continue
        units = item.get("units")
        unit = units if isinstance(units, str) and helpers.UNIT_LABEL.fullmatch(units) else None
        values, lower, upper = item.get("values"), item.get("min_value"), item.get("max_value")
        if not isinstance(values, list) or len(values) > 64 or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or abs(v) > 1e15 for v in values):
            result.append({"status": "unsupported", "sourceUnit": unit, "sourceHash": digest(item)})
            continue
        def numeric(v):
            return v is None or not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(v) and abs(v) <= 1e15
        if not numeric(lower) or not numeric(upper):
            result.append({"status": "unsupported", "sourceUnit": unit, "sourceHash": digest(item)})
            continue
        source = {"unit": unit, "values": values, "lower": lower, "upper": upper}
        conversion = mapping.get("conditionUnits", {}).get(kind, {}).get(unit)
        if conversion is None:
            result.append({"status": "unit-unreviewed", "source": source})
            continue
        if set(conversion) != {"scale", "offset", "unit"} or conversion["unit"] != ("K" if kind == "temperature" else "s"):
            fail("V3_UNIT_MAPPING_INVALID")
        scale, offset = Fraction(conversion["scale"]), Fraction(conversion["offset"])
        if scale <= 0:
            fail("V3_UNIT_MAPPING_INVALID")
        def convert(v):
            if v is None:
                return None
            q = Fraction(str(v)) * scale + offset
            if abs(q) > 10 ** 15 or q < 0:
                fail("V3_CONDITION_OUTSIDE_DOMAIN")
            return str(q)
        lo, hi, numbers = convert(lower), convert(upper), [convert(v) for v in values]
        if lo is not None and hi is not None and Fraction(lo) > Fraction(hi):
            fail("V3_CONDITION_RANGE_INVALID")
        result.append({"status": "source-values" if numbers else "source-range" if lo is not None and hi is not None else "missing-or-partial", "source": source,
                       "canonical": {"unit": conversion["unit"], "values": numbers, "lower": lo, "upper": hi}})
    return result


def normalize(record, pins, sha256, ordinal, retrieved_at):
    mapping = pins["mapping"]
    validate_mapping(mapping)
    doi = record.get("doi")
    if not isinstance(doi, str) or not helpers.DOI.fullmatch(doi):
        fail("V3_SCHOLARLY_DOI_INVALID")
    reaction = record.get("reaction")
    if not isinstance(reaction, dict):
        fail("V3_REACTION_OBJECT_REQUIRED")
    sides = {}
    for source_key, output_key in (("left_side", "reactants"), ("right_side", "products")):
        raw = reaction.get(source_key)
        if not isinstance(raw, list) or not 1 <= len(raw) <= 32:
            fail("V3_REACTION_TERM_BOUND")
        side = []
        for term in raw:
            if not isinstance(term, dict):
                fail("V3_REACTION_TERM_INVALID")
            side.append({"formula": formula(term.get("material")), "formulaHash": digest(term.get("material")), "amount": amount(term.get("amount"))})
        sides[output_key] = side
    substitutions = reaction.get("element_substitution")
    if not isinstance(substitutions, dict) or len(substitutions) > 32:
        fail("V3_SUBSTITUTION_BOUND")
    substituted = [{"variable": k if isinstance(k, str) and re.fullmatch(r"[A-Za-z]{1,8}", k) else None, "element": v if isinstance(v, str) and v in helpers.ELEMENTS else None, "applied": False} for k, v in substitutions.items()]
    raw_precursors, raw_operations = record.get("precursors"), record.get("operations")
    if not isinstance(raw_precursors, list) or not 1 <= len(raw_precursors) <= 32 or not isinstance(raw_operations, list) or len(raw_operations) > 32:
        fail("V3_PRECURSOR_OPERATION_BOUND")
    operations = []
    for order, operation in enumerate(raw_operations):
        if not isinstance(operation, dict):
            fail("V3_OPERATION_OBJECT_REQUIRED")
        source_type = operation.get("type")
        source_type = source_type if isinstance(source_type, str) and re.fullmatch(r"[A-Za-z_ -]{1,48}", source_type) else None
        kind = mapping.get("operationTypes", {}).get(source_type)
        conditions = operation.get("conditions")
        if conditions is not None and not isinstance(conditions, dict):
            fail("V3_OPERATION_CONDITIONS_INVALID")
        conditions = conditions or {}
        index = operation.get("i")
        operations.append({"ordinal": order, "sourceIndex": index if not isinstance(index, bool) and isinstance(index, int) and 0 <= index <= 1000000 else None,
                           "sourceType": source_type, "nativeOperation": kind,
                           "temperatures": condition_series(conditions.get("heating_temperature", []), "temperature", mapping),
                           "times": condition_series(conditions.get("heating_time", []), "time", mapping),
                           "atmosphere": labels(conditions.get("atmosphere", [])), "mixingDevice": labels(conditions.get("mixing_device", [])), "mixingMedia": labels(conditions.get("mixing_media", [])),
                           "review": "unreviewed", "materialTransitions": "unresolved", "chronology": "unverified-source-list"})
    return {"schema": 1, "id": pins["source"]["id"] + ":r" + str(ordinal), "sourceOrdinal": ordinal,
            "source": {"datasetDOI": pins["source"]["doi"], "version": 3, "fileId": 17412674, "sha256": sha256, "paperDOI": doi,
                       "license": pins["source"]["license"], "licenseURL": pins["source"]["licenseURL"], "recordIdentity": "array-index-within-exact-file-hash", "retrievedAt": retrieved_at},
            "target": material(record.get("target")), "precursors": [material(v) for v in raw_precursors], "reaction": {**sides, "elementSubstitution": substituted}, "operations": operations,
            "quality": {"extraction": "text_mined", "review": "unreviewed", "targetPhaseMatch": "unresolved", "planning": "quarantined"},
            "limitations": ["Exact source-array identity, not an invented publisher record ID", "Source MP ID is a lowest-energy-polymorph lookup, not experimental phase evidence", "No additive/variable substitution, charge/state, yield/recovery, equipment capability or intermediate-state inference"]}
