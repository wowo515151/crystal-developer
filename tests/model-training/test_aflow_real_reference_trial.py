"""First-party pure-stdlib checks for the bounded AFLOW reference trial."""

from __future__ import annotations

import json
import contextlib
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock


SOURCE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(SOURCE / "model-pipeline"))
import aflow_real_reference_trial as trial  # noqa: E402


class RealReferenceTrialTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.records, cls.hashes = trial._record_index()

    def test_exact_six_canonical_record_bindings(self) -> None:
        self.assertEqual(len(trial.RECORDS), 6)
        self.assertEqual(set(self.records), {row["id"] for row in trial.RECORDS})
        for spec in trial.RECORDS:
            self.assertEqual(self.hashes[spec["id"]]["observed"], spec["canonical"])

    def test_poscar_is_whole_site_sorted_and_lattice_preserved(self) -> None:
        record = self.records["JVASP-23862"]
        poscar, binding_hash = trial._poscar_and_binding(record)
        rows = poscar.decode("ascii").splitlines()
        self.assertEqual(rows[1], "1.0")
        self.assertEqual(rows[2:5], ["  ".join(trial._fmt(x) for x in row)
                                     for row in record["lattice"]["vectors"]])
        self.assertEqual(rows[5], "Cl  Na")
        self.assertEqual(rows[6], "1  1")
        self.assertEqual(rows[7], "Direct")
        self.assertEqual(rows[8], "  ".join(trial._fmt(x) for x in record["sites"][1]["fractional"]))
        self.assertEqual(rows[9], "  ".join(trial._fmt(x) for x in record["sites"][0]["fractional"]))
        self.assertEqual(len(binding_hash), 64)
        self.assertEqual(trial._digest(poscar), trial._digest(trial._poscar_and_binding(record)[0]))

    def test_rejects_unsupported_occupancy_and_periodicity(self) -> None:
        record = json.loads(json.dumps(self.records["JVASP-23862"]))
        record["sites"][0]["species"][0]["occupancy"] = 0.5
        with self.assertRaisesRegex(ValueError, "site-species-unsupported"):
            trial._poscar_and_binding(record)
        record = json.loads(json.dumps(self.records["JVASP-23862"]))
        record["periodic"] = [True, True, False]
        with self.assertRaisesRegex(ValueError, "periodicity-unsupported"):
            trial._poscar_and_binding(record)

    def test_exact_full_label_contract_and_malformed_output(self) -> None:
        valid = json.dumps([{
            "structure_representative": {"name": "AFLOW built-in representative"},
            "structures_duplicate": [
                {"name": "AB_cF8_225_a_b-001", "misfit": 0.0},
                {"name": "prefix/AB_cP2_221_a_b-002", "misfit": 0.03},
            ],
        }])
        names = trial._parse_matches(valid)
        self.assertIn("AB_cF8_225_a_b-001", names)
        self.assertNotIn("AB_cP2_221_a_b-002", names)
        self.assertIsNone(trial._parse_matches("{}"))
        self.assertIsNone(trial._parse_matches("not-json"))

    def test_policy_freezes_catalog_and_prohibits_private_dossier_dependency(self) -> None:
        policy = json.loads(trial.POLICY.read_text(encoding="utf-8"))
        self.assertEqual(policy["method"]["catalog"], "aflow")
        self.assertIn("--catalog=aflow", policy["method"]["primaryCommand"])
        self.assertNotIn("dossier", policy["provenance"])
        self.assertEqual(policy["bounds"]["cliCalls"], 6)

    def test_required_source_hash_inputs_cannot_be_silently_skipped(self) -> None:
        with mock.patch.object(trial, "SOURCE_FILES", trial.SOURCE_FILES + ("missing-required-file.json",)):
            with self.assertRaisesRegex(FileNotFoundError, "required-source-files-missing"):
                trial._source_hashes()

    def test_workflow_is_manual_pinned_and_network_isolated(self) -> None:
        workflow = (SOURCE / ".github/workflows/aflow-real-reference.yml").read_text(encoding="utf-8")
        self.assertIn("workflow_dispatch", workflow)
        self.assertIn("actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803", workflow)
        self.assertIn("actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f", workflow)
        self.assertIn("unshare --net", workflow)
        self.assertIn("setpriv", workflow)
        self.assertIn("--catalog=aflow", trial.POLICY.read_text(encoding="utf-8"))
        self.assertNotIn("--compare2database", workflow)

    def _run_mocked_main(self, unknown_first: bool = False) -> tuple[int, dict[str, object], list[Path]]:
        identity = {
            "repository": "wowo515151/crystal-developer",
            "commit": "a" * 40,
            "ref": "refs/heads/main",
            "runId": "12345",
            "runAttempt": "1",
            "runnerOS": "Linux",
            "runnerArchitecture": "X64",
            "uid": 1001,
            "euid": 1001,
            "gid": 1001,
            "pythonVersion": "3.13.0",
            "pythonImplementation": "CPython",
        }
        extracted_dirs: list[Path] = []
        extraction_commands: list[list[str]] = []
        input_calls: list[tuple[Path, Path]] = []
        input_results = {}
        for spec in trial.RECORDS:
            if unknown_first and spec["id"] == trial.RECORDS[0]["id"]:
                input_results[spec["id"]] = {
                    "state": "malformed-or-empty-json", "callAttempted": True,
                    "candidateHit": None, "contrastHit": None,
                }
            else:
                input_results[spec["id"]] = {
                    "state": "candidate-label-hit", "callAttempted": True,
                    "candidateHit": True, "contrastHit": False,
                }

        def extract_stub(command: list[str], **kwargs: object) -> subprocess.CompletedProcess:
            self.assertEqual(command[0:2], ["dpkg-deb", "-x"])
            extraction_commands.append(command)
            destination = Path(command[-1])
            executable = destination / "usr/lib/aflow/aflow"
            executable.parent.mkdir(parents=True)
            executable.write_bytes(b"synthetic non-executable placeholder")
            extracted_dirs.append(destination)
            return subprocess.CompletedProcess(command, 0, b"", b"")

        def input_stub(executable: Path, poscar: Path, home: Path, deadline: float) -> dict[str, object]:
            self.assertTrue(executable.is_file())
            self.assertIn(executable.as_posix().split("/pkg/")[-1], trial.EXECUTABLE_PATHS)
            self.assertTrue(poscar.is_file())
            input_calls.append((executable, poscar))
            record_id = poscar.stem.removeprefix("record-")
            return input_results[record_id]

        with tempfile.TemporaryDirectory(prefix="aflow-reference-main-test-") as test_tmp:
            report_path = Path(test_tmp) / "report.json"
            deb_path = Path(test_tmp) / "synthetic-pinned.deb"
            deb_bytes = b"synthetic pinned artifact metadata test only"
            deb_path.write_bytes(deb_bytes)
            stdout = io.StringIO()
            runtime_mock = mock.Mock(return_value=(identity, None))
            metadata_mock = mock.Mock(return_value=(
                {"Package": "aflow", "Version": "4.1.0", "Architecture": "amd64"}, [], None))
            extraction_mock = mock.Mock(side_effect=extract_stub)
            input_mock = mock.Mock(side_effect=input_stub)
            runtime_patch = mock.patch.object(trial.common, "_runtime_identity", runtime_mock)
            metadata_patch = mock.patch.object(trial.common, "_deb_metadata", metadata_mock)
            extraction_patch = mock.patch.object(trial.subprocess, "run", extraction_mock)
            input_patch = mock.patch.object(trial, "_run_input", input_mock)
            patches = (
                mock.patch.object(trial, "REPORT", report_path), runtime_patch, metadata_patch,
                extraction_patch, input_patch, mock.patch.object(trial.common, "resource", object()),
                mock.patch.object(trial.os, "access", return_value=True),
                mock.patch.object(sys, "argv", ["aflow_real_reference_trial.py", "--deb", str(deb_path), "--network-isolation", "netns"]),
            )
            with contextlib.ExitStack() as stack:
                for patcher in patches:
                    stack.enter_context(patcher)
                with contextlib.redirect_stdout(stdout):
                    with self.assertRaises(SystemExit) as raised:
                        trial.main()
            report = json.loads(report_path.read_text(encoding="utf-8"))
            self.assertEqual(report["sourceHashes"].keys(), set(trial.SOURCE_FILES))
            for name in trial.SOURCE_FILES:
                self.assertEqual(report["sourceHashes"][name], trial._digest((trial.ROOT / name).read_bytes()))
            self.assertEqual(report["sourceRepository"], identity["repository"])
            self.assertEqual(report["sourceCommit"], identity["commit"])
            self.assertEqual(report["sourceRef"], identity["ref"])
            self.assertEqual(report["workflowRunId"], identity["runId"])
            self.assertEqual(report["workflowRunAttempt"], identity["runAttempt"])
            runtime_mock.assert_called_once_with("netns")
            metadata_mock.assert_called_once_with(deb_path)
            extraction_mock.assert_called_once()
            self.assertEqual(extraction_commands[0][:3], ["dpkg-deb", "-x", str(deb_path)])
            self.assertEqual(input_mock.call_count, 6)
            self.assertEqual(len(input_calls), 6)
            self.assertEqual(report["artifact"]["sha256Observed"], trial._digest(deb_bytes))
            self.assertEqual(report["artifact"]["bytesObserved"], len(deb_bytes))
            self.assertEqual(report["artifact"]["executablePath"], "usr/lib/aflow/aflow")
            self.assertEqual(report["cliCallsAttempted"], 6)
            self.assertEqual(len(report["records"]), 6)
            self.assertEqual(len(report["contrasts"]), 3)
            self.assertFalse(extracted_dirs[0].parent.exists(), "temporary package extraction was not cleaned up")
            return int(raised.exception.code), report, extracted_dirs

    def test_mocked_main_binds_run_hashes_records_and_cleans_extraction(self) -> None:
        exit_code, report, _ = self._run_mocked_main()
        self.assertEqual(exit_code, 0)
        self.assertTrue(report["expectationsAllObserved"])
        self.assertEqual(report["counts"]["candidateHits"], 6)
        self.assertEqual(report["counts"]["contrastPassed"], 3)
        self.assertTrue(all(item["state"] == "expected-labels-and-exclusions-observed"
                            for item in report["contrasts"]))

    def test_mocked_main_fails_closed_for_unknown_reference(self) -> None:
        exit_code, report, _ = self._run_mocked_main(unknown_first=True)
        self.assertEqual(exit_code, 1)
        self.assertFalse(report["expectationsAllObserved"])
        self.assertEqual(report["counts"]["unknownRecords"], 1)
        self.assertEqual(report["counts"]["contrastUnknown"], 1)
        self.assertEqual(report["records"][0]["candidateLabelHit"], None)


if __name__ == "__main__":
    unittest.main()
