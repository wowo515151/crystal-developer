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

    def test_classic_worker_paths_namespaces_returns_and_message_types(self):
        synthetic = b'''importScripts("./engine.js", 'basis.js');
function compute(input) { return { energy, geometry: input.xyz, nested: { ignored: true } }; }
function parseXYZ(text) { return { atoms, coordinates }; }
const Solver = { compute, parseXYZ };
self.QFT = Solver;
window.QFTCore = { runRHF, version: 1 };
namespace.Engine = Solver;
onmessage = function(event) {
  const request = { type: 'compute', id: event.data.id };
  switch (request.type) { case "optimize": break; }
};'''
        result = INSPECTOR.inspect_module("js/engine.js", synthetic)
        self.assertEqual(result["importScriptsPaths"], ["./engine.js", "basis.js"])
        self.assertEqual(result["globalNamespaceAssignments"], [
            {"target": "QFT", "literalAssignedObjectFields": ["compute", "parseXYZ"]},
            {"target": "QFTCore", "literalAssignedObjectFields": ["runRHF", "version"]},
            {"target": "namespace.Engine", "literalAssignedObjectFields": ["compute", "parseXYZ"]},
        ])
        functions = {item["name"]: item for item in result["functionSignatures"]}
        self.assertEqual(functions["compute"]["returnedObjectFieldNames"], ["energy", "geometry", "nested"])
        self.assertEqual(functions["parseXYZ"]["returnedObjectFieldNames"], ["atoms", "coordinates"])
        client = INSPECTOR.inspect_module("js/worker.js", synthetic)
        self.assertEqual(client["workerMessageFields"]["typeLiterals"], ["compute", "optimize"])
        self.assertTrue(client["workerMessageFields"]["typeLiteralScanIsHeuristic"])


if __name__ == "__main__":
    unittest.main()
