"""First-party synthetic bytes only. No acquisition, imports of wheels or algorithm calls."""
import ast
import base64
from contextlib import nullcontext
from copy import deepcopy
import csv
from email.message import Message
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

ROOT = Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


M = load('cd_controlled_execution_tests', 'solar-pipeline/execute-controlled-am0.py')
INSPECTION = load('cd_execution_synthetic_ast', 'solar-pipeline/compare-pymatgen-am0.py')
P = M.policy()


def wheel(package='numpy', additions=None, requirements=None, changes=None, record_change=None, modes=None):
    """An inert first-party miniature wheel; its package bytes are never executed."""
    version = '2.2.6' if package == 'numpy' else '1.15.3'
    dist = package + '-' + version + '.dist-info'
    requirements = ([] if package == 'numpy' else ['numpy<2.5,>=1.23.5']) if requirements is None else requirements
    metadata = ('Metadata-Version: 2.1\nName: ' + package + '\nVersion: ' + version + '\nRequires-Python: >=3.10\n'
                + ''.join('Requires-Dist: ' + value + '\n' for value in requirements) + '\nPRIVATE_METADATA_PROSE\n').encode()
    files = {
        package + '/__init__.py': b'raise RuntimeError("SYNTHETIC_NEVER_EXECUTED")\n',
        dist + '/METADATA': metadata,
        dist + '/WHEEL': b'Wheel-Version: 1.0\nRoot-Is-Purelib: false\nTag: cp312-cp312-manylinux_2_17_x86_64\n',
        dist + '/LICENSE_PRIVATE_NOTICE_PATH': b'PRIVATE_LEGAL_PROSE'}
    files.update(additions or {})
    files.update(changes or {})
    rows = [[name, 'sha256=' + base64.urlsafe_b64encode(hashlib.sha256(raw).digest()).decode().rstrip('='), str(len(raw))]
            for name, raw in files.items()]
    rows.append([dist + '/RECORD', '', ''])
    if record_change:
        record_change(rows)
    record = io.StringIO(newline='')
    csv.writer(record, lineterminator='\n').writerows(rows)
    files[dist + '/RECORD'] = record.getvalue().encode()
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, raw in files.items():
            item = zipfile.ZipInfo(name)
            item.create_system = 3
            item.external_attr = (modes or {}).get(name, stat.S_IFREG | 0o644) << 16
            archive.writestr(item, raw)
    raw = output.getvalue()
    return raw, {'name': package, 'version': version, 'bytes': len(raw), 'sha256': M.sha(raw)}


def source(assignment='wavelength, irradiance', final='value * 100', extra=''):
    return ('raise RuntimeError("PRIVATE_TOP_LEVEL_NOT_EXECUTED")\n'
            'def slme(temperature=300, plot_current_voltage=False):\n'
            '    """PRIVATE_DOCUMENTATION_NOT_EMITTED"""\n'
            '    ' + assignment + ' = np.loadtxt("PRIVATE_FILENAME", usecols=[0, 1], unpack=True, skiprows=2)\n'
            '    value = np.exp(temperature)\n' + extra +
            '    efficiency = ' + final + '\n'
            '    return efficiency\n').encode()


class Tests(unittest.TestCase):
    def rejected(self, code, work):
        with self.assertRaises(M.ExecutionError) as found:
            work()
        self.assertEqual(found.exception.code, code)

    def test_exact_policy_and_default_inspection_cannot_authorize_execution(self):
        self.assertEqual(M.sha(M.canonical(P).encode()), M.POLICY_SHA256)
        self.assertEqual([(row['name'], row['version']) for row in P['wheels']], [('numpy', '2.2.6'), ('scipy', '1.15.3')])
        self.assertEqual(P['executionProfile']['columnOrder'], ['vacuum-wavelength-nm', 'irradiance-W/m^2/nm'])
        self.assertEqual(P['executionProfile']['outputScale'], 'percent')
        self.assertEqual(P['cases']['expectedOutputScale'], 'percent')
        unreviewed = deepcopy(P); unreviewed['executionProfile'] = None
        self.rejected('EXECUTION_PROFILE_UNREVIEWED', lambda: M.verify_profile(unreviewed, {}, []))

    def test_empty_extra_markers_are_three_valued_not_a_resolver(self):
        self.assertFalse(M.marker_without_extras('extra == "test"'))
        self.assertFalse(M.marker_without_extras('python_version < "3.10" and extra == "test"'))
        self.assertIsNone(M.marker_without_extras('python_version < "3.10" or extra == "test"'))
        self.assertTrue(M.marker_without_extras('extra != "test"'))
        self.assertIsNone(M.marker_without_extras('__import__("PRIVATE")'))
        self.rejected('REQUIREMENT_MARKER_BOUND', lambda: M.marker_without_extras('x' * 513))

    def test_only_exact_runtime_dependency_and_inactive_optional_requirements(self):
        observed = M.requirements_profile(['numpy<2.5,>=1.23.5', 'PRIVATE_PACKAGE; extra == "test"'], 'scipy')
        self.assertEqual(observed['runtime'], ['numpy<2.5,>=1.23.5'])
        self.assertEqual(observed['inactiveExtraCount'], 1)
        self.assertNotIn('PRIVATE', json.dumps(observed))
        self.rejected('ADDITIONAL_RUNTIME_DEPENDENCY', lambda: M.requirements_profile(['other>=1'], 'numpy'))
        self.rejected('UNREVIEWED_RUNTIME_MARKER', lambda: M.requirements_profile(['other; extra != "test"'], 'numpy'))
        self.rejected('RUNTIME_CLOSURE_MISMATCH', lambda: M.requirements_profile([], 'scipy'))

    def test_synthetic_root_wheel_record_and_legal_paths_are_hash_only(self):
        raw, expected = wheel()
        observed = M.inspect_wheel(raw, expected, P['bounds'])
        self.assertEqual(observed['files'], 5)
        self.assertFalse(observed['installed'])
        self.assertFalse(observed['imported'])
        self.assertEqual(len(observed['profile']['notices']), 1)
        self.assertNotIn('PRIVATE', json.dumps(observed))

    def test_scipy_headers_use_actual_email_header_string_values(self):
        raw, expected = wheel('scipy', requirements=['numpy<2.5,>=1.23.5', 'test; extra == "test"'])
        observed = M.inspect_wheel(raw, expected, P['bounds'])
        self.assertEqual(observed['profile']['requirements']['inactiveExtraCount'], 1)

    def test_outer_digest_and_size_are_independent_requirements(self):
        raw, expected = wheel()
        for changed in [{**expected, 'sha256': '0' * 64}, {**expected, 'bytes': len(raw) + 1}]:
            self.rejected('WHEEL_RAW_PIN', lambda: M.inspect_wheel(raw, changed, P['bounds']))

    def test_unsafe_wheel_paths_and_install_layouts_fail(self):
        for path in ['../escape', '/absolute', 'numpy/../escape', 'numpy/a\\b', 'numpy/a:b', 'numpy//b', 'numpy/x\x00']:
            self.rejected('WHEEL_MEMBER_PATH', lambda: M.safe_member(path))
        for path in ['numpy/x.pth', 'numpy-2.2.6.data/purelib/x', 'numpy/scripts/x']:
            self.rejected('UNSUPPORTED_WHEEL_INSTALL_LAYOUT', lambda: M.safe_member(path))

    def test_wheel_unknown_root_and_symlink_fail(self):
        raw, expected = wheel(additions={'unreviewed/x': b'x'})
        self.rejected('UNSUPPORTED_WHEEL_ROOT', lambda: M.inspect_wheel(raw, expected, P['bounds']))
        raw, expected = wheel(modes={'numpy/__init__.py': stat.S_IFLNK | 0o777})
        self.rejected('WHEEL_NONREGULAR_MEMBER', lambda: M.inspect_wheel(raw, expected, P['bounds']))

    def test_case_alias_duplicate_is_not_silently_overwritten(self):
        raw, expected = wheel(additions={'numpy/__INIT__.py': b'x'})
        self.rejected('WHEEL_DUPLICATE_MEMBER', lambda: M.inspect_wheel(raw, expected, P['bounds']))

    def test_file_count_member_size_and_expansion_bounds(self):
        raw, expected = wheel()
        for key, bound, code in [('wheelFiles', 1, 'WHEEL_MEMBER_COUNT'), ('memberBytes', 1, 'WHEEL_MEMBER_BOUND'),
                                  ('wheelUncompressedBytes', 1, 'WHEEL_UNCOMPRESSED_BOUND')]:
            limits = {**P['bounds'], key: bound}
            self.rejected(code, lambda: M.inspect_wheel(raw, expected, limits))

    def test_metadata_identity_tag_and_unknown_runtime_are_not_accepted(self):
        dist = 'numpy-2.2.6.dist-info/'
        for changes, code in [({dist + 'METADATA': b'Name: numpy\nVersion: 0\nRequires-Python: >=3.10\n'}, 'WHEEL_METADATA_IDENTITY'),
                              ({dist + 'WHEEL': b'Wheel-Version: 1.0\nRoot-Is-Purelib: false\nTag: py3-none-any\n'}, 'WHEEL_PLATFORM_TAG'),
                              ({dist + 'WHEEL': b'Wheel-Version: 1.0\nWheel-Version: 1.0\nRoot-Is-Purelib: false\n'}, 'WHEEL_LAYOUT_VERSION')]:
            raw, expected = wheel(changes=changes)
            self.rejected(code, lambda: M.inspect_wheel(raw, expected, P['bounds']))
        raw, expected = wheel(requirements=['unknown>=1'])
        self.rejected('ADDITIONAL_RUNTIME_DEPENDENCY', lambda: M.inspect_wheel(raw, expected, P['bounds']))

    def test_record_member_digest_size_and_self_entry_are_verified(self):
        for change, code in [(lambda rows: rows[0].__setitem__(1, 'sha256=' + 'a' * 43), 'WHEEL_RECORD_DIGEST'),
                             (lambda rows: rows[0].__setitem__(2, '999'), 'WHEEL_RECORD_DIGEST'),
                             (lambda rows: rows.pop(0), 'WHEEL_RECORD_MEMBERS'),
                             (lambda rows: rows[-1].__setitem__(1, 'untrusted'), 'WHEEL_RECORD_SELF')]:
            raw, expected = wheel(record_change=change)
            self.rejected(code, lambda: M.inspect_wheel(raw, expected, P['bounds']))

    def test_notice_bytes_are_bounded_and_not_copied_to_report(self):
        raw, expected = wheel()
        self.rejected('WHEEL_NOTICE_BOUND', lambda: M.inspect_wheel(raw, expected, {**P['bounds'], 'noticeBytes': 1}))

    def test_offline_root_extraction_writes_only_inert_synthetic_bytes_and_refuses_collision(self):
        raw, expected = wheel()
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary)
            M.install_root_wheel(raw, expected, P['bounds'], destination)
            self.assertEqual((destination / 'numpy/__init__.py').read_bytes(), b'raise RuntimeError("SYNTHETIC_NEVER_EXECUTED")\n')
            with self.assertRaises(FileExistsError):
                M.install_root_wheel(raw, expected, P['bounds'], destination)

    def test_ast_projection_does_not_execute_top_level_or_emit_private_identifiers(self):
        with patch('builtins.compile', wraps=compile) as compile_spy:
            function, observed = M.ast_projection(source('PRIVATE_BINDING, irradiance'), INSPECTION)
        self.assertTrue(compile_spy.call_args_list)
        self.assertTrue(all((call.kwargs.get('flags', call.args[3] if len(call.args) > 3 else 0) & ast.PyCF_ONLY_AST)
                            for call in compile_spy.call_args_list))
        self.assertIsInstance(function, ast.FunctionDef)
        self.assertEqual(observed['loaderBindings'][1], {'token': 'irradiance'})
        self.assertNotIn('PRIVATE', json.dumps(observed))
        self.assertEqual(observed['returnEvidence']['numericConstants'], [100])
        self.assertFalse(observed['columnMeaningReviewed'])

    def test_assignment_order_and_return_arithmetic_have_distinct_review_bindings(self):
        _, first = M.ast_projection(source(), INSPECTION)
        _, swapped = M.ast_projection(source('irradiance, wavelength'), INSPECTION)
        _, scaled = M.ast_projection(source(final='value'), INSPECTION)
        self.assertNotEqual(first['loaderAssignmentSHA256'], swapped['loaderAssignmentSHA256'])
        self.assertNotEqual(first['returnEvidence'], scaled['returnEvidence'])

    def test_unknown_loader_shape_private_attribute_and_multiple_returns_fail(self):
        self.rejected('LOADER_ASSIGNMENT_UNREVIEWED', lambda: M.ast_projection(source('values'), INSPECTION))
        self.rejected('PRIVATE_ATTRIBUTE_UNSUPPORTED', lambda: M.ast_projection(source(extra='    value = np.__dict__\n'), INSPECTION))
        self.rejected('RETURN_EVIDENCE_UNREVIEWED', lambda: M.ast_projection(source(extra='    return value\n'), INSPECTION))

    def test_profile_requires_every_observed_hash_and_explicit_scale(self):
        p = deepcopy(P)
        _, syntax = M.ast_projection(source(), INSPECTION)
        rows = [{'name': 'numpy', 'profileSHA256': 'a' * 64}, {'name': 'scipy', 'profileSHA256': 'b' * 64}]
        p['executionProfile'] = {
            'loaderAssignmentSHA256': syntax['loaderAssignmentSHA256'],
            'attributeInventorySHA256': syntax['attributeInventorySHA256'],
            'returnEvidenceSHA256': M.sha(M.canonical(syntax['returnEvidence']).encode()),
            'wheelProfiles': {row['name']: row['profileSHA256'] for row in rows},
            'columnOrder': ['vacuum-wavelength-nm', 'irradiance-W/m^2/nm'], 'outputScale': 'percent'}
        p['cases']['expectedOutputScale'] = None
        self.rejected('OUTPUT_SCALE_UNREVIEWED', lambda: M.verify_profile(p, syntax, rows))
        p['cases']['expectedOutputScale'] = 'percent'
        self.assertEqual(M.verify_profile(p, syntax, rows)['outputScale'], 'percent')
        p['executionProfile']['wheelProfiles']['numpy'] = '0' * 64
        self.rejected('EXECUTION_PROFILE_MISMATCH', lambda: M.verify_profile(p, syntax, rows))

    def test_io_facades_allow_only_exact_virtual_source_and_no_plotting(self):
        os_facade = M.controlled_path()
        directory = os_facade.path.dirname(M.VIRTUAL_MODULE)
        self.assertEqual(os_facade.path.join(directory, 'am1.5G.dat'), M.VIRTUAL_SPECTRUM)
        self.rejected('PATH_OPERATION_DENIED', lambda: os_facade.path.dirname('/etc/passwd'))
        self.rejected('PATH_OPERATION_DENIED', lambda: os_facade.path.join(directory, '../escape'))
        self.rejected('UNREVIEWED_GLOBAL_ATTRIBUTE', lambda: os_facade.system)
        self.rejected('GLOBAL_MUTATION_DENIED', lambda: setattr(os_facade, 'path', None))
        self.rejected('UNEXPECTED_IO_OR_PLOT', lambda: M.denied('PRIVATE'))

    def test_reviewed_loader_never_opens_virtual_g173_and_requires_exact_arguments(self):
        loader = INSPECTION.controlled_loader([115.5, 116.5], [1, 2], [0, 1], tuple)
        with patch('builtins.open', side_effect=AssertionError('no actual data-file access')):
            self.assertEqual(loader(M.VIRTUAL_SPECTRUM, usecols=[0, 1], unpack=True, skiprows=2), ((115.5, 116.5), (1.0, 2.0)))
        with self.assertRaises(INSPECTION.ComparatorError):
            loader(M.VIRTUAL_SPECTRUM, usecols=[1, 0], unpack=True, skiprows=2)

    def test_full_source_arrays_check_exact_header_hash_rows_grid_and_nonnegative_values(self):
        raw = b'wavelength (nm),irradiance (W/m^2/nm),uncertainty (W/m^2/nm)\n115.5,1,0\n116.5,2,0\n'
        p = {'illumination': {'bytes': len(raw), 'sha256': M.sha(raw), 'rows': 2,
             'headerSHA256': M.sha(raw.splitlines(keepends=True)[0]), 'columns': P['illumination']['columns']}}
        self.assertEqual(M.source_arrays(raw, p), ([115.5, 116.5], [1.0, 2.0]))
        self.rejected('ILLUMINATION_PIN', lambda: M.source_arrays(raw + b'\n', p))
        for modified in [raw.replace(b'116.5', b'115.5'), raw.replace(b'116.5,2', b'116.5,-2')]:
            changed = deepcopy(p)
            changed['illumination'].update(bytes=len(modified), sha256=M.sha(modified))
            self.rejected('ILLUMINATION_VALUES', lambda: M.source_arrays(modified, changed))

    def test_acquisition_guard_happens_before_any_open_or_body(self):
        inspector = Mock()
        inspector.host_guard.side_effect = M.ExecutionError('SYNTHETIC_HOST_DENIED')
        self.rejected('SYNTHETIC_HOST_DENIED', lambda: M.fetch_fixed(P['wheels'][0]['url'], 1, 'a' * 64, inspector, {'application/zip'}))
        inspector.opener.assert_not_called()

    def test_acquisition_identity_mime_hash_encoding_and_exact_bytes(self):
        body = b'SYNTHETIC_BOUNDED_BYTES'
        url = P['wheels'][0]['url']
        def response():
            result = Mock()
            result.status = 200
            result.geturl.return_value = url
            result.headers = Message()
            result.headers['Content-Type'] = 'application/zip'
            result.read = io.BytesIO(body).read
            result.__enter__ = Mock(return_value=result)
            result.__exit__ = Mock(return_value=False)
            return result
        def inspector_for(result):
            inspector = Mock()
            inspector.deadline.return_value = nullcontext()
            inspector.opener.return_value.open.return_value = result
            return inspector
        result = response()
        self.assertEqual(M.fetch_fixed(url, len(body), M.sha(body), inspector_for(result), {'application/zip'}), body)
        for change, code in [(lambda r: setattr(r, 'status', 302), 'ACQUISITION_IDENTITY'),
                             (lambda r: r.headers.replace_header('Content-Type', 'text/html'), 'ACQUISITION_MIME'),
                             (lambda r: r.headers.add_header('Content-Encoding', 'gzip'), 'ACQUISITION_ENCODING'),
                             (lambda r: r.headers.add_header('Content-Type', 'application/zip'), 'ACQUISITION_DUPLICATE_HEADER')]:
            result = response()
            change(result)
            self.rejected(code, lambda: M.fetch_fixed(url, len(body), M.sha(body), inspector_for(result), {'application/zip'}))
        self.rejected('ACQUISITION_BYTES_OR_SHA256', lambda: M.fetch_fixed(url, len(body), '0' * 64, inspector_for(response()), {'application/zip'}))

    def test_workflow_and_reports_remain_hosted_only_data_only(self):
        text = (ROOT / '.github/workflows/controlled-am0-execution.yml').read_text()
        self.assertIn('default: inspect', text)
        self.assertIn('contents: read', text)
        self.assertIn('persist-credentials: false', text)
        self.assertIn('path: controlled-am0-execution-evidence/report.json', text)
        self.assertNotIn('pip install', text)
        self.assertNotIn('self-hosted', text)
        controller = (ROOT / 'solar-pipeline/execute-controlled-am0.py').read_text()
        for forbidden in ['extractall(', 'eval(', 'traceback.format_exc', 'shell=True']:
            self.assertNotIn(forbidden, controller)


if __name__ == '__main__':
    unittest.main()
