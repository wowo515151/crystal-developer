import importlib.util
import inspect
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[2] / "model-pipeline" / "onnx_wasm_synthetic_export.py"
spec = importlib.util.spec_from_file_location("onnx_wasm_synthetic_export", SCRIPT)
exporter = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(exporter)
ACQUIRE = Path(__file__).resolve().parents[2] / "model-pipeline" / "onnx_wasm_pilot_acquire.py"
acquire_spec = importlib.util.spec_from_file_location("onnx_wasm_pilot_acquire", ACQUIRE)
acquirer = importlib.util.module_from_spec(acquire_spec)
assert acquire_spec.loader is not None
acquire_spec.loader.exec_module(acquirer)


class SyntheticExportHelpers(unittest.TestCase):
    def test_process_namespace_metadata_accepts_loopback_only_and_no_routes(self):
        dev = (
            "Inter-| Receive | Transmit\n"
            " face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n"
            "    lo: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n"
        )
        route = "Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n"
        requested = []
        def read_file(name):
            requested.append(name)
            return {"dev": dev, "route": route}[name]
        result = exporter.inspect_process_network_namespace(read_file)
        self.assertEqual(requested, ["dev", "route"])
        self.assertEqual(result["networkInterfacesSource"], "/proc/self/net/dev")
        self.assertEqual(result["ipv4RoutesSource"], "/proc/self/net/route")
        self.assertEqual(result["interfaceCount"], 1)
        self.assertEqual(result["nonLoopbackInterfaces"], 0)
        self.assertEqual(result["ipv4Routes"], 0)
        self.assertNotIn("/sys/class/net", inspect.getsource(exporter.verify_isolated_hosted_execution))

    def test_process_namespace_metadata_refuses_interfaces_routes_and_malformed_files(self):
        dev = (
            "Inter-| Receive | Transmit\n"
            " face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n"
            "    lo: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n"
        )
        route = "Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n"
        nonloopback = dev + "  eth0: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n"
        route_row = route + "eth0 00000000 0102A8C0 0003 0 0 100 00000000 0 0 0\n"
        cases = [
            (nonloopback, route, "network-interfaces-present"),
            (dev, route_row, "network-routes-present"),
            ("", route, "network-interface-metadata-invalid"),
            (dev[:-1], route, "network-interface-metadata-invalid"),
            (dev.replace("0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0", "0 0", 1), route,
             "network-interface-metadata-invalid"),
            (dev, route[:-1], "network-route-metadata-invalid"),
            (dev, route + "malformed\n", "network-route-metadata-invalid"),
        ]
        for observed_dev, observed_route, expected in cases:
            with self.subTest(expected=expected, dev=observed_dev[-20:], route=observed_route[-20:]):
                with self.assertRaisesRegex(RuntimeError, expected):
                    exporter.inspect_process_network_namespace(lambda name: {"dev": observed_dev, "route": observed_route}[name])

    def test_failure_receipt_uses_only_allowlisted_network_failure_code(self):
        progress = exporter.RunProgress()
        error = RuntimeError("network-routes-present")
        record = exporter.build_failure_record(error, progress)
        self.assertEqual(record["failureCode"], "network-routes-present")
        self.assertFalse(record["exceptionMessageIncluded"])
        self.assertNotIn("routes-present", json.dumps({key: value for key, value in record.items() if key != "failureCode"}))
        arbitrary = exporter.build_failure_record(RuntimeError("private interface enp3s0"), progress)
        self.assertIsNone(arbitrary["failureCode"])

    def test_safe_json_helper_writes_bounded_deterministic_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "report.json"
            exporter.write_json(report, {"b": 2, "a": 1})
            self.assertEqual(json.loads(report.read_text()), {"a": 1, "b": 2})
            self.assertLessEqual(report.stat().st_size, exporter.MAX_REPORT_BYTES)

    def test_safe_json_helper_rejects_oversized_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(RuntimeError, "report-limit"):
                exporter.write_json(Path(directory) / "report.json", {"payload": "x" * 64}, 16)

    def test_model_byte_limit_is_finite(self):
        self.assertEqual(exporter.MAX_MODEL_BYTES, 2 * 1024 * 1024)

    def test_shared_private_model_path_contract(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            private = root / "crystal-onnx-wasm-run" / "private"
            private.mkdir(parents=True)
            self.assertEqual(exporter.validate_private_output_directory(private, root), private)
            with self.assertRaisesRegex(RuntimeError, "temporary-path-out-of-scope"):
                exporter.validate_private_output_directory(root / "private", root)
        policy = json.loads((SCRIPT.parent / "onnx-wasm-pilot-policy.json").read_text(encoding="utf-8"))
        self.assertEqual(policy["bounds"]["privateDirectoryRelative"], "crystal-onnx-wasm-run/private")
        node_runner = (SCRIPT.parent / "onnx-wasm-pilot" / "run-synthetic-adapter.mjs").read_text(encoding="utf-8")
        self.assertIn("policy.bounds.privateDirectoryRelative", node_runner)
        workflow = (SCRIPT.parents[1] / ".github" / "workflows" / "onnx-wasm-synthetic-pilot.yml").read_text(encoding="utf-8")
        self.assertIn('mkdir -m 700 "$pilot_dir/private"', workflow)

    def test_exact_complete_wheel_closure_and_existing_approved_wheel_reuse(self):
        pins = acquirer.load_pins()
        self.assertEqual(len(pins["wheels"]), 10)
        self.assertEqual(sum(entry["bytes"] for entry in pins["wheels"]), pins["totalBytes"])
        self.assertEqual(pins["totalBytes"], 73_706_925)
        by_name = {entry["name"]: entry for entry in pins["wheels"]}
        self.assertEqual(by_name["joblib"]["version"], "1.5.3")
        self.assertFalse(by_name["joblib"]["requires"], "avoid the newer cloudpickle dependency")

    def test_wheel_pins_reject_nonofficial_hosts_and_nonwheel_payloads(self):
        original = acquirer.PINS.read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as directory:
            pins_path = Path(directory) / "pins.json"
            altered = original.replace("https://files.pythonhosted.org/", "https://example.invalid/", 1)
            pins_path.write_text(altered, encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "pins-url"):
                acquirer.load_pins(pins_path)
            pins_path.write_text(original.replace(".whl", ".tar.gz", 1), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "pins-wheel-bounds|pins-url"):
                acquirer.load_pins(pins_path)

    def test_failure_receipt_keeps_only_allowlisted_phase_type_and_own_traceback(self):
        progress = exporter.RunProgress()
        self.assertEqual(progress.phase, "startup")
        self.assertTrue(all(value is False for value in progress.milestones.values()))
        progress.set_phase("private-path-validation")
        try:
            with tempfile.TemporaryDirectory() as directory:
                exporter.validate_private_output_directory(Path(directory) / "wrong", Path(directory))
        except RuntimeError as error:
            record = exporter.build_failure_record(error, progress)
        else:
            self.fail("invalid private path should fail")
        self.assertEqual(record["phase"], "private-path-validation")
        self.assertEqual(record["exceptionType"], "RuntimeError")
        self.assertFalse(record["milestones"]["candidateImportsAttempted"])
        self.assertTrue(record["ownTraceback"])
        self.assertTrue(all(frame["file"] == "onnx_wasm_synthetic_export.py" for frame in record["ownTraceback"]))
        self.assertNotIn("message", record)
        self.assertNotIn("sensitive", json.dumps(record))

    def test_failure_receipt_is_written_only_to_exact_hosted_private_path(self):
        with tempfile.TemporaryDirectory() as directory:
            runner_temp = Path(directory)
            private = runner_temp / "crystal-onnx-wasm-run" / "private"
            private.mkdir(parents=True)
            environment = {
                "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64",
                "GITHUB_REPOSITORY": "wowo515151/crystal-developer", "GITHUB_EVENT_NAME": "workflow_dispatch",
                "GITHUB_REF": "refs/heads/main",
                "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/onnx-wasm-synthetic-pilot.yml@refs/heads/main",
                "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1", "GITHUB_SHA": "a" * 40,
            }
            progress = exporter.RunProgress()
            progress.set_phase("dependency-metadata-audit")
            progress.mark("metadataAuditAttempted")
            with patch.dict(exporter.os.environ, environment, clear=True):
                self.assertTrue(exporter.write_failure_record(private, runner_temp, ValueError("private details"), progress))
                receipt = json.loads((private / "export-failure.json").read_text(encoding="utf-8"))
                self.assertEqual(receipt["phase"], "dependency-metadata-audit")
                self.assertTrue(receipt["milestones"]["metadataAuditAttempted"])
                self.assertFalse(receipt["milestones"]["metadataAuditCompleted"])
                self.assertNotIn("private details", json.dumps(receipt))


if __name__ == "__main__":
    unittest.main()
