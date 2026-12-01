"""First-party bounded CSV proposal; importing never acquires data."""
import csv
import datetime
from decimal import Decimal, Inexact, InvalidOperation, Overflow, localcontext
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import ssl
import sys
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://lasp.colorado.edu/lisird/latis/dap/tsis1_hsrs_binned_fs.csv'
FILES = ['solar-pipeline/lasp-csv-source.json', 'solar-pipeline/inspect-lasp-csv.py',
         'tests/solar/test_lasp_csv.py', 'docs/solar-spectrum-lasp-csv.md', '.github/workflows/solar-spectrum-lasp-csv.yml']
POLICY_SHA256 = 'ebb135488dde6b09338682c7c682c289cffc00845c047edbc8a054ebf3b6a6d9'
BOUNDS = {'fileBytes': 16777216, 'rows': 210000, 'headerBytes': 4096, 'lineBytes': 512,
          'tokenBytes': 64, 'significantDigits': 48, 'minimumDecimalExponent': -128,
          'maximumDecimalExponent': 100, 'absoluteNumericInput': '1000000000000',
          'decimalPrecision': 256, 'reportBytes': 262144}
UNITS = {'wavelength': 'nm', 'irradiance': 'W/m^2/nm', 'uncertainty': 'W/m^2/nm'}
DECIMAL_TOKEN = re.compile(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?')


class CSVError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Bounded LASP CSV inspection rejected')


def fail(code):
    raise CSVError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail('DUPLICATE_POLICY_KEY')
        result[key] = value
    return result


def load_policy():
    raw = (ROOT / FILES[0]).read_bytes()
    if len(raw) > 16384:
        fail('POLICY_BOUND')
    policy = json.loads(raw, object_pairs_hook=unique)
    if sha(canonical(policy).encode()) != POLICY_SHA256 or policy['url'] != URL or policy['bounds'] != BOUNDS:
        fail('SOURCE_POLICY_MISMATCH')
    return policy


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                      urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def fetch(url, policy, observed):
    if url != URL:
        fail('URL_UNREVIEWED')
    request = urllib.request.Request(url, headers={'User-Agent': 'CrystalDeveloper-LASP-CSV-review/1', 'Accept-Encoding': 'identity'})
    try:
        response = opener().open(request, timeout=30)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        observed['status'] = response.status if type(response.status) is int and 100 <= response.status <= 599 else None
        headers = response.headers.get_all('Content-Type', [])
        observed['contentTypeHeaderCount'] = len(headers)
        if headers:
            raw = headers[0]
            observed['contentTypeCharacters'] = len(raw)
            observed['contentTypeSHA256'] = sha(raw.encode('utf-8', errors='surrogatepass'))
            token = raw.split(';', 1)[0].strip().lower()
            if (len(token) <= 128 and re.fullmatch(r'[a-z0-9][a-z0-9.+_-]*/[a-z0-9][a-z0-9.+_-]*', token)
                    and not any(ord(char) < 32 or ord(char) == 127 for char in raw)):
                observed['mimeToken'] = token
        if response.status in (301, 302, 303, 307, 308):
            fail('REDIRECT_REVIEW_REQUIRED')
        if response.status != 200 or response.geturl() != URL:
            fail('HTTP_IDENTITY_OR_STATUS')
        if response.headers.get('Content-Encoding', 'identity').lower() != 'identity':
            fail('HTTP_ENCODING')
        if len(headers) != 1 or observed.get('mimeToken') not in policy['wireProfile']['contentTypes']:
            fail('HTTP_CONTENT_TYPE')
        lengths = response.headers.get_all('Content-Length', [])
        if len(lengths) > 1:
            fail('HTTP_DECLARED_SIZE')
        declared = lengths[0] if lengths else None
        if declared is not None and (not re.fullmatch('[0-9]{1,10}', declared) or not 1 <= int(declared) <= BOUNDS['fileBytes']):
            fail('HTTP_DECLARED_SIZE')
        parts, size = [], 0
        while True:
            part = response.read(min(65536, BOUNDS['fileBytes'] + 1 - size))
            if not part:
                break
            size += len(part)
            if size > BOUNDS['fileBytes']:
                fail('HTTP_BYTE_BOUND')
            parts.append(part)
        if not size or declared is not None and size != int(declared):
            fail('HTTP_DECLARED_SIZE')
        return b''.join(parts)


def cells(line):
    try:
        text = line.decode('ascii')
        # csv.reader is a data grammar only; multiline fields are unsupported.
        return next(csv.reader([text], strict=True))
    except (UnicodeError, csv.Error, StopIteration):
        fail('CSV_LINE_PROFILE')


def header_cell(value):
    raw = value.encode('ascii')
    result = {'characters': len(value), 'sha256': sha(raw), 'classification': 'unknown'}
    # A closed semantic projection is safe even when the wire spelling is not admitted.
    match = re.fullmatch(r'(wavelength|irradiance|uncertainty)(?: \((nm|W/m\^2/nm)\)|\[(nm|W/m\^2/nm)\])?', value)
    if match:
        identifier, parenthesized, bracketed = match.groups()
        result.update(identifier=identifier, classification='recognized-identifier')
        unit = parenthesized or bracketed
        if unit is not None:
            result.update(unit=unit, classification='recognized-identifier-and-unit',
                          wireForm='space-parentheses' if parenthesized else 'brackets')
            if unit != UNITS[identifier]:
                result['classification'] = 'recognized-tokens-incompatible-unit'
        else:
            result['wireForm'] = 'identifier-only'
    return result


def number(token):
    if type(token) is not str or not 1 <= len(token) <= BOUNDS['tokenBytes'] or not DECIMAL_TOKEN.fullmatch(token):
        fail('CSV_NUMERIC_TOKEN')
    exponent = token.lower().partition('e')[2]
    if exponent and not BOUNDS['minimumDecimalExponent'] <= int(exponent) <= BOUNDS['maximumDecimalExponent']:
        fail('CSV_NUMERIC_BOUND')
    try:
        value = Decimal(token)
    except InvalidOperation:
        fail('CSV_NUMERIC_BOUND')
    info = value.as_tuple()
    if (not value.is_finite() or len(info.digits) > BOUNDS['significantDigits']
            or not BOUNDS['minimumDecimalExponent'] <= info.exponent <= BOUNDS['maximumDecimalExponent']
            or value.copy_abs() > Decimal(BOUNDS['absoluteNumericInput'])):
        fail('CSV_NUMERIC_BOUND')
    return value


def decimal_text(value):
    return None if value is None else format(value, 'f')


def inspect_csv(raw, policy, result):
    if type(raw) is not bytes or not 1 <= len(raw) <= BOUNDS['fileBytes']:
        fail('FILE_BOUND')
    stream = io.BytesIO(raw)
    header = stream.readline(BOUNDS['headerBytes'] + 1)
    result['header'] = {'bytes': len(header), 'sha256': sha(header), 'columnCount': None}
    if len(header) > BOUNDS['headerBytes']:
        fail('CSV_HEADER_BOUND')
    try:
        columns = cells(header)
    except CSVError:
        fail('CSV_HEADER_PROFILE_REVIEW_REQUIRED')
    result['header']['columnCount'] = len(columns)
    if len(columns) <= 16:
        result['header']['columns'] = [header_cell(value) for value in columns]
    if columns != policy['wireProfile']['columns']:
        fail('CSV_HEADER_PROFILE_REVIEW_REQUIRED')
    result['header']['recognizedProfile'] = policy['wireProfile']['id']
    result['units'] = dict(UNITS)
    result['wavelengthMedium'] = 'vacuum'
    result['sourceSpectrumCompleteness'] = 'unverified-no-observed-row-count-pin'
    count = duplicates = nonincreasing = nonunit = 0
    previous = min_wave = max_wave = min_gap = max_gap = None
    min_values, max_values = [None, None], [None, None]
    seen = set()
    total = Decimal(0)
    with localcontext() as context:
        context.prec = BOUNDS['decimalPrecision']
        context.Emax, context.Emin = 512, -512
        context.traps[Inexact] = True
        context.traps[InvalidOperation] = True
        context.traps[Overflow] = True
        while True:
            line = stream.readline(BOUNDS['lineBytes'] + 1)
            if not line:
                break
            if count >= BOUNDS['rows']:
                fail('CSV_ROW_BOUND')
            result['nextRowOrdinal'] = count + 1
            if len(line) > BOUNDS['lineBytes']:
                fail('CSV_LINE_BOUND')
            values = cells(line)
            if len(values) != 3:
                fail('CSV_COLUMN_COUNT')
            wave, irradiance, uncertainty = [number(value) for value in values]
            if wave <= 0:
                fail('WAVELENGTH_POSITIVE_REQUIRED')
            if irradiance < 0 or uncertainty < 0:
                fail('IRRADIANCE_OR_UNCERTAINTY_NEGATIVE')
            count += 1
            duplicates += wave in seen
            seen.add(wave)
            min_wave = wave if min_wave is None else min(min_wave, wave)
            max_wave = wave if max_wave is None else max(max_wave, wave)
            if previous is not None:
                gap = wave - previous
                nonincreasing += gap <= 0
                nonunit += gap != 1
                min_gap = gap if min_gap is None else min(min_gap, gap)
                max_gap = gap if max_gap is None else max(max_gap, gap)
            previous = wave
            for index, value in enumerate((irradiance, uncertainty)):
                min_values[index] = value if min_values[index] is None else min(min_values[index], value)
                max_values[index] = value if max_values[index] is None else max(max_values[index], value)
            total += irradiance
            result['validRows'] = count
    result.pop('nextRowOrdinal', None)
    result['observations'] = {'rows': count, 'wavelengthRangeNm': [decimal_text(min_wave), decimal_text(max_wave)],
        'adjacentGapRangeNm': [decimal_text(min_gap), decimal_text(max_gap)], 'duplicateWavelengths': duplicates,
        'nonincreasingAdjacentPairs': nonincreasing, 'nonOneNmAdjacentPairs': nonunit,
        'irradianceRangeWPerM2PerNm': list(map(decimal_text, (min_values[0], max_values[0]))),
        'uncertaintyRangeWPerM2PerNm': list(map(decimal_text, (min_values[1], max_values[1])))}
    if not count:
        fail('CSV_EMPTY_DATA')
    if duplicates or nonincreasing or nonunit:
        fail('WAVELENGTH_GRID_REVIEW_REQUIRED')
    low, high = map(Decimal, policy['semantics']['wavelength']['publisherCoverageNm'])
    if min_wave < low or max_wave > high:
        fail('WAVELENGTH_RANGE_REVIEW_REQUIRED')
    result['rectangleDiagnostic'] = {'value': decimal_text(total), 'unit': 'W/m^2', 'assumedBinWidthNm': '1',
        'method': policy['diagnostic']['method'], 'fullReferenceIntegralCertified': False,
        'uncertaintyOfTotal': None, 'uncertaintyAggregation': policy['diagnostic']['uncertaintyAggregation']}
    result['numericRowsInspected'] = True
    result['rawValuesRetained'] = False


def main():
    report = {'schema': 1, 'task': 'LASP-AM0-CSV-inspection-proposal', 'state': 'proposed', 'complete': False,
        'adopted': False, 'scientificAdmission': False, 'rawPayloadPersistence': 'none-memory-only',
        'temporaryFilesCreated': 0, 'temporarySourceRemoved': True, 'httpResponse': {}}
    raw, controller, stage = None, None, 'hosted-policy'
    try:
        if len(sys.argv) != 1:
            fail('ARGUMENTS_UNSUPPORTED')
        spec = importlib.util.spec_from_file_location('cd_lasp_csv_existing_host_guard', ROOT / 'data-pipeline/pipeline.py')
        controller = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(controller)
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=unique)
        controller.assert_hosted(pins)
        report['python'] = pins['python']
        for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'), ('sourceRef', 'GITHUB_REF'),
                         ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]:
            value = os.environ.get(env, '')
            if not re.fullmatch('[A-Za-z0-9_./-]{1,160}', value):
                fail('RUN_IDENTITY')
            report[key] = value
        stage = 'source-policy'
        policy = load_policy()
        report['policySHA256'] = sha((ROOT / FILES[0]).read_bytes())
        report['rights'] = {key: policy[key] for key in ('landingURL', 'publisherLicense', 'licenseURL', 'attribution', 'rightsReview')}
        report['scope'] = policy['semantics']['scope']
        report['datasetVersion'] = policy['datasetVersion']
        stage = 'official-AM0-CSV'
        raw = fetch(URL, policy, report['httpResponse'])
        report['source'] = {'url': URL, 'bytes': len(raw), 'sha256': sha(raw),
                            'pinState': 'first-observed-proposal-not-adopted'}
        report['retrievedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        stage = 'closed-header-and-numeric-profile'
        report['inspection'] = {}
        inspect_csv(raw, policy, report['inspection'])
        report['complete'] = True
    except Exception as error:
        report['failure'] = {'stage': stage, 'code': error.code if isinstance(error, CSVError) else 'UNCLASSIFIED_CSV_INSPECTION_FAILURE'}
    finally:
        raw = None
    report['sourceHashes'] = {name: sha((ROOT / name).read_bytes()) for name in FILES +
        ['data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > BOUNDS['reportBytes']:
        fail('REPORT_BOUND')
    destination = ROOT / 'solar-spectrum-lasp-csv-evidence/report.json'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return 0 if report['complete'] else 1


if __name__ == '__main__':
    sys.exit(main())
