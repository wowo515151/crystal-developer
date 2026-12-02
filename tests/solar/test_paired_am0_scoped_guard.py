import importlib.util
import json
import unittest
from unittest.mock import patch
from contextlib import nullcontext
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_paired_guard_under_test', ROOT / 'solar-pipeline/inspect-pymatgen-module.py')
GUARD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GUARD)
CONTROLLER_SPEC = importlib.util.spec_from_file_location('cd_paired_controller_under_test', ROOT / 'solar-pipeline/execute-controlled-am0.py')
CONTROLLER = importlib.util.module_from_spec(CONTROLLER_SPEC)
CONTROLLER_SPEC.loader.exec_module(CONTROLLER)
RUNNER_SPEC = importlib.util.spec_from_file_location('cd_paired_runner_under_test', ROOT / 'solar-pipeline/run-paired-am0-upstream.py')
RUNNER = importlib.util.module_from_spec(RUNNER_SPEC)
RUNNER_SPEC.loader.exec_module(RUNNER)


class ScopedHostedGuardTests(unittest.TestCase):
    def setUp(self):
        self.global_pins = {'python': {
            'version': '3.12.3', 'implementation': 'cpython', 'cacheTag': 'cpython-312',
            'binarySHA256': 'e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f',
            'imageOS': 'ubuntu24', 'imageVersion': '20261129.29.1'}}

    def test_default_keeps_the_existing_global_profile_object_unchanged(self):
        self.assertIs(GUARD.resolve_host_pins(self.global_pins), self.global_pins)
        self.assertEqual(self.global_pins['python']['imageVersion'], '20261129.29.1')

    def test_exact_observer_profile_only_scopes_the_new_workflow_image_identity(self):
        profile = json.loads((ROOT / 'solar-pipeline/paired-am0-profile.json').read_bytes())
        self.assertEqual(profile['scopedRuntime'], GUARD.SCOPED_OBSERVER_PROFILE)
        scoped = GUARD.resolve_host_pins(self.global_pins, GUARD.SCOPED_OBSERVER_PROFILE)
        self.assertEqual(scoped, {'python': GUARD.SCOPED_OBSERVER_PROFILE['python']})
        self.assertEqual(self.global_pins['python']['imageVersion'], '20261129.29.1')

    def test_modified_observer_identity_is_rejected(self):
        forged = {**GUARD.SCOPED_OBSERVER_PROFILE, 'python': {**GUARD.SCOPED_OBSERVER_PROFILE['python'], 'imageVersion': 'other'}}
        with self.assertRaisesRegex(GUARD.InspectionError, 'rejected') as error:
            GUARD.resolve_host_pins(self.global_pins, forged)
        self.assertEqual(error.exception.code, 'SCOPED_HOST_PROFILE_NOT_PINNED')

    def test_scoped_identity_cannot_change_global_binary_or_runtime_base(self):
        changed = {'python': {**self.global_pins['python'], 'binarySHA256': '0' * 64}}
        with self.assertRaisesRegex(GUARD.InspectionError, 'rejected') as error:
            GUARD.resolve_host_pins(changed, GUARD.SCOPED_OBSERVER_PROFILE)
        self.assertEqual(error.exception.code, 'SCOPED_HOST_BASE_IDENTITY_MISMATCH')

    def test_default_and_scoped_inspection_fetches_call_the_matching_guard_api(self):
        for profile, expected in ((None, ()), (GUARD.SCOPED_OBSERVER_PROFILE, (GUARD.SCOPED_OBSERVER_PROFILE,))):
            with patch.object(GUARD, 'host_guard') as host_guard, patch.object(GUARD, 'deadline', return_value=nullcontext()), \
                    patch.object(GUARD, 'opener', side_effect=RuntimeError('network disabled')):
                with self.assertRaisesRegex(RuntimeError, 'network disabled'):
                    GUARD.fetch('module', profile)
                host_guard.assert_called_once_with(*expected)

    def test_controller_default_and_scoped_fetch_fixed_keep_guard_modes(self):
        class Inspector:
            def __init__(self): self.calls = []
            def host_guard(self, *args): self.calls.append(args)
        for profile, expected in ((None, ()), (GUARD.SCOPED_OBSERVER_PROFILE, (GUARD.SCOPED_OBSERVER_PROFILE,))):
            inspector = Inspector()
            with self.assertRaises(CONTROLLER.ExecutionError) as error:
                CONTROLLER.fetch_fixed('http://invalid.example/file', 1, '0' * 64, inspector, {'application/octet-stream'}, profile)
            self.assertEqual(error.exception.code, 'ACQUISITION_URL')
            self.assertEqual(inspector.calls, [expected])

    def test_upstream_syntax_projection_uses_the_first_party_function_metadata_helper(self):
        synthetic = b'''def slme(energy, alpha, direct_gap, indirect_gap, thickness=1.0, temperature=300,
            absorbance_in_inverse_centimeters=False, cut_off_absorbance_below_direct_allowed_gap=True,
            plot_current_voltage=False):
    wavelength, irradiance = np.loadtxt(os.path.join(os.path.dirname(__file__), "am1.5G.dat"),
        usecols=(0, 1), unpack=True, skiprows=2)
    return energy + alpha
'''
        function, syntax = RUNNER.project_reviewed_upstream_function(CONTROLLER, synthetic)
        self.assertEqual(function.name, 'slme')
        self.assertRegex(syntax['function']['functionASTSHA256'], r'^[a-f0-9]{64}$')
        self.assertEqual(syntax['function']['sourceExecuted'], False)
        self.assertEqual(syntax['function']['algorithmExecuted'], False)
        self.assertEqual(len(syntax['loaderBindings']), 2)
        with self.assertRaises(AttributeError):
            CONTROLLER.ast_projection(synthetic, GUARD)


if __name__ == '__main__':
    unittest.main()
