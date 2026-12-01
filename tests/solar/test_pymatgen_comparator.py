"""First-party synthetic source/data and spies only; no acquisition or NumPy/SciPy."""
from copy import deepcopy
from contextlib import nullcontext
from email.message import Message
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_controlled_comparator_tests', ROOT / 'solar-pipeline/compare-pymatgen-am0.py')
M = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(M)
PINS = M.pins()


def metadata(expected, requirements=None):
    return {'info': {'name': expected['name'], 'version': expected['version'], 'requires_python': '>=3.10',
                     'requires_dist': requirements, 'license': 'Synthetic fixture: Redistribution and use in source and binary forms'},
            'urls': [{'filename': expected['filename'], 'url': 'https://files.pythonhosted.org/packages/aa/bb/' + 'c' * 60 + '/' + expected['filename'],
                      'size': 123, 'packagetype': 'bdist_wheel', 'yanked': False, 'digests': {'sha256': expected['sha256']}}]}


def encoded(value):
    return json.dumps(value).encode()


def function(usecols='[0, 2]', extra='', default='300'):
    return ('from __future__ import annotations\n' + extra + '\ndef slme(temperature=' + default + ', plot_current_voltage=False):\n'
            '    filename = "PRIVATE_FILENAME"\n'
            '    waves, irradiance = np.loadtxt(filename, usecols=' + usecols + ', unpack=True, skiprows=2)\n'
            '    def current(voltage):\n        return np.exp(voltage)\n'
            '    return current(temperature)\n').encode()


class Tests(unittest.TestCase):
    def rejected(self, code, work):
        with self.assertRaises(M.ComparatorError) as found: work()
        self.assertEqual(found.exception.code, code)

    def test_source_pins_known_and_execution_fields_explicitly_unresolved(self):
        self.assertEqual(PINS['module']['sha256'], '2fe1ef263250a22048be8f0ee86fc4c1ae903cce84b062390a56aec7637a4de8')
        self.assertFalse(PINS['executionReviewed']); self.assertIsNone(PINS['function']['loaderUsecols'])
        self.assertEqual([(v['name'], v['version']) for v in PINS['dependencies']], [('numpy', '2.2.6'), ('scipy', '1.15.3')])
        self.assertTrue(all(not v['acquisitionReviewed'] and v['url'] is None and v['bytes'] is None for v in PINS['dependencies']))

    def test_execution_not_implemented_even_if_a_caller_forges_approval(self):
        for value in [PINS, {'executionReviewed': True}]: self.rejected('EXECUTION_STAGE_NOT_IMPLEMENTED', lambda: M.require_execution_review(value))

    def test_exact_function_ast_hash_includes_nested_calculation_without_rewriting(self):
        raw = function(); observed = M.function_metadata(raw)
        self.assertEqual(observed['functionASTSHA256'], M.function_metadata(raw)['functionASTSHA256'])
        self.assertNotEqual(observed['functionASTSHA256'], M.function_metadata(raw.replace(b'np.exp(voltage)', b'np.exp(voltage + 1)'))['functionASTSHA256'])
        self.assertFalse(observed['algorithmExecuted']); self.assertFalse(observed['executionReady'])

    def test_top_level_raise_and_unknown_calls_are_never_executed(self):
        raw = function(extra='raise RuntimeError("PRIVATE_TOP_LEVEL")\n')
        with patch('builtins.exec', side_effect=AssertionError('First-party test execution forbidden')):
            observed = M.function_metadata(raw)
        self.assertNotIn('PRIVATE_', json.dumps(observed))

    def test_literal_loader_indices_kwargs_are_observed_not_guessed(self):
        observed = M.function_metadata(function('[1, 3]'))
        self.assertEqual(observed['loaders'][0]['keywords'], {'usecols': [1, 3], 'unpack': True, 'skiprows': 2})
        self.assertTrue(observed['loaders'][0]['literalArgumentsResolved'])
        self.assertTrue(observed['loaderReviewRequired'])

    def test_dynamic_duplicate_boolean_or_large_indices_do_not_establish_literal_contract(self):
        for expression in ['indices', '[0, 0]', '[False, 2]', '[0, 99]', 'list([0, 2])']:
            self.assertFalse(M.function_metadata(function(expression))['loaders'][0]['literalArgumentsResolved'])

    def test_local_numpy_shadow_is_explicit_and_unknown_free_globals_are_hashed(self):
        raw = function(extra='').replace(b'    return current(temperature)', b'    np = PRIVATE_GLOBAL\n    return current(temperature)')
        observed = M.function_metadata(raw)
        self.assertTrue(observed['loaders'][0]['numpyShadowedInSomeFunctionScope'])
        self.assertEqual(observed['unknownGlobalCount'], 1)
        self.assertNotIn('PRIVATE_GLOBAL', json.dumps(observed))

    def test_closure_distinguishes_nested_free_outer_local_from_real_global(self):
        raw = b'def slme(temperature=300):\n    local=temperature\n    def current():\n        return np.exp(local)+constants.c\n    return current()\n'
        names = [v.get('token') for v in M.function_metadata(raw)['freeGlobals']]
        self.assertEqual(names, ['constants', 'np'])

    def test_source_bounds_syntax_duplicate_function_and_unknown_defaults_are_safe(self):
        for raw, code in [(b'', 'SOURCE_BOUND'), (b'x' * 32769, 'SOURCE_BOUND'), (b'def bad(:', 'INERT_PARSE'), (b'def slme(): pass\ndef slme(): pass', 'EXACT_FUNCTION_REQUIRED')]: self.rejected(code, lambda: M.function_metadata(raw))
        observed = M.function_metadata(function(default='PRIVATE_DEFAULT()'))
        self.assertEqual(observed['defaults'][0]['kind'], 'unresolved-default')
        self.assertNotIn('PRIVATE_DEFAULT', json.dumps(observed))

    def test_known_exact_binary_metadata_proposal_contains_no_description_or_notice_body(self):
        expected = PINS['dependencies'][0]; data = metadata(expected)
        data['info']['description'] = 'PRIVATE_BODY'
        observed = M.dependency_metadata(encoded(data), expected)
        self.assertEqual(observed['filename'], expected['filename']); self.assertEqual(observed['bytes'], 123)
        self.assertFalse(observed['wheelAcquired']); self.assertFalse(observed['bundledWheelNoticesInspected'])
        self.assertNotIn('Synthetic fixture', json.dumps(observed)); self.assertNotIn('PRIVATE_BODY', json.dumps(observed))

    def test_metadata_sha_filename_platform_url_size_and_yanked_mismatches_refuse(self):
        expected = PINS['dependencies'][0]
        for change in [lambda d: d['info'].update(version='0'), lambda d: d['urls'][0]['digests'].update(sha256='0' * 64),
                       lambda d: d['urls'][0].update(size=67108865), lambda d: d['urls'][0].update(yanked=True),
                       lambda d: d['urls'][0].update(url='https://outside.invalid/wheel')]:
            d = metadata(expected); change(d)
            with self.assertRaises(M.ComparatorError): M.dependency_metadata(encoded(d), expected)
        d = metadata(expected); d['urls'].append(deepcopy(d['urls'][0])); self.rejected('EXACT_WHEEL_REQUIRED', lambda: M.dependency_metadata(encoded(d), expected))

    def test_direct_runtime_closure_optional_extras_and_unknown_markers_stay_distinct(self):
        e = PINS['dependencies'][1]
        raw = encoded(metadata(e, ['numpy<2.5,>=1.23.5', 'pytest; extra == "test"', 'PRIVATE_DEP @ https://private.invalid']))
        r = M.dependency_metadata(raw, e)
        self.assertEqual(r['runtimeRequirements'], ['numpy<2.5,>=1.23.5']); self.assertEqual(r['optionalRequirementCount'], 1)
        self.assertEqual(len(r['unknownRequirementSHA256s']), 1); self.assertNotIn('PRIVATE_', json.dumps(r))
        self.assertFalse(r['acquisitionReviewed'])

    def test_metadata_fetch_requires_host_and_exact_url_before_network(self):
        inspector = Mock()
        inspector.host_guard.side_effect = M.ComparatorError('HOST_BLOCKED')
        self.rejected('HOST_BLOCKED', lambda: M.fetch_metadata('numpy', PINS, inspector))
        inspector.opener.assert_not_called()
        changed = deepcopy(PINS); changed['dependencies'][0]['metadataURL'] = 'https://outside.invalid/metadata'
        self.rejected('METADATA_URL', lambda: M.fetch_metadata('numpy', changed, inspector))
        inspector.opener.assert_not_called()

    def test_metadata_transport_explicit_media_and_cleanup_with_first_party_mocks(self):
        expected = PINS['dependencies'][0]; raw = encoded(metadata(expected))
        for media in ['application/json', None, 'not-a-media-type']:
            inspector = Mock(); inspector.deadline.side_effect = lambda: nullcontext()
            response = Mock(); response.status = 200; response.geturl.return_value = expected['metadataURL']
            response.headers = Message(); response.headers['Content-Length'] = str(len(raw))
            if media is not None: response.headers['Content-Type'] = media
            response.read.return_value = raw; response.__enter__ = Mock(return_value=response); response.__exit__ = Mock(return_value=False)
            inspector.opener.return_value.open.return_value = response
            if media == 'application/json':
                self.assertEqual(M.fetch_metadata('numpy', PINS, inspector)['bytes'], 123)
                response.read.assert_called_once_with(1048577)
            else:
                self.rejected('METADATA_MIME', lambda: M.fetch_metadata('numpy', PINS, inspector))
                response.read.assert_not_called()
            response.__exit__.assert_called_once()

    def test_loader_contract_calls_only_injected_array_factory_and_preserves_copied_inputs(self):
        calls, x, y, cols = [], [115.5, 116.5], [1, 2], [0, 2]
        def array(values): calls.append(values); return list(values)
        loader = M.controlled_loader(x, y, cols, array)
        x[0]=1; y[0]=9; cols[0]=8
        result = loader(M.PRIVATE_FILENAME, usecols=[0, 2], unpack=True, skiprows=2)
        self.assertEqual(result, ([115.5, 116.5], [1, 2])); self.assertEqual(len(calls), 2)

    def test_loader_denies_all_other_paths_and_option_changes_before_factory(self):
        calls = []
        loader = M.controlled_loader([115.5, 116.5], [1, 2], [0, 2], lambda value: calls.append(value))
        for filename, kwargs in [('am1.5G.dat', {}), (M.PRIVATE_FILENAME, {'usecols': [False, 2], 'unpack': True, 'skiprows': 2}),
                                 (M.PRIVATE_FILENAME, {'usecols': [0, 2], 'unpack': True, 'skiprows': True}),
                                 (M.PRIVATE_FILENAME, {'usecols': [0, 2], 'unpack': True, 'skiprows': 2, 'delimiter': ','})]:
            self.rejected('UNEXPECTED_ILLUMINATION_READ', lambda: loader(filename, **kwargs))
        self.assertEqual(calls, [])

    def test_loader_unknown_profile_nonfinite_negative_missing_or_reordered_values_refuse(self):
        self.rejected('LOADER_COLUMNS_UNREVIEWED', lambda: M.controlled_loader([1, 2], [1, 2], None, tuple))
        for x, y in [([1], [1]), ([2, 1], [1, 1]), ([1, 2], [1, -1]), ([1, 2], [float('nan'), 1]), ([1, 2], [True, 1])]:
            with self.assertRaises(M.ComparatorError): M.controlled_loader(x, y, [0, 2], tuple)

    def test_workflow_has_no_install_algorithm_or_spectrum_acquisition_step(self):
        text = (ROOT / '.github/workflows/pymatgen-am0-comparator.yml').read_text()
        for value in ['workflow_dispatch:', 'HOSTED_EXECUTION_AUTHORIZED', 'github.event.repository.default_branch', 'persist-credentials: false', 'timeout-minutes: 15', 'pymatgen-am0-comparator-evidence/report.json']: self.assertIn(value, text)
        for value in ['pip install', 'npm ', 'convert-lasp-active.py']: self.assertNotIn(value, text)
        source = (ROOT / 'solar-pipeline/compare-pymatgen-am0.py').read_text()
        self.assertNotIn('compile(', source); self.assertNotIn('exec(', source); self.assertNotIn('str(error)', source)


if __name__ == '__main__':
    unittest.main()
