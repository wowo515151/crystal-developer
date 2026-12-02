"""Finite-support paired diagnostic using only the reviewed Pymatgen function and exact wheels.

This is a hosted-only proposal. It does not run during import, has no default network
or local acquisition path, and never stores source/wheel payloads in the repository.
"""
import ast
import __future__
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import socket
import struct
import subprocess
import sys
import tempfile
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
FILES = {
    'pins': 'solar-pipeline/paired-am0-pins.json',
    'profile': 'solar-pipeline/paired-am0-profile.json',
    'bundle': 'solar-reference/lasp-am0-v2.bundle.json',
    'native': 'paired-am0-evidence/native.json',
    'output': 'paired-am0-evidence/report.json',
    'controller': 'solar-pipeline/execute-controlled-am0.py',
    'inspection': 'solar-pipeline/compare-pymatgen-am0.py',
    'hostGuard': 'solar-pipeline/inspect-pymatgen-module.py',
}
SOURCE_PATHS = [
    'solar-pipeline/run-paired-am0-upstream.py', 'solar-pipeline/run-paired-am0-native.mjs',
    'solar-pipeline/paired-am0-profile.json', 'solar-pipeline/paired-am0-pins.json',
    'tests/solar/test-paired-am0-native.mjs', 'tests/solar/test_paired_am0_upstream.py',
    'tests/solar/test_paired_am0_scoped_guard.py',
    '.github/workflows/paired-am0-slme-diagnostic.yml',
    'solar-pipeline/execute-controlled-am0.py', 'solar-pipeline/compare-pymatgen-am0.py',
    'solar-pipeline/inspect-pymatgen-module.py', 'data-pipeline/pipeline.py', 'data-pipeline/reviewed-pins.json',
    'packages/solar/src/slme.ts', 'packages/spectra/src/series.ts', 'packages/spectra/src/constants.ts',
    'packages/spectra/src/integrate.ts', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
]
PINS_SHA256 = '0e141fd093d2510a7b1dca28ef8b12adb8391581e6e9bb1da740431fe24e5b38'
ACTIVE_STAGE = 'initialization'
CHILD_PHASES = frozenset({'set-child-resource-limits', 'read-pinned-module', 'parse-function-metadata', 'inspect-pinned-wheels',
    'verify-reviewed-execution-profile', 'install-pinned-wheel-files', 'import-pinned-dependencies',
    'check-import-identities', 'prepare-shared-inputs', 'compile-reviewed-function', 'execute-four-cases',
    'complete', 'write-child-report'})
CHILD_ERROR_CLASSES = frozenset({'AttributeError', 'AssertionError', 'BadZipFile', 'BufferError', 'EOFError',
    'ExecutionError', 'FileExistsError', 'FileNotFoundError', 'ImportError', 'IndexError', 'KeyError',
    'LargeZipFile', 'MemoryError', 'ModuleNotFoundError', 'NotADirectoryError', 'OSError', 'OverflowError',
    'PairError', 'PermissionError', 'RecursionError', 'RuntimeError', 'SyntaxError', 'TimeoutError',
    'TypeError', 'ValueError', 'ZeroDivisionError'})
VIRTUAL_MODULE = '/__crystal_reference__/pymatgen/analysis/solar/slme.py'
VIRTUAL_DIRECTORY = '/__crystal_reference__/pymatgen/analysis/solar'
VIRTUAL_SPECTRUM = VIRTUAL_DIRECTORY + '/am1.5G.dat'
NP_ATTRIBUTES = frozenset({'array', 'exp', 'linspace', 'loadtxt', 'sqrt', 'zeros', 'pi'})
CONSTANT_ATTRIBUTES = frozenset({'h', 'c', 'k', 'e', 'physical_constants', 'Planck', 'Boltzmann', 'elementary_charge', 'speed_of_light', 'electron_volt'})


class PairError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Paired AM0 hosted runner rejected input')


def fail(code):
    raise PairError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail('DUPLICATE_JSON_KEY')
        result[key] = value
    return result


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_pinned_inputs():
    pins_raw = (ROOT / FILES['pins']).read_bytes()
    if len(pins_raw) > 8192 or sha(pins_raw) != PINS_SHA256:
        fail('PAIR_PINS_SHA256')
    pins = json.loads(pins_raw, object_pairs_hook=unique)
    profile_raw = (ROOT / FILES['profile']).read_bytes()
    bundle_raw = (ROOT / FILES['bundle']).read_bytes()
    if len(profile_raw) != pins['profile']['bytes'] or sha(profile_raw) != pins['profile']['sha256']:
        fail('PAIR_PROFILE_SHA256')
    if len(bundle_raw) != pins['bundle']['bytes'] or sha(bundle_raw) != pins['bundle']['sha256']:
        fail('PAIR_BUNDLE_SHA256')
    profile = json.loads(profile_raw, object_pairs_hook=unique)
    bundle = json.loads(bundle_raw, object_pairs_hook=unique)
    if (profile['id'] != 'cd058-paired-native-pymatgen-am0-four-cases-v1'
            or profile['status'] != 'frozen-finite-band-diagnostic-awaiting-parent-review'
            or bundle['kind'] != 'lasp-am0-linear-centre-active-v1' or bundle['scope'] != 'source-reference'
            or bundle['source']['sha256'] != pins['bundle']['sourceSha256']
            or bundle['rights']['sha256'] != profile['referenceSource']['rightsSHA256']
            or bundle['policySHA256'] != profile['referenceSource']['policySHA256']
            or profile['referenceSource']['bundleSHA256'] != pins['bundle']['sha256']
            or len(bundle['active']['samples']) != 2366
            or bundle['scientificAdmission'] is not False or bundle['slmeValidated'] is not False):
        fail('PAIR_SOURCE_BINDING')
    samples = bundle['active']['samples']
    wavelengths, irradiances = [], []
    for index, row in enumerate(samples):
        if set(row) != {'sourceIndex', 'uncertainty', 'x', 'y'}:
            fail('PAIR_SOURCE_ROW_SHAPE')
        x, y = row['x'], row['y']
        if (type(x) not in (int, float) or type(y) not in (int, float) or not math.isfinite(x) or not math.isfinite(y)
                or y < 0 or index and not x > wavelengths[-1]):
            fail('PAIR_SOURCE_ROW_VALUE')
        wavelengths.append(float(x)); irradiances.append(float(y))
    if wavelengths[0] != 115.5 or wavelengths[-1] != bundle['active']['cutoffNm']:
        fail('PAIR_SOURCE_AXIS')
    profile_sha = sha(profile_raw)
    input_sha = sha(b'CD058-PAIRED-INPUT-v1\0' + profile_raw + bundle_raw)
    energy_alpha = [(index / 200, 1_000_000.0) for index in range(1, 4001)]
    array_digest = hashlib.sha256(b'CD058-PAIRED-ARRAYS-v1\0')
    array_digest.update(str(len(energy_alpha)).encode()); array_digest.update(b'\0')
    for x, y in energy_alpha:
        array_digest.update(struct.pack('>d', x)); array_digest.update(struct.pack('>d', y))
    array_digest.update(str(len(wavelengths)).encode()); array_digest.update(b'\0')
    for x, y in zip(wavelengths, irradiances):
        array_digest.update(struct.pack('>d', x)); array_digest.update(struct.pack('>d', y))
    return pins, profile, bundle, profile_raw, bundle_raw, energy_alpha, wavelengths, irradiances, profile_sha, input_sha, array_digest.hexdigest()


def native_matches(profile, pins, input_sha, arrays_sha):
    raw = (ROOT / FILES['native']).read_bytes()
    if not 1 <= len(raw) <= 65536:
        fail('NATIVE_REPORT_BOUND')
    native = json.loads(raw, object_pairs_hook=unique)
    if (native.get('status') not in ('native-cases-complete-awaiting-pinned-upstream-pair', 'native-cases-produced-with-abstentions')
            or native.get('profileSHA256') != pins['profile']['sha256']
            or native.get('inputSHA256') != input_sha or native.get('sharedArraysSHA256') != arrays_sha
            or native.get('sourceSHA256') != profile['referenceSource']['sourceSHA256']
            or len(native.get('results', [])) != 4):
        fail('NATIVE_REPORT_BINDING')
    return native


def report_source_hashes():
    result = {}
    for relative in SOURCE_PATHS:
        raw = (ROOT / relative).read_bytes()
        if len(raw) > 2_000_000: fail('SOURCE_HASH_BOUND')
        result[relative] = sha(raw)
    return result


def bounded_run_identity():
    result = {}
    for key in ('GITHUB_REPOSITORY', 'GITHUB_SHA', 'GITHUB_REF', 'GITHUB_WORKFLOW_REF', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT'):
        value = os.environ.get(key, '')
        result[key] = value if isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_./@-]{1,160}', value) else None
    return result


def write_minimal_report(code, stage):
    identity = bounded_run_identity()
    report = {'schema': 1, 'task': 'CD-058-native-pymatgen-paired-AM0-finite-band-diagnostic',
        'state': 'failed-before-paired-completion', 'stage': stage, 'failure': {'code': code},
        'runIdentity': identity, 'sourceRepository': identity.get('GITHUB_REPOSITORY'),
        'sourceCommit': identity.get('GITHUB_SHA'), 'sourceRef': identity.get('GITHUB_REF'),
        'workflowRunId': identity.get('GITHUB_RUN_ID'), 'workflowRunAttempt': identity.get('GITHUB_RUN_ATTEMPT'),
        'native': None, 'upstream': None, 'comparisons': [], 'scientificAdmission': False,
        'publishedMaterialValidation': False, 'stockG173Parity': False, 'achievedCellEfficiency': False,
        'sourceOrWheelArtifactsPersisted': False, 'temporaryWorkspaceCreated': False, 'temporaryArtifactsRemoved': None,
        'sourceHashes': report_source_hashes()}
    native_path = ROOT / FILES['native']
    if native_path.is_file():
        raw = native_path.read_bytes()
        if len(raw) <= 65536:
            report['generatedInputs'] = {'nativeReport': {'path': FILES['native'], 'bytes': len(raw), 'sha256': sha(raw)}}
            try:
                report['native'] = json.loads(raw, object_pairs_hook=unique)
            except Exception:
                report['native'] = {'state': 'unreadable-generated-report'}
    if ROOT.joinpath(FILES['bundle']).is_file():
        raw = (ROOT / FILES['bundle']).read_bytes()
        report['sourceBundle'] = {'path': FILES['bundle'], 'bytes': len(raw), 'sha256': sha(raw)}
    encoded = json.dumps(report, indent=2, allow_nan=False).encode() + b'\n'
    if len(encoded) > 65536: fail('FAILURE_REPORT_BOUND')
    output = ROOT / FILES['output']; output.parent.mkdir(exist_ok=True); output.write_bytes(encoded)
    return report


def source_loader_arrays(wavelengths, irradiances, numpy):
    inspection = owned('cd_paired_am0_loader_contract', FILES['inspection'])
    factory = inspection.controlled_loader(wavelengths, irradiances, [0, 1], lambda values: numpy.array(values, dtype=float))
    return factory


def project_reviewed_upstream_function(controller, module_raw):
    inspection = owned('cd_paired_am0_inert_inspection', FILES['inspection'])
    return controller.ast_projection(module_raw, inspection)


def child_error_class(error):
    name = type(error).__name__
    return name if name in CHILD_ERROR_CLASSES else 'OtherException'


def mark_child_phase(report, phase):
    if phase not in CHILD_PHASES:
        fail('CHILD_PHASE_UNREVIEWED')
    report['phase'] = phase


def run_upstream_child(directory, manifest_sha):
    controller = owned('cd_paired_am0_controller', FILES['controller'])
    inspector = owned('cd_paired_am0_host_guard', FILES['hostGuard'])
    pins, profile, bundle, profile_raw, bundle_raw, grid_alpha, wavelengths, irradiances, profile_sha, input_sha, arrays_sha = read_pinned_inputs()
    inspector.host_guard(profile['scopedRuntime'])
    p = controller.policy()
    directory = Path(directory).resolve(strict=True)
    if directory.parent != Path(tempfile.gettempdir()).resolve() or not re.fullmatch('cd-paired-am0-[A-Za-z0-9_-]+', directory.name):
        fail('CHILD_ROOT')
    manifest_raw = (directory / 'manifest.json').read_bytes()
    if len(manifest_raw) > 16384 or sha(manifest_raw) != manifest_sha:
        fail('CHILD_MANIFEST')
    manifest = json.loads(manifest_raw, object_pairs_hook=unique)
    expected_manifest = {'pinsSHA256': PINS_SHA256, 'profileSHA256': profile_sha, 'bundleSHA256': sha(bundle_raw), 'inputSHA256': input_sha, 'arraysSHA256': arrays_sha}
    if manifest != expected_manifest:
        fail('CHILD_MANIFEST')
    report = {'status': 'failed', 'phase': 'set-child-resource-limits', 'failurePhase': None, 'failureClass': None,
              'algorithmExecuted': False, 'dependenciesInstalled': False,
              'dependencyImportsAttempted': False, 'functionDefinitionCompiled': False, 'completedCases': 0}
    try:
        mark_child_phase(report, 'set-child-resource-limits')
        import resource
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        resource.setrlimit(resource.RLIMIT_CPU, (p['bounds']['childCPUSeconds'], p['bounds']['childCPUSeconds']))
        resource.setrlimit(resource.RLIMIT_AS, (p['bounds']['childMemoryBytes'], p['bounds']['childMemoryBytes']))
        mark_child_phase(report, 'read-pinned-module')
        module_raw = (directory / 'module.bin').read_bytes()
        if len(module_raw) != p['source']['moduleBytes'] or sha(module_raw) != p['source']['moduleSHA256']:
            fail('PINNED_MODULE')
        mark_child_phase(report, 'parse-function-metadata')
        function, syntax = project_reviewed_upstream_function(controller, module_raw)
        if (syntax['function']['functionASTSHA256'] != profile['upstream']['functionASTSHA256']
                or syntax['function']['freeGlobalsSHA256'] != p['source']['freeGlobalsSHA256']
                or syntax['function']['unsupportedScopeConstructs'] or syntax['function']['unknownGlobalCount']):
            fail('UPSTREAM_FUNCTION_PROFILE')
        mark_child_phase(report, 'inspect-pinned-wheels')
        wheel_raws, wheel_rows = [], []
        for expected in p['wheels']:
            raw = (directory / expected['filename']).read_bytes()
            wheel_rows.append(controller.inspect_wheel(raw, expected, p['bounds']))
            wheel_raws.append((expected, raw))
        mark_child_phase(report, 'verify-reviewed-execution-profile')
        controller.verify_profile(p, syntax, wheel_rows)
        mark_child_phase(report, 'install-pinned-wheel-files')
        site = directory / 'site'; site.mkdir()
        for expected, raw in wheel_raws:
            controller.install_root_wheel(raw, expected, p['bounds'], site)
        report['dependenciesInstalled'] = True
        mark_child_phase(report, 'import-pinned-dependencies')
        sys.path.insert(0, str(site))
        socket.socket = lambda *a, **k: fail('NETWORK_DENIED')
        socket.create_connection = lambda *a, **k: fail('NETWORK_DENIED')
        report['dependencyImportsAttempted'] = True
        import numpy as np
        import scipy
        from scipy import constants
        from scipy.integrate import simpson
        from scipy.interpolate import interp1d
        mark_child_phase(report, 'check-import-identities')
        if np.__version__ != profile['upstream']['numpyVersion'] or scipy.__version__ != profile['upstream']['scipyVersion']:
            fail('IMPORTED_VERSION')
        for imported in (np, scipy):
            if not Path(imported.__file__).resolve().is_relative_to(site.resolve()):
                fail('IMPORTED_PATH')
        loader_calls = []
        mark_child_phase(report, 'prepare-shared-inputs')
        loader_factory = source_loader_arrays(wavelengths, irradiances, np)
        def loader(*args, **kwargs):
            loader_calls.append(1)
            if len(loader_calls) > 4:
                fail('LOADER_CALL_BOUND')
            return loader_factory(*args, **kwargs)
        def denied(*args, **kwargs):
            fail('PLOT_OR_EXTRA_IO_DENIED')
        class Facade:
            __slots__ = ('_fields',)
            def __init__(self, fields): object.__setattr__(self, '_fields', fields)
            def __getattr__(self, name):
                if name not in self._fields: fail('UNREVIEWED_GLOBAL_ATTRIBUTE')
                return self._fields[name]
            def __setattr__(self, name, value): fail('GLOBAL_MUTATION_DENIED')
        def path_dirname(value):
            if value != VIRTUAL_MODULE: fail('PATH_DENIED')
            return VIRTUAL_DIRECTORY
        def path_join(value, name):
            if value != VIRTUAL_DIRECTORY or name != 'am1.5G.dat': fail('PATH_DENIED')
            return VIRTUAL_SPECTRUM
        numpy_facade = Facade({name: loader if name == 'loadtxt' else getattr(np, name) for name in controller.NP_ATTRIBUTES})
        globals_ = {'__builtins__': {'len': len, 'range': range, 'str': str}, '__file__': VIRTUAL_MODULE,
                    'np': numpy_facade, 'os': Facade({'path': Facade({'dirname': path_dirname, 'join': path_join})}),
                    'plt': Facade({'plot': denied, 'show': denied}),
                    'constants': Facade({name: getattr(constants, name) for name in controller.CONSTANT_ATTRIBUTES}),
                    'interp1d': interp1d, 'simpson': simpson}
        mark_child_phase(report, 'compile-reviewed-function')
        tree = ast.Module(body=[function], type_ignores=[]); ast.fix_missing_locations(tree)
        code = compile(tree, '<exact-pinned-slme-function>', 'exec', flags=__future__.annotations.compiler_flag, dont_inherit=True)
        exec(code, globals_)
        report['functionDefinitionCompiled'] = True
        mark_child_phase(report, 'execute-four-cases')
        grid = np.array([x for x, _ in grid_alpha], dtype=float)
        alpha = np.array([y for _, y in grid_alpha], dtype=float)
        source_cases = []
        for thickness_index, thickness in enumerate(profile['sharedInputs']['thicknessM']):
            for gap_index, direct in enumerate(profile['sharedInputs']['directAllowedGapEV']):
                before = len(loader_calls)
                report['algorithmExecuted'] = True
                value = float(globals_['slme'](grid.copy(), alpha.copy(), direct, profile['sharedInputs']['fundamentalGapEV'],
                    thickness=thickness, temperature=profile['sharedInputs']['temperatureK'],
                    absorbance_in_inverse_centimeters=False, cut_off_absorbance_below_direct_allowed_gap=True, plot_current_voltage=False))
                if len(loader_calls) != before + 1:
                    fail('ILLUMINATION_LOADER_COUNT')
                fraction = value / 100.0 if profile['upstream']['upstreamReturnScale'] == 'percent' else value
                if not math.isfinite(fraction) or not 0 <= fraction <= 1:
                    fail('UPSTREAM_OUTPUT_RANGE')
                source_cases.append({'caseId': f'paired-case-{thickness_index}-{gap_index}', 'thicknessM': thickness,
                    'fundamentalGapEV': profile['sharedInputs']['fundamentalGapEV'], 'directAllowedGapEV': direct,
                    'temperatureK': profile['sharedInputs']['temperatureK'], 'upstreamPercent': value,
                    'efficiencyFraction': fraction, 'sourceSHA256': profile['referenceSource']['sourceSHA256'],
                    'absorptionUnit': '1/m', 'irradianceUnit': 'W/m2/nm', 'referenceAxis': 'vacuum-nm'})
                report['completedCases'] = len(source_cases)
        mark_child_phase(report, 'complete')
        report.update({'status': 'upstream-cases-complete', 'cases': source_cases, 'inputSHA256': input_sha,
            'sharedArraysSHA256': arrays_sha, 'sourceBundleSHA256': pins['bundle']['sha256'],
            'sourceSHA256': profile['referenceSource']['sourceSHA256'], 'sourceKnots': len(wavelengths),
            'illuminationLoaderCalls': len(loader_calls), 'sourceInterpolation': 'exact active wavelength/irradiance source knots; upstream interpolation unchanged',
            'algorithmFunctionASTSHA256': syntax['function']['functionASTSHA256'], 'wheelProfiles': [v['profileSHA256'] for v in wheel_rows]})
    except Exception as error:
        report['failurePhase'] = report['phase']
        report['failureClass'] = child_error_class(error)
        report['failureCode'] = error.code if isinstance(error, (PairError, controller.ExecutionError)) else 'CONTROLLED_UPSTREAM_FAILURE'
    mark_child_phase(report, 'write-child-report')
    raw = json.dumps(report, indent=2, allow_nan=False).encode() + b'\n'
    if len(raw) > 65536: fail('CHILD_REPORT_BOUND')
    (directory / 'child.json').write_bytes(raw)
    return report['status'] == 'upstream-cases-complete'


def acquire_and_run():
    global ACTIVE_STAGE
    ACTIVE_STAGE = 'load-host-guard'
    controller = owned('cd_paired_am0_controller_host', FILES['controller'])
    inspector = owned('cd_paired_am0_host_guard_host', FILES['hostGuard'])
    p = controller.policy()
    if os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true':
        fail('HOSTED_AUTHORIZATION_VARIABLE')
    for key, env in [('GITHUB_REPOSITORY', 'GITHUB_REPOSITORY'), ('GITHUB_SHA', 'GITHUB_SHA'), ('GITHUB_REF', 'GITHUB_REF'), ('GITHUB_RUN_ID', 'GITHUB_RUN_ID'), ('GITHUB_RUN_ATTEMPT', 'GITHUB_RUN_ATTEMPT')]:
        value = os.environ.get(env, '')
        if not re.fullmatch(r'[A-Za-z0-9_./-]{1,160}', value): fail('RUN_IDENTITY')
    ACTIVE_STAGE = 'bind-frozen-inputs'
    pins, profile, bundle, profile_raw, bundle_raw, grid_alpha, wavelengths, irradiances, profile_sha, input_sha, arrays_sha = read_pinned_inputs()
    ACTIVE_STAGE = 'verify-scoped-host-identity'
    host = inspector.host_guard(profile['scopedRuntime'])
    if (profile['upstream']['commit'] != p['source']['commit']
            or profile['upstream']['moduleSHA256'] != p['source']['moduleSHA256']
            or profile['upstream']['functionASTSHA256'] != p['source']['functionASTSHA256']
            or profile['upstream']['numpyVersion'] != p['wheels'][0]['version']
            or profile['upstream']['scipyVersion'] != p['wheels'][1]['version']):
        fail('UPSTREAM_PIN_RELATION')
    ACTIVE_STAGE = 'verify-native-receipt'
    native = native_matches(profile, json.loads((ROOT / FILES['pins']).read_bytes(), object_pairs_hook=unique), input_sha, arrays_sha)
    report = {'schema': 1, 'task': 'CD-058-native-pymatgen-paired-AM0-finite-band-diagnostic',
        'state': 'failed', 'python': host, 'sourceRepository': os.environ.get('GITHUB_REPOSITORY'),
        'sourceCommit': os.environ.get('GITHUB_SHA'), 'sourceRef': os.environ.get('GITHUB_REF'),
        'workflowRef': os.environ.get('GITHUB_WORKFLOW_REF'),
        'workflowRunId': os.environ.get('GITHUB_RUN_ID'), 'workflowRunAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'),
        'profileSHA256': profile_sha, 'profileId': profile['id'], 'sourceBundleSHA256': sha(bundle_raw),
        'sourceSHA256': profile['referenceSource']['sourceSHA256'], 'rightsSHA256': profile['referenceSource']['rightsSHA256'],
        'policySHA256': profile['referenceSource']['policySHA256'], 'inputSHA256': input_sha, 'sharedArraysSHA256': arrays_sha,
        'native': native, 'upstream': None, 'comparisons': [], 'scientificAdmission': False,
        'publishedMaterialValidation': False, 'stockG173Parity': False, 'achievedCellEfficiency': False,
        'sourceOrWheelArtifactsPersisted': False, 'temporaryWorkspaceCreated': False, 'temporaryArtifactsRemoved': None}
    report['scopedObserverEvidence'] = pins['scopedObserver']
    temporary = None
    try:
        ACTIVE_STAGE = 'verify-first-party-prerequisites'
        if os.environ.get('PAIR_PREREQUISITES_PASSED') != 'true':
            fail('FIRST_PARTY_PREREQUISITE_FAILED')
        if native.get('status') != 'native-cases-complete-awaiting-pinned-upstream-pair' or any(
                row.get('nativeStatus') != 'calculated-finite-band' or not isinstance(row.get('efficiencyFraction'), (int, float))
                for row in native.get('results', [])):
            fail('NATIVE_ABSTENTION_PREVENTS_PAIR')
        ACTIVE_STAGE = 'create-isolated-workspace'
        temporary = tempfile.TemporaryDirectory(prefix='cd-paired-am0-')
        report['temporaryWorkspaceCreated'] = True
        directory = Path(temporary.name); directory.chmod(0o700)
        acquisitions = []
        ACTIVE_STAGE = 'fetch-exact-reviewed-source'
        module = inspector.fetch('module', profile['scopedRuntime']); notice = inspector.fetch('license', profile['scopedRuntime'])
        if len(module) != p['source']['moduleBytes'] or sha(module) != p['source']['moduleSHA256']:
            fail('PINNED_MODULE')
        if len(notice) != p['source']['noticeBytes'] or sha(notice) != p['source']['noticeSHA256']:
            fail('PINNED_NOTICE')
        notice_info = inspector.inspect_license(notice)
        if notice_info['standardMITGrantAndDisclaimerRecognized'] is not True:
            fail('MIT_NOTICE')
        (directory / 'module.bin').write_bytes(module); (directory / 'notice.bin').write_bytes(notice)
        acquisitions += [controller.acquisition('exact-module', module), controller.acquisition('exact-MIT-notice', notice)]
        wheel_rows = []
        ACTIVE_STAGE = 'fetch-exact-pinned-wheels'
        for expected in p['wheels']:
            raw = controller.fetch_fixed(expected['url'], expected['bytes'], expected['sha256'], inspector,
                {'application/octet-stream', 'binary/octet-stream', 'application/zip'}, profile['scopedRuntime'])
            wheel_rows.append(controller.inspect_wheel(raw, expected, p['bounds']))
            (directory / expected['filename']).write_bytes(raw)
            acquisitions.append(controller.acquisition('exact-wheel-' + expected['name'], raw))
        function, syntax = project_reviewed_upstream_function(controller, module)
        if (syntax['function']['functionASTSHA256'] != profile['upstream']['functionASTSHA256']
                or syntax['function']['freeGlobalsSHA256'] != p['source']['freeGlobalsSHA256']
                or syntax['function']['unsupportedScopeConstructs'] or syntax['function']['unknownGlobalCount']):
            fail('PINNED_FUNCTION_REVIEW')
        profile_rows = controller.verify_profile(p, syntax, wheel_rows)
        if profile_rows['outputScale'] != profile['upstream']['upstreamReturnScale']:
            fail('UPSTREAM_OUTPUT_SCALE_BINDING')
        manifest = {'pinsSHA256': PINS_SHA256, 'profileSHA256': profile_sha, 'bundleSHA256': sha(bundle_raw),
            'inputSHA256': input_sha, 'arraysSHA256': arrays_sha}
        manifest_raw = (canonical(manifest) + '\n').encode()
        (directory / 'manifest.json').write_bytes(manifest_raw)
        report['acquisitions'] = acquisitions
        report['moduleLicense'] = notice_info
        report['wheels'] = wheel_rows
        report['upstreamIdentity'] = {'repository': profile['upstream']['repository'], 'commit': profile['upstream']['commit'],
            'moduleSHA256': profile['upstream']['moduleSHA256'], 'functionASTSHA256': profile['upstream']['functionASTSHA256'],
            'codeLicense': profile['upstream']['codeLicense'], 'wheelNamesVersionsSHA256': [
                {'name': row['name'], 'version': row['version'], 'sha256': row['sha256'], 'profileSHA256': row['profileSHA256']} for row in wheel_rows]}
        report['comparisonProfile'] = {'id': profile['id'], 'predeclaredTolerance': profile['predeclaredComparison']['passDiagnosticOnly'],
            'historicalUpstreamOnlyTrial': {'runId': '46700365874', 'usedAsPairedNumericResult': False}}
        report['executionAttempted'] = True
        ACTIVE_STAGE = 'execute-isolated-upstream-function'
        env_allow = ['PATH', 'LANG', 'TMPDIR', 'GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'RUNNER_OS', 'RUNNER_ARCH', 'HOSTED_EXECUTION_AUTHORIZED',
            'GITHUB_REPOSITORY', 'GITHUB_EVENT_NAME', 'GITHUB_WORKFLOW_REF', 'GITHUB_REF', 'GITHUB_SHA', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'ImageOS', 'ImageVersion']
        env = {key: os.environ[key] for key in env_allow if key in os.environ}
        env.update({'OPENBLAS_NUM_THREADS': '1', 'OMP_NUM_THREADS': '1', 'MKL_NUM_THREADS': '1'})
        child = subprocess.run([sys.executable, '-I', '-B', str(Path(__file__).resolve()), '--isolated-paired-child', str(directory), sha(manifest_raw)],
            cwd=directory, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=p['bounds']['childSeconds'], check=False)
        child_raw = (directory / 'child.json').read_bytes()
        if len(child_raw) > 65536: fail('CHILD_OUTPUT_BOUND')
        upstream = json.loads(child_raw, object_pairs_hook=unique)
        report['upstream'] = upstream
        if child.returncode != 0 or upstream.get('status') != 'upstream-cases-complete':
            fail('UPSTREAM_CHILD_FAILED')
        if (upstream.get('inputSHA256') != input_sha or upstream.get('sharedArraysSHA256') != arrays_sha
                or upstream.get('sourceSHA256') != profile['referenceSource']['sourceSHA256']
                or native.get('inputSHA256') != upstream.get('inputSHA256')
                or native.get('sharedArraysSHA256') != upstream.get('sharedArraysSHA256')):
            fail('PAIRED_HASH_MISMATCH')
        ACTIVE_STAGE = 'compare-paired-cases'
        tolerance = profile['predeclaredComparison']['passDiagnosticOnly']
        native_cases = {row['caseId']: row for row in native['results']}
        upstream_cases = {row['caseId']: row for row in upstream['cases']}
        if set(native_cases) != set(upstream_cases) or len(native_cases) != 4:
            fail('CASE_SET_MISMATCH')
        for case_id in sorted(native_cases):
            a, b = native_cases[case_id], upstream_cases[case_id]
            for key in ('thicknessM', 'fundamentalGapEV', 'directAllowedGapEV', 'temperatureK', 'sourceSHA256'):
                if a.get(key) != b.get(key): fail('CASE_INPUT_MISMATCH')
            absolute = abs(a['efficiencyFraction'] - b['efficiencyFraction'])
            relative = absolute / max(abs(a['efficiencyFraction']), 1e-300)
            report['comparisons'].append({'caseId': case_id, 'nativeFraction': a['efficiencyFraction'],
                'pymatgenFraction': b['efficiencyFraction'], 'pymatgenPercent': b['upstreamPercent'],
                'absoluteFractionDifference': absolute, 'relativeDifference': relative,
                'withinPredeclaredAbsoluteTolerance': absolute <= tolerance['maximumAbsoluteFractionDifference'],
                'withinPredeclaredRelativeTolerance': relative <= tolerance['maximumRelativeDifference']})
        native_order = sorted(native_cases, key=lambda key: native_cases[key]['efficiencyFraction'], reverse=True)
        upstream_order = sorted(upstream_cases, key=lambda key: upstream_cases[key]['efficiencyFraction'], reverse=True)
        report['ordering'] = {'nativeDescendingCaseIds': native_order, 'pymatgenDescendingCaseIds': upstream_order,
            'sameOrdering': native_order == upstream_order}
        report['comparisonGate'] = {'kind': 'predeclared-gross-implementation-parity-diagnostic-only',
            'maximumAbsoluteFractionDifference': tolerance['maximumAbsoluteFractionDifference'],
            'maximumRelativeDifference': tolerance['maximumRelativeDifference'],
            'passed': all(row['withinPredeclaredAbsoluteTolerance'] and row['withinPredeclaredRelativeTolerance'] for row in report['comparisons']) and native_order == upstream_order,
            'isScientificAcceptance': False, 'isAccuracyBound': False, 'isPublishedMaterialValidation': False}
        report.update({'state': 'completed-paired-finite-active-band-diagnostic', 'allInputsMatched': True,
            'nativeInputSHA256': native['inputSHA256'], 'upstreamInputSHA256': upstream['inputSHA256'],
            'nativeArraysSHA256': native['sharedArraysSHA256'], 'upstreamArraysSHA256': upstream['sharedArraysSHA256'],
            'pymatgenReferencePowerScope': 'only active AM0 source knot support shared with native; not full reference power'})
    except Exception as error:
        report['failure'] = {'stage': ACTIVE_STAGE, 'code': error.code if isinstance(error, (PairError, controller.ExecutionError)) else 'CONTROLLED_HOST_FAILURE'}
    finally:
        if temporary is not None:
            temporary.cleanup()
        report['temporaryArtifactsRemoved'] = None if temporary is None else not Path(temporary.name).exists()
    ACTIVE_STAGE = 'persist-bounded-report'
    report['sourceHashes'] = report_source_hashes()
    native_raw = (ROOT / FILES['native']).read_bytes()
    report['generatedInputs'] = {'nativeReport': {'path': FILES['native'], 'bytes': len(native_raw), 'sha256': sha(native_raw)}}
    report['sourceBundle'] = {'path': FILES['bundle'], 'bytes': len(bundle_raw), 'sha256': sha(bundle_raw)}
    encoded = json.dumps(report, indent=2, allow_nan=False).encode() + b'\n'
    if len(encoded) > 65536:
        fail('FINAL_REPORT_BOUND')
    output = ROOT / FILES['output']; output.parent.mkdir(exist_ok=True); output.write_bytes(encoded)
    return (report['state'] == 'completed-paired-finite-active-band-diagnostic'
            and report.get('comparisonGate', {}).get('passed') is True)


def main():
    global ACTIVE_STAGE
    if len(sys.argv) == 4 and sys.argv[1] == '--isolated-paired-child':
        return 0 if run_upstream_child(sys.argv[2], sys.argv[3]) else 1
    if len(sys.argv) != 1:
        fail('ARGUMENTS_UNSUPPORTED')
    try:
        ok = acquire_and_run()
        return 0 if ok else 1
    except Exception as error:
        try:
            write_minimal_report(error.code if isinstance(error, (PairError,)) else 'CONTROLLED_HOST_FAILURE', ACTIVE_STAGE)
        except Exception:
            pass
        raise


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        sys.stderr.write(json.dumps({'failureCode': error.code if isinstance(error, PairError) else 'PAIRED_AM0_FAILURE'}) + '\n')
        sys.exit(1)
