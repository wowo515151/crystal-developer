"""Inspection-first preparation. No dependency install or algorithm execution path."""
import ast
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import symtable
import sys
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
FILES = ['solar-pipeline/pymatgen-comparator-pins.json', 'solar-pipeline/compare-pymatgen-am0.py',
         'tests/solar/test_pymatgen_comparator.py', 'docs/pymatgen-am0-comparator.md', '.github/workflows/pymatgen-am0-comparator.yml']
GLOBAL_TOKENS = frozenset({'np', 'os', '__file__', 'physical_constants', 'speed_of_light', 'constants', 'simpson', 'interp1d', 'plt', 'Vasprun', 'Doi', 'due',
                          'len', 'range', 'str', 'abs', 'float', 'int', 'min', 'max', 'sum', 'zip', 'enumerate', 'bool'})
PARAMETERS = frozenset({'material_energy_for_absorbance_data', 'material_absorbance_data', 'material_direct_allowed_gap', 'material_indirect_gap',
                        'thickness', 'temperature', 'absorbance_in_inverse_centimeters', 'cut_off_absorbance_below_direct_allowed_gap', 'plot_current_voltage'})
PRIVATE_FILENAME = '/__crystal_reference__/pymatgen/analysis/solar/am1.5G.dat'


class ComparatorError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Controlled comparator preparation rejected')


def fail(code):
    raise ComparatorError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def unique(pairs):
    data = {}
    for key, value in pairs:
        if key in data: fail('DUPLICATE_METADATA_KEY')
        data[key] = value
    return data


def owned_inspector():
    spec = importlib.util.spec_from_file_location('cd_pymatgen_comparator_inert', ROOT / 'solar-pipeline/inspect-pymatgen-module.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def pins():
    raw = (ROOT / FILES[0]).read_bytes()
    if len(raw) > 16384: fail('PINS_BOUND')
    p = json.loads(raw, object_pairs_hook=unique)
    if (p['schema'] != 1 or p['executionReviewed'] is not False or p['state'] != 'inspection-first-no-install-or-algorithm-execution'
            or p['upstreamCommit'] != 'e3fdb6d4bb2a3bc1622f4c133e088d660f0c3c26'
            or p['module'] != {'bytes': 9792, 'sha256': '2fe1ef263250a22048be8f0ee86fc4c1ae903cce84b062390a56aec7637a4de8'}
            or p['notice'] != {'bytes': 1167, 'sha256': '7e8f24f9b40be59291c7d82819edb8e93fb344f1d53997880e7db80bbc4f5d89'}
            or [(d['name'], d['version']) for d in p['dependencies']] != [('numpy', '2.2.6'), ('scipy', '1.15.3')]):
        fail('PINS_IDENTITY')
    return p


def token(name, allowed):
    return {'token': name} if name in allowed else {'kind': 'unlisted-name', 'sha256': sha(name.encode())}


def function_metadata(raw):
    if type(raw) is not bytes or not 1 <= len(raw) <= 32768: fail('SOURCE_BOUND')
    try:
        text = raw.decode('utf-8'); tree = ast.parse(text)
        symbols = symtable.symtable(text, '<pinned-inert-solar>', 'exec')
    except (UnicodeError, SyntaxError, ValueError, RecursionError):
        fail('INERT_PARSE')
    nodes, stack = 0, [(tree, 0)]
    while stack:
        node, depth = stack.pop(); nodes += 1
        if nodes > 10000 or depth > 64: fail('AST_BOUND')
        stack.extend((child, depth + 1) for child in ast.iter_child_nodes(node))
    functions = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'slme']
    tables = [t for t in symbols.get_children() if t.get_type() == 'function' and t.get_name() == 'slme']
    if len(functions) != 1 or len(tables) != 1: fail('EXACT_FUNCTION_REQUIRED')
    function = functions[0]
    global_names, pending = set(), [tables[0]]
    while pending:
        table = pending.pop()
        global_names.update(s.get_name() for s in table.get_symbols() if s.is_global() and s.is_referenced())
        pending.extend(table.get_children())
    if len(global_names) > 128: fail('GLOBAL_BOUND')
    defaults = []
    for node in function.args.defaults + [v for v in function.args.kw_defaults if v is not None]:
        value = node.value if isinstance(node, ast.Constant) else None
        if isinstance(node, ast.Constant) and (value is None or type(value) is bool): result = {'kind': 'constant', 'value': value}
        elif isinstance(node, ast.Constant) and type(value) in (int, float) and math.isfinite(value) and abs(value) <= 1e12: result = {'kind': 'number', 'value': value}
        else: result = {'kind': 'unresolved-default', 'astSHA256': sha(ast.dump(node, include_attributes=False).encode())}
        defaults.append(result)
    reads = []
    for node in ast.walk(function):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name) and node.func.value.id == 'np' and node.func.attr == 'loadtxt':
            keywords, complete = {}, True
            for item in node.keywords:
                if item.arg == 'usecols' and isinstance(item.value, (ast.List, ast.Tuple)) and 1 <= len(item.value.elts) <= 8 and all(isinstance(v, ast.Constant) and type(v.value) is int and 0 <= v.value <= 8 for v in item.value.elts):
                    values = [v.value for v in item.value.elts]
                    if len(set(values)) != len(values): complete = False
                    keywords['usecols'] = values
                elif item.arg == 'unpack' and isinstance(item.value, ast.Constant) and type(item.value.value) is bool: keywords['unpack'] = item.value.value
                elif item.arg == 'skiprows' and isinstance(item.value, ast.Constant) and type(item.value.value) is int and 0 <= item.value.value <= 10: keywords['skiprows'] = item.value.value
                else: complete = False
            if len(node.args) != 1 or len(node.keywords) != 3 or set(keywords) != {'usecols', 'unpack', 'skiprows'}: complete = False
            shadowed = any(t.lookup('np').is_local() for t in walk_tables(tables[0]) if 'np' in t.get_identifiers())
            reads.append({'kind': 'syntactic-numpy-loadtxt', 'literalArgumentsResolved': complete, 'numpyShadowedInSomeFunctionScope': shadowed,
                          'keywords': keywords, 'argumentASTSHA256': sha(ast.dump(node.args[0], include_attributes=False).encode()) if len(node.args) == 1 else None})
    if len(reads) > 8: fail('READ_BOUND')
    unsafe_nodes = sum(isinstance(n, (ast.Import, ast.ImportFrom, ast.Global, ast.Nonlocal, ast.ClassDef)) for n in ast.walk(function))
    return {'functionASTSHA256': sha(ast.dump(function, annotate_fields=True, include_attributes=False).encode()),
            'astHashProfile': 'CPython-3.12.3-ast-dump-annotated-no-locations-v1', 'parameters': [token(a.arg, PARAMETERS) for a in function.args.posonlyargs + function.args.args + function.args.kwonlyargs],
            'defaults': defaults, 'decoratorCount': len(function.decorator_list), 'freeGlobals': [token(v, GLOBAL_TOKENS) for v in sorted(global_names)],
            'freeGlobalsSHA256': sha(canonical(sorted(global_names)).encode()), 'unknownGlobalCount': len(global_names - GLOBAL_TOKENS),
            'unsupportedScopeConstructs': unsafe_nodes, 'loaders': reads, 'sourceExecuted': False, 'algorithmExecuted': False,
            'namespaceReviewRequired': True, 'loaderReviewRequired': True, 'executionReady': False}


def walk_tables(table):
    yield table
    for child in table.get_children():
        yield from walk_tables(child)


def dependency_metadata(raw, expected):
    if type(raw) is not bytes or not 1 <= len(raw) <= 1048576: fail('METADATA_BOUND')
    try: document = json.loads(raw, object_pairs_hook=unique)
    except (UnicodeError, ValueError): fail('METADATA_JSON')
    info = document.get('info', {})
    if info.get('name', '').lower() != expected['name'] or info.get('version') != expected['version']: fail('METADATA_IDENTITY')
    candidates = [v for v in document.get('urls', []) if v.get('filename') == expected['filename']]
    if len(candidates) != 1: fail('EXACT_WHEEL_REQUIRED')
    wheel = candidates[0]; url = wheel.get('url', '')
    if (wheel.get('packagetype') != 'bdist_wheel' or wheel.get('yanked') is not False or wheel.get('digests', {}).get('sha256') != expected['sha256']
            or type(wheel.get('size')) is not int or not 1 <= wheel['size'] <= 67108864
            or not re.fullmatch(r'https://files\.pythonhosted\.org/packages/[a-f0-9]{2}/[a-f0-9]{2}/[a-f0-9]{60}/' + re.escape(expected['filename']), url)):
        fail('WHEEL_PIN_MISMATCH')
    license_text = info.get('license')
    if type(license_text) is not str or len(license_text) > 262144: fail('LICENSE_METADATA_BOUND')
    requirements = info.get('requires_dist')
    if requirements is None:
        requirements = []
    if type(requirements) is not list or len(requirements) > 128: fail('DEPENDENCY_BOUND')
    runtime, optional, unknown = [], 0, []
    for requirement in requirements:
        if type(requirement) is not str or len(requirement) > 512: fail('DEPENDENCY_BOUND')
        if re.fullmatch(r'[^;]{1,256};\s*extra\s*==\s*[\'"](?:test|doc|dev|build)[\'"]', requirement): optional += 1
        elif re.fullmatch(r'(?:numpy|scipy)(?:[<>=!~]{1,2}[0-9][0-9a-z.*+_-]{0,24})(?:,(?:[<>=!~]{1,2}[0-9][0-9a-z.*+_-]{0,24}))*', requirement): runtime.append(requirement)
        else: unknown.append(sha(requirement.encode()))
    return {'name': expected['name'], 'version': expected['version'], 'metadataSHA256': sha(raw),
            'filename': expected['filename'], 'url': url, 'bytes': wheel['size'], 'sha256': expected['sha256'],
            'requiresPythonRecognized': info.get('requires_python') == '>=3.10', 'runtimeRequirements': runtime,
            'optionalRequirementCount': optional, 'unknownRequirementSHA256s': unknown, 'licenseTextSHA256': sha(license_text.encode()),
            'BSDRedistributionNoticeRecognized': 'Redistribution and use in source and binary forms' in license_text,
            'bundledWheelNoticesInspected': False, 'wheelAcquired': False, 'dependencyImported': False, 'acquisitionReviewed': False}


def fetch_metadata(name, policy, inspector):
    expected = next((v for v in policy['dependencies'] if v['name'] == name), None)
    if expected is None or expected['metadataURL'] != 'https://pypi.org/pypi/' + expected['name'] + '/' + expected['version'] + '/json': fail('METADATA_URL')
    inspector.host_guard()
    with inspector.deadline():
        request = urllib.request.Request(expected['metadataURL'], headers={'Accept-Encoding': 'identity', 'User-Agent': 'CrystalDeveloper-inert-comparator-preparation/1'})
        try:
            response = inspector.opener().open(request, timeout=30)
        except urllib.error.HTTPError as error:
            error.close()
            fail('METADATA_STATUS_OR_REDIRECT')
        with response:
            if response.status != 200 or response.geturl() != expected['metadataURL']: fail('METADATA_HTTP_IDENTITY')
            types = response.headers.get_all('Content-Type', [])
            if len(types) != 1 or len(types[0]) > 256 or not re.fullmatch(r'application/json(?:;[ \t]*charset=utf-8)?', types[0], re.IGNORECASE): fail('METADATA_MIME')
            if len(response.headers.get_all('Content-Encoding', [])) > 1: fail('METADATA_ENCODING')
            if response.headers.get('Content-Encoding', 'identity').lower() != 'identity': fail('METADATA_ENCODING')
            lengths = response.headers.get_all('Content-Length', [])
            if len(lengths) > 1 or lengths and (not re.fullmatch('[0-9]{1,8}', lengths[0]) or not 1 <= int(lengths[0]) <= 1048576): fail('METADATA_LENGTH')
            raw = response.read(1048577)
            if len(raw) > 1048576 or lengths and len(raw) != int(lengths[0]): fail('METADATA_BOUND')
            return dependency_metadata(raw, expected)


def controlled_loader(wavelengths, irradiances, expected_usecols, array_factory):
    """First-party loader contract only; no default NumPy import or file reader."""
    if (type(expected_usecols) not in (list, tuple) or len(expected_usecols) != 2 or len(set(expected_usecols)) != 2
            or any(type(v) is not int or not 0 <= v <= 8 for v in expected_usecols)):
        fail('LOADER_COLUMNS_UNREVIEWED')
    if not callable(array_factory) or len(wavelengths) != len(irradiances) or not 2 <= len(wavelengths) <= 199885: fail('LOADER_DATA_BOUND')
    expected_columns = tuple(expected_usecols)
    previous = 0
    for x, y in zip(wavelengths, irradiances):
        if type(x) not in (int, float) or type(y) not in (int, float) or not math.isfinite(x) or not math.isfinite(y) or not previous < x <= 200000 or not 0 <= y <= 1e12: fail('LOADER_NUMERIC')
        previous = x
    xs, ys = tuple(wavelengths), tuple(irradiances)
    def load(filename, *args, **kwargs):
        if (type(filename) is not str or filename != PRIVATE_FILENAME or args or set(kwargs) != {'usecols', 'unpack', 'skiprows'}
                or type(kwargs['usecols']) not in (list, tuple) or tuple(kwargs['usecols']) != expected_columns
                or any(type(v) is not int for v in kwargs['usecols'])
                or kwargs['unpack'] is not True or type(kwargs['skiprows']) is not int or kwargs['skiprows'] != 2):
            fail('UNEXPECTED_ILLUMINATION_READ')
        return array_factory(xs), array_factory(ys)
    return load


def require_execution_review(policy):
    # This preparation deliberately contains no compile/exec/install path.
    # A future exact reviewed patch must add execution after this receipt.
    fail('EXECUTION_STAGE_NOT_IMPLEMENTED')


def main():
    report = {'schema': 1, 'task': 'controlled-pymatgen-AM0-inspection-preparation', 'state': 'failed',
              'algorithmExecuted': False, 'dependenciesInstalled': False, 'spectrumAcquired': False, 'scientificAdmission': False,
              'stockG173Parity': False, 'publishedMaterialBenchmark': False}
    stage, payloads, raw = 'hosted-policy', {}, None
    try:
        if len(sys.argv) != 1: fail('INSPECTION_ONLY_NO_ARGUMENT_OVERRIDES')
        inspector = owned_inspector(); report['python'] = inspector.host_guard(); policy = pins()
        for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'), ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]:
            value = os.environ.get(env, '')
            if not re.fullmatch('[A-Za-z0-9_./-]{1,160}', value): fail('RUN_IDENTITY')
            report[key] = value
        report['pinsSHA256'] = sha((ROOT / FILES[0]).read_bytes())
        for name, kind in [('module', 'module'), ('notice', 'license')]:
            stage = 'exact-source-' + name; raw = inspector.fetch(kind)
            if len(raw) != policy[name]['bytes'] or sha(raw) != policy[name]['sha256']: fail('SOURCE_SHA256')
            payloads[name] = raw
        stage = 'inert-function-and-loader'
        report['function'] = function_metadata(payloads['module']); report['notice'] = inspector.inspect_license(payloads['notice'])
        if not report['notice']['standardMITGrantAndDisclaimerRecognized']: fail('NOTICE_MISMATCH')
        report['dependencies'] = []
        for name in ('numpy', 'scipy'):
            stage = 'official-metadata-' + name
            report['dependencies'].append(fetch_metadata(name, policy, inspector))
        report['state'] = 'succeeded-inert-followup-proposal-only'
    except Exception as error:
        report['failure'] = {'stage': stage, 'code': error.code if isinstance(error, ComparatorError) else 'GUARDED_INSPECTION_FAILURE'}
    finally:
        payloads.clear()
        raw = None
        report['sourcePayloadsPersisted'] = False
    dependency_files = ['solar-pipeline/inspect-pymatgen-module.py', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: sha((ROOT / name).read_bytes()) for name in FILES + dependency_files}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > 262144: fail('REPORT_BOUND')
    destination = ROOT / 'pymatgen-am0-comparator-evidence/report.json'; destination.parent.mkdir(exist_ok=True); destination.write_text(text, encoding='utf-8')
    return 0 if report['state'] == 'succeeded-inert-followup-proposal-only' else 1


if __name__ == '__main__':
    sys.exit(main())
