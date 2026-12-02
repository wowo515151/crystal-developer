"""First-party invariant checks for the AFLOW synthetic trial controller."""

import importlib.util
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "cd_aflow_xtalfinder_trial_tests",
    ROOT / "model-pipeline/aflow_xtalfinder_synthetic_trial.py",
)
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


def json_groups(representatives, duplicates=None):
    duplicates = duplicates or {}
    groups = []
    for name in representatives:
        groups.append({
            "structure_representative": {"name": f"/tmp/fixture/{name}"},
            "structures_duplicate": [
                {"name": f"/tmp/fixture/{other}"} for other in duplicates.get(name, [])
            ],
        })
    return json.dumps(groups)


class AflowSyntheticTrialTests(unittest.TestCase):
    def _check_deb_dependency_metadata(self, fields, expected_failure):
        package = b"synthetic pinned-test bytes"
        with tempfile.TemporaryDirectory() as directory:
            deb = Path(directory) / "synthetic.deb"
            deb.write_bytes(package)
            metadata_output = "Package: aflow\nVersion: 4.1.0\nArchitecture: amd64\n" + fields
            metadata_result = Mock(returncode=0, stdout=metadata_output, stderr="")
            with patch.object(MODULE, "DEB_BYTES_EXPECTED", len(package)), \
                    patch.object(MODULE, "DEB_SHA256", hashlib.sha256(package).hexdigest()), \
                    patch.object(MODULE.subprocess, "run", return_value=metadata_result) as run:
                result = MODULE._deb_metadata(deb)
        self.assertEqual(result[2], expected_failure)
        return run, result

    def test_absent_optional_dependency_fields_allow_loader_trial_without_closure_claim(self):
        run, (metadata, dependencies, failure) = self._check_deb_dependency_metadata("", None)
        self.assertNotIn("Depends", metadata)
        self.assertNotIn("Pre-Depends", metadata)
        self.assertEqual(dependencies, [])
        self.assertIsNone(failure)
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0][0], "dpkg-deb")

    def test_malformed_present_dependency_is_refused_without_query_or_fetch(self):
        run, (metadata, dependencies, failure) = self._check_deb_dependency_metadata("Depends: libfoo[]\n", "dependency-syntax-unsupported")
        self.assertEqual(metadata["Depends"], "libfoo[]")
        self.assertEqual(dependencies, [])
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0][0], "dpkg-deb")

    def test_empty_present_dependency_field_is_not_treated_as_absent(self):
        _, (metadata, dependencies, failure) = self._check_deb_dependency_metadata("Depends: \n", "dependency-syntax-unsupported")
        self.assertIn("Depends", metadata)
        self.assertEqual(dependencies, [])
        self.assertEqual(failure, "dependency-syntax-unsupported")

    def test_fixture_set_is_deterministic_and_bounded(self):
        with tempfile.TemporaryDirectory() as left_temp, tempfile.TemporaryDirectory() as right_temp:
            left = MODULE._fixtures(Path(left_temp))
            right = MODULE._fixtures(Path(right_temp))
            self.assertEqual(set(left), set(right))
            self.assertEqual(len(left), 10)
            self.assertEqual(
                {key: path.read_bytes() for key, path in left.items()},
                {key: path.read_bytes() for key, path in right.items()},
            )
            self.assertEqual(len(MODULE.CASES), 8)
            self.assertEqual(len(MODULE.CASES) * len(MODULE.RELATIONS) * 2, 32)

    def test_pair_json_positive_means_one_representative_plus_one_duplicate(self):
        output = json_groups(["left.poscar"], {"left.poscar": ["right.poscar"]})
        self.assertIs(MODULE._group_outcome(output, "left.poscar", "right.poscar"), True)

    def test_two_separate_representatives_are_an_observed_nonmatch(self):
        output = json_groups(["left.poscar", "right.poscar"])
        self.assertIs(MODULE._group_outcome(output, "left.poscar", "right.poscar"), False)

    def test_unrecognized_or_incomplete_pair_json_stays_unknown(self):
        cases = [
            "not JSON",
            "[]",
            json_groups(["left.poscar"]),
            json_groups(["left.poscar", "extra.poscar"]),
            json.dumps([{"structure_representative": {"name": "left.poscar"}}]),
            json_groups(["left.poscar", "right.poscar"], {"left.poscar": ["right.poscar"]}),
        ]
        for output in cases:
            with self.subTest(output=output[:40]):
                self.assertIsNone(MODULE._group_outcome(output, "left.poscar", "right.poscar"))

    def test_child_output_limit_has_hard_boundary(self):
        limit = MODULE.MAX_OUTPUT_BYTES
        self.assertFalse(MODULE._output_limit_hit(limit - 1, limit - 1))
        self.assertTrue(MODULE._output_limit_hit(limit, 0))
        self.assertTrue(MODULE._output_limit_hit(0, limit + 1))

    def test_runtime_guard_requires_hosted_identity_nonroot_uid_netns_and_no_caps(self):
        environment = {
            "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
            "RUNNER_ARCH": "X64", "GITHUB_REPOSITORY": "synthetic-owner/CrystalDeveloper",
            "GITHUB_SHA": "a" * 40, "GITHUB_REF": "refs/heads/main",
            "AFLOW_EXPECTED_REF": "refs/heads/main", "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_RUN_ID": "123", "GITHUB_RUN_ATTEMPT": "1", "HOSTED_EXECUTION_AUTHORIZED": "true",
            "AFLOW_EXPECTED_UID": "1001", "AFLOW_EXPECTED_GID": "123",
            "AFLOW_HOST_NETNS": "net:[10]",
        }
        caps_zero = "0000000000000000"
        state = {"CapInh": caps_zero, "CapPrm": caps_zero, "CapEff": caps_zero,
                 "CapBnd": caps_zero, "CapAmb": caps_zero, "NoNewPrivs": "1",
                 "networkNamespace": "net:[20]"}
        with patch.dict(MODULE.os.environ, environment, clear=True), \
                patch.object(MODULE, "_linux_security_identity", return_value=state), \
                patch.object(MODULE, "resource", object()), \
                patch.object(MODULE.os, "getuid", return_value=1001, create=True), \
                patch.object(MODULE.os, "geteuid", return_value=1001, create=True), \
                patch.object(MODULE.os, "getgid", return_value=123, create=True):
            observed, failure = MODULE._runtime_identity("netns")
        self.assertIsNone(failure)
        self.assertEqual(observed["uid"], 1001)

        state_with_caps = dict(state, CapEff="0000000000000001")
        with patch.dict(MODULE.os.environ, environment, clear=True), \
                patch.object(MODULE, "_linux_security_identity", return_value=state_with_caps), \
                patch.object(MODULE, "resource", object()), \
                patch.object(MODULE.os, "getuid", return_value=1001, create=True), \
                patch.object(MODULE.os, "geteuid", return_value=1001, create=True), \
                patch.object(MODULE.os, "getgid", return_value=123, create=True):
            _, failure = MODULE._runtime_identity("netns")
        self.assertEqual(failure, "hosted-runtime-identity-guard")

    def test_pair_invocation_uses_two_files_and_errors_remain_unknown(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            left = root / "left.poscar"
            right = root / "right.poscar"
            left.write_text("synthetic", encoding="ascii")
            right.write_text("synthetic", encoding="ascii")
            deadline = MODULE.time.monotonic() + 30
            with patch.object(MODULE, "_capture_bounded", return_value={
                "state": "exited", "returnCode": 0,
                "stdout": json_groups(["left.poscar"], {"left.poscar": ["right.poscar"]}),
                "elapsedSeconds": 0.01, "callAttempted": True,
            }) as run:
                result = MODULE._run_pair(root / "aflow", left, right, MODULE.RELATIONS[0], deadline, root)
            argument = run.call_args.args[0][1]
            self.assertTrue(argument.startswith("--compare_materials="))
            self.assertEqual(argument.split("=", 1)[1].split(","), [str(left), str(right)])
            self.assertIs(result["observed"], True)
            with patch.object(MODULE, "_capture_bounded", return_value={"state": "output-limit", "callAttempted": True}):
                failed = MODULE._run_pair(root / "aflow", left, right, MODULE.RELATIONS[1], deadline, root)
            self.assertIsNone(failed["observed"])
            self.assertEqual(failed["state"], "output-limit")

    def test_workflow_uses_reviewed_pins_default_branch_guard_and_report_only(self):
        workflow = (ROOT / ".github/workflows/aflow-xtalfinder-v4.1-synthetic-pair-trial.yml").read_text()
        pins = json.loads((ROOT / "policy/action-pins.json").read_text())
        by_repository = {row["repository"]: row["commit"] for row in pins["actions"]}
        self.assertIn("permissions: {}", workflow)
        self.assertIn("github.run_attempt == 1", workflow)
        self.assertIn("github.event.repository.default_branch", workflow)
        self.assertIn("vars.HOSTED_EXECUTION_AUTHORIZED == 'true'", workflow)
        self.assertIn(f"actions/checkout@{by_repository['actions/checkout']}", workflow)
        self.assertIn(f"actions/upload-artifact@{by_repository['actions/upload-artifact']}", workflow)
        self.assertIn("path: aflow-xtalfinder-synthetic-evidence/report.json", workflow)
        self.assertIn("setpriv", workflow)
        self.assertNotIn(".source/", workflow)
        self.assertNotIn("apt install", workflow)

    def test_capture_uses_file_limit_and_new_process_group(self):
        fake_process = Mock()
        fake_process.pid = 101
        fake_process.wait.return_value = 0

        def fake_popen(command, **kwargs):
            kwargs["stdout"].write(b"bounded")
            return fake_process

        with tempfile.TemporaryDirectory() as directory, patch.object(MODULE.subprocess, "Popen", side_effect=fake_popen) as popen:
            result = MODULE._capture_bounded(["synthetic"], Path(directory), {"PATH": ""}, 1)
        self.assertEqual(result["state"], "exited")
        self.assertEqual(result["stdout"], "bounded")
        self.assertTrue(result["callAttempted"])
        self.assertTrue(popen.call_args.kwargs["start_new_session"])
        self.assertIs(popen.call_args.kwargs["preexec_fn"], MODULE._set_child_file_limit)

    def test_child_limits_disable_core_files_and_cap_each_output_stream(self):
        fake_resource = Mock()
        fake_resource.RLIMIT_FSIZE = 1
        fake_resource.RLIMIT_CORE = 2
        with patch.object(MODULE, "resource", fake_resource):
            MODULE._set_child_file_limit()
        self.assertEqual(fake_resource.setrlimit.call_args_list[0].args,
                         (1, (MODULE.MAX_OUTPUT_BYTES, MODULE.MAX_OUTPUT_BYTES)))
        self.assertEqual(fake_resource.setrlimit.call_args_list[1].args, (2, (0, 0)))

    def test_timeout_kills_the_process_group_and_remains_unknown(self):
        fake_process = Mock()
        fake_process.pid = 202
        fake_process.wait.side_effect = [subprocess.TimeoutExpired("synthetic", 1), 0]

        with tempfile.TemporaryDirectory() as directory, \
                patch.object(MODULE.subprocess, "Popen", return_value=fake_process), \
                patch.object(MODULE, "_kill_process_group") as kill_group:
            result = MODULE._capture_bounded(["synthetic"], Path(directory), {"PATH": ""}, 1)
        self.assertEqual(result["state"], "call-timeout")
        self.assertIsNone(result.get("returnCode"))
        kill_group.assert_called_once_with(202)
        self.assertTrue(result["callAttempted"])

    def test_process_group_kill_uses_posix_group_signal(self):
        with patch.object(MODULE.os, "name", "posix"), \
                patch.object(MODULE.os, "killpg", create=True) as killpg, \
                patch.object(MODULE.signal, "SIGKILL", 9, create=True):
            MODULE._kill_process_group(303)
        killpg.assert_called_once_with(303, 9)


if __name__ == "__main__":
    unittest.main()
