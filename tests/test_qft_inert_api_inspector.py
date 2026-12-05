import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "qft-inert-api-inspector.py"
SPEC = importlib.util.spec_from_file_location("qft_inert_api_inspector", SCRIPT)
INSPECTOR = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(INSPECTOR)


class InertApiMetadataTests(unittest.TestCase):
    def test_exported_function_returns_literal_object_field_names(self):
        synthetic = b"export function calculate(request) { return { energy: -1, geometry: request.xyz }; }"
        result = INSPECTOR.inspect_module("js/engine.js", synthetic)
        calculate = next(item for item in result["functionSignatures"] if item["name"] == "calculate")
        self.assertEqual(calculate["returnedObjectFieldNames"], ["energy", "geometry"])
        self.assertTrue(calculate["returnedObjectFieldScanIsHeuristic"])

    def test_worker_message_scan_reports_only_field_names(self):
        synthetic = b"const request = { type: 'calculate', requestId: 1 }; worker.postMessage(request); onmessage = (event) => event.data.geometry;"
        result = INSPECTOR.inspect_module("js/client.js", synthetic)
        self.assertEqual(result["workerMessageFields"]["postMessageObjectKeys"], ["requestId", "type"])
        self.assertEqual(result["workerMessageFields"]["dataPropertiesRead"], ["geometry"])


if __name__ == "__main__":
    unittest.main()
