"""Hosted-only independent Gemmi geometry checks on committed curated data."""
import argparse
from collections import Counter
import hashlib
import importlib.metadata
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
HERE = ROOT / "data-pipeline"
OUT = ROOT / "curated-gemmi-evidence/report.json"
ABS_TOL = REL_TOL = 1e-10


class Rejected(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise Rejected(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "DUPLICATE_JSON_KEY")
        result[key] = value
    return result


def bounded(path, limit=4 * 1024 * 1024):
    path = Path(path)
    require(not path.is_symlink() and path.resolve().is_relative_to(ROOT) and path.is_file(), "FILE_BOUNDARY")
    require(path.stat().st_size <= limit, "FILE_BYTE_BOUND")
    return path.read_bytes()


def parsed(raw):
    return json.loads(raw, object_pairs_hook=no_duplicates,
                      parse_constant=lambda _: (_ for _ in ()).throw(Rejected("NONFINITE_JSON")))


def relative_path(value):
    require(isinstance(value, str) and len(value) <= 512 and re.fullmatch(r"[A-Za-z0-9_./-]+", value), "DATA_PATH_INVALID")
    require(all(part not in ("", ".", "..") for part in value.split("/")), "DATA_PATH_INVALID")
    return value


def load_controller():
    spec = importlib.util.spec_from_file_location("curated_pipeline_guard", HERE / "pipeline.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def dot(a, b):
    return math.fsum(x * y for x, y in zip(a, b))


def finite_vector(value):
    require(isinstance(value, list) and len(value) == 3 and all(type(x) in (int, float) and math.isfinite(x) and abs(x) <= 1e6 for x in value), "VECTOR_INVALID")
    return value


def committed_pack(pins):
    pointer_raw = bounded(ROOT / "packages/data/published-packs.json")
    public_raw = bounded(ROOT / "apps/web/public/data-packs/index.json")
    require(pointer_raw == public_raw, "PUBLIC_POINTER_MISMATCH")
    pointer = parsed(pointer_raw)
    require(pointer.get("schema") == 1 and pointer.get("id") == "crystal:pack-publication-index", "POINTER_IDENTITY")
    real = [item for item in pointer["packs"] if item.get("content") == "real"]
    require(len(real) == 1, "REAL_PACK_AMBIGUOUS")
    pin = real[0]
    directory = ROOT / "apps/web/public/data-packs" / relative_path(pin["basePath"].rstrip("/"))
    raw = bounded(directory / relative_path(pin["manifestPath"]))
    require(sha(raw) == pin["manifestSHA256"], "MANIFEST_HASH_MISMATCH")
    manifest = parsed(raw)
    require(manifest["id"] == pin["id"] and manifest["version"] == pin["version"] and manifest["content"] == "real", "MANIFEST_IDENTITY")
    require(manifest["schema"] == 1 and isinstance(manifest["shards"], list) and 1 <= len(manifest["shards"]) <= 64, "SHARD_BOUND")
    sources = {item["id"]: item for item in manifest["sources"]}
    require(len(sources) == len(manifest["sources"]), "SOURCE_ID_DUPLICATE")
    source = sources.get(pins["source"]["id"])
    require(source and source["sha256"] == pins["source"]["sha256"] and source["license"] == pins["source"]["license"], "JARVIS_SOURCE_BINDING")
    tables, shard_metadata, ids, paths = {}, [], set(), set()
    for shard in manifest["shards"]:
        name = relative_path(shard["path"])
        require(name not in paths, "SHARD_PATH_DUPLICATE")
        paths.add(name)
        body = bounded(directory / name)
        require(len(body) == shard["bytes"] and sha(body) == shard["sha256"], "SHARD_BYTES_OR_HASH")
        rows = parsed(body)
        require(isinstance(rows, list) and len(rows) == shard["records"] and len(rows) <= 1000, "SHARD_RECORD_COUNT")
        for row in rows:
            require(isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"] not in ids, "RECORD_ID_DUPLICATE_OR_MISSING")
            ids.add(row["id"])
        tables.setdefault(shard["kind"], []).extend(rows)
        shard_metadata.append({"kind": shard["kind"], "sha256": shard["sha256"], "bytes": len(body), "records": len(rows)})
    structures = tables.get("structures", [])
    require(len(structures) == 28, "CURATED_STRUCTURE_COUNT")
    phases = {row["id"]: row for row in tables.get("phases", [])}
    compositions = {row["id"]: row for row in tables.get("compositions", [])}
    prefix = "jarvis:v11:" + pins["source"]["sha256"] + ":"
    expected_phases, expected_compositions = set(), set()
    for structure in structures:
        match = re.fullmatch(re.escape(prefix) + r"(JVASP-[1-9][0-9]*):structure", structure["id"])
        require(match is not None and structure.get("kind") == "structure", "STRUCTURE_SOURCE_IDENTITY")
        stem = prefix + match.group(1)
        expected_phases.add(stem + ":phase")
        expected_compositions.add(stem + ":composition")
        phase = phases.get(stem + ":phase")
        require(phase and structure["phaseId"] == phase["id"] and structure["id"] in phase["structureIds"], "STRUCTURE_PHASE_BINDING")
        composition = compositions.get(stem + ":composition")
        require(composition and phase["compositionId"] == composition["id"], "PHASE_COMPOSITION_BINDING")
        provenance = structure["provenance"]
        require(provenance["origin"] == "first_principles" and provenance["phaseMatch"] == "unresolved" and provenance["methodId"] == "jarvis:optb88vdw", "COMPUTED_SCOPE_CHANGED")
        require(any(item["id"] == pins["source"]["id"] and item["snapshotHash"] == pins["source"]["sha256"] for item in provenance["sources"]), "STRUCTURE_PROVENANCE_BINDING")
        require(structure["lattice"]["convention"] == "row_vectors" and structure["lattice"]["unit"] == "angstrom" and structure["periodic"] == [True, True, True], "LATTICE_CONVENTION")
        require(1 <= len(structure["sites"]) <= 64, "SITE_BOUND")
        counts = Counter()
        for index, site in enumerate(structure["sites"]):
            require(site["id"] == stem + ":site:" + str(index) and len(site["species"]) == 1 and site["species"][0]["occupancy"] == 1, "ORDERED_SITE_IDENTITY")
            counts[site["species"][0]["element"]] += 1
            finite_vector(site["fractional"])
        require(dict(counts) == {item["element"]: int(item["amount"]) for item in composition["elements"]}, "ORDERED_COMPOSITION_COUNTS")
    require({key for key in phases if key.startswith("jarvis:")} == expected_phases and {key for key in compositions if key.startswith("jarvis:")} == expected_compositions, "JARVIS_IDENTITY_GRAPH_COVERAGE")
    literature_phases = [row for row in phases.values() if row["id"].startswith("literature:ma14247674:")]
    literature_specimens = [row for row in tables.get("specimens", []) if row["id"].startswith("literature:ma14247674:")]
    require(len(literature_phases) == len(literature_specimens) == 2, "LITERATURE_SCOPE_CHANGED")
    require({row["id"] for row in literature_phases} == {"literature:ma14247674:phase:" + label + "-spinel" for label in ("hp1", "hp2")}, "LITERATURE_PHASE_IDENTITY")
    require({row["id"] for row in literature_specimens} == {"literature:ma14247674:specimen:" + label for label in ("hp1", "hp2")}, "LITERATURE_SPECIMEN_IDENTITY")
    require(all(row["phaseId"] == row["id"].replace(":specimen:", ":phase:") + "-spinel" for row in literature_specimens), "LITERATURE_SPECIMEN_PHASE_BINDING")
    require(all(not row.get("structureIds") for row in literature_phases) and all(not row.get("structureId") for row in literature_specimens), "LITERATURE_STRUCTURE_MANUFACTURED")
    require(all(not row["id"].startswith("literature:") for row in structures), "LITERATURE_STRUCTURE_MANUFACTURED")
    return structures, {"pointerSHA256": sha(pointer_raw), "manifestSHA256": sha(raw), "id": pin["id"], "version": pin["version"],
                        "counts": {kind: len(rows) for kind, rows in tables.items()}, "shards": shard_metadata,
                        "structureIdentitySHA256": sha(json.dumps(sorted(row["id"] for row in structures), separators=(",", ":")).encode()),
                        "sourceArchiveSHA256": pins["source"]["sha256"], "literaturePhases": 2, "literatureSpecimens": 2, "literatureAtomicStructures": 0}


def geometry(structures, gemmi, report):
    errors, counts = {}, Counter()
    report["comparisons"], report["numericErrors"] = counts, errors
    report["comparedStructures"], report["comparedSites"] = 0, 0

    def close(kind, observed, expected):
        require(math.isfinite(observed) and math.isfinite(expected), "GEOMETRY_NONFINITE")
        absolute = abs(observed - expected)
        scaled = absolute / max(1.0, abs(observed), abs(expected))
        item = errors.setdefault(kind, {"maximumAbsoluteError": 0.0, "maximumScaledError": 0.0})
        item["maximumAbsoluteError"] = max(item["maximumAbsoluteError"], absolute)
        item["maximumScaledError"] = max(item["maximumScaledError"], scaled)
        counts[kind] += 1
        require(math.isclose(observed, expected, rel_tol=REL_TOL, abs_tol=ABS_TOL), "GEOMETRY_TOLERANCE_EXCEEDED")

    for structure in structures:
        rows = structure["lattice"]["vectors"]
        require(isinstance(rows, list) and len(rows) == 3, "LATTICE_ROWS_INVALID")
        rows = [finite_vector(row) for row in rows]
        a, b, c = rows
        determinant = a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0])
        require(determinant > 1e-10, "LATTICE_ORIENTATION_OR_VOLUME")
        matrix = gemmi.Mat33()
        matrix.fromlist([list(column) for column in zip(*rows)])
        lengths = [math.sqrt(dot(row, row)) for row in rows]
        def angle(i, j):
            return math.degrees(math.acos(max(-1.0, min(1.0, dot(rows[i], rows[j])/(lengths[i]*lengths[j])))))
        cell = gemmi.UnitCell(*lengths, angle(1, 2), angle(0, 2), angle(0, 1))
        close("matrixVolumeAngstrom3", matrix.determinant(), determinant)
        close("unitCellVolumeAngstrom3", cell.volume, determinant)
        metric = cell.metric_tensor()
        for observed, (i, j) in zip([metric.u11, metric.u22, metric.u33, metric.u12, metric.u13, metric.u23], [(0,0),(1,1),(2,2),(0,1),(0,2),(1,2)]):
            close("metricAngstrom2", observed, dot(rows[i], rows[j]))
        basis = [cell.orthogonalize(gemmi.Fractional(*axis)).tolist() for axis in [(1,0,0),(0,1,0),(0,0,1)]]
        for i in range(3):
            for j in range(3):
                close("orthogonalizationGramAngstrom2", dot(basis[i], basis[j]), dot(rows[i], rows[j]))
        inverse = matrix.inverse()
        sites = [site["fractional"] for site in structure["sites"]]
        for fractional in sites:
            cartesian = [math.fsum(fractional[i]*rows[i][j] for i in range(3)) for j in range(3)]
            for observed, expected in zip((matrix @ gemmi.Vec3(*fractional)).tolist(), cartesian):
                close("sourceFrameCartesianAngstrom", observed, expected)
            for observed, expected in zip((inverse @ gemmi.Vec3(*cartesian)).tolist(), fractional):
                close("sourceFrameFractionalRoundTrip", observed, expected)
            for observed, expected in zip(cell.fractionalize(cell.orthogonalize(gemmi.Fractional(*fractional))).tolist(), fractional):
                close("unitCellFractionalRoundTrip", observed, expected)
        for i, left in enumerate(sites):
            for right in sites[i+1:]:
                delta = [x-y for x, y in zip(left, right)]
                cartesian = [math.fsum(delta[k]*rows[k][j] for k in range(3)) for j in range(3)]
                conventional = cell.orthogonalize(gemmi.Fractional(*delta)).tolist()
                close("unwrappedPairDistanceSquaredAngstrom2", dot(conventional, conventional), dot(cartesian, cartesian))
        report["comparedStructures"] = report.get("comparedStructures", 0) + 1
        report["comparedSites"] = report.get("comparedSites", 0) + len(sites)
    report["comparisons"] = dict(counts)
    report["numericErrors"] = errors


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-environment", action="store_true")
    args = parser.parse_args()
    report = {"schema": 1, "task": "CD-053-curated-real-Gemmi", "state": "running", "checks": [],
              "sourceRepository": os.environ.get("GITHUB_REPOSITORY"), "sourceCommit": os.environ.get("GITHUB_SHA"),
              "sourceRef": os.environ.get("GITHUB_REF"), "workflowRunId": os.environ.get("GITHUB_RUN_ID"), "workflowRunAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
              "tolerance": {"absolute": ABS_TOL, "relative": REL_TOL, "rule": "math.isclose; binary64 software agreement, not experimental uncertainty"},
              "limitations": ["Committed curated28 JARVIS structures only; no external archive acquisition or catalogue mutation.",
                              "Independent Gemmi numerical comparison complements, and does not execute or replace, the separate actual-native cell audit.",
                              "UnitCell conventional axes are not compared componentwise to arbitrary source Cartesian axes; metric/volume/distances are frame invariant.",
                              "Pairs are direct unwrapped within-cell coordinate differences, not nearest periodic images, bonding or symmetry validation.",
                              "No experimental phase match, property accuracy, synthesis/cost validation or HP1/HP2 atomic structure is established."]}
    stage = "environment"
    try:
        pins = parsed(bounded(HERE / "reviewed-pins.json"))
        controller = load_controller()
        controller.assert_hosted(pins)
        require(pins["gemmi"]["version"] == "0.7.5" and pins["gemmi"]["wheel"]["sha256"] == "217bb9ac9da7c90704026dacfc0a0652a38f4df1e318225d8f35c75f1f8c7ebf", "EXISTING_GEMMI_PIN_REQUIRED")
        requirements = [line.strip() for line in bounded(HERE / "requirements.lock").decode("utf-8").splitlines() if line.strip() and not line.lstrip().startswith("#")]
        require(requirements == ["gemmi @ " + pins["gemmi"]["wheel"]["url"] + " --hash=sha256:" + pins["gemmi"]["wheel"]["sha256"]], "EXACT_SINGLE_WHEEL_REQUIREMENT")
        report["sourceHashes"] = {name: sha(bounded(ROOT / name)) for name in ["data-pipeline/check-curated-gemmi.py", "data-pipeline/pipeline.py", "data-pipeline/normalization.py", "data-pipeline/reviewed-pins.json", "data-pipeline/requirements.lock", "data-pipeline/curation-policy.json", "docs/curated-gemmi.md", ".github/workflows/curated-gemmi.yml"]}
        report["python"] = pins["python"]
        if args.check_environment:
            report["state"] = "environment-verified"
            return
        require(sys.prefix != sys.base_prefix and Path(sys.prefix).resolve() == ROOT / ".python-curated-gemmi", "ISOLATED_VENV_REQUIRED")
        stage = "committed-data-binding"
        structures, report["data"] = committed_pack(pins)
        report["checks"].append("committed-pointer-manifest-all-shards-and-source-identities")
        stage = "pinned-gemmi-tooling"
        import gemmi
        require(gemmi.__version__ == pins["gemmi"]["version"] == "0.7.5", "GEMMI_VERSION_MISMATCH")
        distribution = importlib.metadata.distribution("gemmi")
        require(Path(gemmi.__file__).resolve().is_relative_to(Path(sys.prefix).resolve()), "GEMMI_IMPORT_BOUNDARY")
        direct = parsed(distribution.read_text("direct_url.json").encode())
        require(direct["url"] == pins["gemmi"]["wheel"]["url"] and direct["archive_info"]["hashes"]["sha256"] == pins["gemmi"]["wheel"]["sha256"], "INSTALLED_WHEEL_RECEIPT_MISMATCH")
        report["tooling"] = {"name": "gemmi", "version": gemmi.__version__, "license": "MPL-2.0", "wheelSHA256": pins["gemmi"]["wheel"]["sha256"], "shippedApplicationComponent": False}
        stage = "actual-curated-geometry"
        geometry(structures, gemmi, report)
        report["checks"].extend(["actual28-row-frame-matrix-volume-transform-inverse", "actual28-unit-cell-volume-metric-and-orthogonalization-gram", "all-sites-fractional-roundtrips-and-unwrapped-pair-distances", "literature-phases-specimens-remain-without-atomic-structures"])
        report["state"] = "passed"
    except Exception as error:
        report["state"] = "failed"
        code = str(error) if isinstance(error, Rejected) else getattr(error, "code", "CURATED_GEMMI_CHECK_FAILED")
        report["failure"] = {"stage": stage, "code": code if isinstance(code, str) and re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", code) else "CURATED_GEMMI_CHECK_FAILED"}
    finally:
        raw = (json.dumps(report, allow_nan=False, indent=2) + "\n").encode()
        require(len(raw) <= 1024 * 1024, "REPORT_BYTE_BOUND")
        OUT.parent.mkdir(exist_ok=True)
        OUT.write_bytes(raw)
    if report["state"] == "failed":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
