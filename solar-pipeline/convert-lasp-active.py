"""First-party exact source conversion. Importing this module performs no acquisition."""
from decimal import Decimal, Inexact, InvalidOperation, Overflow, localcontext
from fractions import Fraction
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
POLICY_CANONICAL_SHA256 = '637c77b2741a7618006b8ff299e379bf91dc31372e9c6fa12ac51c02192a7068'
FILES = ['solar-pipeline/convert-lasp-active.py', 'solar-pipeline/lasp-active-policy.json',
         'tests/solar/test_lasp_active.py', 'packages/solar/src/illumination.ts',
         'tests/solar/illumination.test.ts', 'docs/solar-active-reference.md',
         'scripts/check-solar-illumination.mjs', '.github/workflows/solar-active-reference.yml']


class ActiveError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Solar conversion proposal rejected')


def fail(code):
    raise ActiveError(code)


def owned(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


CSV = owned('cd_lasp_active_csv', 'solar-pipeline/inspect-lasp-csv.py')


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def load_policy():
    raw = (ROOT / 'solar-pipeline/lasp-active-policy.json').read_bytes()
    if len(raw) > 16384:
        fail('POLICY_BOUND')
    value = json.loads(raw, object_pairs_hook=CSV.unique)
    # Exact first-party policy pin is separately bound by the native owner.
    if (digest(canonical(value).encode()) != POLICY_CANONICAL_SHA256
            or value['id'] != 'lasp-am0-linear-centre-active-v1' or value['sourceSHA256'] != 'e63693db630363c0263847154a6aec4c3828d94ac13605dab27949de58f19bc1'
            or value['sourceBytes'] != 10305808 or value['sourceRows'] != 199885
            or value['minimumGapEV'] != '0.5' or value['activeSamples'] != 2366
            or value['bounds'] != {'bundleBytes': 524288, 'reportBytes': 262144, 'decimalPrecision': 256, 'rationalDigits': 1024}):
        fail('POLICY_IDENTITY')
    return value, digest(raw)


def ratio(value):
    if max(len(str(abs(value.numerator))), len(str(value.denominator))) > 1024:
        fail('RATIONAL_BOUND')
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def binary(value):
    try:
        result = float(value)
    except (OverflowError, ValueError):
        fail('BINARY64_RANGE')
    if not result == result or abs(result) == float('inf') or value != 0 and result == 0:
        fail('BINARY64_RANGE')
    return result, abs(Fraction.from_float(result) - Fraction(value))


def cutoff(policy):
    c = policy['constants']
    return Fraction(c['hJs']) * Fraction(c['cMetresPerSecond']) * 10**9 / Fraction(c['joulesPerEV']) / Fraction(policy['minimumGapEV'])


def project(rows, policy, source_sha, rights_text, policy_sha, *, scope='source-reference'):
    """Bounded iterable of exact Decimal triples; no source or binary float is fitted."""
    if scope not in ('synthetic-fixture', 'source-reference'):
        fail('SCOPE')
    cut = cutoff(policy)
    cut_float, axis_error = binary(cut)
    full_decimal, full_fraction = Decimal(0), Fraction(0)
    errors = {'axisMaxAbsErrorNm': axis_error, 'irradianceMaxAbsErrorWPerM2PerNm': Fraction(0),
              'uncertaintyMaxAbsErrorWPerM2PerNm': Fraction(0)}
    samples, previous, count, boundary = [], None, 0, False
    with localcontext() as context:
        context.prec = policy['bounds']['decimalPrecision']
        context.traps[Inexact] = context.traps[InvalidOperation] = context.traps[Overflow] = True
        for row in rows:
            if count >= policy['sourceRows'] or len(row) != 3:
                fail('SOURCE_ROW_COUNT')
            x, y, uncertainty = row
            if any(type(v) is not Decimal or not v.is_finite() for v in row) or x <= 0 or y < 0 or uncertainty < 0:
                fail('SOURCE_NUMERIC')
            # Reuse bounded decimal grammar even for independently supplied synthetic iterables.
            for v in row:
                CSV.number(str(v))
            if x != Decimal(policy['sourceFirstNm']) + count * Decimal(policy['sourceStepNm']):
                fail('SOURCE_GRID')
            if previous is not None:
                px, py, pu = previous
                full_decimal += (x - px) * (py + y) / 2
                full_fraction += (Fraction(x) - Fraction(px)) * (Fraction(py) + Fraction(y)) / 2
                if Fraction(px) < cut < Fraction(x):
                    t = (cut - Fraction(px)) / (Fraction(x) - Fraction(px))
                    cy, cu = Fraction(py) + t * (Fraction(y) - Fraction(py)), Fraction(pu) + t * (Fraction(uncertainty) - Fraction(pu))
                    yf, ye = binary(cy); uf, ue = binary(cu)
                    samples.append({'x': cut_float, 'y': yf, 'uncertainty': uf, 'sourceIndex': None})
                    errors['irradianceMaxAbsErrorWPerM2PerNm'] = max(errors['irradianceMaxAbsErrorWPerM2PerNm'], ye)
                    errors['uncertaintyMaxAbsErrorWPerM2PerNm'] = max(errors['uncertaintyMaxAbsErrorWPerM2PerNm'], ue)
                    boundary = True
            if Fraction(x) < cut:
                xf, xe = binary(x); yf, ye = binary(y); uf, ue = binary(uncertainty)
                samples.append({'x': xf, 'y': yf, 'uncertainty': uf, 'sourceIndex': count})
                errors['axisMaxAbsErrorNm'] = max(errors['axisMaxAbsErrorNm'], xe)
                errors['irradianceMaxAbsErrorWPerM2PerNm'] = max(errors['irradianceMaxAbsErrorWPerM2PerNm'], ye)
                errors['uncertaintyMaxAbsErrorWPerM2PerNm'] = max(errors['uncertaintyMaxAbsErrorWPerM2PerNm'], ue)
            previous = row
            count += 1
    if count != policy['sourceRows'] or previous is None or previous[0] != Decimal(policy['sourceLastNm']):
        fail('SOURCE_ROW_COUNT')
    if not boundary or len(samples) != policy['activeSamples'] or sum(v['sourceIndex'] is not None for v in samples) != policy['originalActiveKnots']:
        fail('ACTIVE_KNOT_COUNT')
    if Fraction(full_decimal) != full_fraction or full_fraction <= 0:
        fail('INDEPENDENT_POWER_DISAGREEMENT')
    power, power_error = binary(full_fraction)
    errors['fullPowerAbsErrorWPerM2'] = power_error
    return {'schema': 1, 'kind': policy['id'], 'scope': scope, 'source': {
        'sha256': source_sha, 'bytes': policy['sourceBytes'], 'rows': count,
        'firstNm': float(policy['sourceFirstNm']), 'lastNm': float(policy['sourceLastNm']), 'stepNm': 1},
        'rights': {'text': rights_text, 'sha256': digest(rights_text.encode())}, 'policySHA256': policy_sha,
        'fullReference': {'interpolation': policy['interpolation'], 'supportNm': [float(policy['sourceFirstNm']), float(policy['sourceLastNm'])],
            'powerWPerM2': power, 'powerDecimal': str(full_decimal), 'powerRational': ratio(full_fraction), 'uncertainty': None},
        'active': {'minimumGapEV': 0.5, 'cutoffNm': cut_float, 'cutoffRational': ratio(cut),
            'originalKnots': policy['originalActiveKnots'], 'samples': samples},
        'rounding': {'method': 'nearest-binary64-from-exact-rationals', **{key: ratio(value) for key, value in errors.items()}},
        'scientificAdmission': False, 'slmeValidated': False}


def convert(raw, policy, source, policy_sha):
    if (len(raw) != source['bytes'] or digest(raw) != source['sha256'] or source['sha256'] != policy['sourceSHA256']
            or source['bytes'] != policy['sourceBytes'] or source['rows'] != policy['sourceRows']
            or source['rights']['publisherLicense'] != 'CC-BY-4.0' or source['nativeSpectrumAdopted'] is not False):
        fail('REVIEWED_SOURCE_MISMATCH')
    CSV.inspect_csv(raw, CSV.load_policy(), {})
    stream = io.BytesIO(raw); stream.readline(4097)
    def rows():
        for line in stream:
            yield tuple(CSV.number(value) for value in CSV.cells(line))
    return project(rows(), policy, source['sha256'], canonical(source['rights']), policy_sha)


def main():
    report = {'schema': 1, 'task': 'LASP-AM0-active-reference-proposal', 'state': 'failed', 'scientificAdmission': False,
              'rawPayloadPersistence': 'none-memory-only', 'temporaryFilesCreated': 0}
    raw, stage = None, 'hosted-guard'
    try:
        if len(sys.argv) != 1:
            fail('ARGUMENTS')
        guard = owned('cd_lasp_active_host', 'data-pipeline/pipeline.py')
        guard.assert_hosted(json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=CSV.unique))
        identity = {}
        for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'), ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]:
            value = os.environ.get(env, '')
            if not re.fullmatch('[A-Za-z0-9_./-]{1,160}', value): fail('RUN_IDENTITY')
            identity[key] = value
        report.update(identity)
        policy, policy_sha = load_policy()
        source = json.loads((ROOT / 'solar-pipeline/lasp-am0-reviewed-source.json').read_bytes(), object_pairs_hook=CSV.unique)
        stage = 'exact-reviewed-source'
        raw = CSV.fetch(CSV.URL, CSV.load_policy(), {})
        bundle = convert(raw, policy, source, policy_sha)
        text = canonical(bundle) + '\n'
        if len(text.encode()) > policy['bounds']['bundleBytes']: fail('BUNDLE_BOUND')
        envelope = {**identity, 'schema': 1, 'state': 'unadopted-data-only-proposal', 'bundleSHA256': digest(text.encode()),
                    'bundleBytes': len(text.encode()), 'sourceSHA256': source['sha256'], 'rightsSHA256': bundle['rights']['sha256'],
                    'policySHA256': policy_sha, 'bundleText': text}
        body = canonical(envelope) + '\n'
        if len(body.encode()) > policy['bounds']['bundleBytes'] + 4096: fail('ENVELOPE_BOUND')
        destination = ROOT / 'solar-active-reference-evidence'; destination.mkdir(exist_ok=True)
        (destination / 'bundle.json').write_text(body, encoding='utf-8')
        report.update(state='succeeded-proposal-only', bundleSHA256=digest(text.encode()), bundleBytes=len(text.encode()),
                      envelopeSHA256=digest(body.encode()), sourceSHA256=source['sha256'], rightsSHA256=bundle['rights']['sha256'],
                      policySHA256=policy_sha, activeSamples=len(bundle['active']['samples']), sourceRows=source['rows'],
                      independentPowerAgreement=True, fullPowerDecimal=bundle['fullReference']['powerDecimal'])
    except Exception as error:
        report['failure'] = {'stage': stage, 'code': error.code if isinstance(error, (ActiveError, CSV.CSVError)) else 'UNCLASSIFIED_ACTIVE_REFERENCE_FAILURE'}
    finally:
        raw = None
    dependencies = ['solar-pipeline/inspect-lasp-csv.py', 'solar-pipeline/lasp-csv-source.json', 'solar-pipeline/lasp-am0-reviewed-source.json',
                    'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: digest((ROOT / name).read_bytes()) for name in FILES + dependencies}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > 262144: fail('REPORT_BOUND')
    destination = ROOT / 'solar-active-reference-evidence'; destination.mkdir(exist_ok=True)
    (destination / 'report.json').write_text(text, encoding='utf-8')
    return 0 if report['state'] == 'succeeded-proposal-only' else 1


if __name__ == '__main__':
    sys.exit(main())
