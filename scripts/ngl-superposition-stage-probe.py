#!/usr/bin/env python3
"""Hosted-only NGL 2.5.0 staging: SRI-check archive, then write two pinned files."""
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
WORKFLOW_PATH = ".github/workflows/ngl-superposition-runtime-probe.yml"
PACKAGE_NAME = "ngl"
PACKAGE_VERSION = "2.5.0"
PACKAGE_URL = "https://registry.npmjs.org/ngl/-/ngl-2.5.0.tgz"
PACKAGE_SRI = "sha512-7pvmhCxBTBb9dxMVrqDMR4Lb2ijrXFckokM0z16vZ0pO36x+j5wV8fGJJQSAK4hpQEzpawk+BHu0bJAFSkXOCA=="
EXPECTED_ARCHIVE_BYTES = 4941587
EXPECTED_ARCHIVE_SHA256 = "8e33d924686449a1b8619d43346d813cac8b4dd33267dc3178d198f91179610c"
EXPECTED_ENTRY_PATH = "dist/ngl.esm.js"
EXPECTED_ENTRY_BYTES = 813395
EXPECTED_ENTRY_SHA256 = "104a8bec1747789aff1fc82aa06df6a9d262d1951700f6cb3c9929a40f3ef0c6"
EXPECTED_LICENSE_BYTES = 1083
EXPECTED_LICENSE_SHA256 = "72883774990bc4687d410aafac767cacea8a3eb78fe2c0c7f67d937f77db7add"
EXPECTED_FILE_COUNT = 310
EXPECTED_UNPACKED_BYTES = 22994154
INSPECTOR_BYTES = 52195
INSPECTOR_SHA256 = "545cc000f3c1188a14f7674728b47607e8cd8ee71cc2faf8ca5b1432db91c947"
FIXTURE_PATH = "tests/fixtures/molstar-tmalign-runtime-fixtures.json"
FIXTURE_BYTES = 22683
FIXTURE_SHA256 = "b76d1b73f45ad2f8c2ea7d0d949657fba98a0048ebd874f3cff94dfb485f635c"
MAX_REPORT_BYTES = 256 * 1024

class ProbeError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code

def require(condition: bool, code: str) -> None:
    if not condition:
        raise ProbeError(code)

def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

def fixed_file(path: Path, maximum: int) -> bytes:
    try:
        info = path.lstat()
    except OSError:
        raise ProbeError("pinned_file_missing") from None
    attrs = getattr(info, "st_file_attributes", 0)
    reparse = bool(attrs & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400))
    require(stat.S_ISREG(info.st_mode) and not stat.S_ISLNK(info.st_mode) and not reparse
            and info.st_nlink == 1, "pinned_file_type")
    require(0 < info.st_size <= maximum, "pinned_file_size")
    try:
        data = path.read_bytes()
    except OSError:
        raise ProbeError("pinned_file_read") from None
    require(len(data) == info.st_size and len(data) <= maximum, "pinned_file_changed")
    return data

def hosted_identity(env: dict[str, str] | None = None) -> dict[str, str]:
    env = os.environ if env is None else env
    expected = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
        "GITHUB_REPOSITORY": REPOSITORY, "GITHUB_REF": "refs/heads/main",
        "GITHUB_EVENT_NAME": "workflow_dispatch", "HOSTED_EXECUTION_AUTHORIZED": "true",
        "CONFIRM_NGL_RUNTIME_PROBE": "true",
    }
    require(all(env.get(key) == value for key, value in expected.items()), "hosted_manual_identity_gate")
    source = env.get("GITHUB_SHA", "").lower()
    require(re.fullmatch(r"[a-f0-9]{40}", source) is not None
            and env.get("EXPECTED_SOURCE_COMMIT", "").lower() == source, "source_commit_gate")
    require(env.get("GITHUB_WORKFLOW_REF") == f"{REPOSITORY}/{WORKFLOW_PATH}@refs/heads/main",
            "workflow_ref_gate")
    workspace = env.get("GITHUB_WORKSPACE", "")
    require(workspace and Path(workspace).is_absolute(), "workspace_path_gate")
    return {"repository": REPOSITORY, "sourceCommit": source,
            "workflowRef": env["GITHUB_WORKFLOW_REF"]}

def load_fixture(root: Path) -> tuple[dict, bytes]:
    raw = fixed_file(root / FIXTURE_PATH, 64 * 1024)
    require(len(raw) == FIXTURE_BYTES and digest(raw) == FIXTURE_SHA256, "fixture_pin")
    try:
        fixture = json.loads(raw.decode("utf-8", "strict"))
    except (UnicodeError, json.JSONDecodeError):
        raise ProbeError("fixture_json") from None
    require(isinstance(fixture, dict) and fixture.get("schema") == "molstar-tmalign-runtime-probe-fixtures/v1"
            and fixture.get("state") == "candidate-inputs-only-not-runtime-validated", "fixture_identity")
    cases = fixture.get("cases")
    ids = ["1crn-ca-self", "1crn-ca-rigid-z90-translation"]
    require(isinstance(cases, list) and len(cases) == 2
            and [case.get("id") for case in cases] == ids, "fixture_case_ids")
    for case in cases:
        for side in ("reference", "moving"):
            points = case.get(side, {}).get("coordinatesAngstrom")
            require(isinstance(points, list) and len(points) == 46, "fixture_point_count")
            for point in points:
                require(isinstance(point, list) and len(point) == 3
                        and all(type(value) in (int, float) and math.isfinite(value) and abs(value) <= 200
                                for value in point), "fixture_coordinate_shape_or_value")
        expected = case.get("expected")
        require(isinstance(expected, dict) and expected.get("lengthA") == 46 and expected.get("lengthB") == 46
                and expected.get("idealTmScoreA") == 1.0 and expected.get("idealTmScoreB") == 1.0
                and expected.get("idealAlignedRmsdAngstrom") == 0.0, "fixture_analytical_expectation")
    require(cases[0]["reference"]["coordinatesAngstrom"] == cases[0]["moving"]["coordinatesAngstrom"],
            "self_control_mismatch")
    for a, b in zip(cases[1]["reference"]["coordinatesAngstrom"],
                    cases[1]["moving"]["coordinatesAngstrom"], strict=True):
        require(abs(b[0] - (-a[1] + 11)) <= 1e-9 and abs(b[1] - (a[0] - 7)) <= 1e-9
                and abs(b[2] - (a[2] + 4)) <= 1e-9, "rigid_control_mismatch")
    return fixture, raw

def load_owned_inspector(root: Path) -> dict:
    path = root / "scripts" / "ngl-static-inspection.py"
    raw = fixed_file(path, 2 * 1024 * 1024)
    require(len(raw) == INSPECTOR_BYTES and digest(raw) == INSPECTOR_SHA256, "inspector_pin")
    try:
        namespace = runpy.run_path(str(path), run_name="ngl_static_inspector_definitions_only")
    except Exception:
        raise ProbeError("inspector_definitions_unavailable") from None
    required = ("fetch_pinned_archive", "sri_matches", "bounded_gzip_expand", "index_tar_members",
                "read_member_bytes")
    require(all(callable(namespace.get(name)) for name in required), "inspector_api")
    require(namespace.get("PACKAGE_URL") == PACKAGE_URL and namespace.get("PACKAGE_SRI") == PACKAGE_SRI
            and namespace.get("ENTRY_PATHS") == (EXPECTED_ENTRY_PATH,), "inspector_constants")
    return namespace

def normal_directory(path: Path, expected_parent: Path | None = None) -> Path:
    try:
        info = path.lstat()
    except OSError:
        raise ProbeError("output_directory_missing") from None
    attrs = getattr(info, "st_file_attributes", 0)
    reparse = bool(attrs & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400))
    require(stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode) and not reparse,
            "output_directory_type")
    resolved = path.resolve(strict=True)
    if expected_parent is not None:
        require(resolved.parent == expected_parent, "output_parent")
    return resolved

def safe_output(root: Path) -> Path:
    runtime = root / ".runtime"
    if runtime.exists():
        normal_directory(runtime, root)
    else:
        runtime.mkdir(mode=0o700)
        normal_directory(runtime, root)
    target = runtime / "ngl-superposition-runtime-probe"
    target.mkdir(mode=0o700, exist_ok=False)
    return normal_directory(target, runtime.resolve(strict=True))

def write_new(path: Path, data: bytes) -> None:
    with path.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())

def write_report(out: Path, report: dict) -> None:
    encoded = (json.dumps(report, ensure_ascii=True, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")
    require(len(encoded) <= MAX_REPORT_BYTES, "report_limit")
    write_new(out / "report.json", encoded)

def stage(root: Path, out: Path, identity: dict[str, str], fixture: dict, fixture_bytes: bytes) -> dict:
    inspector = load_owned_inspector(root)
    try:
        deadline = time.monotonic() + 180
        raw = inspector["fetch_pinned_archive"](deadline)
        require(len(raw) == EXPECTED_ARCHIVE_BYTES, "archive_size")
        require(inspector["sri_matches"](raw, PACKAGE_SRI), "archive_sri")
        require(digest(raw) == EXPECTED_ARCHIVE_SHA256, "archive_sha256")
        expanded = inspector["bounded_gzip_expand"](raw)
        archive, members, inventory = inspector["index_tar_members"](
            expanded, expected_files=EXPECTED_FILE_COUNT,
            expected_unpacked_bytes=EXPECTED_UNPACKED_BYTES, member_size_cap=24 * 1024 * 1024)
        try:
            require(inventory.get("fileCount") == EXPECTED_FILE_COUNT
                    and inventory.get("unpackedBytes") == EXPECTED_UNPACKED_BYTES, "archive_inventory")
            entry = inspector["read_member_bytes"](archive, members, EXPECTED_ENTRY_PATH, 1024 * 1024)
            license_bytes = inspector["read_member_bytes"](archive, members, "LICENSE", 16 * 1024)
        finally:
            archive.close()
    except ProbeError:
        raise
    except Exception:
        raise ProbeError("bounded_package_inspection_failed") from None
    require(len(entry) == EXPECTED_ENTRY_BYTES and digest(entry) == EXPECTED_ENTRY_SHA256, "entry_pin")
    require(len(license_bytes) == EXPECTED_LICENSE_BYTES and digest(license_bytes) == EXPECTED_LICENSE_SHA256,
            "license_pin")
    vendor = out / "vendor"
    vendor.mkdir(mode=0o700, exist_ok=False)
    write_new(vendor / "ngl.esm.js", entry)
    write_new(vendor / "LICENSE", license_bytes)
    return {
        "schema": "crystaldeveloper.ngl-superposition-runtime-probe.v1",
        "state": "exact-ngl-entry-and-license-staged-browser-probe-pending",
        "sourceCommit": identity["sourceCommit"],
        "package": {"name": PACKAGE_NAME, "version": PACKAGE_VERSION,
                    "archiveBytes": len(raw), "archiveSha256": EXPECTED_ARCHIVE_SHA256,
                    "sriVerifiedBeforeDecompression": True, "rawArchivePersisted": False,
                    "packageInstalled": False},
        "entry": {"path": EXPECTED_ENTRY_PATH, "bytes": len(entry), "sha256": digest(entry),
                  "fileWasStagedUnchanged": True},
        "license": {"path": "LICENSE", "bytes": len(license_bytes), "sha256": digest(license_bytes),
                    "originalMitProsePinMatches": True,
                    "packageAndBundleLicenseApplicability": "unresolved"},
        "fixture": {"path": FIXTURE_PATH, "bytes": len(fixture_bytes), "sha256": FIXTURE_SHA256,
                    "caseIds": [case["id"] for case in fixture["cases"]],
                    "pointCount": 46, "coordinatesIncluded": False,
                    "unitsBasis": "PDB-derived numeric inputs; NGL unit semantics undocumented; residuals use input coordinate units"},
        "staticEvidence": {"publicSuperpositionObserved": True, "publicSuperposeObserved": True,
                           "exportScanComplete": False, "staticExternalImportsObserved": 0,
                           "unresolvedStaticEdgesObserved": 1, "dependencyClosureComplete": False},
        "packageCodeExecuted": False, "browserExecuted": False,
        "solverQualified": False, "routeAdmitted": False,
        "limits": {"onlyEntryAndFullLicenseStaged": True, "rawArchivePersisted": False,
                   "packageInstalled": False, "packageCodeExecuted": False,
                   "runtimeOrScientificQualification": False,
                   "algorithmSpecificLicenseClaim": "none-inferred"},
    }

def main() -> int:
    out = None
    try:
        identity = hosted_identity()
        root = Path(__file__).resolve().parents[1]
        workspace = Path(os.environ["GITHUB_WORKSPACE"]).resolve(strict=True)
        require(root == workspace, "workspace_identity")
        fixture, fixture_bytes = load_fixture(root)
        out = safe_output(root)
        report = stage(root, out, identity, fixture, fixture_bytes)
        write_report(out, report)
        print(json.dumps({"state": report["state"], "stagedEntry": EXPECTED_ENTRY_PATH,
                          "solverQualified": False}, separators=(",", ":")))
        return 0
    except Exception as exc:
        code = exc.code if isinstance(exc, ProbeError) else "stage_failed"
        failure = {"schema": "crystaldeveloper.ngl-superposition-runtime-probe.v1",
                   "state": "ngl-staging-failed", "failureCode": code,
                   "sourceCommit": os.environ.get("GITHUB_SHA", "")[:40],
                   "packageCodeExecuted": False, "rawArchivePersisted": False,
                   "solverQualified": False, "routeAdmitted": False}
        if out is None:
            print(json.dumps({"state": "ngl-staging-failed-before-report",
                              "failureCode": code}, separators=(",", ":")))
            return 1
        write_report(out, failure)
        print(json.dumps({"state": failure["state"], "failureCode": code,
                          "solverQualified": False}, separators=(",", ":")))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
