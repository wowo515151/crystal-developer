import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("sci_form_notice_inventory", Path(__file__).with_name("sci-form-notice-inventory.py"))
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
InventoryFailure = MODULE.InventoryFailure
REGISTRY_SOURCE = MODULE.REGISTRY_SOURCE
inspect_crate_archive = MODULE.inspect_crate_archive
parse_locked_packages = MODULE.parse_locked_packages
safe_member_path = MODULE.safe_member_path
assert_hosted_manual_identity = MODULE.assert_hosted_manual_identity
PinnedFetcher = MODULE.PinnedFetcher
canonical_report_path = MODULE.canonical_report_path
build_report = MODULE.build_report
finalize_report_failure = MODULE.finalize_report_failure
write_bounded_report = MODULE.write_bounded_report


def archive_bytes(files):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        for name, content in files.items():
            data = content if isinstance(content, bytes) else content.encode("utf-8")
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    return output.getvalue()


class SciFormNoticeInventoryTests(unittest.TestCase):
    def test_lock_parser_verifies_registry_checksum_and_reports_other_sources_without_following(self):
        checksum = "a" * 64
        lock = f'''version = 3
[[package]]
name = "wasm-bindgen-rayon"
version = "1.3.0"
source = "{REGISTRY_SOURCE}"
checksum = "{checksum}"

[[package]]
name = "sci-form"
version = "2.3.0"

[[package]]
name = "git-helper"
version = "0.1.0"
source = "git+https://example.invalid/repo?rev=deadbeef#deadbeef"
'''.encode()
        registry, other = parse_locked_packages(lock)
        self.assertEqual(registry, [{"name": "wasm-bindgen-rayon", "version": "1.3.0", "checksum": checksum}])
        self.assertEqual([entry["sourceKind"] for entry in other], ["workspace-or-path; no remote fetched", "git; no remote fetched"])
        self.assertEqual(other[1]["sourceHost"], "example.invalid")
        self.assertEqual(other[1]["sourcePath"], "/repo")
        self.assertNotIn("rev=", json.dumps(other))

    def test_archive_returns_only_hash_bound_text_metadata(self):
        text = "Apache License\nVersion 2.0\nOriginal notice text.\n"
        data = archive_bytes({"wasm-bindgen-rayon-1.3.0/LICENSE": text, "wasm-bindgen-rayon-1.3.0/src/lib.rs": "fn main() {}"})
        result = inspect_crate_archive(data, "wasm-bindgen-rayon", "1.3.0", hashlib.sha256(data).hexdigest())
        self.assertEqual(result["licenseCandidates"], [{
            "path": "wasm-bindgen-rayon-1.3.0/LICENSE",
            "bytes": len(text.encode()),
            "sha256": hashlib.sha256(text.encode()).hexdigest(),
            "category": "text_candidate",
            "contentMarkers": {"apacheLicenseVersion2": True, "mitPermissionMarker": False, "copyrightMarker": False},
        }])
        encoded = json.dumps(result)
        self.assertNotIn(text, encoded)
        self.assertNotIn("fn main", encoded)
        self.assertIsNone(result["missingLicenseCategory"])

    def test_archive_reports_missing_license_text_and_rejects_unsafe_paths(self):
        data = archive_bytes({"demo-1.0.0/src/lib.rs": "fn main() {}"})
        result = inspect_crate_archive(data, "demo", "1.0.0", hashlib.sha256(data).hexdigest())
        self.assertEqual(result["missingLicenseCategory"], "no_license_notice_or_copyright_file")
        self.assertFalse(safe_member_path("../LICENSE"))
        self.assertFalse(safe_member_path("demo-1.0.0\\LICENSE"))
        unsafe = archive_bytes({"../escape/LICENSE": "not safe"})
        with self.assertRaisesRegex(InventoryFailure, "crate_member_path_rejected"):
            inspect_crate_archive(unsafe, "demo", "1.0.0", hashlib.sha256(unsafe).hexdigest())

    def test_archive_checksum_mismatch_fails_before_tar_inspection(self):
        data = archive_bytes({"demo-1.0.0/LICENSE": "MIT"})
        with self.assertRaisesRegex(InventoryFailure, "cargo_lock_archive_checksum_mismatch"):
            inspect_crate_archive(data, "demo", "1.0.0", "0" * 64)

    def test_download_hosts_are_fixed_and_redirects_are_disabled(self):
        fetcher = PinnedFetcher()
        with self.assertRaisesRegex(InventoryFailure, "pinned_https_host_rejected"):
            fetcher.fetch("https://attacker.invalid/crate", 1024)
        with self.assertRaisesRegex(InventoryFailure, "pinned_https_host_rejected"):
            fetcher.fetch("https://static.crates.io:443/crate", 1024)
        self.assertIsNone(MODULE.NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://static.crates.io/changed"))

    def test_manual_hosted_identity_gate_rejects_local_calls_before_network(self):
        with self.assertRaisesRegex(InventoryFailure, "hosted_runner_required"):
            assert_hosted_manual_identity({})

    def test_identity_requires_exact_project_branch_workflow_and_commit(self):
        commit = "a" * 40
        with tempfile.TemporaryDirectory() as folder:
            event_path = Path(folder) / "event.json"
            event_path.write_text(json.dumps({"repository": {"default_branch": "main"}}), encoding="utf-8")
            env = {
                "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
                "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
                "GITHUB_REPOSITORY": "wowo515151/crystal-developer", "GITHUB_EVENT_PATH": str(event_path),
                "GITHUB_REF": "refs/heads/main",
                "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/sci-form-notice-inspection.yml@refs/heads/main",
                "GITHUB_SHA": commit, "EXPECTED_SOURCE_COMMIT": commit,
                "RUNNER_TEMP": folder, "GITHUB_RUN_ID": "12345", "GITHUB_RUN_ATTEMPT": "1",
            }
            identity = assert_hosted_manual_identity(env)
            self.assertEqual(identity["sourceCommit"], commit)
            env["GITHUB_WORKFLOW_REF"] = "wowo515151/crystal-developer/.github/workflows/other.yml@refs/heads/main"
            with self.assertRaisesRegex(InventoryFailure, "exact_workflow_ref_required"):
                assert_hosted_manual_identity(env)

    def test_output_path_is_canonical_under_runner_temp_and_rejects_escape_or_symlink(self):
        with tempfile.TemporaryDirectory() as folder:
            temp = Path(folder) / "runner-temp"
            temp.mkdir()
            expected = temp / "sci-form-notice-inventory" / "report.json"
            self.assertEqual(Path(canonical_report_path(str(expected), str(temp))), expected.resolve(strict=False))
            with self.assertRaisesRegex(InventoryFailure, "report_path_outside_runner_temp"):
                canonical_report_path(str(Path(folder) / "elsewhere" / "report.json"), str(temp))
            traversed = temp / "sci-form-notice-inventory" / ".." / "outside" / "report.json"
            with self.assertRaisesRegex(InventoryFailure, "report_path_parent_component_rejected"):
                canonical_report_path(str(traversed), str(temp))
            link = temp / "sci-form-notice-inventory"
            original_is_symlink = Path.is_symlink
            def reports_link(candidate):
                return candidate == link or original_is_symlink(candidate)
            with patch.object(Path, "is_symlink", reports_link):
                with self.assertRaisesRegex(InventoryFailure, "report_path_symlink_parent_rejected"):
                    canonical_report_path(str(link / "report.json"), str(temp))

    def test_later_archive_failure_keeps_completed_package_metadata_and_distinguishes_missing_notices(self):
        license_text = "Apache License\nVersion 2.0\nCopyright 2026.\n"
        first_archive = archive_bytes({"wasm-bindgen-rayon-1.3.0/LICENSE-APACHE": license_text})
        first_checksum = hashlib.sha256(first_archive).hexdigest()
        second_archive = archive_bytes({"demo-no-license-1.0.0/src/lib.rs": "first-party synthetic fixture"})
        second_checksum = hashlib.sha256(second_archive).hexdigest()
        third_checksum = "b" * 64
        lock = f'''version = 3
[[package]]
name = "wasm-bindgen-rayon"
version = "1.3.0"
source = "{REGISTRY_SOURCE}"
checksum = "{first_checksum}"

[[package]]
name = "demo-no-license"
version = "1.0.0"
source = "{REGISTRY_SOURCE}"
checksum = "{second_checksum}"

[[package]]
name = "demo-fetch-fails"
version = "1.0.0"
source = "{REGISTRY_SOURCE}"
checksum = "{third_checksum}"
'''.encode()

        class FailsOnSecondPackage:
            def __init__(self):
                self.requests = 0
                self.total_bytes = 0

            def fetch(self, url, cap):
                self.requests += 1
                if self.requests == 1:
                    self.total_bytes += len(first_archive)
                    return first_archive
                if self.requests == 2:
                    self.total_bytes += len(second_archive)
                    return second_archive
                raise InventoryFailure("fetch", "http_status_or_redirect_rejected")

        progress = {}
        with patch.object(MODULE, "PinnedFetcher", FailsOnSecondPackage), patch.object(MODULE, "pinned_metadata", return_value=(lock, b"Permission is hereby granted, free of charge")):
            with self.assertRaises(InventoryFailure) as caught:
                build_report({}, progress)
        self.assertEqual(caught.exception.package, {"name": "demo-fetch-fails", "version": "1.0.0", "index": 3})
        identity = {"repository": "wowo515151/crystal-developer", "branch": "main", "sourceCommit": "a" * 40, "runId": "123", "runAttempt": "1"}
        failed = finalize_report_failure(progress, identity, caught.exception)
        self.assertEqual(failed["status"], "failed")
        self.assertEqual(failed["completion"]["plannedRegistryPackages"], 3)
        self.assertEqual(failed["completion"]["inspectedRegistryPackages"], 2)
        self.assertFalse(failed["completion"]["allRegistryPackagesInspected"])
        self.assertEqual(failed["summary"]["packagesWithMissingLicenseTextCandidates"], 1)
        self.assertEqual(failed["summary"]["missingLicenseCategories"], {"no_license_notice_or_copyright_file": 1})
        self.assertTrue(failed["summary"]["missingNoticesAreSeparateFromAcquisitionFailure"])
        self.assertEqual(failed["failureCategory"], "acquisition_or_validation")
        encoded = json.dumps(failed)
        self.assertNotIn("Apache License", encoded)
        self.assertNotIn("fn main", encoded)
        self.assertEqual(failed["registryPackages"][0]["name"], "wasm-bindgen-rayon")
        with tempfile.TemporaryDirectory() as folder:
            runner_temp = Path(folder) / "runner-temp"
            runner_temp.mkdir()
            report_path = canonical_report_path(str(runner_temp / "sci-form-notice-inventory" / "report.json"), str(runner_temp))
            write_bounded_report(report_path, failed)
            saved = json.loads(Path(report_path).read_text(encoding="utf-8"))
            self.assertEqual(saved["completion"]["plannedRegistryPackages"], 3)
            self.assertEqual(saved["completion"]["inspectedRegistryPackages"], 2)
            self.assertEqual(saved["failedPackage"]["name"], "demo-fetch-fails")


if __name__ == "__main__":
    unittest.main()
