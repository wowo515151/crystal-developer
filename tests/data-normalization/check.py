"""First-party stdlib tests: no dependency imports, network or acquired dataset required."""
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import zipfile

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("normalization", ROOT / "data-pipeline/normalization.py")
n = importlib.util.module_from_spec(spec)
spec.loader.exec_module(n)

GEOMETRY = [
    {"name": "orthogonal", "rows": [[2, 0, 0], [0, 3, 0], [0, 0, 4]],
     "fractional": [0.5, 0.25, 0.75], "cartesian": [1, 0.75, 3], "volume": 24},
    {"name": "skew-row-convention", "rows": [[2, 0, 0], [1, 3, 0], [0, 1, 4]],
     "fractional": [0.5, 0.25, 0.75], "cartesian": [1.25, 1.5, 3], "volume": 24},
    {"name": "rotated-right-handed", "rows": [[0, 2, 0], [-3, 0, 0], [0, 0, 4]],
     "fractional": [0.5, 0.25, 0.75], "cartesian": [-0.75, 1, 3], "volume": 24},
]


def policy():
    pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_text(encoding="utf-8"))
    pins["mapping"] = {"state": "reviewed-hosted-fields", "latticeUnit": "angstrom",
        "fullyExpandedOrderedSites": True, "allowedAtomFields": ["lattice_mat", "coords", "cartesian", "elements", "props"],
        "propertyMappings": [{"field": field, "method": method, "propertyId": "band_gap", "unit": "eV", "basis": "electron excitation"}
            for field, method in [("optb88vdw_bandgap", "jarvis:optb88vdw"), ("mbj_bandgap", "jarvis:tbmbj")]]}
    # These are synthetic parser fixtures, not observations from the publisher snapshot.
    pins["source"].update({"id": "synthetic:jarvis-shaped-fixture", "origin": "synthetic_fixture",
                           "metadataURL": "https://example.invalid/synthetic-fixture", "doi": None, "license": "MIT"})
    return pins


def fixture():
    return {"jid": "JVASP-1", "func": "OptB88vdW", "atoms": {"lattice_mat": copy.deepcopy(GEOMETRY[1]["rows"]),
            "coords": [[0.5, 0.25, 0.75], [0, 0, 0]], "cartesian": False, "elements": ["Si", "O"], "props": []},
            "optb88vdw_bandgap": 1.25, "mbj_bandgap": 2.5,
            "email": "excluded@example.invalid", "paragraph": "Excluded raw text", "local_path": "C:/private/not-retained"}


def normalized(record=None, pins=None):
    record = fixture() if record is None else record
    digest = hashlib.sha256(json.dumps(record, sort_keys=True).encode()).hexdigest()
    return n.normalize_record(record, policy() if pins is None else pins, {"Si", "O"}, digest, "2026-12-01T00:00:00+00:00")


def run_checks():
    checks = []

    def check(name, fn):
        fn()
        checks.append({"name": name, "state": "passed"})

    def equal(a, b):
        assert a == b, (a, b)

    def rejects(fn, code):
        try:
            fn()
        except n.Rejected as error:
            equal(error.code, code)
        else:
            raise AssertionError("Expected " + code)

    for case in GEOMETRY:
        def geometry(case=case):
            equal(n.determinant(case["rows"]), case["volume"])
            equal(n.fractional_to_cartesian(case["rows"], case["fractional"]), case["cartesian"])
            equal(n.cartesian_to_fractional(case["rows"], case["cartesian"]), case["fractional"])
        check(case["name"] + ":hand-expanded-geometry", geometry)

    def convention():
        record = fixture()
        record["atoms"]["coords"][0] = GEOMETRY[1]["cartesian"][:]
        record["atoms"]["cartesian"] = True
        equal(normalized(record)["structure"]["sites"][0]["fractional"], GEOMETRY[1]["fractional"])
    check("cartesian-flag-converts-row-basis", convention)

    def private_data():
        output = normalized()
        text = json.dumps(output)
        for excluded in ("excluded@example.invalid", "Excluded raw text", "C:/private", "local_path", "paragraph", "email"):
            assert excluded not in text
        equal(len(output["properties"]), 2)
        equal(output["structure"]["provenance"]["origin"], "synthetic_fixture")
        equal(output["structure"]["provenance"]["phaseMatch"], "unresolved")
        equal(output["properties"][0]["unit"], "eV")
        assert "temperature" not in output["properties"][0]["conditions"]
    check("allowlisted-output-only-and-method-provenance", private_data)

    def stable_identity():
        first, second = normalized(), normalized()
        equal(first, second)
        record = fixture()
        record["jid"] = "JVASP-2"
        assert normalized(record)["structure"]["phaseId"] != first["structure"]["phaseId"]
        record = fixture()
        record["atoms"]["coords"][0][0] = 0.75
        assert normalized(record)["structure"]["id"] != first["structure"]["id"]
    check("stable-snapshot-owned-identities-never-formula-join", stable_identity)

    def missing_properties():
        record = fixture()
        record["optb88vdw_bandgap"] = "na"
        record["mbj_bandgap"] = None
        value = normalized(record)
        equal(value["properties"], [])
        equal(sum(value["propertyRejections"].values()), 2)
    check("missing-sentinel-not-zero-or-inferred-gap", missing_properties)
    for value in (-1, True, "1.25", float("inf")):
        def bad_property(value=value):
            record = fixture()
            record["optb88vdw_bandgap"] = value
            result = normalized(record)
            equal(len(result["properties"]), 1)
            equal(sum(result["propertyRejections"].values()), 1)
        check("invalid-property:" + str(value), bad_property)

    def mutate(path, value):
        record = fixture()
        target = record
        for key in path[:-1]:
            target = target[key]
        target[path[-1]] = value
        return record
    bad_records = [
        (["jid"], "not-a-source-id", "SOURCE_RECORD_ID"),
        (["func"], "PBE", "STRUCTURE_FUNCTIONAL_UNREVIEWED"),
        (["func"], None, "STRUCTURE_FUNCTIONAL_UNREVIEWED"),
        (["func"], "optb88vdw", "STRUCTURE_FUNCTIONAL_UNREVIEWED"),
        (["atoms", "cartesian"], "false", "COORDINATE_CONVENTION"),
        (["atoms", "elements"], ["Si/O", "O"], "ELEMENT_IDENTITY_OR_DISORDER"),
        (["atoms", "elements"], ["Si"], "SITE_COUNT"),
        (["atoms", "props"], ["partial"], "UNREVIEWED_SITE_METADATA"),
        (["atoms", "occupancy"], [0.5, 1], "UNKNOWN_ATOM_FIELDS"),
        (["atoms", "coords"], [[0, float("nan"), 0], [0, 0, 0]], "FINITE_NUMBER_REQUIRED"),
        (["atoms", "coords"], [[True, 0, 0], [0, 0, 0]], "FINITE_NUMBER_REQUIRED"),
        (["atoms", "coords"], [[1e7, 0, 0], [0, 0, 0]], "FRACTIONAL_BOUND"),
        (["atoms", "lattice_mat"], [[1, 0, 0], [1, 0, 0], [0, 0, 1]], "SINGULAR_OR_LEFT_HANDED_LATTICE"),
        (["atoms", "lattice_mat"], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], "SINGULAR_OR_LEFT_HANDED_LATTICE"),
    ]
    for path, value, code in bad_records:
        check("quarantine:" + code, lambda path=path, value=value, code=code: rejects(lambda: normalized(mutate(path, value)), code))
    def pending_mapping():
        pins = policy()
        pins["mapping"]["state"] = "pending-hosted-field-review"
        rejects(lambda: normalized(pins=pins), "MAPPING_REVIEW_REQUIRED")
    check("pending-real-mapping-denied", pending_mapping)
    def empty_site_props():
        record = fixture()
        record["atoms"]["props"] = ["", ""]
        equal(len(normalized(record)["structure"]["sites"]), 2)
        for props in ([""], ["", "partial"], [None, None]):
            record["atoms"]["props"] = props
            rejects(lambda: normalized(record), "UNREVIEWED_SITE_METADATA")
    check("source-empty-per-site-props-not-occupancy", empty_site_props)

    def read(raw, bounds=None):
        return list(n.iter_records(io.BytesIO(raw), policy()["bounds"] if bounds is None else bounds))
    check("incremental-array-and-empty-array", lambda: (equal(read(b" [] \n"), []), equal(read(b'[{"x":1},{"x":2}]'), [{"x": 1}, {"x": 2}])))
    for raw, code in [(b'[{"a":1,"a":2}]', "DUPLICATE_JSON_KEY"), (b'[{"a":1e999}]', "NONFINITE_JSON"),
                      (b'[{"a":1},]', "INVALID_JSON"), (b'{}', "TOP_LEVEL_ARRAY_REQUIRED"),
                      (b'[] {}', "TRAILING_JSON_DATA"), (b'[1]', "RECORD_OBJECT_REQUIRED")]:
        check("json-denial:" + code, lambda raw=raw, code=code: rejects(lambda: read(raw), code))
    def record_bound():
        bounds = policy()["bounds"]
        bounds["recordBytes"] = 32
        rejects(lambda: read(b'[{"a":"' + b'x' * 100 + b'"}]', bounds), "RECORD_BYTES")
    check("per-record-buffer-bound", record_bound)
    def record_count_bound():
        bounds = policy()["bounds"]
        bounds["records"] = 1
        rejects(lambda: read(b'[{"a":1},{"a":2}]', bounds), "RECORD_COUNT")
    check("stream-record-count-bound", record_count_bound)
    check("nested-data-depth-bound", lambda: rejects(lambda: read(b'[{"x":' + b'[' * 40 + b'0' + b']' * 40 + b'}]'), "JSON_DEPTH"))
    def unicode_stream():
        value = {"label": "\u03b1" * 40000}
        equal(read(json.dumps([value], ensure_ascii=False).encode("utf-8")), [value])
        try:
            read(b'[{"x":"\xff"}]')
        except UnicodeDecodeError:
            pass
        else:
            raise AssertionError("Invalid UTF8 accepted")
    check("unicode-across-chunks-and-invalid-UTF8", unicode_stream)
    def source_sentinels():
        data = read(b'[{"unused":[NaN,Infinity,-Infinity]}]')[0]
        summary = n.shape_summary(data)
        equal(summary["sourceNonfinitePaths"], {"unused[]:NaN": 1, "unused[]:Infinity": 1, "unused[]:-Infinity": 1})
        try:
            json.dumps(data, allow_nan=False)
        except TypeError:
            pass
        else:
            raise AssertionError("Native source sentinel escaped as JSON")
        record = fixture()
        record["unused"] = data["unused"]
        record["optb88vdw_bandgap"] = n.SourceNonfinite.NAN
        output = n.normalize_record(record, policy(), {"Si", "O"}, "0" * 64, "2026-12-01T00:00:00+00:00")
        equal(len(output["properties"]), 1)
        equal(output["propertyRejections"], {"optb88vdw_bandgap:nonfinite": 1})
        json.dumps(output, allow_nan=False)
        record["atoms"]["coords"][0][0] = n.SourceNonfinite.POSITIVE_INFINITY
        rejects(lambda: n.normalize_record(record, policy(), {"Si", "O"}, "0" * 64, "2026-12-01T00:00:00+00:00"), "FINITE_NUMBER_REQUIRED")
    check("native-source-nonfinite-tokens-counted-never-wire-values", source_sentinels)

    def archive(names, mode=None, expected=None):
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as output:
            for name in names:
                entry = zipfile.ZipInfo(name)
                if mode is not None:
                    entry.external_attr = mode << 16
                output.writestr(entry, b'[{"a":1}]')
        data.seek(0)
        with zipfile.ZipFile(data) as opened:
            return n.inspect_archive(opened, policy()["bounds"], expected).filename
    check("only-one-numeric-json-entry", lambda: equal(archive(["numeric.json"]), "numeric.json"))
    for names, code in [(["../numeric.json"], "ARCHIVE_PATH_OR_TYPE"), (["program.py"], "ARCHIVE_PATH_OR_TYPE"),
                        (["numeric.json", "other.json"], "ARCHIVE_ENTRY_COUNT"), (["nested/numeric.json"], "ARCHIVE_PATH_OR_TYPE")]:
        check("archive-denial:" + str(names), lambda names=names, code=code: rejects(lambda: archive(names), code))
    check("archive-symlink-denied", lambda: rejects(lambda: archive(["numeric.json"], stat.S_IFLNK | 0o777), "ARCHIVE_SPECIAL_FILE"))
    check("different-archive-identity-denied", lambda: rejects(lambda: archive(["numeric.json"], expected="other.json"), "ARCHIVE_IDENTITY"))
    def bomb():
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_DEFLATED) as output:
            output.writestr("numeric.json", b'[{"a":"' + b'x' * 200000 + b'"}]')
        data.seek(0)
        with zipfile.ZipFile(data) as opened:
            rejects(lambda: n.inspect_archive(opened, policy()["bounds"]), "ARCHIVE_EXPANSION_RATIO")
    check("archive-expansion-bomb-denied", bomb)

    spec = importlib.util.spec_from_file_location("cd_pipeline_fixture", ROOT / "data-pipeline/pipeline.py")
    controller = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(controller)
    def publisher_guard():
        pins = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_text())
        for key, value in [("url", "https://example.invalid/data"), ("fileId", 123), ("doi", "10.invalid/other"), ("bytes", 1)]:
            source = copy.deepcopy(pins["source"])
            source["acquisitionApproved"] = True
            source[key] = value
            try:
                controller.source_identity(source)
            except ValueError:
                pass
            else:
                raise AssertionError("Different publisher identity accepted")
        source = copy.deepcopy(pins["source"])
        source["acquisitionApproved"] = False
        try:
            controller.source_identity(source)
        except ValueError:
            pass
        else:
            raise AssertionError("Unreviewed acquisition enabled")
    check("unreviewed-acquisition-and-wrong-publisher-identity-denied", publisher_guard)
    def redirects():
        valid = "https://" + controller.REDIRECT_HOST + controller.REDIRECT_PATH
        assert controller.allowed_redirect(valid + "?token=not-logged")
        for url in [valid.replace("https:", "http:"), valid.replace(controller.REDIRECT_HOST, "evil.invalid"),
                    valid + "/other", valid.replace("64391379/", "64391379/%2e%2e/"),
                    valid.replace("https://", "https://user@"), valid.replace(controller.REDIRECT_HOST, controller.REDIRECT_HOST + ":444"),
                    valid + "#fragment", valid.replace(".zip", "%2Ezip"),
                    "https://s3-eu-west-1.amazonaws.com/pfigshare-u-files/64391379/numeric.zip"]:
            assert not controller.allowed_redirect(url)
    check("redirect-origin-bucket-path-credential-port-denials", redirects)
    def redirect_failure_codes():
        request = controller.urllib.request.Request("https://ndownloader.figshare.com/files/64391379")
        valid = "https://" + controller.REDIRECT_HOST + controller.REDIRECT_PATH + "?token=not-logged"
        handler = controller.BoundedRedirect(True)
        for _ in range(3):
            handler.redirect_request(request, None, 302, "", {}, valid)
        try:
            handler.redirect_request(request, None, 302, "", {}, valid)
        except controller.PipelineError as error:
            equal(controller.safe_failure(error, "acquisition"), {"stage": "acquisition", "code": "REDIRECT_COUNT_BOUND"})
        else:
            raise AssertionError("Fourth redirect accepted")
        for allow, url, code in [(False, valid, "METADATA_REDIRECT_FORBIDDEN"), (True, "https://example.invalid/?secret=private", "REDIRECT_DESTINATION_UNREVIEWED")]:
            try:
                controller.BoundedRedirect(allow).redirect_request(request, None, 302, "", {}, url)
            except controller.PipelineError as error:
                equal(controller.safe_failure(error, "acquisition"), {"stage": "acquisition", "code": code})
            else:
                raise AssertionError("Unsafe redirect accepted")
        error = controller.urllib.error.HTTPError(valid, 403, "secret message", {}, None)
        safe = controller.safe_failure(error, "acquisition")
        equal(safe, {"stage": "acquisition", "code": "HTTP_RESPONSE_REJECTED"})
        assert "token" not in json.dumps(safe) and "secret" not in json.dumps(safe)
    check("constant-stage-reason-codes-never-echo-signed-URL-or-errors", redirect_failure_codes)
    return {"fixtureOnly": True, "checks": checks, "geometryReferences": GEOMETRY, "normalizedFixture": normalized()}


if __name__ == "__main__":
    print(json.dumps(run_checks(), allow_nan=False))
