"""Stdlib-only invented data checks for bridge guards; no source rows or labels."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_formation_bridge_mock_tests', ROOT / 'library-pipeline/formation-bridge.py')
BRIDGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BRIDGE)


def synthetic_row(index=0, complete=True, target=0):
    return {'id': f'{index:064x}', 'chemistry': f'{(index % 75):064x}', 'sourceRecords': 1,
        'sourceLabelStates': {'valid': int(complete), 'missing': int(not complete), 'unknown': 0, 'malformed': 0, 'incompatible': 0},
        'complete': complete, 'target': target if complete else None, 'vector': [0.5] * 26}


class BridgeMockTests(unittest.TestCase):
    def test_reviewed_python_image_candidates_require_exact_six_field_identity(self):
        base = {'version': '3.12.3', 'implementation': 'cpython', 'cacheTag': 'cpython-312',
            'binarySHA256': 'e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f',
            'imageOS': 'ubuntu24', 'imageVersion': '20261129.29.1'}
        accepted = ['20261122.23.1', '20261129.29.1']
        for version in accepted:
            observed = dict(base, imageVersion=version)
            selected = BRIDGE.select_reviewed_python(base, accepted, observed)
            self.assertEqual(selected, observed)
            self.assertIsNot(selected, observed)
        for field, wrong in [('imageVersion', '20261201.1.0'), ('binarySHA256', '0' * 64),
                ('version', '3.12.4'), ('cacheTag', 'cpython-313'), ('imageOS', 'ubuntu22'),
                ('implementation', 'pypy')]:
            with self.subTest(field=field):
                observed = dict(base)
                observed[field] = wrong
                with self.assertRaises(BRIDGE.BridgeError) as found:
                    BRIDGE.select_reviewed_python(base, accepted, observed)
                self.assertEqual(found.exception.code, 'INTERPRETER_PIN_MISMATCH')

    def test_declared_source_and_dependency_hash_maps_are_bounded_and_present(self):
        self.assertGreaterEqual(len(BRIDGE.SOURCE_FILES), 39)
        self.assertGreaterEqual(len(BRIDGE.DEPENDENCY_FILES), 8)
        for relative in BRIDGE.SOURCE_FILES + BRIDGE.DEPENDENCY_FILES:
            self.assertTrue((BRIDGE.ROOT / relative).is_file(), relative)
        self.assertTrue(all(len(value) == 64 for value in BRIDGE.source_hashes().values()))
        self.assertTrue(all(len(value) == 64 for value in BRIDGE.dependency_hashes().values()))

    def test_prediction_gate_keeps_signed_zero_and_never_clips(self):
        row = synthetic_row()
        support = [{'min': 0.0, 'max': 1.0} for _ in range(26)]
        bounds = [-50, 50]
        self.assertEqual(BRIDGE.prediction_state(row, 0.0, support, bounds), {'status': 'predicted', 'value': 0.0})
        self.assertEqual(BRIDGE.prediction_state(row, -3.0, support, bounds), {'status': 'predicted', 'value': -3.0})
        self.assertEqual(BRIDGE.prediction_state(row, 50.1, support, bounds)['reason'], 'PREDICTION_OUT_OF_BOUNDS')
        outside = dict(row, vector=[2.0] + [0.5] * 25)
        self.assertEqual(BRIDGE.prediction_state(outside, 1.0, support, bounds)['reason'], 'INPUT_OUT_OF_SUPPORT')

    def test_fixed_population_role_and_unknown_null_contract(self):
        rows = []
        for index in range(229):
            count = 3 if index < 29 else 2
            row = synthetic_row(index, complete=index != 3, target=0 if index == 0 else -1.25)
            row['sourceRecords'] = count
            rows.append(row)
        BRIDGE.validate_stage_rows(rows, 'training')

    def test_nonfinite_json_is_refused(self):
        with self.assertRaises(BRIDGE.BridgeError) as found:
            BRIDGE.read_json(b'{"value":NaN}')
        self.assertEqual(found.exception.code, 'BRIDGE_NONFINITE_JSON')

    def test_failure_diagnostic_excludes_exception_text(self):
        try:
            BRIDGE.read_json(b'{"value":NaN}')
        except BRIDGE.BridgeError as error:
            diagnostic = BRIDGE.safe_failure_diagnostic(error)
        self.assertEqual(diagnostic['phase'], BRIDGE.ACTIVE_PHASE)
        self.assertEqual(diagnostic['exceptionType'], 'BridgeError')
        self.assertEqual(diagnostic['trace']['file'], 'formation-bridge.py')
        self.assertNotIn('NaN', repr(diagnostic))


if __name__ == '__main__':
    unittest.main()
