"""Inspect one exact pymatgen-core wheel inertly; never installs or imports it."""
import argparse
import base64
from collections import Counter
import csv
from email.parser import BytesParser
from email.policy import default as email_policy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import platform
import re
import signal
import ssl
import stat
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PINS_PATH = ROOT / 'model-pipeline/structure-root-wheel-pins.json'
POLICY_PATH = ROOT / 'model-pipeline/structure-audit-dependency-policy.json'
REPORT_PATH = Path('structure-root-wheel-evidence/report.json')
PYPI = 'https://pypi.org/pypi/pymatgen-core/2026.10.31/json'
NAME, VERSION = 'pymatgen-core', '2026.10.31'
FILENAME = 'pymatgen_core-2026.10.31-cp312-cp312-manylinux2014_x86_64.manylinux_2_17_x86_64.manylinux_2_28_x86_64.whl'
WHEEL_URL = 'https://files.pythonhosted.org/packages/ac/88/01991e5197bf687ea35186c9898a50fc6744859e409d4f2381c8e60552f3/' + FILENAME
WHEEL_BYTES = 4683898
WHEEL_SHA = '0431d216850a118903a0ab62ca788752567f4f0e8f037b7c87f351f73365d477'
ROOT_PYTHON = {'version': '3.12.3', 'implementation': 'cpython', 'cacheTag': 'cpython-312',
               'binarySHA256': 'e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f',
               'imageOS': 'ubuntu24', 'imageVersion': '20261122.23.1'}
ROOT_PYTHON_EVIDENCE = {'sourceCommit': 'd5d2c450fd01b813b80ba3cf61f7c2181e9f8e7a',
                        'workflow': 'python-environment.yml', 'workflowRunId': '46821915867',
                        'artifactId': 15575994139,
                        'artifactZIP_SHA256': 'e98e7acf4623c57bf6ea5d1973bc6afc21b0d85577fe9ed78e34ee94303eb94b',
                        'reportSHA256': '570917cf333c2ca7e2b03cb70a07fb73cb486d86d1b271f0d64e0a705695cc48',
                        'observedAtUTC': '2026-12-02T06:05:28.587248+00:00'}
SHA = re.compile(r'[a-f0-9]{64}\Z')
SAFE_REQ = re.compile(r"[A-Za-z0-9._<>=!~,*; ()\"'&|\[\]-]{1,1024}\Z")
MIT_TOKENS = {
    'grant': 'Permission is hereby granted, free of charge, to any person obtaining a copy',
    'noticeCondition': 'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
    'asIs': 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND',
    'liability': 'IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE',
}
SOURCE_FILES = ('scripts/inspect-structure-root-wheel.py', 'model-pipeline/structure-root-wheel-pins.json',
                'model-pipeline/structure-audit-dependency-policy.json', '.github/workflows/structure-root-wheel-metadata.yml',
                'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json')


class InspectError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Inert wheel inspection rejected')


def fail(code):
    raise InspectError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def sha_file(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(65536), b''):
            digest.update(block)
    return digest.hexdigest()


HOST_GUARD_CODES = {'HOSTED_ENVIRONMENT_GUARD', 'SOURCE_COMMIT_INVALID', 'INTERPRETER_MODE_INVALID',
                    'INTERPRETER_PIN_REQUIRED', 'INTERPRETER_PIN_MISMATCH'}


def safe_host_error(code):
    return 'HOST_GUARD_' + code if type(code) is str and code in HOST_GUARD_CODES else None


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail('JSON_DUPLICATE_KEY')
        result[key] = value
    return result


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                       urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def hard_deadline(seconds):
    if not hasattr(signal, 'setitimer') or signal.getitimer(signal.ITIMER_REAL) != (0.0, 0.0):
        fail('HARD_DEADLINE_UNAVAILABLE')
    previous = signal.getsignal(signal.SIGALRM)
    signal.signal(signal.SIGALRM, lambda _n, _f: fail('NETWORK_TIMEOUT'))
    signal.setitimer(signal.ITIMER_REAL, seconds)
    return previous


def restore_deadline(previous):
    signal.setitimer(signal.ITIMER_REAL, 0)
    signal.signal(signal.SIGALRM, previous)


def pins():
    raw = PINS_PATH.read_bytes()
    if len(raw) > 32768:
        fail('PINS_BOUND')
    p = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    if (p.get('schemaVersion') != 1 or p.get('id') != 'pymatgen-core-2026.10.31-root-wheel-inert-inspection-v1'
            or p.get('package') != {'name': NAME, 'version': VERSION, 'metadataURL': PYPI,
                                    'licenseExpression': 'MIT', 'requiresPython': '>=3.11'}
            or p.get('wheel') != {'filename': FILENAME, 'url': WHEEL_URL, 'bytes': WHEEL_BYTES, 'sha256': WHEEL_SHA,
                                  'pythonTag': 'cp312', 'abiTag': 'cp312', 'platformTags':
                                  ['manylinux2014_x86_64', 'manylinux_2_17_x86_64', 'manylinux_2_28_x86_64']}):
        fail('PIN_MISMATCH')
    b = p.get('bounds', {})
    if (b.get('wheelBytes') != WHEEL_BYTES or b.get('pypiJSONBytes') != 4194304
            or b.get('wheelMembers') != 8192 or b.get('wheelUncompressedBytes') != 536870912
            or b.get('memberBytes') != 134217728 or b.get('compressionRatio') != 100
            or b.get('metadataBytes') != 1048576 or b.get('wheelMetadataBytes') != 32768
            or b.get('recordBytes') != 8388608 or b.get('licenseBytes') != 2097152
            or b.get('licenseFiles') != 64 or b.get('requiresDistCount') != 128
            or b.get('requiresDistItemBytes') != 1024 or b.get('requiresDistTotalBytes') != 65536
            or b.get('reportBytes') != 262144 or b.get('requestSeconds') != 30
            or b.get('jsonSeconds') != 90 or b.get('wheelSeconds') != 900):
        fail('BOUNDS_MISMATCH')
    if p.get('forbiddenInventoryTokens') != ['am1.5', 'am15', 'g173', 'astmg173', 'solar_spectra', 'nrel']:
        fail('INVENTORY_POLICY_MISMATCH')
    if p.get('hostProfile') != ROOT_PYTHON or p.get('hostProfileEvidence') != ROOT_PYTHON_EVIDENCE:
        fail('HOST_PROFILE_PIN_MISMATCH')
    if p.get('execution') != {'sourceDistributionsAllowed': False, 'transitiveWheelsAllowed': False,
                              'extractOrInstall': False, 'packageImport': False,
                              'packageExecutionOrCompilation': False, 'scientificAudit': False,
                              'scientificAdmission': False}:
        fail('EXECUTION_POLICY_MISMATCH')
    return p


def request(url, media, cap, expected_bytes=None, destination=None, timeout=30):
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme != 'https' or parsed.username or parsed.password or parsed.query or parsed.fragment
            or parsed.hostname not in {'pypi.org', 'files.pythonhosted.org'}):
        fail('URL_POLICY')
    req = urllib.request.Request(url, headers={'Accept': media, 'Accept-Encoding': 'identity',
                               'User-Agent': 'CrystalDeveloper-structure-root-wheel/1'})
    digest, total = hashlib.sha256(), 0
    chunks = [] if destination is None else None
    try:
        with opener().open(req, timeout=timeout) as response:
            if response.status != 200 or response.geturl() != url:
                fail('HTTP_IDENTITY_OR_STATUS')
            for field in ('Content-Type', 'Content-Length', 'Content-Encoding'):
                if len(response.headers.get_all(field, [])) > 1:
                    fail('HTTP_DUPLICATE_HEADER')
            content_type = response.headers.get('Content-Type')
            if (not isinstance(content_type, str) or len(content_type) > 256
                    or any(ord(c) < 32 and c != '\t' or ord(c) >= 127 for c in content_type)
                    or content_type.split(';', 1)[0].strip().lower() not in {x.strip().lower() for x in media.split(',')}):
                fail('HTTP_MEDIA')
            if response.headers.get('Content-Encoding', 'identity').lower() != 'identity':
                fail('HTTP_ENCODING')
            declared = response.headers.get('Content-Length')
            if expected_bytes is not None and declared is not None and declared != str(expected_bytes):
                fail('HTTP_DECLARED_BYTES')
            stream = destination.open('xb') if destination is not None else None
            try:
                while True:
                    part = response.read(min(65536, cap + 1 - total))
                    if not part:
                        break
                    total += len(part)
                    if total > cap:
                        fail('HTTP_BYTE_BOUND')
                    digest.update(part)
                    if stream is not None:
                        stream.write(part)
                    else:
                        chunks.append(part)
            finally:
                if stream is not None:
                    stream.close()
    except urllib.error.HTTPError:
        fail('HTTP_OR_REDIRECT')
    except urllib.error.URLError:
        fail('HTTP_TRANSPORT')
    if expected_bytes is not None and total != expected_bytes:
        fail('HTTP_LENGTH_MISMATCH')
    return (b''.join(chunks) if chunks is not None else None), total, digest.hexdigest()


def safe_requirement(value, bounds):
    if not isinstance(value, str) or not 1 <= len(value.encode('utf-8')) <= bounds['requiresDistItemBytes']:
        fail('REQUIRES_DIST_BOUND_OR_TEXT')
    lower = value.lower()
    if any(token in lower for token in ('://', 'git+', 'file:', 'ssh:', ' @ ')):
        fail('DIRECT_REQUIREMENT_FORBIDDEN')
    if not SAFE_REQ.fullmatch(value):
        fail('REQUIRES_DIST_BOUND_OR_TEXT')
    return value


def verify_pypi(raw, p):
    try:
        data = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    except (UnicodeError, json.JSONDecodeError):
        fail('PYPI_JSON_INVALID')
    info = data.get('info') if isinstance(data, dict) else None
    files = data.get('urls') if isinstance(data, dict) else None
    if (not isinstance(info, dict) or not isinstance(files, list) or len(files) > 2048
            or info.get('name') != NAME or info.get('version') != VERSION
            or info.get('license_expression') != 'MIT' or info.get('requires_python') != '>=3.11'):
        fail('PYPI_IDENTITY')
    req = info.get('requires_dist')
    b = p['bounds']
    if not isinstance(req, list) or len(req) > b['requiresDistCount']:
        fail('PYPI_REQUIRES_DIST_BOUND')
    req = [safe_requirement(item, b) for item in req]
    if len(set(req)) != len(req) or sum(len(x.encode()) for x in req) > b['requiresDistTotalBytes']:
        fail('PYPI_REQUIRES_DIST_INVALID')
    candidates = [x for x in files if isinstance(x, dict) and x.get('filename') == FILENAME]
    if len(candidates) != 1:
        fail('PYPI_WHEEL_COUNT')
    item = candidates[0]
    digest = item.get('digests', {}).get('sha256') if isinstance(item.get('digests'), dict) else None
    if (item.get('packagetype') != 'bdist_wheel' or item.get('url') != WHEEL_URL
            or item.get('size') != WHEEL_BYTES or digest != WHEEL_SHA or item.get('yanked') is not False):
        fail('PYPI_WHEEL_IDENTITY')
    return {'url': PYPI, 'responseBytes': len(raw), 'responseSHA256': sha(raw), 'name': NAME,
            'version': VERSION, 'licenseExpression': 'MIT', 'requiresPython': '>=3.11',
            'requiresDist': req, 'optionalExtrasListed': len(info.get('provides_extra') or []),
            'pinnedWheelMatched': True}


def safe_path(name, forbidden):
    if (not isinstance(name, str) or not 1 <= len(name) <= 512 or name.startswith('/') or '\\' in name
            or any(ord(c) < 32 or ord(c) >= 127 or c in ':<>"|?*' for c in name)):
        fail('ZIP_PATH')
    directory = name.endswith('/')
    parts = (name[:-1] if directory else name).split('/')
    if any(p in ('', '.', '..') or p.endswith(('.', ' ')) for p in parts):
        fail('ZIP_PATH')
    lower = name.lower()
    if any(token in lower for token in forbidden):
        fail('FORBIDDEN_SOLAR_INVENTORY')
    return parts, directory


def read_member(z, item, maximum, code):
    if item.file_size > maximum:
        fail(code)
    try:
        with z.open(item) as stream:
            body = stream.read(maximum + 1)
    except (OSError, RuntimeError, zipfile.BadZipFile, EOFError):
        fail('ZIP_SELECTED_MEMBER_CRC')
    if len(body) != item.file_size or len(body) > maximum:
        fail(code)
    return body


def parse_headers(raw, code):
    try:
        message = BytesParser(policy=email_policy).parsebytes(raw)
    except Exception:
        fail(code)
    if message.defects:
        fail(code)
    return message


def inspect_wheel(path, p, official):
    w, b = p['wheel'], p['bounds']
    if path.stat().st_size != w['bytes']:
        fail('WHEEL_SIZE')
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(65536), b''):
            digest.update(block)
    if digest.hexdigest() != w['sha256']:
        fail('WHEEL_SHA256')
    try:
        z = zipfile.ZipFile(path, 'r')
    except (OSError, zipfile.BadZipFile):
        fail('ZIP_INVALID')
    files, seen, roots = {}, set(), Counter()
    total = 0
    unsupported = {'dataDirectory': False, 'scriptsDirectory': False, 'pthFiles': 0}
    with z:
        members = z.infolist()
        if not 1 <= len(members) <= b['wheelMembers']:
            fail('ZIP_MEMBER_COUNT')
        for item in members:
            parts, directory = safe_path(item.filename, p['forbiddenInventoryTokens'])
            key = item.filename.casefold()
            if key in seen:
                fail('ZIP_DUPLICATE')
            seen.add(key)
            mode = stat.S_IFMT(item.external_attr >> 16)
            if mode == stat.S_IFLNK or mode not in (0, stat.S_IFREG, stat.S_IFDIR):
                fail('ZIP_MEMBER_KIND')
            if mode and (mode == stat.S_IFDIR) != directory:
                fail('ZIP_MEMBER_KIND')
            if item.flag_bits & 1:
                fail('ZIP_ENCRYPTED')
            if item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                fail('ZIP_COMPRESSION_METHOD')
            if item.file_size > b['memberBytes']:
                fail('ZIP_MEMBER_SIZE')
            total += item.file_size
            if total > b['wheelUncompressedBytes']:
                fail('ZIP_TOTAL_SIZE')
            if item.file_size and (item.compress_size == 0 or item.file_size > item.compress_size * b['compressionRatio']):
                fail('ZIP_COMPRESSION_RATIO')
            roots[parts[0]] += 1
            if parts[0].endswith('.data'):
                unsupported['dataDirectory'] = True
            if parts[0].endswith('.data') and len(parts) > 1 and parts[1] == 'scripts':
                unsupported['scriptsDirectory'] = True
            if item.filename.lower().endswith('.pth'):
                unsupported['pthFiles'] += 1
            if not directory:
                files[item.filename] = item

        dist = 'pymatgen_core-2026.10.31.dist-info'
        required = {dist + '/METADATA', dist + '/WHEEL', dist + '/RECORD'}
        if not required.issubset(files):
            fail('ZIP_DIST_INFO_REQUIRED')
        dist_roots = {name.split('/', 1)[0] for name in files if '.dist-info/' in name}
        if dist_roots != {dist}:
            fail('ZIP_DIST_INFO_IDENTITY')
        meta_raw = read_member(z, files[dist + '/METADATA'], b['metadataBytes'], 'METADATA_SIZE')
        meta = parse_headers(meta_raw, 'METADATA_INVALID')
        for field in ('Name', 'Version', 'Requires-Python'):
            if len(meta.get_all(field, [])) != 1:
                fail('METADATA_IDENTITY')
        if (meta['Name'] != NAME or meta['Version'] != VERSION or meta['Requires-Python'] != official['requiresPython']
                or meta.get_all('License-Expression', []) not in ([], ['MIT'])):
            fail('METADATA_IDENTITY_OR_LICENSE')
        req = [safe_requirement(str(x), b) for x in meta.get_all('Requires-Dist', [])]
        if len(req) > b['requiresDistCount'] or sorted(req) != sorted(official['requiresDist']):
            fail('METADATA_REQUIRES_DIST_MISMATCH')
        wheel_raw = read_member(z, files[dist + '/WHEEL'], b['wheelMetadataBytes'], 'WHEEL_METADATA_SIZE')
        wheelmeta = parse_headers(wheel_raw, 'WHEEL_METADATA_INVALID')
        wheel_version, purelib, tags = (wheelmeta.get_all(k, []) for k in ('Wheel-Version', 'Root-Is-Purelib', 'Tag'))
        if wheel_version != ['1.0'] or purelib not in (['true'], ['false']) or not 1 <= len(tags) <= 8:
            fail('WHEEL_METADATA_SHAPE')
        allowed_tags = {w['pythonTag'] + '-' + w['abiTag'] + '-' + t for t in w['platformTags']}
        if any(tag not in allowed_tags for tag in tags):
            fail('WHEEL_TAG_MISMATCH')
        record_raw = read_member(z, files[dist + '/RECORD'], b['recordBytes'], 'RECORD_SIZE')
        try:
            rows = list(csv.reader(io.StringIO(record_raw.decode('utf-8')), strict=True))
        except (UnicodeError, csv.Error):
            fail('RECORD_INVALID')
        if len(rows) != len(files) or len(rows) > b['wheelMembers']:
            fail('RECORD_COUNT')
        record = {}
        for row in rows:
            if len(row) != 3 or row[0] in record:
                fail('RECORD_ROW_SHAPE')
            safe_path(row[0], p['forbiddenInventoryTokens'])
            record[row[0]] = row[1:]
        if set(record) != set(files):
            fail('RECORD_MEMBER_SET')
        for name, item in files.items():
            encoded, size = record[name]
            if name == dist + '/RECORD':
                if encoded or size:
                    fail('RECORD_SELF')
            elif (not re.fullmatch(r'sha256=[A-Za-z0-9_-]{43}', encoded)
                  or size != str(item.file_size)):
                fail('RECORD_DIGEST_DECLARATION')
        licenses = []
        license_paths = set()
        for name, item in files.items():
            if re.search(r'(?:license|licence|copying|notice)', name.rsplit('/', 1)[-1], re.I):
                if len(licenses) >= b['licenseFiles']:
                    fail('LICENSE_COUNT')
                raw = read_member(z, item, b['licenseBytes'], 'LICENSE_SIZE')
                try:
                    text = ' '.join(raw.decode('utf-8', errors='strict').split())
                    recognized = {key: token in text for key, token in MIT_TOKENS.items()}
                    utf8 = True
                except UnicodeError:
                    recognized, utf8 = {key: False for key in MIT_TOKENS}, False
                licenses.append({'path': name, 'bytes': len(raw), 'sha256': sha(raw),
                                 'utf8Recognized': utf8, 'mitGrantFlags': recognized})
                license_paths.add(name)
    return {
        'filename': w['filename'], 'bytes': w['bytes'], 'sha256': w['sha256'],
        'memberCount': len(members), 'fileCount': len(files), 'uncompressedBytes': total,
        'topLevelInventoryCounts': dict(sorted(roots.items())), 'unsupportedInstallLayout': unsupported,
        'metadata': {'name': meta['Name'], 'version': meta['Version'],
                     'requiresPython': meta['Requires-Python'], 'requiresDist': req,
                     'licenseExpression': meta.get('License-Expression'),
                     'licenseFiles': licenses, 'sha256': sha(meta_raw)},
        'wheelTags': {'wheelVersion': wheel_version[0], 'rootIsPurelib': purelib[0], 'tags': tags,
                      'metadataSHA256': sha(wheel_raw)},
        'record': {'entries': len(rows), 'memberSetMatches': True, 'declaredHashAndSizeFormsValid': True,
                   'memberPayloadHashesRecomputed': False,
                   'unexaminedMemberPayloads': len(set(files) - {dist + '/METADATA', dist + '/WHEEL', dist + '/RECORD'} - license_paths),
                   'metadataSHA256': sha(record_raw)},
        'forbiddenSolarInventoryFound': False,
        'installed': False, 'extracted': False, 'imported': False, 'executedOrCompiled': False,
    }


def source_hashes():
    result = {}
    for name in SOURCE_FILES:
        raw = (ROOT / name).read_bytes()
        if len(raw) > 4 * 1024 * 1024:
            fail('SOURCE_HASH_BOUND')
        result[name] = sha(raw)
    return result


def host_guard(p, report):
    if (os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true' or os.environ.get('GITHUB_RUN_ATTEMPT') != '1'
            or os.environ.get('GITHUB_EVENT_NAME') != 'workflow_dispatch' or os.environ.get('GITHUB_REF') != 'refs/heads/main'
            or os.environ.get('GITHUB_REPOSITORY') != 'wowo515151/crystal-developer'):
        fail('HOSTED_WORKFLOW_GUARD')
    executable = Path(sys.executable).resolve(strict=True)
    observed = {'version': platform.python_version(), 'implementation': sys.implementation.name,
                'cacheTag': sys.implementation.cache_tag, 'binarySHA256': sha_file(executable),
                'imageOS': os.environ.get('ImageOS'), 'imageVersion': os.environ.get('ImageVersion')}
    report['python'] = observed
    report['hostProfileEvidence'] = p['hostProfileEvidence']
    spec = importlib.util.spec_from_file_location('cd_structure_root_host_guard', ROOT / 'data-pipeline/pipeline.py')
    if spec is None or spec.loader is None:
        fail('HOST_GUARD_UNAVAILABLE')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    try:
        module.assert_hosted({'python': p['hostProfile']})
    except module.PipelineError as error:
        code = error.args[0] if len(error.args) == 1 else None
        mapped = safe_host_error(code)
        if mapped is None:
            raise
        fail(mapped)
    return observed


def run():
    report = {'schemaVersion': 1, 'kind': 'pymatgen-core-root-wheel-inert-inspection', 'state': 'failed',
              'sourceRepository': os.environ.get('GITHUB_REPOSITORY'), 'sourceCommit': os.environ.get('GITHUB_SHA'),
              'sourceRef': os.environ.get('GITHUB_REF'), 'workflowRunId': os.environ.get('GITHUB_RUN_ID'),
              'workflowRunAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'), 'phase': 'policy',
              'install': False, 'extract': False, 'import': False, 'executionOrCompilation': False,
        'transitiveWheelAcquired': False, 'sourceDistributionAllowed': False, 'g173OrSolarBundleUsed': False,
              'transitiveClosureComplete': False, 'scientificAdmission': False}
    temp_path = None
    previous = None
    try:
        p = pins()
        policy_raw = POLICY_PATH.read_bytes()
        policy = json.loads(policy_raw.decode('utf-8'), object_pairs_hook=unique)
        if (policy.get('state') != 'dependency-closure-deferred-root-only-inert-wheel-inspection-capability'
                or policy.get('metadataJob', {}).get('rootWheelInspection') != 'one-exact-pinned-root-wheel-only-no-transitive-closure-install-import-or-execution'):
            fail('POLICY_ROOT_ONLY_GATE')
        report['policySHA256'], report['pinSHA256'] = sha(policy_raw), sha(PINS_PATH.read_bytes())
        report['sourceHashes'] = source_hashes()
        report['phase'] = 'hosted-environment'
        host_guard(p, report)
        report['runner'] = {'os': os.environ.get('RUNNER_OS'), 'architecture': os.environ.get('RUNNER_ARCH'),
                            'imageOS': os.environ.get('ImageOS'), 'imageVersion': os.environ.get('ImageVersion')}

        report['phase'] = 'official-version-json'
        previous = hard_deadline(p['bounds']['jsonSeconds'])
        raw, _, _ = request(PYPI, 'application/json', p['bounds']['pypiJSONBytes'], timeout=p['bounds']['requestSeconds'])
        restore_deadline(previous); previous = None
        official = verify_pypi(raw, p)
        report['officialMetadata'] = official

        run_temp = os.environ.get('RUNNER_TEMP')
        if not isinstance(run_temp, str) or not Path(run_temp).is_dir():
            fail('RUNNER_TEMP_INVALID')
        temp_context = tempfile.TemporaryDirectory(prefix='cd-structure-root-wheel-', dir=run_temp)
        temp_path = Path(temp_context.name).resolve(strict=True)
        if not temp_path.is_relative_to(Path(run_temp).resolve(strict=True)):
            temp_context.cleanup(); fail('RUNNER_TEMP_ESCAPE')
        report['phase'] = 'fixed-root-wheel-bytes'
        wheel_path = temp_path / FILENAME
        previous = hard_deadline(p['bounds']['wheelSeconds'])
        _, _, wheel_sha = request(WHEEL_URL, 'application/octet-stream, application/zip', WHEEL_BYTES,
                                  expected_bytes=WHEEL_BYTES, destination=wheel_path,
                                  timeout=p['bounds']['requestSeconds'])
        restore_deadline(previous); previous = None
        if wheel_sha != WHEEL_SHA:
            fail('WHEEL_PINNED_SHA256')
        report['phase'] = 'inert-selected-metadata-inspection'
        report['wheelInspection'] = inspect_wheel(wheel_path, p, official)
        temp_context.cleanup()
        report['temporaryWheelRemoved'] = not temp_path.exists()
        if not report['temporaryWheelRemoved']:
            fail('TEMP_CLEANUP')
        report['state'] = 'root-wheel-inert-inspection-complete-closure-unreviewed'
        report['phase'] = 'complete'
        return report, 0
    except InspectError as error:
        report['errorCode'] = error.code
    except Exception:
        report['errorCode'] = 'UNEXPECTED_SAFE_FAILURE'
    finally:
        if previous is not None:
            restore_deadline(previous)
        if temp_path is not None and temp_path.exists():
            try:
                for item in temp_path.iterdir():
                    if item.is_file() and not item.is_symlink():
                        item.unlink()
                temp_path.rmdir()
                report['temporaryWheelRemoved'] = True
            except OSError:
                report['temporaryWheelRemoved'] = False
    return report, 1


def make_fixture(*, bad_name=False, traversal=False, symlink=False, duplicate=False, forbidden=False, bad_record=False):
    dist = 'pymatgen_core-2026.10.31.dist-info'
    path = '../escape' if traversal else 'solar_spectra/am1.5G.dat' if forbidden else 'pymatgen/fixture.txt'
    md_name = 'other' if bad_name else NAME
    metadata = (f'Metadata-Version: 2.4\nName: {md_name}\nVersion: {VERSION}\nRequires-Python: >=3.11\n'
                'License-Expression: MIT\n\n').encode()
    whl = b'Wheel-Version: 1.0\nRoot-Is-Purelib: false\nTag: cp312-cp312-manylinux2014_x86_64\n\n'
    license_body = (' '.join(MIT_TOKENS.values())).encode()
    data = {path: b'inert sample', dist + '/METADATA': metadata, dist + '/WHEEL': whl,
            dist + '/LICENSE': license_body}
    rows = []
    for name, content in data.items():
        digest = base64.urlsafe_b64encode(hashlib.sha256(content).digest()).decode().rstrip('=')
        if bad_record and name == path:
            digest = 'not-a-sha256-record'
        rows.append((name, 'sha256=' + digest, str(len(content))))
    rows.append((dist + '/RECORD', '', ''))
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        for name, content in data.items():
            info = zipfile.ZipInfo(name); info.compress_type = zipfile.ZIP_DEFLATED
            if symlink and name == path: info.external_attr = (stat.S_IFLNK | 0o777) << 16
            z.writestr(info, content)
            if duplicate and name == path: z.writestr(info, content)
        rows_io = io.StringIO(newline=''); csv.writer(rows_io, lineterminator='\n').writerows(rows)
        z.writestr(dist + '/RECORD', rows_io.getvalue().encode())
    return buffer.getvalue()


def self_test():
    p = pins()
    assert p['hostProfile'] == ROOT_PYTHON and p['hostProfileEvidence'] == ROOT_PYTHON_EVIDENCE
    assert safe_host_error('INTERPRETER_PIN_MISMATCH') == 'HOST_GUARD_INTERPRETER_PIN_MISMATCH'
    assert safe_host_error('unreviewed or exception text') is None
    cases = 2
    official = {'requiresPython': '>=3.11', 'requiresDist': []}
    synthetic_metadata = {'info': {'name': NAME, 'version': VERSION, 'license_expression': 'MIT',
                                   'requires_python': '>=3.11', 'requires_dist': [], 'provides_extra': []},
                          'urls': [{'filename': FILENAME, 'packagetype': 'bdist_wheel', 'url': WHEEL_URL,
                                    'size': WHEEL_BYTES, 'digests': {'sha256': WHEEL_SHA}, 'yanked': False}]}
    projected = verify_pypi(json.dumps(synthetic_metadata).encode(), p)
    assert projected['pinnedWheelMatched'] and projected['requiresDist'] == []
    cases += 1
    synthetic_metadata['info']['requires_dist'] = ['pymatgen @ https://invalid.example/source']
    try:
        verify_pypi(json.dumps(synthetic_metadata).encode(), p)
    except InspectError as error:
        assert error.code == 'DIRECT_REQUIREMENT_FORBIDDEN'
    else:
        raise AssertionError('expected direct requirement rejection')
    cases += 1
    with tempfile.TemporaryDirectory(prefix='cd-structure-root-selftest-') as folder:
        path = Path(folder) / 'fixture.whl'
        raw = make_fixture(); path.write_bytes(raw)
        test_p = dict(p, wheel=dict(p['wheel'], bytes=len(raw), sha256=sha(raw)))
        good = inspect_wheel(path, test_p, official)
        assert good['record']['memberPayloadHashesRecomputed'] is False and not good['installed']
        assert all(good['metadata']['licenseFiles'][0]['mitGrantFlags'].values()); cases += 1
        checks = ((make_fixture(traversal=True), 'ZIP_PATH'), (make_fixture(symlink=True), 'ZIP_MEMBER_KIND'),
                  (make_fixture(duplicate=True), 'ZIP_DUPLICATE'),
                  (make_fixture(forbidden=True), 'FORBIDDEN_SOLAR_INVENTORY'),
                  (make_fixture(bad_record=True), 'RECORD_DIGEST_DECLARATION'),
                  (make_fixture(bad_name=True), 'METADATA_IDENTITY_OR_LICENSE'))
        for bad, expected_code in checks:
            path.write_bytes(bad); test_p['wheel'] = dict(p['wheel'], bytes=len(bad), sha256=sha(bad))
            try:
                inspect_wheel(path, test_p, official)
            except InspectError as error:
                assert error.code == expected_code, (error.code, expected_code)
            else:
                raise AssertionError('expected guarded fixture rejection')
            cases += 1
        path.write_bytes(raw); wrong = dict(p, wheel=dict(p['wheel'], bytes=len(raw), sha256='0' * 64))
        try:
            inspect_wheel(path, wrong, official)
        except InspectError as error:
            assert error.code == 'WHEEL_SHA256'
        else:
            raise AssertionError('expected root hash rejection')
        cases += 1
    print(json.dumps({'state': 'passed', 'syntheticCases': cases, 'network': False,
                      'wheelDownload': False, 'thirdPartyExecution': False}, separators=(',', ':')))
    return 0


def write_report(report):
    try:
        p = pins()
        body = (json.dumps(report, separators=(',', ':'), ensure_ascii=True, allow_nan=False) + '\n').encode('ascii')
        if len(body) > p['bounds']['reportBytes']:
            fail('REPORT_BOUND')
        REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
        REPORT_PATH.write_bytes(body)
    except Exception:
        return 2
    return 0


def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    report, code = run()
    write_code = write_report(report)
    return code if write_code == 0 else write_code


if __name__ == '__main__':
    raise SystemExit(main())
