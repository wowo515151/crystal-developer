"""Pinned hosted-only, memory-only inert AST inspection. Never executes source."""
import ast
from collections import Counter
from contextlib import contextmanager
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import signal
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
COMMIT = 'e3fdb6d4bb2a3bc1622f4c133e088d660f0c3c26'
BASE = 'https://raw.githubusercontent.com/materialsproject/pymatgen/' + COMMIT + '/'
PINS = {
    'module': {'path': 'src/pymatgen/analysis/solar/slme.py', 'bytes': 9792, 'gitBlobSHA1': '6b1be149831acb17603afd6dc8d7378e9470c649'},
    'license': {'path': 'LICENSE', 'bytes': 1167, 'gitBlobSHA1': '5533d21a204942bc370fab54a4472e121820dc37'}}
SCOPED_OBSERVER_PROFILE = {
    'observerRunId': '46821915867',
    'observerSourceCommit': 'd5d2c450fd01b813b80ba3cf61f7c2181e9f8e7a',
    'observerReportSHA256': '570917cf333c2ca7e2b03cb70a07fb73cb486d86d1b271f0d64e0a705695cc48',
    'observerArtifactArchiveSHA256': 'e98e7acf4623c57bf6ea5d1973bc6afc21b0d85577fe9ed78e34ee94303eb94b',
    'python': {'version': '3.12.3', 'implementation': 'cpython', 'cacheTag': 'cpython-312',
               'binarySHA256': 'e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f',
               'imageOS': 'ubuntu24', 'imageVersion': '20261122.23.1'},
    'scope': 'this paired workflow only; exact independently observed host image and interpreter; all other standard hosted, repo, ref, isolation and runtime checks remain enforced'}
FILES = ['solar-pipeline/inspect-pymatgen-module.py', 'tests/solar/test_pymatgen_module.py',
         'docs/pymatgen-solar-inspection.md', '.github/workflows/pymatgen-solar-inspection.yml']
LIMITS = {'bytes': 32768, 'seconds': 30, 'nodes': 10000, 'depth': 64, 'functions': 64, 'imports': 128,
          'calls': 2048, 'readCalls': 64, 'reportBytes': 262144}
IMPORTS = frozenset({'__future__', 'numpy', 'numpy.typing', 'scipy', 'scipy.integrate', 'scipy.interpolate', 'scipy.constants',
    'pathlib', 'os', 'os.path', 'typing', 'warnings', 'math', 'functools', 'matplotlib.pyplot', 'monty.dev',
    'pymatgen', 'pymatgen.core', 'pymatgen.io.vasp.outputs', 'pymatgen.util.plotting'})
NAMES = frozenset({'slme', 'absorption_coefficient', 'get_solar_data', 'calculate_slme', 'main', 'np', 'numpy', 'scipy',
    'Path', 'os', 'typing', 'TYPE_CHECKING', 'annotations', 'Any', 'ArrayLike', 'NDArray', 'Vasprun', 'Spin',
    'quad', 'simpson', 'simps', 'trapezoid', 'trapz', 'interp1d', 'InterpolatedUnivariateSpline', 'warnings', 'warn',
    'deprecated', 'partial', 'h', 'c', 'k', 'e', 'elementary_charge', 'Boltzmann', 'Planck', 'speed_of_light',
    'energies', 'absorption', 'absorbance', 'energy', 'wavelength', 'wavelengths', 'direct_gap', 'indirect_gap',
    'bandgap', 'band_gap', 'material', 'thickness', 'temperature', 'plot_current_voltage', 'cut_off_absorb',
    'plot', 'units', 'unit', 'absorption_data', 'bandgap_direct', 'bandgap_indirect', 'absorption_coefficient',
    'data', 'path', 'filename', 'solar_data', 'solar_file', 'solar_spectrum', 'spectrum', 'spectrum_file',
    'directory', 'module_dir', '__file__', '__name__', 'self', 'args', 'kwargs', 'parent', 'parents', 'absolute',
    'resolve', 'joinpath', 'join', 'dirname', 'abspath', 'read_text', 'read_bytes', 'open'})
UNITS = frozenset({'eV', 'nm', 'm', 'cm', 'K', 'W/m2', 'W/m^2', '1/m', '1/cm'})
CALLS = frozenset({'numpy.loadtxt', 'numpy.genfromtxt', 'numpy.array', 'numpy.asarray', 'numpy.arange', 'numpy.linspace',
    'numpy.exp', 'numpy.log', 'numpy.sqrt', 'numpy.abs', 'numpy.max', 'numpy.min', 'numpy.where', 'numpy.interp',
    'numpy.trapz', 'numpy.trapezoid', 'numpy.zeros', 'numpy.ones', 'numpy.nan_to_num', 'numpy.column_stack',
    'scipy.integrate.quad', 'scipy.integrate.simpson', 'scipy.integrate.simps', 'scipy.integrate.trapezoid',
    'scipy.interpolate.interp1d', 'scipy.interpolate.InterpolatedUnivariateSpline', 'pathlib.Path',
    'pathlib.Path.resolve', 'pathlib.Path.absolute', 'pathlib.Path.read_text', 'pathlib.Path.read_bytes',
    'pathlib.Path.open', 'pathlib.Path.joinpath', 'os.path.join', 'os.path.dirname', 'os.path.abspath',
    'warnings.warn', 'matplotlib.pyplot.plot', 'matplotlib.pyplot.show', 'monty.dev.deprecated',
    'open', 'len', 'range', 'float', 'int', 'str', 'max', 'min', 'sum', 'abs', 'print', 'zip', 'enumerate',
    'eval', 'exec', 'compile', '__import__', 'importlib.import_module'})
READERS = frozenset({'numpy.loadtxt', 'numpy.genfromtxt', 'open', 'pathlib.Path.read_text', 'pathlib.Path.read_bytes', 'pathlib.Path.open'})
READ_METHODS = frozenset({'read_text', 'read_bytes', 'open', 'loadtxt', 'genfromtxt', 'read_csv'})
DYNAMIC = frozenset({'eval', 'exec', 'compile', '__import__', 'importlib.import_module'})
MIT_TOKENS = {
    'grant': 'Permission is hereby granted, free of charge, to any person obtaining a copy',
    'noticeCondition': 'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
    'asIs': 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND',
    'liability': 'IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE'}


class InspectionError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Pinned inert module inspection rejected')


def fail(code):
    raise InspectionError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def git_blob(raw):
    return hashlib.sha1(b'blob ' + str(len(raw)).encode() + b'\0' + raw).hexdigest()


def verify_payload(raw, expected_bytes, expected_blob):
    if type(raw) is not bytes or not 1 <= len(raw) <= LIMITS['bytes']:
        fail('PAYLOAD_BYTE_BOUND')
    if len(raw) != expected_bytes or git_blob(raw) != expected_blob:
        fail('PINNED_BYTES_OR_GIT_BLOB_MISMATCH')
    return {'bytes': len(raw), 'gitBlobSHA1': git_blob(raw), 'firstObservedSHA256': sha(raw)}


def resolve_host_pins(global_pins, scoped_profile=None):
    if scoped_profile is None:
        return global_pins
    if scoped_profile != SCOPED_OBSERVER_PROFILE:
        fail('SCOPED_HOST_PROFILE_NOT_PINNED')
    global_python = global_pins.get('python')
    if not isinstance(global_python, dict):
        fail('GLOBAL_PYTHON_PIN_MISSING')
    for field in ('version', 'implementation', 'cacheTag', 'binarySHA256', 'imageOS'):
        if global_python.get(field) != scoped_profile['python'].get(field):
            fail('SCOPED_HOST_BASE_IDENTITY_MISMATCH')
    # Preserve every assertion in pipeline.assert_hosted; only the exact image
    # version is supplied from the separately pinned observer profile.
    return {'python': dict(scoped_profile['python'])}


def host_guard(scoped_profile=None):
    spec = importlib.util.spec_from_file_location('cd_pymatgen_inspection_host_guard', ROOT / 'data-pipeline/pipeline.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())
    if pins.get('python', {}).get('version') != '3.12.3':
        fail('REVIEWED_PYTHON_3123_REQUIRED')
    if scoped_profile is not None:
        expected_ref = 'wowo515151/crystal-developer/.github/workflows/paired-am0-slme-diagnostic.yml@refs/heads/main'
        if os.environ.get('GITHUB_WORKFLOW_REF') != expected_ref:
            fail('SCOPED_PROFILE_WORKFLOW_MISMATCH')
    module.assert_hosted(resolve_host_pins(pins, scoped_profile))
    if os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true':
        fail('HOSTED_AUTHORIZATION_REQUIRED')
    return resolve_host_pins(pins, scoped_profile)['python']


@contextmanager
def deadline():
    # Standard hosted Linux only. An alarm bounds open/header/body time together,
    # including slow trickle responses that evade a per-socket inactivity timeout.
    if not hasattr(signal, 'setitimer') or threading.current_thread() is not threading.main_thread():
        fail('HARD_DEADLINE_UNAVAILABLE')
    previous = signal.getsignal(signal.SIGALRM)
    if signal.getitimer(signal.ITIMER_REAL) != (0.0, 0.0):
        fail('NESTED_TIMER_UNSUPPORTED')
    def expired(_number, _frame):
        fail('HTTP_TOTAL_TIMEOUT')
    signal.signal(signal.SIGALRM, expired)
    try:
        signal.setitimer(signal.ITIMER_REAL, LIMITS['seconds'])
        yield time.monotonic() + LIMITS['seconds']
    finally:
        try:
            signal.setitimer(signal.ITIMER_REAL, 0)
        finally:
            signal.signal(signal.SIGALRM, previous)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                      urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def explicit_plain_media(headers):
    values = headers.get_all('Content-Type', [])
    if len(values) != 1:
        fail('HTTP_MEDIA')
    value = values[0]
    # Closed transport profile: explicit text/plain, optionally one known charset.
    # email.message.get_content_type() defaults invalid/missing values to text/plain.
    if (type(value) is not str or len(value) > 256
            or any(ord(c) < 32 and c != '\t' or ord(c) >= 127 for c in value)
            or not re.fullmatch(r'text/plain(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|us-ascii|"utf-8"|"us-ascii"))?',
                                value.strip(' \t'), flags=re.IGNORECASE)):
        fail('HTTP_MEDIA')


def fetch(kind, scoped_profile=None):
    if kind not in PINS:
        fail('UNREVIEWED_FILE')
    if scoped_profile is None:
        host_guard()  # Default keeps the established global guard call path.
    else:
        host_guard(scoped_profile)
    pin = PINS[kind]
    url = BASE + pin['path']
    request = urllib.request.Request(url, headers={'User-Agent': 'CrystalDeveloper-inert-syntax-inspection/1', 'Accept-Encoding': 'identity'})
    with deadline() as end:
        try:
            response = opener().open(request, timeout=LIMITS['seconds'])
        except urllib.error.HTTPError as error:
            error.close()
            fail('HTTP_STATUS_OR_REDIRECT_REJECTED')
        with response:
            if response.status != 200 or response.geturl() != url:
                fail('HTTP_IDENTITY_OR_STATUS')
            for key in ('Content-Length', 'Content-Type', 'Content-Encoding'):
                if len(response.headers.get_all(key, [])) > 1:
                    fail('HTTP_DUPLICATE_HEADER')
            if response.headers.get('Content-Encoding', 'identity').lower() != 'identity':
                fail('HTTP_ENCODING')
            explicit_plain_media(response.headers)
            declared = response.headers.get('Content-Length')
            if declared is not None and declared != str(pin['bytes']):
                fail('HTTP_DECLARED_BYTES')
            chunks, size = [], 0
            while True:
                if time.monotonic() >= end:
                    fail('HTTP_TOTAL_TIMEOUT')
                part = response.read(min(4096, LIMITS['bytes'] + 1 - size))
                if not part:
                    break
                size += len(part)
                if size > LIMITS['bytes']:
                    fail('HTTP_BYTE_BOUND')
                chunks.append(part)
            raw = b''.join(chunks)
            verify_payload(raw, pin['bytes'], pin['gitBlobSHA1'])
            return raw


def identifier(name):
    return {'token': name} if name in NAMES else {'kind': 'unlisted-identifier', 'sha256': sha(name.encode())}


def qualified(node, bindings, depth=0):
    if depth > 8:
        return None
    if isinstance(node, ast.Name):
        binding = bindings.get(node.id)
        if type(binding) is str:
            return binding
        if isinstance(binding, ast.AST):
            return qualified(binding, bindings, depth + 1)
        return node.id if node.id in CALLS and node.id not in bindings else None
    if isinstance(node, ast.Attribute):
        parent = qualified(node.value, bindings, depth + 1)
        return parent + '.' + node.attr if parent else None
    if isinstance(node, ast.Call):
        name = qualified(node.func, bindings, depth + 1)
        return 'pathlib.Path' if name and name.startswith('pathlib.Path') else None
    return None


def shape(node, bindings, depth=0, seen=frozenset(), budget=None):
    budget = [128] if budget is None else budget
    budget[0] -= 1
    if budget[0] < 0:
        return {'kind': 'shape-budget-unresolved'}
    if node is None:
        return {'kind': 'absent'}
    if depth > 8:
        return {'kind': 'depth-unresolved'}
    if isinstance(node, ast.Constant):
        value = node.value
        if value is None or type(value) is bool:
            return {'kind': 'constant', 'value': value}
        if type(value) in (int, float) and abs(value) <= 1e100 and math.isfinite(value):
            return {'kind': 'number', 'value': value}
        if type(value) is str:
            encoded = value.encode('utf-8', errors='surrogatepass')
            result = {'kind': 'string', 'bytes': len(encoded), 'sha256': sha(encoded)}
            if value in UNITS:
                result['unitToken'] = value
            if value.replace('\\', '/').split('/')[-1] == 'am1.5G.dat':
                result['allowedBasename'] = 'am1.5G.dat'
            return result
        return {'kind': 'other-constant'}
    if isinstance(node, ast.Name):
        binding = bindings.get(node.id)
        if isinstance(binding, ast.AST) and node.id not in seen:
            return {'kind': 'assigned-expression', 'name': identifier(node.id), 'value': shape(binding, bindings, depth + 1, seen | {node.id}, budget)}
        return {'kind': 'name', 'name': identifier(node.id), 'binding': 'import' if type(binding) is str else 'unresolved'}
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)) and isinstance(node.operand, ast.Constant) and type(node.operand.value) in (int, float):
        value = node.operand.value * (-1 if isinstance(node.op, ast.USub) else 1)
        if abs(value) <= 1e100 and math.isfinite(value):
            return {'kind': 'number', 'value': value}
    if isinstance(node, ast.Attribute):
        return {'kind': 'attribute', 'attribute': identifier(node.attr), 'base': shape(node.value, bindings, depth + 1, seen, budget)}
    if isinstance(node, ast.Call):
        name = qualified(node.func, bindings)
        return {'kind': 'call', 'callee': name if name in CALLS else 'unlisted-call',
            'arguments': [shape(arg, bindings, depth + 1, seen, budget) for arg in node.args[:8]], 'additionalArguments': max(0, len(node.args) - 8),
            'keywords': [{'name': identifier(arg.arg) if arg.arg else {'kind': 'expanded-keywords'}, 'value': shape(arg.value, bindings, depth + 1, seen, budget)} for arg in node.keywords[:8]], 'additionalKeywords': max(0, len(node.keywords) - 8)}
    if isinstance(node, ast.BinOp):
        return {'kind': 'binary-expression', 'operator': 'path-divide' if isinstance(node.op, ast.Div) else 'add' if isinstance(node.op, ast.Add) else 'other',
            'left': shape(node.left, bindings, depth + 1, seen, budget), 'right': shape(node.right, bindings, depth + 1, seen, budget)}
    return {'kind': type(node).__name__ if isinstance(node, (ast.Subscript, ast.List, ast.Tuple, ast.Dict, ast.Lambda, ast.JoinedStr)) else 'other-expression'}


def function_bindings(statements):
    """Collect this function's lexical bindings, without importing nested bodies.

    This is not runtime/control-flow resolution. Global/nonlocal names stay
    unresolved even if a later syntactic import or assignment mentions them.
    """
    class Locals(ast.NodeVisitor):
        def __init__(self):
            self.names, self.external = set(), set()

        def visit_Name(self, node):
            if isinstance(node.ctx, (ast.Store, ast.Del)):
                self.names.add(node.id)

        def visit_Import(self, node):
            for alias in node.names:
                self.names.add(alias.asname or alias.name.split('.')[0])

        def visit_ImportFrom(self, node):
            for alias in node.names:
                if alias.name != '*':
                    self.names.add(alias.asname or alias.name)

        def visit_FunctionDef(self, node):
            self.names.add(node.name)
            for value in node.decorator_list + node.args.defaults + [v for v in node.args.kw_defaults if v is not None]:
                self.visit(value)

        visit_AsyncFunctionDef = visit_FunctionDef

        def visit_ClassDef(self, node):
            self.names.add(node.name)
            for value in node.decorator_list + node.bases + [v.value for v in node.keywords]:
                self.visit(value)

        def visit_Lambda(self, node):
            for value in node.args.defaults + [v for v in node.args.kw_defaults if v is not None]:
                self.visit(value)

        def visit_comprehension(self, node):
            # Comprehension targets have their own scope. Assignment expressions
            # in its iterable/filter/element still bind in the enclosing function.
            self.visit(node.iter)
            for value in node.ifs:
                self.visit(value)

        def visit_Global(self, node):
            self.external.update(node.names)

        visit_Nonlocal = visit_Global

        def visit_ExceptHandler(self, node):
            if node.name:
                self.names.add(node.name)
            self.generic_visit(node)

        def visit_MatchAs(self, node):
            if node.name:
                self.names.add(node.name)
            self.generic_visit(node)

        visit_MatchStar = visit_MatchAs

        def visit_MatchMapping(self, node):
            if node.rest:
                self.names.add(node.rest)
            self.generic_visit(node)

    collector = Locals()
    for statement in statements:
        collector.visit(statement)
    return collector.names | collector.external, collector.external


class Metadata(ast.NodeVisitor):
    def __init__(self):
        self.bindings, self.phase, self.scope, self.conditional = {}, 'module-time', {'token': 'module'}, 0
        self.imports, self.functions, self.reads = [], [], []
        self.calls, self.categories, self.phases = Counter(), Counter(), Counter()
        self.dynamic, self.unlisted, self.future_annotations = 0, 0, False
        self.unresolved_external = set()

    def bind(self, name, value):
        self.bindings[name] = None if name in self.unresolved_external else value

    def visit_Name(self, node):
        if isinstance(node.ctx, (ast.Store, ast.Del)):
            self.bind(node.id, None)

    def invalidate_target(self, node):
        if isinstance(node, ast.Name):
            self.bind(node.id, None)
        elif isinstance(node, (ast.Tuple, ast.List)):
            for child in node.elts:
                self.invalidate_target(child)
        elif isinstance(node, ast.Starred):
            self.invalidate_target(node.value)
        elif isinstance(node, (ast.Attribute, ast.Subscript)):
            # Mutating an imported receiver/member is not a verified alias.
            base = node.value
            while isinstance(base, (ast.Attribute, ast.Subscript)):
                base = base.value
            if isinstance(base, ast.Name):
                self.bind(base.id, None)

    def visit_Import(self, node):
        for alias in node.names:
            self.imports.append({'kind': 'import', 'module': alias.name if alias.name in IMPORTS else 'unlisted-module',
                'moduleSHA256': sha(alias.name.encode()), 'alias': identifier(alias.asname or alias.name.split('.')[0]),
                'phase': self.phase, 'scope': self.scope, 'conditional': bool(self.conditional)})
            self.bind(alias.asname or alias.name.split('.')[0], alias.name if alias.asname else alias.name.split('.')[0])

    def visit_ImportFrom(self, node):
        module = node.module or ''
        for alias in node.names:
            self.imports.append({'kind': 'from', 'module': module if module in IMPORTS and node.level == 0 else 'unlisted-module',
                'moduleSHA256': sha(module.encode()), 'relativeLevel': node.level, 'name': identifier(alias.name),
                'alias': identifier(alias.asname or alias.name), 'phase': self.phase, 'scope': self.scope, 'conditional': bool(self.conditional)})
            self.bind(alias.asname or alias.name, module + '.' + alias.name if node.level == 0 else None)
            if module == '__future__' and alias.name == 'annotations':
                self.future_annotations = True

    def visit_Call(self, node):
        name = qualified(node.func, self.bindings)
        self.calls[name if name in CALLS else 'unlisted-call'] += 1
        self.phases[self.phase] += 1
        if name in DYNAMIC or not isinstance(node.func, (ast.Name, ast.Attribute)):
            self.dynamic += 1
        if name not in CALLS:
            self.unlisted += 1
        unresolved_reader = isinstance(node.func, ast.Attribute) and node.func.attr in READ_METHODS and name not in READERS
        if name in READERS or unresolved_reader:
            self.reads.append({'reader': 'unresolved-receiver.' + node.func.attr if unresolved_reader else name,
                'receiverResolution': 'unresolved' if unresolved_reader else 'syntactic-binding-only',
                'receiverShape': shape(node.func.value, self.bindings) if isinstance(node.func, ast.Attribute) else {'kind': 'builtin-or-alias'},
                'phase': self.phase, 'scope': self.scope, 'conditional': bool(self.conditional),
                'arguments': [shape(arg, self.bindings) for arg in node.args[:8]],
                'keywords': [{'name': identifier(arg.arg) if arg.arg else {'kind': 'expanded-keywords'}, 'value': shape(arg.value, self.bindings)} for arg in node.keywords[:8]],
                'additionalArguments': max(0, len(node.args) - 8), 'additionalKeywords': max(0, len(node.keywords) - 8)})
        self.generic_visit(node)

    def visit_Assign(self, node):
        self.visit(node.value)
        for target in node.targets:
            if isinstance(target, ast.Name):
                self.bind(target.id, node.value)
            else:
                self.invalidate_target(target)
                self.visit(target)

    def visit_Delete(self, node):
        for target in node.targets:
            self.invalidate_target(target)
            self.visit(target)

    def visit_AugAssign(self, node):
        self.invalidate_target(node.target)
        self.visit(node.target)
        self.visit(node.value)

    def visit_NamedExpr(self, node):
        self.visit(node.value)
        # Conservatively retain no alias claim from an assignment expression.
        self.invalidate_target(node.target)

    def visit_AnnAssign(self, node):
        old_phase = self.phase
        if self.future_annotations:
            self.phase = 'deferred-annotation'
        self.visit(node.annotation)
        self.phase = old_phase
        if node.value is not None:
            self.visit(node.value)
        if isinstance(node.target, ast.Name):
            self.bind(node.target.id, node.value)
        else:
            self.invalidate_target(node.target)
            self.visit(node.target)

    def visit_FunctionDef(self, node):
        positional = node.args.posonlyargs + node.args.args
        if len(positional) + len(node.args.kwonlyargs) > 64:
            fail('FUNCTION_ARGUMENT_BOUND')
        defaults = [None] * (len(positional) - len(node.args.defaults)) + list(node.args.defaults)
        signature = [{'name': identifier(arg.arg), 'kind': 'positional-only' if i < len(node.args.posonlyargs) else 'positional-or-keyword',
                      'default': shape(default, self.bindings)} for i, (arg, default) in enumerate(zip(positional, defaults))]
        signature += [{'name': identifier(arg.arg), 'kind': 'keyword-only', 'default': shape(default, self.bindings)} for arg, default in zip(node.args.kwonlyargs, node.args.kw_defaults)]
        for key in ('vararg', 'kwarg'):
            arg = getattr(node.args, key)
            if arg:
                signature.append({'name': identifier(arg.arg), 'kind': key, 'default': {'kind': 'absent'}})
        local_names, external_names = function_bindings(node.body)
        self.functions.append({'name': identifier(node.name), 'enclosingScope': self.scope, 'phase': self.phase,
            'unresolvedExternalBindingCount': len(external_names),
            'async': isinstance(node, ast.AsyncFunctionDef), 'arguments': signature, 'decoratorCount': len(node.decorator_list)})
        for expression in node.decorator_list + node.args.defaults + [value for value in node.args.kw_defaults if value is not None]:
            self.visit(expression)
        old_phase = self.phase
        if self.future_annotations:
            self.phase = 'deferred-annotation'
        for arg in positional + node.args.kwonlyargs + ([node.args.vararg] if node.args.vararg else []) + ([node.args.kwarg] if node.args.kwarg else []):
            if arg.annotation:
                self.visit(arg.annotation)
        if node.returns:
            self.visit(node.returns)
        for parameter in getattr(node, 'type_params', []):
            self.visit(parameter)
        self.phase = old_phase
        old_bindings, old_scope, old_external = self.bindings, self.scope, self.unresolved_external
        self.bindings, self.scope, self.phase = dict(old_bindings), identifier(node.name), 'deferred-function-body'
        self.unresolved_external = (old_external - local_names) | external_names
        for name in local_names:
            self.bindings[name] = None
        for arg in positional + node.args.kwonlyargs + ([node.args.vararg] if node.args.vararg else []) + ([node.args.kwarg] if node.args.kwarg else []):
            self.bindings[arg.arg] = None
        for statement in node.body:
            self.visit(statement)
        self.bindings, self.scope, self.phase, self.unresolved_external = old_bindings, old_scope, old_phase, old_external
        self.bind(node.name, None)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Lambda(self, node):
        for expression in node.args.defaults + [value for value in node.args.kw_defaults if value is not None]:
            self.visit(expression)
        old_bindings, old_scope, old_phase = self.bindings, self.scope, self.phase
        self.bindings, self.scope, self.phase = dict(old_bindings), {'kind': 'lambda'}, 'deferred-lambda-body'
        for arg in node.args.posonlyargs + node.args.args + node.args.kwonlyargs + ([node.args.vararg] if node.args.vararg else []) + ([node.args.kwarg] if node.args.kwarg else []):
            self.bindings[arg.arg] = None
        self.visit(node.body)
        self.bindings, self.scope, self.phase = old_bindings, old_scope, old_phase

    def visit_comprehension_scope(self, node, deferred=False):
        if node.generators:
            # Python evaluates only the outermost iterable in the outer scope.
            self.visit(node.generators[0].iter)
        old_bindings, old_scope, old_phase = self.bindings, self.scope, self.phase
        self.bindings, self.scope = dict(old_bindings), {'kind': 'comprehension'}
        if deferred:
            self.phase = 'deferred-generator-body'
        for generator in node.generators:
            self.invalidate_target(generator.target)
        for index, generator in enumerate(node.generators):
            if index:
                self.visit(generator.iter)
            for expression in generator.ifs:
                self.visit(expression)
        if isinstance(node, ast.DictComp):
            self.visit(node.key)
            self.visit(node.value)
        else:
            self.visit(node.elt)
        self.bindings, self.scope, self.phase = old_bindings, old_scope, old_phase
        # Named expressions can bind outside the comprehension. Do not infer
        # that a deferred generator has run; conservatively invalidate only
        # these outer bindings, never the comprehension's own target aliases.
        for name in function_bindings([node])[0]:
            self.bind(name, None)

    def visit_GeneratorExp(self, node):
        self.visit_comprehension_scope(node, deferred=True)

    def visit_ListComp(self, node):
        self.visit_comprehension_scope(node)

    visit_SetComp = visit_ListComp
    visit_DictComp = visit_ListComp

    def visit_ExceptHandler(self, node):
        if node.type is not None:
            self.visit(node.type)
        if node.name:
            self.bind(node.name, None)
        for statement in node.body:
            self.visit(statement)
        if node.name:
            self.bind(node.name, None)  # Python clears the handler's name.

    def visit_MatchAs(self, node):
        if node.name:
            self.bind(node.name, None)
        self.generic_visit(node)

    visit_MatchStar = visit_MatchAs

    def visit_MatchMapping(self, node):
        if node.rest:
            self.bind(node.rest, None)
        self.generic_visit(node)

    def visit_Match(self, node):
        self.visit(node.subject)
        old_bindings = dict(self.bindings)
        self.conditional += 1
        for case in node.cases:
            self.bindings = dict(old_bindings)
            self.visit(case.pattern)
            if case.guard is not None:
                self.visit(case.guard)
            for statement in case.body:
                self.visit(statement)
        self.conditional -= 1
        self.bindings = old_bindings
        for name in function_bindings([node])[0]:
            self.bind(name, None)

    def visit_ClassDef(self, node):
        for expression in node.decorator_list + node.bases + [value.value for value in node.keywords]:
            self.visit(expression)
        for parameter in getattr(node, 'type_params', []):
            self.visit(parameter)
        old_bindings, old_scope = self.bindings, self.scope
        self.bindings, self.scope = dict(old_bindings), identifier(node.name)
        for statement in node.body:
            self.visit(statement)
        self.bindings, self.scope = old_bindings, old_scope
        self.bindings[node.name] = None

    def visit_If(self, node):
        self.visit(node.test)
        old = dict(self.bindings)
        self.conditional += 1
        for branch in (node.body, node.orelse):
            self.bindings = dict(old)
            for statement in branch:
                self.visit(statement)
        self.conditional -= 1
        self.bindings = old
        # A branch may change a current-scope import/definition too. Do not let
        # stores inside nested bodies invalidate unrelated enclosing bindings.
        for name in function_bindings([node])[0]:
            self.bindings[name] = None

    def generic_visit(self, node):
        self.categories[type(node).__name__] += 1
        super().generic_visit(node)


def inspect_module(raw):
    if type(raw) is not bytes or not 1 <= len(raw) <= LIMITS['bytes']:
        fail('SOURCE_BYTE_BOUND')
    try:
        tree = ast.parse(raw.decode('utf-8', errors='strict'), mode='exec')
    except (SyntaxError, UnicodeError, ValueError, RecursionError, MemoryError):
        fail('INERT_SYNTAX_PARSE_REJECTED')
    nodes, stack = 0, [(tree, 0)]
    while stack:
        node, depth = stack.pop()
        nodes += 1
        if nodes > LIMITS['nodes'] or depth > LIMITS['depth']:
            fail('AST_RESOURCE_BOUND')
        stack.extend((child, depth + 1) for child in ast.iter_child_nodes(node))
    metadata = Metadata()
    metadata.visit(tree)
    if (len(metadata.functions) > LIMITS['functions'] or len(metadata.imports) > LIMITS['imports']
            or sum(metadata.calls.values()) > LIMITS['calls'] or len(metadata.reads) > LIMITS['readCalls']):
        fail('METADATA_COUNT_BOUND')
    result = {'mode': 'inert-AST-only', 'nodes': nodes, 'imports': metadata.imports, 'functions': metadata.functions,
        'callCounts': dict(sorted(metadata.calls.items())), 'callPhases': dict(sorted(metadata.phases.items())),
        'topLevelStatementCategories': dict(sorted(Counter(type(node).__name__ for node in tree.body).items())),
        'astCategories': dict(sorted(Counter(type(node).__name__ for node in ast.walk(tree)).items())), 'dynamicCallCount': metadata.dynamic,
        'unlistedCallCount': metadata.unlisted, 'dataReadCalls': metadata.reads,
        'allDirectImportModulesRecognized': all(row['module'] != 'unlisted-module' for row in metadata.imports),
        'closureScope': 'direct-syntactic-imports-only-transitive-and-control-flow-unresolved',
        'sourceExecuted': False, 'algorithmExecuted': False, 'stockG173Parity': False,
        'illuminationAdapter': 'not-implemented-no-AM0-or-bundled-spectrum-acquisition'}
    if len(json.dumps(result, allow_nan=False).encode()) > 131072:
        fail('AST_METADATA_BYTE_BOUND')
    return result


def inspect_license(raw):
    if type(raw) is not bytes or not 1 <= len(raw) <= LIMITS['bytes']:
        fail('NOTICE_BYTE_BOUND')
    try:
        text = ' '.join(raw.decode('utf-8', errors='strict').split())
    except UnicodeError:
        fail('NOTICE_UTF8')
    recognized = {key: token in text for key, token in MIT_TOKENS.items()}
    return {'noticeSHA256': sha(raw), 'recognized': recognized, 'standardMITGrantAndDisclaimerRecognized': all(recognized.values()),
        'recognitionTokenSHA256': {key: sha(token.encode()) for key, token in MIT_TOKENS.items()},
        'scope': 'pinned-code-notice-only-no-bundled-spectrum-rights-inferred'}


def main():
    report = {'schema': 1, 'task': 'pinned-pymatgen-solar-inert-inspection', 'state': 'running',
        'sourceRepository': os.environ.get('GITHUB_REPOSITORY'), 'sourceCommit': os.environ.get('GITHUB_SHA'),
        'sourceRef': os.environ.get('GITHUB_REF'), 'workflowRunId': os.environ.get('GITHUB_RUN_ID'),
        'workflowRunAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'), 'upstreamCommit': COMMIT, 'upstreamTag': 'v2026.10.24',
        'limitations': ['Exactly two pinned source/notice files inspected inertly in hosted memory; neither executed, compiled to code nor imported.',
            'No bundled am1.5G.dat, wheel, archive, dependency or spectrum is acquired.',
            'Safe closed tokens/categories/counts/hashes only; no AST dump, source, docstring, arbitrary strings, exception text or stack.',
            'Direct syntax/bounded assignment shapes do not prove transitive import closure, runtime control flow or illumination compatibility.',
            'MIT recognition concerns code only. No algorithm execution, stock G173 parity, controlled AM0 adapter or scientific admission.']}
    stage, payloads = 'hosted-policy', {}
    code = 1
    try:
        if len(sys.argv) != 1:
            fail('NO_COMMAND_LINE_OVERRIDES')
        report['python'] = host_guard()
        report['files'] = {}
        for kind in ('module', 'license'):
            stage = 'acquire-' + kind
            payloads[kind] = fetch(kind)
            report['files'][kind] = {'url': BASE + PINS[kind]['path'], 'expectedSHA256': None, **verify_payload(payloads[kind], PINS[kind]['bytes'], PINS[kind]['gitBlobSHA1'])}
        stage = 'inert-AST'
        report['inspection'] = inspect_module(payloads['module'])
        stage = 'notice-recognition'
        report['notice'] = inspect_license(payloads['license'])
        if not report['notice']['standardMITGrantAndDisclaimerRecognized']:
            fail('EXPECTED_MIT_TOKENS_NOT_RECOGNIZED')
        report['state'], code = 'succeeded-inert-inspection-only', 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = {'stage': stage, 'code': error.code if isinstance(error, InspectionError) else
            'HTTP_RESPONSE_REJECTED' if isinstance(error, urllib.error.HTTPError) else
            'HTTP_TRANSPORT_FAILED' if isinstance(error, urllib.error.URLError) else
            'HTTP_TIMEOUT' if isinstance(error, TimeoutError) else 'INSPECTION_GUARD_OR_SETUP_FAILED'}
    finally:
        payloads.clear()
        report['sourcePayloadsPersisted'] = False
    report['sourceHashes'] = {name: sha((ROOT / name).read_bytes()) for name in FILES + ['data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > LIMITS['reportBytes']:
        fail('REPORT_BYTE_BOUND')
    destination = ROOT / 'pymatgen-solar-inspection-evidence/report.json'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
