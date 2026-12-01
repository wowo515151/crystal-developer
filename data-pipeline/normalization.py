"""Bounded, data-only JARVIS adapter. No networking, dependency imports or implicit phase joins."""
import hashlib
import io
import json
import math
import re
import stat
import zipfile
from enum import Enum
from collections import Counter


class Rejected(ValueError):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def reject(code):
    raise Rejected(code)


def no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            reject("DUPLICATE_JSON_KEY")
        result[key] = value
    return result


class SourceNonfinite(Enum):
    """Source-only missing markers. Standard json.dumps cannot serialize these to wire data."""
    NAN = "NaN"
    POSITIVE_INFINITY = "Infinity"
    NEGATIVE_INFINITY = "-Infinity"


DECODER = json.JSONDecoder(object_pairs_hook=no_duplicates, parse_constant=SourceNonfinite)


def inspect_value(value, depth=0):
    if depth > 32:
        reject("JSON_DEPTH")
    if isinstance(value, float) and not math.isfinite(value):
        reject("NONFINITE_JSON")
    if isinstance(value, list):
        if len(value) > 100000:
            reject("JSON_ARRAY_BOUND")
        for child in value:
            inspect_value(child, depth + 1)
    elif isinstance(value, dict):
        if len(value) > 512:
            reject("JSON_OBJECT_BOUND")
        for key, child in value.items():
            if len(key) > 256:
                reject("JSON_KEY_BOUND")
            inspect_value(child, depth + 1)


def iter_records(binary, bounds):
    """Incremental top-level JSON array; raw records never become executable objects."""
    text = io.TextIOWrapper(binary, encoding="utf-8", errors="strict", newline="")
    buffer = ""
    eof = False
    consumed = 0

    def fill():
        nonlocal buffer, eof, consumed
        chunk = text.read(32768)
        if not chunk:
            eof = True
        consumed += len(chunk.encode("utf-8"))
        if consumed > bounds["uncompressedBytes"]:
            reject("UNCOMPRESSED_BOUND")
        buffer += chunk

    def whitespace():
        nonlocal buffer
        while True:
            buffer = buffer.lstrip(" \t\r\n")
            if buffer or eof:
                return
            fill()

    try:
        whitespace()
        if not buffer.startswith("["):
            reject("TOP_LEVEL_ARRAY_REQUIRED")
        buffer = buffer[1:]
        count = 0
        expect_value = True
        allow_end = True
        while True:
            whitespace()
            if buffer.startswith("]") and allow_end:
                buffer = buffer[1:]
                whitespace()
                if buffer or not eof:
                    reject("TRAILING_JSON_DATA")
                return
            if not expect_value:
                if not buffer.startswith(","):
                    reject("ARRAY_SEPARATOR")
                buffer = buffer[1:]
                whitespace()
                allow_end = False
            while True:
                try:
                    record, end = DECODER.raw_decode(buffer)
                    # A number token at a chunk boundary could still continue. Records must be objects.
                    if not isinstance(record, dict):
                        reject("RECORD_OBJECT_REQUIRED")
                    if len(buffer[:end].encode("utf-8")) > bounds["recordBytes"]:
                        reject("RECORD_BYTES")
                    inspect_value(record)
                    buffer = buffer[end:]
                    break
                except (json.JSONDecodeError, RecursionError):
                    if eof:
                        reject("INVALID_JSON")
                    if len(buffer.encode("utf-8")) > bounds["recordBytes"]:
                        reject("RECORD_BYTES")
                    fill()
            count += 1
            if count > bounds["records"]:
                reject("RECORD_COUNT")
            yield record
            expect_value = False
            allow_end = True
    finally:
        text.detach()


def inspect_archive(archive, bounds, expected_entry=None):
    infos = archive.infolist()
    if len(infos) != 1:
        reject("ARCHIVE_ENTRY_COUNT")
    entry = infos[0]
    name = entry.filename
    if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\.json", name)
            or ".." in name or entry.is_dir() or entry.flag_bits & 1):
        reject("ARCHIVE_PATH_OR_TYPE")
    mode = entry.external_attr >> 16
    if mode and stat.S_IFMT(mode) not in (0, stat.S_IFREG):
        reject("ARCHIVE_SPECIAL_FILE")
    if entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
        reject("ARCHIVE_COMPRESSION")
    if not 0 < entry.file_size <= bounds["uncompressedBytes"]:
        reject("UNCOMPRESSED_BOUND")
    if entry.compress_size <= 0 or entry.file_size > entry.compress_size * 200:
        reject("ARCHIVE_EXPANSION_RATIO")
    if expected_entry is not None and name != expected_entry:
        reject("ARCHIVE_IDENTITY")
    return entry


def finite(value):
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value):
        reject("FINITE_NUMBER_REQUIRED")
    return float(value)


def vector(value):
    if not isinstance(value, list) or len(value) != 3:
        reject("VECTOR_SHAPE")
    return [finite(x) for x in value]


def determinant(a):
    return (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1])
            - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
            + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))


def cartesian_to_fractional(rows, point):
    # Cramer's rule for A^T f = cartesian; canonical lattice vectors are ROWS.
    columns = [list(column) for column in zip(*rows)]
    volume = determinant(columns)
    result = []
    for column in range(3):
        replaced = [row[:] for row in columns]
        for row in range(3):
            replaced[row][column] = point[row]
        result.append(determinant(replaced) / volume)
    return result


def fractional_to_cartesian(rows, point):
    return [sum(point[j] * rows[j][i] for j in range(3)) for i in range(3)]


def source_ref(pin, digest, jid, retrieved_at):
    return {"id": pin["id"], "url": pin["metadataURL"], "doi": pin["doi"], "originalRecord": jid,
            "snapshotVersion": "figshare-v" + str(pin["version"]), "snapshotHash": digest,
            "license": pin["license"], "retrievedAt": retrieved_at}


def provenance(pin, digest, jid, retrieved_at, method):
    if pin.get("origin") not in ("first_principles", "synthetic_fixture"):
        reject("EVIDENCE_ORIGIN")
    return {"origin": pin["origin"], "extraction": "direct_record", "review": "validated_schema",
            "phaseMatch": "unresolved", "sources": [source_ref(pin, digest, jid, retrieved_at)],
            "methodId": method, "methodVersion": "figshare-v" + str(pin["version"]), "inputIds": [],
            "limitations": (["Synthetic parser fixture; no acquired material observation."] if pin["origin"] == "synthetic_fixture" else
                ["Source-owned computed structure; no external experimental phase match.",
                 "DFT calculated quantity; not a measurement or model-quality assessment."])}


def normalize_record(record, pins, elements, digest, retrieved_at):
    policy = pins["mapping"]
    if (policy["state"] != "reviewed-hosted-fields" or policy["latticeUnit"] != "angstrom"
            or policy["fullyExpandedOrderedSites"] is not True):
        reject("MAPPING_REVIEW_REQUIRED")
    jid = record.get("jid")
    if not isinstance(jid, str) or not re.fullmatch(r"JVASP-[1-9][0-9]{0,9}", jid):
        reject("SOURCE_RECORD_ID")
    # Structural relaxation method is independent of the method-specific band-gap columns.
    # Only this exact reviewed source functional is presently normalized.
    if record.get("func") != "OptB88vdW":
        reject("STRUCTURE_FUNCTIONAL_UNREVIEWED")
    atoms = record.get("atoms")
    if not isinstance(atoms, dict) or set(atoms) - set(policy["allowedAtomFields"]):
        reject("UNKNOWN_ATOM_FIELDS")
    if type(atoms.get("cartesian")) is not bool:
        reject("COORDINATE_CONVENTION")
    rows = atoms.get("lattice_mat")
    if not isinstance(rows, list) or len(rows) != 3:
        reject("LATTICE_SHAPE")
    rows = [vector(row) for row in rows]
    lengths = [math.hypot(*row) for row in rows]
    volume = determinant(rows)
    if (any(not 1e-6 <= length <= 1e6 for length in lengths) or not math.isfinite(volume)
            or volume <= 1e-12 or volume / math.prod(lengths) <= 1e-10):
        reject("SINGULAR_OR_LEFT_HANDED_LATTICE")
    species, coordinates = atoms.get("elements"), atoms.get("coords")
    if (not isinstance(species, list) or not isinstance(coordinates, list) or len(species) != len(coordinates)
            or not 1 <= len(species) <= pins["bounds"]["sites"]):
        reject("SITE_COUNT")
    # Source props are not occupancy. Any nonempty per-site metadata needs explicit semantic review.
    props = atoms.get("props")
    if not (props is None or props == [] or (isinstance(props, list) and len(props) == len(species)
                                            and all(type(item) is str and item == "" for item in props))):
        reject("UNREVIEWED_SITE_METADATA")
    if any(not isinstance(element, str) or element not in elements for element in species):
        reject("ELEMENT_IDENTITY_OR_DISORDER")
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        reject("SOURCE_DIGEST")
    prefix = "jarvis:v11:" + digest + ":" + jid
    sites = []
    for index, (element, point) in enumerate(zip(species, coordinates)):
        point = vector(point)
        if atoms["cartesian"]:
            if max(abs(x) for x in point) > 1e9:
                reject("CARTESIAN_BOUND")
            point = cartesian_to_fractional(rows, point)
        if not all(math.isfinite(x) and abs(x) <= 1e6 for x in point):
            reject("FRACTIONAL_BOUND")
        sites.append({"id": prefix + ":site:" + str(index), "fractional": point,
                      "species": [{"element": element, "occupancy": 1}]})
    prov = provenance(pins["source"], digest, jid, retrieved_at, "jarvis:optb88vdw")
    structure = {"id": prefix + ":structure", "kind": "structure", "phaseId": prefix + ":phase",
                 "lattice": {"vectors": rows, "unit": "angstrom", "convention": "row_vectors"},
                 "sites": sites, "periodic": [True, True, True],
                 "symmetry": {"status": "source-expanded", "externalPhaseMapping": "unresolved"}, "provenance": prov}
    observations = []
    missing = Counter()
    for mapping in policy["propertyMappings"]:
        # The only currently implemented native property definition is method-specific band gap.
        if (set(mapping) != {"field", "method", "propertyId", "unit", "basis"}
                or mapping["field"] not in ("optb88vdw_bandgap", "mbj_bandgap")
                or mapping["propertyId"] != "band_gap" or mapping["unit"] != "eV"
                or mapping["basis"] != "electron excitation"
                or mapping["method"] != {"optb88vdw_bandgap": "jarvis:optb88vdw", "mbj_bandgap": "jarvis:tbmbj"}[mapping["field"]]):
            reject("PROPERTY_MAPPING_UNSUPPORTED")
        number = record.get(mapping["field"])
        if isinstance(number, SourceNonfinite):
            missing[mapping["field"] + ":nonfinite"] += 1
            continue
        if number is None or number == "na":
            missing[mapping["field"] + ":missing"] += 1
            continue
        try:
            number = finite(number)
        except Rejected:
            missing[mapping["field"] + ":invalid"] += 1
            continue
        if number < 0:
            missing[mapping["field"] + ":negative"] += 1
            continue
        method = mapping["method"]
        observations.append({"id": prefix + ":" + mapping["field"], "subject": {"kind": "structure", "id": structure["id"]},
            "propertyId": "band_gap", "unit": "eV", "basis": mapping["basis"],
            "conditions": {"measurementMethod": method, "form": "computed periodic bulk"},
            "method": {"id": method, "version": "figshare-v11"},
            "value": {"kind": "scalar", "value": {"status": "known", "value": number}},
            "uncertainty": {"kind": "unknown", "reasons": ["Snapshot does not provide calibrated observation uncertainty."]},
            "provenance": provenance(pins["source"], digest, jid, retrieved_at, method),
            "applicability": {"requiredConditions": [], "limitations": ["Temperature, pressure and doping not inferred.",
                "Fundamental/direct/optical gap distinction not established by this scalar field; not SLME."]}})
    return {"sourceRecord": jid, "sourceSnapshot": pins["source"]["id"], "structure": structure,
            "properties": observations, "propertyRejections": dict(missing), "volumeAngstrom3": volume,
            "phaseMapping": {"status": "unresolved", "scope": "source-owned computed structure", "phaseId": structure["phaseId"]}}


def shape_summary(record):
    def kind(value):
        if isinstance(value, SourceNonfinite):
            return "source_nonfinite"
        if value is None:
            return "null"
        return type(value).__name__
    atoms = record.get("atoms")
    safe_key = lambda key: key if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", key) else "[redacted-key]"
    nonfinite = Counter()
    def visit(value, path=""):
        if isinstance(value, SourceNonfinite):
            nonfinite[(path or "[root]") + ":" + value.value] += 1
        elif isinstance(value, dict):
            for key, child in value.items():
                child_path = (path + "." if path else "") + safe_key(key)
                visit(child, child_path if len(child_path) <= 256 else "[redacted-long-path]")
        elif isinstance(value, list):
            for child in value:
                visit(child, path + "[]")
    visit(record)
    return {"fields": {safe_key(key): kind(value) for key, value in record.items()},
            "atomFields": {safe_key(key): kind(value) for key, value in atoms.items()} if isinstance(atoms, dict) else {},
            "numericFields": [key for key in ("optb88vdw_bandgap", "mbj_bandgap", "bulk_modulus_kv", "shear_modulus_gv")
                              if type(record.get(key)) in (int, float) and math.isfinite(record[key])],
            "sourceNonfinitePaths": dict(nonfinite),
            "structureFunctionalCategory": "reviewed:OptB88vdW" if record.get("func") == "OptB88vdW" else "unreviewed-or-missing"}
