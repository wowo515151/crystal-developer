import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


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


if __name__ == "__main__":
    unittest.main()
