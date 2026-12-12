#!/usr/bin/env python3
"""Hosted-only, exact-pin Mol* browser-probe stager. Never execute package code here."""
from __future__ import annotations
import hashlib
import json
import math
import os
from pathlib import Path
import re
import runpy
import stat
import time

REPOSITORY = "wowo515151/crystal-developer"
WORKFLOW_PATH = ".github/workflows/molstar-tmalign-runtime-probe.yml"
PACKAGE_NAME = "molstar"
PACKAGE_VERSION = "5.13.0"
PACKAGE_URL = "https://registry.npmjs.org/molstar/-/molstar-5.13.0.tgz"
PACKAGE_SRI = "sha512-pMXXhPGkbjYeZwPbHSTvQmUJ+wXpLVphDF0n90piy1OtYrUCCr6Z3MFqWjV6Kjcd44hU0U2myQMnPulb4MC1FQ=="
EXPECTED_ARCHIVE_BYTES = 17781957
EXPECTED_ARCHIVE_SHA256 = "fa33b843306f3c0619b6bc6e165a2e9be95afbe32d63e9534c049a94fb44981e"
EXPECTED_MANIFEST_BYTES = 3221
EXPECTED_MANIFEST_SHA256 = "a4cd52737e923a5ab7a8a50cb05ed7432b1fd284ce4ab1d73955e9240aadba08"
EXPECTED_FIXTURE_BYTES = 24056
EXPECTED_FIXTURE_SHA256 = "0a80e86647c2cfe927d7904713d9cd769e9f3bebde3f1cba20b3b46e801da9bf"
EXPECTED_INSPECTOR_BYTES = 42176
EXPECTED_INSPECTOR_SHA256 = "7e3c4dda972ebc425c5e7443b31a1e088e5ea391e515a151ba5c7d3d7ea77c3b"
MAX_FIXTURE_BYTES = 64 * 1024
MAX_REPORT_BYTES = 256 * 1024

class ProbeError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def require(ok: bool, code: str) -> None:
    if not ok:
        raise ProbeError(code)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fixed_file(path: Path, limit: int) -> bytes:
    try:
        info = path.lstat()
    except OSError:
        raise ProbeError("pinned_file_missing") from None
    reparse = bool(getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400))
    require(stat.S_ISREG(info.st_mode) and not stat.S_ISLNK(info.st_mode) and not reparse and info.st_nlink == 1, "pinned_file_type_rejected")
    require(0 <= info.st_size <= limit, "pinned_file_size_rejected")
    try:
        data = path.read_bytes()
    except OSError:
        raise ProbeError("pinned_file_read_failed") from None
    require(len(data) == info.st_size and len(data) <= limit, "pinned_file_size_changed")
    return data


def hosted_identity() -> dict[str, str]:
    env = os.environ
    expected = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
        "GITHUB_REPOSITORY": REPOSITORY, "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_WORKFLOW_REF": f"{REPOSITORY}/{WORKFLOW_PATH}@refs/heads/main",
        "HOSTED_EXECUTION_AUTHORIZED": "true", "CONFIRM_RUNTIME_PROBE": "true",
    }
    require(all(env.get(key) == value for key, value in expected.items()), "hosted_manual_identity_gate")
    source = env.get("GITHUB_SHA", "").lower()
    require(re.fullmatch(r"[a-f0-9]{40}", source) is not None, "source_commit_shape")
    require(env.get("EXPECTED_SOURCE_COMMIT", "").lower() == source, "source_commit_gate")
    workspace_text = env.get("GITHUB_WORKSPACE", "")
    require(workspace_text and Path(workspace_text).is_absolute(), "workspace_path_invalid")
    return {"repository": REPOSITORY, "sourceCommit": source, "workflowRef": expected["GITHUB_WORKFLOW_REF"]}


def load_pins(root: Path) -> tuple[dict, bytes]:
    path = root / "scripts" / "molstar-tmalign-module-pins.json"
    raw = fixed_file(path, 32 * 1024)
    require(len(raw) == EXPECTED_MANIFEST_BYTES and digest(raw) == EXPECTED_MANIFEST_SHA256, "module_pin_manifest_mismatch")
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError):
        raise ProbeError("module_pin_manifest_invalid") from None
    require(data.get("schema") == "molstar-tmalign-hosted-probe-pins/v1", "module_pin_schema")
    require(data.get("package", {}).get("name") == PACKAGE_NAME and data.get("package", {}).get("version") == PACKAGE_VERSION, "package_identity_pin")
    require(data.get("package", {}).get("tarballURL") == PACKAGE_URL and data.get("package", {}).get("expectedSRI") == PACKAGE_SRI, "package_url_or_sri_pin")
    require(data.get("package", {}).get("archiveBytes") == EXPECTED_ARCHIVE_BYTES and data.get("package", {}).get("archiveSha256") == EXPECTED_ARCHIVE_SHA256, "package_archive_pin")
    modules = data.get("modules")
    require(isinstance(modules, list) and len(modules) == 12 and data.get("requiredModuleCount") == 12, "module_inventory_count")
    paths = []
    for row in modules:
        require(isinstance(row, dict) and set(row) == {"path", "bytes", "sha256"}, "module_pin_shape")
        path_value = row["path"]
        require(isinstance(path_value, str) and path_value.startswith("lib/") and "\\" not in path_value and all(part not in ("", ".", "..") for part in path_value.split("/")), "module_path_pin")
        require(isinstance(row["bytes"], int) and 0 < row["bytes"] <= 4 * 1024 * 1024, "module_size_pin")
        require(isinstance(row["sha256"], str) and re.fullmatch(r"[a-f0-9]{64}", row["sha256"]) is not None, "module_hash_pin")
        paths.append(path_value)
    require(len(set(paths)) == 12 and data.get("entryPath") in paths, "module_path_duplicates")
    require(data.get("package", {}).get("fileCount") == 6508 and data.get("package", {}).get("unpackedBytes") == 84399386, "package_inventory_pin")
    require(data.get("externalEdgesReported") == 0 and data.get("unresolvedEdgesReported") == 0, "module_edges_pin")
    require(data.get("closureProof") is False and data.get("licenseApplicabilityClosed") is False and data.get("runtimeQualified") is False, "scope_limit_pin")
    license_row = data.get("license")
    require(isinstance(license_row, dict) and license_row.get("path") == "LICENSE", "license_path_pin")
    require(license_row.get("bytes") == 1088 and license_row.get("sha256") == "aa42900c6ea7bfcf22d25a4c369025e01a526c66501fd9193f9a8aecee7a0753", "license_hash_pin")
    return data, raw


def validate_fixture(root: Path) -> tuple[dict, bytes]:
    path = root / "tests" / "fixtures" / "molstar-tmalign-runtime-fixtures.json"
    raw = fixed_file(path, MAX_FIXTURE_BYTES)
    require(len(raw) == EXPECTED_FIXTURE_BYTES and digest(raw) == EXPECTED_FIXTURE_SHA256, "fixture_pin_mismatch")
    try:
        fixture = json.loads(raw.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError):
        raise ProbeError("fixture_json_invalid") from None
    require(fixture.get("schema") == "molstar-tmalign-runtime-probe-fixtures/v1", "fixture_schema")
    require(fixture.get("state") == "candidate-inputs-only-not-runtime-validated", "fixture_state")
    cases = fixture.get("cases")
    expected_ids = ["1crn-ca-self", "1crn-ca-rigid-z90-translation"]
    require(isinstance(cases, list) and [item.get("id") for item in cases] == expected_ids, "fixture_case_identity")
    for case in cases:
        for side in ("reference", "moving"):
            points = case.get(side, {}).get("coordinatesAngstrom")
            require(isinstance(points, list) and len(points) == 46, "fixture_coordinate_count")
            for point in points:
                require(isinstance(point, list) and len(point) == 3, "fixture_coordinate_shape")
                require(all(type(value) in (int, float) and math.isfinite(value) and abs(value) <= 200 for value in point), "fixture_coordinate_value")
        expected = case.get("expected")
        require(isinstance(expected, dict) and expected.get("lengthA") == 46 and expected.get("lengthB") == 46, "fixture_expectation_shape")
        pairs = expected.get("knownIdentityPairsZeroBased")
        require(expected.get("idealTmScoreA") == 1.0 and expected.get("idealTmScoreB") == 1.0 and expected.get("idealAlignedRmsdAngstrom") == 0.0, "fixture_analytical_oracle_shape")
        require(isinstance(pairs, list) and len(pairs) == 46 and all(pair == [index, index] for index, pair in enumerate(pairs)), "fixture_identity_oracle_shape")
        require(isinstance(expected.get("interpretation"), str) and "unverified" in expected["interpretation"].lower(), "fixture_oracle_must_remain_unverified")
        reference = case["reference"]["coordinatesAngstrom"]
        moving = case["moving"]["coordinatesAngstrom"]
        if case["id"] == "1crn-ca-self":
            require(reference == moving, "self_fixture_coordinates_mismatch")
        else:
            for original, transformed in zip(reference, moving, strict=True):
                require(abs(transformed[0] - (-original[1] + 11)) <= 1e-9
                        and abs(transformed[1] - (original[0] - 7)) <= 1e-9
                        and abs(transformed[2] - (original[2] + 4)) <= 1e-9,
                        "rigid_fixture_coordinates_mismatch")
    return fixture, raw


def write_json_new(path: Path, value: dict) -> None:
    encoded = (json.dumps(value, ensure_ascii=True, indent=2, allow_nan=False) + "\n").encode("utf-8")
    require(len(encoded) <= MAX_REPORT_BYTES, "report_size_limit")
    with path.open("xb") as stream:
        stream.write(encoded)
        stream.flush()
        os.fsync(stream.fileno())


def safe_output_root(root: Path) -> Path:
    runtime = root / ".runtime"
    if runtime.exists():
        info = runtime.lstat()
        require(stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode), "runtime_dir_type")
    else:
        runtime.mkdir(mode=0o700)
    target = runtime / "molstar-tmalign-probe"
    target.mkdir(mode=0o700, exist_ok=False)
    return target


def load_inspector(root: Path) -> dict:
    path = root / "scripts" / "molstar-static-inspection.py"
    raw = fixed_file(path, 2 * 1024 * 1024)
    require(len(raw) == EXPECTED_INSPECTOR_BYTES and digest(raw) == EXPECTED_INSPECTOR_SHA256, "owned_inspector_pin_mismatch")
    try:
        namespace = runpy.run_path(str(path), run_name="molstar_static_inspector_definitions_only")
    except Exception:
        raise ProbeError("owned_inspector_definition_load_failed") from None
    required = ("fetch_pinned_archive", "sri_matches", "bounded_gzip_expand", "index_tar_members", "read_member_bytes", "legal_metadata")
    require(all(callable(namespace.get(name)) for name in required), "owned_inspector_api_missing")
    require(namespace.get("PACKAGE_URL") == PACKAGE_URL and namespace.get("PACKAGE_SRI") == PACKAGE_SRI, "owned_inspector_package_pin_mismatch")
    return namespace


def stage_modules(root: Path, out: Path, identity: dict[str, str]) -> dict:
    manifest, manifest_bytes = load_pins(root)
    fixture, fixture_bytes = validate_fixture(root)
    inspector = load_inspector(root)
    deadline = time.monotonic() + 120
    try:
        raw = inspector["fetch_pinned_archive"](deadline)
        require(len(raw) == EXPECTED_ARCHIVE_BYTES, "archive_size_mismatch")
        require(inspector["sri_matches"](raw, PACKAGE_SRI), "archive_sri_mismatch")
        require(hashlib.sha256(raw).hexdigest() == EXPECTED_ARCHIVE_SHA256, "archive_sha256_mismatch")
        expanded = inspector["bounded_gzip_expand"](raw)
        archive, members, inventory = inspector["index_tar_members"](expanded)
        staged: list[tuple[str, bytes, dict]] = []
        try:
            require(inventory.get("fileCount") == manifest["package"]["fileCount"], "archive_inventory_file_count")
            require(inventory.get("unpackedBytes") == manifest["package"]["unpackedBytes"], "archive_inventory_size")
            rows = list(manifest["modules"]) + [manifest["license"]]
            for row in rows:
                path = row["path"]
                data = inspector["read_member_bytes"](archive, members, path, 4 * 1024 * 1024)
                require(len(data) == row["bytes"] and hashlib.sha256(data).hexdigest() == row["sha256"], "selected_member_pin_mismatch")
                staged.append((path, data, row))
            license_record = inspector["legal_metadata"]("LICENSE", next(data for path, data, _ in staged if path == "LICENSE"))
            require(license_record.get("utf8Text") is True and license_record.get("mitPermissionMarkerPresent") is True, "license_text_marker_mismatch")
            require(license_record.get("sha256") == manifest["license"]["sha256"], "license_record_pin_mismatch")
        finally:
            archive.close()
    except ProbeError:
        raise
    except Exception:
        raise ProbeError("bounded_archive_inspection_failed") from None
    for relative, data, _ in staged:
        target = out / "vendor" / "molstar" / Path(*relative.split("/"))
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with target.open("xb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
    report = {
        "schema": "crystaldeveloper.molstar-tmalign-runtime-probe.v1",
        "state": "exact-modules-staged-browser-probe-pending",
        "sourceCommit": identity["sourceCommit"],
        "package": {"name": PACKAGE_NAME, "version": PACKAGE_VERSION, "archiveBytes": len(raw), "archiveSha256": EXPECTED_ARCHIVE_SHA256,
                    "sriVerifiedBeforeDecompression": True, "rawArchivePersisted": False, "packageInstalled": False},
        "stagedModules": [{"path": path, "bytes": len(data), "sha256": digest(data)} for path, data, _ in staged if path != "LICENSE"],
        "stagedModuleCount": len(manifest["modules"]),
        "license": {"path": "LICENSE", "bytes": manifest["license"]["bytes"], "sha256": manifest["license"]["sha256"],
                    "mitMarkerObserved": True, "applicability": "unresolved"},
        "fixture": {"path": "tests/fixtures/molstar-tmalign-runtime-fixtures.json", "bytes": len(fixture_bytes), "sha256": digest(fixture_bytes),
                    "caseIds": [case["id"] for case in fixture["cases"]], "pointsPerSide": 46, "coordinateValuesIncluded": False,
                    "oracleStatus": "analytical-only-not-runtime-observed"},
        "browserExecuted": False,
        "solverQualified": False,
        "routeAdmitted": False,
        "limits": {"externalModuleEdgesReported": manifest["externalEdgesReported"], "unresolvedModuleEdgesReported": manifest["unresolvedEdgesReported"],
                   "regexClosureProof": False, "allPackageLicensesClosed": False, "onlyPinned12ModulesAndLICENSEWritten": True},
    }
    return report


def main() -> int:
    identity = hosted_identity()
    workspace = Path(os.environ["GITHUB_WORKSPACE"]).resolve()
    root = Path(__file__).resolve().parents[1]
    require(root == workspace, "workspace_identity_mismatch")
    out = safe_output_root(root)
    report_path = out / "report.json"
    try:
        report = stage_modules(root, out, identity)
        write_json_new(report_path, report)
        print(json.dumps({"state": report["state"], "stagedModuleCount": report["stagedModuleCount"], "solverQualified": False}, separators=(",", ":")))
        return 0
    except Exception as exc:
        code = exc.code if isinstance(exc, ProbeError) else "stage_failed"
        failure = {"schema": "crystaldeveloper.molstar-tmalign-runtime-probe.v1", "state": "staging-failed", "sourceCommit": identity["sourceCommit"],
                   "failureCode": code, "rawExceptionIncluded": False, "packageCodeExecuted": False, "rawArchivePersisted": False,
                   "sourceBodiesIncluded": False, "solverQualified": False, "routeAdmitted": False}
        write_json_new(report_path, failure)
        print(json.dumps({"state": failure["state"], "failureCode": code, "solverQualified": False}, separators=(",", ":")))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())