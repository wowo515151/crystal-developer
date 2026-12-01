"""Synthetic first-party recipe boundary checks. No network or payload acquisition in this corpus."""
import copy
import importlib.util
import io
import json
from pathlib import Path
import urllib.error
from email.message import Message

ROOT = Path(__file__).resolve().parent.parent.parent
spec = importlib.util.spec_from_file_location("recipe_controller_fixture", ROOT / "recipe-pipeline/pipeline.py")
controller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(controller)
adapter = controller.adapter
pins = json.loads((ROOT / "recipe-pipeline/reviewed-pins.json").read_text(encoding="utf-8"))
shared_pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_text(encoding="utf-8"))
controller.shared.assert_hosted(shared_pins)
checks = []


def check(name, action):
    action()
    checks.append({"name": name, "state": "passed"})


def rejected(action, code=None):
    try:
        action()
    except ValueError as error:
        if not hasattr(error, "code"):
            raise
        if code is not None:
            assert error.code == code, (error.code, code)
        return
    raise AssertionError("Expected structured rejection")


def mapping():
    p = copy.deepcopy(pins)
    p["mapping"] = {"state": "reviewed-structured-fields-v1", "recordContainer": "top-level-array", "mappingReview": "fixture:synthetic-shape-review",
                    "fields": [{"name": "record", "path": ["record_id"], "kind": "source-id", "required": True},
                               {"name": "paper", "path": ["paper_doi"], "kind": "doi", "required": True},
                               {"name": "target", "path": ["target_formula"], "kind": "formula", "required": True},
                               {"name": "precursors", "path": ["precursor_formulas"], "kind": "formula-list", "required": True},
                               {"name": "temperature", "path": ["temperature"], "kind": "number", "unit": "K", "required": False},
                               {"name": "range", "path": ["temperature_range"], "kind": "number-range", "unit": "K", "required": False},
                               {"name": "operation", "path": ["operation"], "kind": "operation-label", "required": False}]}
    return p


def record():
    return {"record_id": "synthetic-record-1", "paper_doi": "10.1234/synthetic.1", "target_formula": "BaTiO3", "precursor_formulas": ["BaCO3", "TiO2"],
            "temperature": 1000, "temperature_range": [950, 1050], "operation": "heating", "paragraph": "Unpublished prose contact person@example.invalid never projected"}


def normalize(r=None, p=None):
    return adapter.normalize_record(record() if r is None else r, mapping() if p is None else p, "0" * 64, 0)


def projection():
    r = normalize()
    assert r["fields"]["temperature"]["data"] == {"value": 1000, "unit": "K"}
    assert r["fields"]["range"]["data"] == {"range": [950, 1050], "unit": "K"}
    assert r["quality"] == {"extraction": "text_mined", "review": "unreviewed", "targetPhaseMatch": "unresolved", "planning": "quarantined"}
    assert "person@" not in json.dumps(r) and "paragraph" not in r["fields"]
check("reviewed-synthetic-structured-facts-only-remain-quarantined", projection)
check("pending-source-field-mapping-cannot-normalize", lambda: rejected(lambda: normalize(p=pins), "REVIEWED_MAPPING_REQUIRED"))


def optional():
    r = record()
    del r["temperature"]
    projected = normalize(r)
    assert "temperature" in projected["missingFields"] and "temperature" not in projected["fields"]
check("missing-numeric-fact-never-defaults-to-zero", optional)


def missing_required():
    r = record()
    del r["record_id"]
    rejected(lambda: normalize(r), "REQUIRED_STRUCTURED_FIELD_MISSING")
check("source-record-id-is-required-not-an-invented-index", missing_required)


def duplicates():
    p = mapping()
    p["mapping"]["fields"].append(copy.deepcopy(p["mapping"]["fields"][0]))
    rejected(lambda: normalize(p=p), "MAPPING_NAME_INVALID")
check("duplicate-mapping-names-rejected", duplicates)


def private_fields():
    for key in ("paragraph", "contact_email", "author_name", "password"):
        p = mapping()
        p["mapping"]["fields"][0]["path"] = [key]
        rejected(lambda: normalize(p=p), "MAPPING_KEY_INVALID")
check("paragraph-and-contact-paths-cannot-be-mapped", private_fields)


def private_values():
    for key, value in (("record_id", "person@example.invalid"), ("record_id", "C:/Users/private"), ("target_formula", "Alice"), ("paper_doi", "https://private.example/paper")):
        r = record()
        r[key] = value
        rejected(lambda: normalize(r))
check("contacts-private-paths-and-nonformula-prose-rejected", private_values)


def numeric():
    for value in (True, float("nan"), float("inf"), 1e16, "1000", {"value": 1000}):
        r = record()
        r["temperature"] = value
        rejected(lambda: normalize(r), "STRUCTURED_NUMBER_REJECTED")
check("numbers-must-be-finite-structured-and-bounded", numeric)


def interval():
    for value in ([1050, 950], [1000], "950-1050"):
        r = record()
        r["temperature_range"] = value
        rejected(lambda: normalize(r), "STRUCTURED_NUMBER_REJECTED")
check("condition-intervals-preserved-without-invented-setpoint", interval)


def unit_review():
    p = mapping()
    del p["mapping"]["fields"][4]["unit"]
    rejected(lambda: normalize(p=p), "NUMERIC_UNIT_REVIEW_REQUIRED")
check("numeric-unit-has-no-implicit-default", unit_review)


def variable():
    r = record()
    r["target_formula"] = "Ba1-xSrxTiO3"
    result = normalize(r)
    assert result["fields"]["target"]["data"] == r["target_formula"] and result["quality"]["planning"] == "quarantined"
check("variable-formula-retained-only-as-unverified-source-label", variable)


def shape():
    types, lengths = adapter.field_types(record(), pins["bounds"])
    text = json.dumps([types, lengths])
    assert "person@" not in text and "BaTiO3" not in text and "1000" not in text
    assert types["$/target_formula:string"] == 1 and lengths["$/precursor_formulas"] == [2, 2]
check("shape-summary-emits-no-source-values-or-prose", shape)


def parse(text, bounds=None):
    return list(controller.iter_recipe_records(io.BytesIO(text.encode()), bounds or pins["bounds"]))
check("strict-streaming-data-parser-accepts-object-array", lambda: parse('[{"a":1},{"a":2}]'))
for name, text in [("duplicate-key", '[{"a":1,"a":2}]'), ("trailing-comma", '[{"a":1},]'), ("trailing-payload", '[{}]{}'), ("nonfinite", '[{"a":NaN}]')]:
    check("strict-parser-" + name, lambda text=text: rejected(lambda: parse(text)))


def nested_nonfinite():
    for text in ('[{"ignored":{"nested":[NaN]}}]', '[{"ignored":[{"nested":Infinity}]}]', '[{"unused":-Infinity}]'):
        rejected(lambda text=text: parse(text), "RECIPE_SOURCE_NONFINITE_FORBIDDEN")
    values = parse('[{"label":"NaN","other":"Infinity","number":0}]')
    assert values[0] == {"label": "NaN", "other": "Infinity", "number": 0}
check("recipe-profile-rejects-nested-markers-without-reinterpreting-string-labels", nested_nonfinite)


def root_and_count():
    rejected(lambda: parse('{"not":"array"}'), "TOP_LEVEL_ARRAY_REQUIRED")
    bounds = dict(pins["bounds"], records=1)
    rejected(lambda: parse('[{},{}]', bounds), "RECORD_COUNT")
check("unreviewed-root-and-record-count-are-bounded", root_and_count)


def redirect():
    result = controller.public_destination("https://44c1cec316ec56bca76dfd65d2882b20.r2.cloudflarestorage.com/figshare-com-storage/17412674/solidstate_dataset_20190627_upd.json?signature=private")
    assert "?" not in json.dumps(result) and "private" not in json.dumps(result)
    for url in ("http://example.org/file", "https://user:password@example.org/file", "https://example.org:444/file", "https://example.org/a/%2e%2e/file"):
        rejected(lambda url=url: controller.public_destination(url), "REDIRECT_SHAPE_REJECTED")
check("redirect-receipt-excludes-query-and-rejects-unsafe-shapes", redirect)


def metadata_head():
    source = pins["source"]
    body = json.dumps({"doi": source["doi"], "version": 3, "license": {"name": source["license"], "url": source["licenseURL"]}, "authors": [{"email": "never-project@example.invalid"}],
                       "files": [{"id": source["fileId"], "name": source["filename"], "size": source["bytes"], "computed_md5": source["md5"], "download_url": controller.DATA}]}).encode()
    calls = []
    class Response:
        status = 200
        headers = Message()
        headers["Content-Type"] = "application/json"
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def geturl(self):
            return controller.META
        def read(self, bound):
            assert bound <= pins["bounds"]["metadataBytes"] + 1
            return body[:bound]
    class Fake:
        def open(self, request, timeout):
            calls.append((request.full_url, request.get_method()))
            if request.full_url == controller.META:
                return Response()
            headers = Message()
            headers["Location"] = "https://44c1cec316ec56bca76dfd65d2882b20.r2.cloudflarestorage.com/figshare-com-storage/17412674/solidstate_dataset_20190627_upd.json?signature=private"
            raise urllib.error.HTTPError(controller.DATA, 302, "not reported", headers, io.BytesIO())
    original = controller.opener
    try:
        controller.opener = lambda _: Fake()
        result = controller.metadata(pins)
        head = controller.head_observation()
        assert "never-project" not in json.dumps(result) and "signature" not in json.dumps(head)
        assert head["followed"] is False and head["dataBodyRequested"] is False
        assert calls == [(controller.META, "GET"), (controller.DATA, "HEAD")]
    finally:
        controller.opener = original
check("metadata-probe-fixed-GET-plus-nonfollowing-HEAD-only", metadata_head)


def no_acquisition():
    p = copy.deepcopy(pins)
    p["source"]["acquisitionReviewed"] = False
    rejected(lambda: controller.acquire(p, ROOT / "must-not-exist.json"), "RECIPE_ACQUISITION_REVIEW_REQUIRED")
    rejected(lambda: controller.normalize_file(ROOT / "must-not-exist.json", pins, "0" * 64), "RECIPE_REVIEWED_SHA256_REQUIRED")
check("payload-and-normalize-stages-require-separate-reviewed-pins", no_acquisition)

semantic = controller.local_module("recipe_semantic_synthetic", ROOT / "recipe-pipeline/solid_state_v3.py")
def material_v3(formula, elements):
    return {"material_formula": formula, "material_string": "Prose never projected", "composition": [{"formula": formula, "amount": "1.0", "elements": elements}], "amounts_vars": {}, "elements_vars": {}, "oxygen_deficiency": False, "additives": [], "mp_id": "mp-123"}
def semantic_record():
    return {"doi": "10.1234/synthetic.1", "paragraph_string": "Never project person@example.invalid or synthesis prose", "reaction_string": "Never parse source equation prose",
            "target": material_v3("BaTiO3", {"Ba": "1.0", "Ti": "1.0", "O": "3.0"}),
            "precursors": [material_v3("BaCO3", {"Ba": "1.0", "C": "1.0", "O": "3.0"}), material_v3("TiO2", {"Ti": "1.0", "O": "2.0"})],
            "reaction": {"left_side": [{"material": "BaCO3", "amount": "1.0"}, {"material": "TiO2", "amount": "1.0"}], "right_side": [{"material": "BaTiO3", "amount": "1.0"}, {"material": "CO2", "amount": "1.0"}], "element_substitution": {}},
            "operations": [{"i": 1, "type": "Mixing", "string": "Prose omitted", "conditions": None}, {"i": 2, "type": "HeatingOperation", "string": "Prose omitted", "conditions": {"heating_temperature": [{"min_value": 500, "max_value": 600, "values": [], "units": "C"}], "heating_time": [{"min_value": None, "max_value": None, "values": [2], "units": "h"}], "atmosphere": ["air"], "mixing_device": [], "mixing_media": []}}]}
def semantic_pins():
    p = copy.deepcopy(pins)
    p["mapping"] = {"state": "reviewed-solid-state-v3-structured", "recordContainer": "top-level-array", "mappingReview": "fixture:synthetic-v3-semantic", "operationTypes": semantic.OPERATIONS,
                    "conditionUnits": {"temperature": {"C": {"scale": "1", "offset": "273.15", "unit": "K"}}, "time": {"h": {"scale": "3600", "offset": "0", "unit": "s"}}}}
    return p
def semantic_normalize(record=None):
    return semantic.normalize(semantic_record() if record is None else record, semantic_pins(), "0" * 64, 0, "2026-12-01T00:00:00Z")
def equation_and_conditions():
    r = semantic_normalize()
    assert r["reaction"]["reactants"][0]["amount"]["value"] == "1"
    assert r["operations"][1]["temperatures"][0]["canonical"] == {"unit": "K", "values": [], "lower": "15463/20", "upper": "17463/20"}
    assert r["operations"][1]["times"][0]["canonical"]["values"] == ["7200"]
    assert r["target"]["providerPhaseLookup"]["match"] == "unresolved"
    assert "Prose" not in json.dumps(r) and "person@" not in json.dumps(r)
check("observed-v3-shaped-synthetic-equation-and-conditions-normalized", equation_and_conditions)
def symbolic():
    r = semantic_record()
    r["reaction"]["left_side"][0]["amount"] = "1-x"
    result = semantic_normalize(r)
    assert result["reaction"]["reactants"][0]["amount"]["status"] == "symbolic-or-invalid"
    assert "1-x" not in json.dumps(result["reaction"]["reactants"][0]["amount"])
check("symbolic-coefficients-never-evaluated-or-rounded", symbolic)
def variables_and_lookup():
    r = semantic_record()
    r["target"]["amounts_vars"] = {"x": {"min_value": 0, "max_value": 1, "values": [0, 0.5, 1]}}
    r["target"]["elements_vars"] = {"A": ["Ba", "Sr"]}
    r["target"]["oxygen_deficiency"] = True
    r["reaction"]["element_substitution"] = {"A": "Ba"}
    result = semantic_normalize(r)
    assert result["target"]["oxygenDeficiency"] is True and result["target"]["amountVariables"][0]["status"] == "unresolved-variable"
    assert result["reaction"]["elementSubstitution"][0]["applied"] is False
check("variables-oxygen-deficiency-and-MP-lookup-retain-unresolved-status", variables_and_lookup)
def unknown_units():
    r = semantic_record()
    r["operations"][1]["conditions"]["heating_temperature"][0]["units"] = "unreviewed"
    result = semantic_normalize(r)
    assert result["operations"][1]["temperatures"][0]["status"] == "unit-unreviewed"
check("unreviewed-condition-unit-does-not-convert", unknown_units)
def semantic_guards():
    r = semantic_record()
    r["operations"][1]["conditions"]["heating_temperature"][0]["min_value"] = -300
    rejected(lambda: semantic_normalize(r), "V3_CONDITION_OUTSIDE_DOMAIN")
    p = semantic_pins()
    p["mapping"]["state"] = "pending"
    rejected(lambda: semantic.normalize(semantic_record(), p, "0" * 64, 0, "2026-12-01T00:00:00Z"), "V3_SEMANTIC_MAPPING_REVIEW_REQUIRED")
check("semantic-conversion-domain-and-mapping-review-guards", semantic_guards)
print(json.dumps({"fixtureOnly": True, "networkUsed": False, "checks": checks, "python": shared_pins["python"], "semanticFixture": semantic_normalize()}, allow_nan=False))
