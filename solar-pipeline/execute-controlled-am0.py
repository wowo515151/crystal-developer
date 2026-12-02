"""Two pinned wheels and one unchanged function, standard hosted runners only.

Importing and first-party synthetic tests never acquire or execute third-party code.
The default phase inspects; execution additionally requires adopted exact evidence.
"""
import ast
import __future__
import base64
import csv
from datetime import datetime, timezone
from email.parser import BytesParser
from email.policy import default as email_policy
import hashlib
import importlib.util
import io
import json
import math
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
FILES = ['solar-pipeline/execute-controlled-am0.py', 'solar-pipeline/controlled-am0-execution-pins.json',
         'tests/solar/test_controlled_am0_execution.py', 'docs/controlled-am0-execution.md',
         '.github/workflows/controlled-am0-execution.yml']
POLICY_SHA256 = 'c2f3186bc158a55b38d063e1d8a544f841652437fa61667c5cdd899621056d99'
NP_ATTRIBUTES = frozenset({'array', 'exp', 'linspace', 'loadtxt', 'sqrt', 'zeros', 'pi'})
CONSTANT_ATTRIBUTES = frozenset({'h', 'c', 'k', 'e', 'physical_constants', 'Planck', 'Boltzmann', 'elementary_charge', 'speed_of_light', 'electron_volt'})
SAFE_BINDINGS = frozenset({'wavelength', 'wavelengths', 'solar_wavelength', 'solar_wavelengths', 'solar_irradiance', 'irradiance'})
VIRTUAL_MODULE = '/__crystal_reference__/pymatgen/analysis/solar/slme.py'
VIRTUAL_DIRECTORY = '/__crystal_reference__/pymatgen/analysis/solar'
VIRTUAL_SPECTRUM = VIRTUAL_DIRECTORY + '/am1.5G.dat'


class ExecutionError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Controlled AM0 host stage rejected')


def fail(code):
    raise ExecutionError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def acquisition(role, raw):
    return {'role': role, 'bytes': len(raw), 'sha256': sha(raw),
            'retrievedAt': datetime.now(timezone.utc).isoformat()}


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result: fail('DUPLICATE_JSON_KEY')
        result[key] = value
    return result


def owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def policy():
    raw = (ROOT / FILES[1]).read_bytes()
    if len(raw) > 32768: fail('POLICY_BOUND')
    value = json.loads(raw, object_pairs_hook=unique)
    if sha(canonical(value).encode()) != POLICY_SHA256: fail('POLICY_MISMATCH')
    return value


def fetch_fixed(url, expected_bytes, expected_sha, inspector, media, scoped_profile=None):
    """Only a caller's fixed policy URL is used; no redirects or proxies."""
    if scoped_profile is None:
        inspector.host_guard()
    else:
        inspector.host_guard(scoped_profile)
    if not re.fullmatch(r'https://(?:files\.pythonhosted\.org|lasp\.colorado\.edu)/[A-Za-z0-9_./+-]+', url): fail('ACQUISITION_URL')
    if type(expected_bytes) is not int or not 1 <= expected_bytes <= 67108864: fail('ACQUISITION_BOUND')
    if not re.fullmatch('[a-f0-9]{64}', expected_sha): fail('ACQUISITION_PIN')
    request = urllib.request.Request(url, headers={'Accept-Encoding': 'identity', 'User-Agent': 'CrystalDeveloper-controlled-AM0/1'})
    with inspector.deadline():
        try: response = inspector.opener().open(request, timeout=30)
        except urllib.error.HTTPError as error:
            error.close(); fail('ACQUISITION_STATUS_OR_REDIRECT')
        with response:
            if response.status != 200 or response.geturl() != url: fail('ACQUISITION_IDENTITY')
            for field in ['Content-Type', 'Content-Length', 'Content-Encoding']:
                if len(response.headers.get_all(field, [])) > 1: fail('ACQUISITION_DUPLICATE_HEADER')
            content_type = response.headers.get('Content-Type')
            if (type(content_type) is not str or len(content_type) > 256
                    or content_type.split(';', 1)[0].strip().lower() not in media
                    or any(ord(char) < 32 or ord(char) >= 127 for char in content_type)):
                fail('ACQUISITION_MIME')
            if response.headers.get('Content-Encoding', 'identity').lower() != 'identity': fail('ACQUISITION_ENCODING')
            declared = response.headers.get('Content-Length')
            if declared is not None and declared != str(expected_bytes): fail('ACQUISITION_DECLARED_BYTES')
            chunks, length = [], 0
            while True:
                part = response.read(min(65536, expected_bytes + 1 - length))
                if not part: break
                length += len(part)
                if length > expected_bytes: fail('ACQUISITION_BYTE_BOUND')
                chunks.append(part)
            raw = b''.join(chunks)
            if length != expected_bytes or sha(raw) != expected_sha: fail('ACQUISITION_BYTES_OR_SHA256')
            return raw


def marker_without_extras(marker):
    """Three-valued check only for the empty-extra environment; no resolver."""
    if len(marker) > 512: fail('REQUIREMENT_MARKER_BOUND')
    try: tree = ast.parse(marker, mode='eval')
    except SyntaxError: return None
    if len(list(ast.walk(tree))) > 128: return None
    def visit(node):
        if isinstance(node, ast.BoolOp):
            values = [visit(child) for child in node.values]
            if isinstance(node.op, ast.And): return False if False in values else True if all(v is True for v in values) else None
            if isinstance(node.op, ast.Or): return True if True in values else False if all(v is False for v in values) else None
        if (isinstance(node, ast.Compare) and len(node.ops) == len(node.comparators) == 1
                and isinstance(node.left, ast.Name) and node.left.id == 'extra'
                and isinstance(node.comparators[0], ast.Constant) and type(node.comparators[0].value) is str):
            value = node.comparators[0].value
            if isinstance(node.ops[0], ast.Eq): return '' == value
            if isinstance(node.ops[0], ast.NotEq): return '' != value
            if isinstance(node.ops[0], ast.In): return '' in value
            if isinstance(node.ops[0], ast.NotIn): return '' not in value
        return None
    return visit(tree.body)


def requirements_profile(requirements, package):
    if len(requirements) > 128: fail('REQUIREMENTS_BOUND')
    required, optional = [], []
    for value in requirements:
        if type(value) is not str or len(value) > 1024: fail('REQUIREMENTS_BOUND')
        base, separator, marker = value.partition(';')
        if separator and marker_without_extras(marker.strip()) is False:
            optional.append(sha(value.encode())); continue
        if separator: fail('UNREVIEWED_RUNTIME_MARKER')
        compact = re.sub(r'\s+', '', base).lower()
        if package == 'scipy' and compact == 'numpy<2.5,>=1.23.5': required.append(compact)
        else: fail('ADDITIONAL_RUNTIME_DEPENDENCY')
    if required != ([] if package == 'numpy' else ['numpy<2.5,>=1.23.5']): fail('RUNTIME_CLOSURE_MISMATCH')
    return {'runtime': required, 'inactiveExtraCount': len(optional), 'inactiveExtraSHA256': sha(canonical(sorted(optional)).encode())}


def safe_member(name):
    if (type(name) is not str or not 1 <= len(name) <= 512 or name.startswith('/') or '\\' in name
            or any(ord(c) < 32 or ord(c) >= 127 for c in name) or any(c in name for c in ':<>"|?*')):
        fail('WHEEL_MEMBER_PATH')
    parts = name.rstrip('/').split('/')
    if any(part in ('', '.', '..') for part in parts): fail('WHEEL_MEMBER_PATH')
    if any(part.endswith('.data') or part == 'scripts' for part in parts) or name.lower().endswith('.pth'):
        fail('UNSUPPORTED_WHEEL_INSTALL_LAYOUT')
    return parts


def inspect_wheel(raw, expected, limits):
    if len(raw) != expected['bytes'] or sha(raw) != expected['sha256']: fail('WHEEL_RAW_PIN')
    dist = expected['name'] + '-' + expected['version'] + '.dist-info'
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        members = archive.infolist()
        if not 1 <= len(members) <= limits['wheelFiles']: fail('WHEEL_MEMBER_COUNT')
        seen, files, total = set(), {}, 0
        for member in members:
            parts = safe_member(member.filename)
            if member.filename.casefold() in seen: fail('WHEEL_DUPLICATE_MEMBER')
            seen.add(member.filename.casefold())
            if stat.S_IFMT(member.external_attr >> 16) not in (0, stat.S_IFREG, stat.S_IFDIR): fail('WHEEL_NONREGULAR_MEMBER')
            mode = stat.S_IFMT(member.external_attr >> 16)
            if (mode == stat.S_IFDIR and not member.is_dir()) or (mode == stat.S_IFREG and member.is_dir()): fail('WHEEL_MEMBER_KIND')
            if member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED): fail('WHEEL_COMPRESSION')
            if member.flag_bits & 1 or member.file_size > limits['memberBytes']: fail('WHEEL_MEMBER_BOUND')
            if parts[0] not in (expected['name'], expected['name'] + '.libs', dist): fail('UNSUPPORTED_WHEEL_ROOT')
            total += member.file_size
            if total > limits['wheelUncompressedBytes']: fail('WHEEL_UNCOMPRESSED_BOUND')
            if not member.is_dir(): files[member.filename] = member
        for key, bound in [('METADATA', limits['metadataBytes']), ('WHEEL', 32768), ('RECORD', 8388608)]:
            if dist + '/' + key not in files or files[dist + '/' + key].file_size > bound: fail('WHEEL_REQUIRED_METADATA')
        metadata_raw = archive.read(files[dist + '/METADATA'])
        message = BytesParser(policy=email_policy).parsebytes(metadata_raw)
        for field in ['Name', 'Version', 'Requires-Python']:
            if len(message.get_all(field, [])) != 1: fail('WHEEL_METADATA_IDENTITY')
        if message['Name'].lower() != expected['name'] or message['Version'] != expected['version'] or message['Requires-Python'] != '>=3.10': fail('WHEEL_METADATA_IDENTITY')
        wheel_raw = archive.read(files[dist + '/WHEEL'])
        wheel = BytesParser(policy=email_policy).parsebytes(wheel_raw)
        if wheel.get_all('Root-Is-Purelib', []) != ['false'] or wheel.get_all('Wheel-Version', []) != ['1.0']: fail('WHEEL_LAYOUT_VERSION')
        tags = wheel.get_all('Tag', [])
        if not 1 <= len(tags) <= 8 or any(not re.fullmatch(r'cp312-cp312-manylinux(?:_2_17_x86_64|2014_x86_64)', tag) for tag in tags): fail('WHEEL_PLATFORM_TAG')
        runtime = requirements_profile([str(value) for value in message.get_all('Requires-Dist', [])], expected['name'])
        notices = {}
        for name, member in files.items():
            if re.search(r'(?:license|copying|notice)', name.rsplit('/', 1)[-1], re.I):
                if member.file_size > limits['noticeBytes'] or len(notices) >= 64: fail('WHEEL_NOTICE_BOUND')
                # Paths can contain untrusted legal/prose text too. Retain identity only.
                notices[sha(name.encode())] = {'bytes': member.file_size, 'sha256': sha(archive.read(member))}
        if not notices: fail('WHEEL_NOTICES_MISSING')
        records = {}
        for row in csv.reader(io.StringIO(archive.read(files[dist + '/RECORD']).decode('utf-8')), strict=True):
            if len(row) != 3 or row[0] in records: fail('WHEEL_RECORD_SHAPE')
            safe_member(row[0]); records[row[0]] = row[1:]
        if set(records) != set(files): fail('WHEEL_RECORD_MEMBERS')
        for name, member in files.items():
            hashed, size = records[name]
            if name == dist + '/RECORD':
                if hashed or size: fail('WHEEL_RECORD_SELF')
                continue
            if not re.fullmatch(r'sha256=[A-Za-z0-9_-]{43}', hashed) or size != str(member.file_size): fail('WHEEL_RECORD_DIGEST')
            encoded = base64.urlsafe_b64encode(hashlib.sha256(archive.read(member)).digest()).decode().rstrip('=')
            if hashed != 'sha256=' + encoded: fail('WHEEL_RECORD_DIGEST')
        profile = {'metadataSHA256': sha(metadata_raw), 'wheelMetadataSHA256': sha(wheel_raw), 'requirements': runtime,
                   'notices': notices, 'noticeManifestSHA256': sha(canonical(notices).encode())}
        return {'name': expected['name'], 'version': expected['version'], 'bytes': len(raw), 'sha256': sha(raw),
                'files': len(files), 'uncompressedBytes': total, 'profile': profile, 'profileSHA256': sha(canonical(profile).encode()),
                'installed': False, 'imported': False}


def install_root_wheel(raw, expected, limits, destination):
    evidence = inspect_wheel(raw, expected, limits)
    if not destination.is_dir() or destination.is_symlink(): fail('INSTALL_ROOT')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for member in archive.infolist():
            target = destination.joinpath(*safe_member(member.filename))
            if member.is_dir(): target.mkdir(parents=True, exist_ok=True); continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as stream: stream.write(archive.read(member))
            target.chmod(0o644)
    return evidence


def ast_projection(raw, inspection):
    metadata = inspection.function_metadata(raw)
    tree = ast.parse(raw.decode('utf-8'))
    function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'slme')
    parents = {child: node for node in ast.walk(function) for child in ast.iter_child_nodes(node)}
    reads = [node for node in ast.walk(function) if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
             and isinstance(node.func.value, ast.Name) and node.func.value.id == 'np' and node.func.attr == 'loadtxt']
    if len(reads) != 1: fail('EXACT_LOADER_REQUIRED')
    assignment = parents.get(reads[0])
    if not isinstance(assignment, ast.Assign) or len(assignment.targets) != 1 or not isinstance(assignment.targets[0], (ast.Tuple, ast.List)): fail('LOADER_ASSIGNMENT_UNREVIEWED')
    targets = assignment.targets[0].elts
    if len(targets) != 2 or any(not isinstance(node, ast.Name) for node in targets): fail('LOADER_ASSIGNMENT_UNREVIEWED')
    bindings = [{'token': node.id} if node.id in SAFE_BINDINGS else {'sha256': sha(node.id.encode())} for node in targets]
    returns = [node for node in function.body if isinstance(node, ast.Return)]
    if len(returns) != 1: fail('RETURN_EVIDENCE_UNREVIEWED')
    returned = returns[0]
    if isinstance(returned.value, ast.Name):
        assignments = [node for node in function.body if isinstance(node, ast.Assign)
                       and any(isinstance(target, ast.Name) and target.id == returned.value.id for target in node.targets)]
        if len(assignments) == 1: returned = assignments[0]
    attributes = sorted({'.'.join(attribute_path(node)) for node in ast.walk(function) if isinstance(node, ast.Attribute)})
    if any(part.startswith('_') for path in attributes for part in path.split('.')): fail('PRIVATE_ATTRIBUTE_UNSUPPORTED')
    safe_paths = {'np.' + value for value in NP_ATTRIBUTES} | {'constants.' + value for value in CONSTANT_ATTRIBUTES} | {'os.path', 'os.path.dirname', 'os.path.join', 'plt.plot', 'plt.show'}
    projected = [value if value in safe_paths else 'sha256:' + sha(value.encode()) for value in attributes]
    return_evidence = {'astSHA256': sha(ast.dump(returned, include_attributes=False).encode()),
        'operators': sorted({type(node.op).__name__ for node in ast.walk(returned) if isinstance(node, ast.BinOp)}),
        'numericConstants': [node.value for node in ast.walk(returned) if isinstance(node, ast.Constant)
                             and type(node.value) in (int, float) and abs(node.value) <= 1e12 and math.isfinite(node.value)]}
    result = {'function': metadata, 'loaderAssignmentSHA256': sha(ast.dump(assignment, include_attributes=False).encode()),
              'loaderBindings': bindings, 'attributeInventorySHA256': sha(canonical(attributes).encode()),
              'attributeProjection': projected, 'returnEvidence': return_evidence,
              'columnMeaningReviewed': False, 'outputScaleReviewed': False}
    return function, result


def attribute_path(node):
    if isinstance(node, ast.Name): return [node.id]
    if isinstance(node, ast.Attribute): return attribute_path(node.value) + [node.attr]
    return ['computed-receiver']


def verify_profile(p, syntax, wheels):
    profile = p['executionProfile']
    if type(profile) is not dict: fail('EXECUTION_PROFILE_UNREVIEWED')
    expected = {'loaderAssignmentSHA256': syntax['loaderAssignmentSHA256'],
                'attributeInventorySHA256': syntax['attributeInventorySHA256'],
                'returnEvidenceSHA256': sha(canonical(syntax['returnEvidence']).encode()),
                'wheelProfiles': {row['name']: row['profileSHA256'] for row in wheels},
                'columnOrder': ['vacuum-wavelength-nm', 'irradiance-W/m^2/nm']}
    if any(profile.get(key) != value for key, value in expected.items()): fail('EXECUTION_PROFILE_MISMATCH')
    if profile.get('outputScale') not in ('fraction', 'percent') or p['cases']['expectedOutputScale'] != profile['outputScale']: fail('OUTPUT_SCALE_UNREVIEWED')
    return profile


class Facade:
    def __init__(self, fields): object.__setattr__(self, '_fields', fields)
    def __getattr__(self, name):
        if name not in self._fields: fail('UNREVIEWED_GLOBAL_ATTRIBUTE')
        return self._fields[name]
    def __setattr__(self, name, value): fail('GLOBAL_MUTATION_DENIED')


def controlled_path():
    def dirname(value):
        if value != VIRTUAL_MODULE: fail('PATH_OPERATION_DENIED')
        return VIRTUAL_DIRECTORY
    def join(directory, basename):
        if directory != VIRTUAL_DIRECTORY or basename != 'am1.5G.dat': fail('PATH_OPERATION_DENIED')
        return VIRTUAL_SPECTRUM
    return Facade({'path': Facade({'dirname': dirname, 'join': join})})


def denied(*args, **kwargs): fail('UNEXPECTED_IO_OR_PLOT')


def source_arrays(raw, p):
    source = p['illumination']
    if len(raw) != source['bytes'] or sha(raw) != source['sha256']: fail('ILLUMINATION_PIN')
    stream = io.BytesIO(raw)
    header_raw = stream.readline(4097)
    if len(header_raw) > 4096 or sha(header_raw) != source['headerSHA256']: fail('ILLUMINATION_HEADER')
    header = next(csv.reader([header_raw.decode('ascii')], strict=True))
    if header != source['columns']: fail('ILLUMINATION_HEADER')
    reader = csv.reader(io.TextIOWrapper(stream, encoding='ascii', newline=''), strict=True)
    x, y = [], []
    for index, row in enumerate(reader):
        if len(row) != 3 or index >= source['rows']: fail('ILLUMINATION_ROWS')
        values = [float(value) for value in row]
        if any(not math.isfinite(value) for value in values) or values[0] != 115.5 + index or min(values[1:]) < 0: fail('ILLUMINATION_VALUES')
        x.append(values[0]); y.append(values[1])
    if len(x) != source['rows']: fail('ILLUMINATION_ROWS')
    return x, y


def run_algorithm(function, p, spectrum, site, progress):
    """Only isolated_child calls this after its hosted guard and exact profile."""
    sys.path.insert(0, str(site))
    import socket
    socket.socket = denied; socket.create_connection = denied
    progress['dependencyImportsAttempted'] = True
    import numpy as np
    import scipy
    from scipy import constants
    from scipy.integrate import simpson
    from scipy.interpolate import interp1d
    if np.__version__ != p['wheels'][0]['version'] or scipy.__version__ != p['wheels'][1]['version']: fail('IMPORTED_VERSION_MISMATCH')
    for module in (np, scipy):
        if not Path(module.__file__).resolve().is_relative_to(site.resolve()): fail('IMPORTED_PATH_MISMATCH')
    inspection = owned('cd_execution_loader_contract', 'solar-pipeline/compare-pymatgen-am0.py')
    x, y = source_arrays(spectrum, p)
    loader_calls = []
    original_loader = inspection.controlled_loader(x, y, [0, 1], lambda values: np.array(values, dtype=float))
    def loader(*args, **kwargs):
        loader_calls.append(1)
        if len(loader_calls) > 4: fail('ILLUMINATION_CALL_BOUND')
        return original_loader(*args, **kwargs)
    numpy_facade = Facade({name: loader if name == 'loadtxt' else getattr(np, name) for name in NP_ATTRIBUTES})
    globals_ = {'__builtins__': {'len': len, 'range': range, 'str': str}, '__file__': VIRTUAL_MODULE,
                'np': numpy_facade, 'os': controlled_path(), 'plt': Facade({'plot': denied, 'show': denied}),
                'constants': Facade({name: getattr(constants, name) for name in CONSTANT_ATTRIBUTES}),
                'interp1d': interp1d, 'simpson': simpson}
    module = ast.Module(body=[function], type_ignores=[])
    ast.fix_missing_locations(module)
    # Apply the same standard future feature without exposing an import builtin.
    code = compile(module, '<exact-pinned-slme-function>', 'exec', flags=__future__.annotations.compiler_flag, dont_inherit=True)
    exec(code, globals_)
    progress['functionDefinitionCompiled'] = True
    cases = p['cases']; grid = np.array([index / 200 for index in range(1, 4001)], dtype=float)
    absorption = np.array([cases['absorptionInverseM']] * len(grid), dtype=float)
    results = []
    for thickness in cases['thicknessM']:
        for direct in cases['directAllowedGapEV']:
            progress['algorithmInvocationsAttempted'] += 1
            progress['algorithmExecuted'] = True
            before = len(loader_calls)
            value = float(globals_['slme'](grid.copy(), absorption.copy(), direct, cases['fundamentalGapEV'],
                thickness=thickness, temperature=cases['temperatureK'], absorbance_in_inverse_centimeters=False,
                cut_off_absorbance_below_direct_allowed_gap=True, plot_current_voltage=False))
            if len(loader_calls) != before + 1: fail('ILLUMINATION_CALL_COUNT')
            scale = p['executionProfile']['outputScale']
            if not math.isfinite(value) or not 0 <= value <= (1 if scale == 'fraction' else 100): fail('UPSTREAM_OUTPUT_RANGE')
            results.append({'thicknessM': thickness, 'directAllowedGapEV': direct, 'fundamentalGapEV': cases['fundamentalGapEV'],
                            'temperatureK': cases['temperatureK'], 'upstreamValue': value, 'reviewedScale': scale,
                            'fractionEquivalent': value if scale == 'fraction' else value / 100})
            progress['completedCases'] = len(results)
    return {'state': 'completed-controlled-AM0-four-synthetic-cases', 'cases': results,
            'sourcePoints': len(x), 'illuminationLoaderCalls': len(loader_calls),
            'sourceSupportNm': [x[0], x[-1]], 'sourceUncertaintyPropagated': False,
            'fullSourceSimpsonPowerWPerM2': float(simpson(np.array(y), x=np.array(x))),
            'fullSourceLinearCentrePowerWPerM2': float(np.trapezoid(np.array(y), x=np.array(x))),
            'algorithmExecuted': True, 'scientificAdmission': False, 'publishedCaseValidation': False, 'stockG173Parity': False,
            'scope': 'unchanged-upstream-function-controlled-AM0-numerical-diagnostics-only-no-native-parity-claim'}


def isolated_child(directory, manifest_sha):
    inspector = owned('cd_execution_child_guard', 'solar-pipeline/inspect-pymatgen-module.py')
    inspector.host_guard()
    p = policy()
    directory = Path(directory).resolve(strict=True)
    if directory.parent != Path(tempfile.gettempdir()).resolve() or not re.fullmatch('cd-controlled-am0-[A-Za-z0-9_-]+', directory.name): fail('CHILD_ROOT')
    raw = (directory / 'manifest.json').read_bytes()
    if len(raw) > 32768 or sha(raw) != manifest_sha: fail('CHILD_MANIFEST')
    manifest = json.loads(raw, object_pairs_hook=unique)
    if manifest != {'policySHA256': POLICY_SHA256}: fail('CHILD_MANIFEST')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CPU, (p['bounds']['childCPUSeconds'], p['bounds']['childCPUSeconds']))
    resource.setrlimit(resource.RLIMIT_AS, (p['bounds']['childMemoryBytes'], p['bounds']['childMemoryBytes']))
    progress = {'dependenciesInstalled': False, 'wheelRootsInstalled': 0, 'dependencyImportsAttempted': False, 'functionDefinitionCompiled': False,
                'algorithmExecuted': False, 'algorithmInvocationsAttempted': 0, 'completedCases': 0}
    try:
        module = (directory / 'module.bin').read_bytes()
        inspection = owned('cd_execution_child_syntax', 'solar-pipeline/compare-pymatgen-am0.py')
        if len(module) != p['source']['moduleBytes'] or sha(module) != p['source']['moduleSHA256']: fail('CHILD_SOURCE_PIN')
        function, syntax = ast_projection(module, inspection)
        wheels = [inspect_wheel((directory / row['filename']).read_bytes(), row, p['bounds']) for row in p['wheels']]
        verify_profile(p, syntax, wheels)
        site = directory / 'site'; site.mkdir()
        for row in p['wheels']:
            install_root_wheel((directory / row['filename']).read_bytes(), row, p['bounds'], site)
            progress['wheelRootsInstalled'] += 1
        progress['dependenciesInstalled'] = True
        result = run_algorithm(function, p, (directory / 'spectrum.bin').read_bytes(), site, progress)
    except Exception as error:
        result = {'state': 'failed-controlled-execution', 'code': error.code if isinstance(error, ExecutionError) else 'CONTROLLED_ALGORITHM_FAILURE', 'scientificAdmission': False}
    result.update(progress)
    (directory / 'child-result.json').write_text(json.dumps(result, allow_nan=False) + '\n', encoding='utf-8')
    return 0 if result['state'].startswith('completed-') else 1


def main():
    # Child guard failures must not enter the parent's artifact writer.
    if len(sys.argv) == 4 and sys.argv[1] == '--isolated-child': return isolated_child(sys.argv[2], sys.argv[3])
    report = {'schema': 1, 'task': 'controlled-AM0-execution-preparation', 'state': 'failed', 'algorithmExecuted': False,
              'dependenciesInstalled': False, 'spectrumAcquired': False, 'scientificAdmission': False, 'stockG173Parity': False}
    temporary, stage = None, 'hosted-policy'
    try:
        inspector = owned('cd_execution_host_guard', 'solar-pipeline/inspect-pymatgen-module.py')
        report['python'] = inspector.host_guard()
        p = policy()
        if len(sys.argv) != 1: fail('ARGUMENTS_UNSUPPORTED')
        phase = os.environ.get('CONTROLLED_AM0_PHASE', 'inspect')
        if phase not in ('inspect', 'execute'): fail('PHASE_UNSUPPORTED')
        report['phase'] = phase
        for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'), ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]: report[key] = os.environ.get(env)
        report['policySHA256'] = POLICY_SHA256
        with tempfile.TemporaryDirectory(prefix='cd-controlled-am0-') as temporary:
            directory = Path(temporary); directory.chmod(0o700)
            stage = 'exact-source-and-notice'
            module, notice = inspector.fetch('module'), inspector.fetch('license')
            if len(module) != p['source']['moduleBytes'] or sha(module) != p['source']['moduleSHA256'] or len(notice) != p['source']['noticeBytes'] or sha(notice) != p['source']['noticeSHA256']: fail('SOURCE_PIN')
            report['acquisitions'] = [acquisition('exact-module', module), acquisition('exact-MIT-notice', notice)]
            (directory / 'module.bin').write_bytes(module); (directory / 'notice.bin').write_bytes(notice)
            report['moduleNotice'] = inspector.inspect_license(notice)
            inspection = owned('cd_execution_inert_syntax', 'solar-pipeline/compare-pymatgen-am0.py')
            function, syntax = ast_projection(module, inspection)
            facts = syntax['function']
            if facts['functionASTSHA256'] != p['source']['functionASTSHA256'] or facts['freeGlobalsSHA256'] != p['source']['freeGlobalsSHA256']: fail('FUNCTION_PIN')
            if facts['decoratorCount'] or facts['unsupportedScopeConstructs'] or facts['unknownGlobalCount']: fail('FUNCTION_SCOPE')
            if len(facts['loaders']) != 1 or facts['loaders'][0]['keywords'] != {'usecols': [0, 1], 'unpack': True, 'skiprows': 2}: fail('LOADER_LITERAL_PIN')
            report['syntax'] = syntax
            report['wheels'] = []
            for expected in p['wheels']:
                stage = 'inspect-wheel-' + expected['name']
                raw = fetch_fixed(expected['url'], expected['bytes'], expected['sha256'], inspector, {'application/octet-stream', 'binary/octet-stream', 'application/zip'})
                report['acquisitions'].append(acquisition('exact-wheel-' + expected['name'], raw))
                report['wheels'].append(inspect_wheel(raw, expected, p['bounds']))
                (directory / expected['filename']).write_bytes(raw)
                raw = None
            if phase == 'execute':
                stage = 'reviewed-execution-profile'
                verify_profile(p, syntax, report['wheels'])
                stage = 'exact-licensed-AM0'
                source = p['illumination']
                spectrum = fetch_fixed(source['url'], source['bytes'], source['sha256'], inspector, {'text/csv', 'application/csv', 'text/plain'})
                report['acquisitions'].append(acquisition('exact-licensed-AM0', spectrum))
                (directory / 'spectrum.bin').write_bytes(spectrum)
                spectrum = None
                report['spectrumAcquired'] = True
                manifest = (canonical({'policySHA256': POLICY_SHA256}) + '\n').encode()
                (directory / 'manifest.json').write_bytes(manifest)
                allowed = ['PATH', 'LANG', 'TMPDIR', 'GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'RUNNER_OS', 'RUNNER_ARCH', 'GITHUB_REPOSITORY', 'GITHUB_EVENT_NAME', 'GITHUB_REF', 'GITHUB_SHA', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT', 'ImageOS', 'ImageVersion', 'HOSTED_EXECUTION_AUTHORIZED']
                env = {key: os.environ[key] for key in allowed if key in os.environ}
                env.update({'OPENBLAS_NUM_THREADS': '1', 'OMP_NUM_THREADS': '1', 'MKL_NUM_THREADS': '1'})
                stage = 'isolated-unchanged-function'
                # A killed child may have begun execution without a result receipt.
                report['executionAttempted'] = True
                report['algorithmExecuted'] = None
                report['dependenciesInstalled'] = None
                child = subprocess.run([sys.executable, '-I', '-B', str(Path(__file__).resolve()), '--isolated-child', str(directory), sha(manifest)], cwd=directory,
                    env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=p['bounds']['childSeconds'], check=False)
                child_raw = (directory / 'child-result.json').read_bytes()
                if len(child_raw) > 32768: fail('CHILD_RESULT_BOUND')
                report['execution'] = json.loads(child_raw, object_pairs_hook=unique)
                report['algorithmExecuted'] = report['execution'].get('algorithmExecuted', False)
                report['dependenciesInstalled'] = report['execution'].get('dependenciesInstalled', False)
                if child.returncode != 0: fail('CHILD_EXECUTION_FAILED')
            report['state'] = 'succeeded-inspection-only' if phase == 'inspect' else 'completed-controlled-execution-diagnostic-only'
    except Exception as error:
        report['failure'] = {'stage': stage, 'code': error.code if isinstance(error, ExecutionError) else 'CONTROLLED_STAGE_FAILURE'}
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
        report['rawSourceOrWheelArtifactsPersisted'] = False
    paths = FILES + ['solar-pipeline/inspect-pymatgen-module.py', 'solar-pipeline/compare-pymatgen-am0.py',
                     'solar-pipeline/lasp-am0-reviewed-source.json', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: sha((ROOT / name).read_bytes()) for name in paths}
    encoded = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(encoded.encode()) > 262144: fail('REPORT_BOUND')
    destination = ROOT / 'controlled-am0-execution-evidence/report.json'; destination.parent.mkdir(exist_ok=True); destination.write_text(encoded, encoding='utf-8')
    return 0 if report['state'].startswith(('succeeded-', 'completed-')) else 1


if __name__ == '__main__':
    sys.exit(main())
