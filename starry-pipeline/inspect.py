"""Hosted-only pinned inert CSV inspection. No normalization, fitting or activation."""
from collections import Counter, defaultdict
import csv
from decimal import Decimal
import gzip
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
METADATA = 'https://api.github.com/repos/starrydata/starrydata_datasets/releases/tags/data-20261129'
PROPERTIES = ('Seebeck coefficient', 'Electrical conductivity', 'Electrical resistivity', 'Thermal conductivity', 'Power factor', 'ZT')
DESCRIPTORS = ('MaterialFamily', 'DataType', 'Form', 'FabricationProcess', 'ElectricalMeasurement', 'ThermalMeasurement', 'Purity', 'RelativeDensity', 'GrainSize')

class InspectionError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Bounded numeric inspection rejected')

def fail(code):
    raise InspectionError(code)

def unique(items):
    result = {}
    for key, value in items:
        if key in result:
            fail('DUPLICATE_JSON_KEY')
        result[key] = value
    return result

def strict_json(text):
    if len(text.encode('utf-8')) > 1048576:
        fail('JSON_FIELD_BOUND')
    def constant(_):
        fail('NONFINITE_JSON')
    return json.loads(text, object_pairs_hook=unique, parse_float=Decimal, parse_constant=constant)

def label(value):
    return value if isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_ /().,^*%+\-]{1,96}', value) else 'sha256:' + hashlib.sha256(str(value).encode()).hexdigest()

def identity(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,128}', value):
        fail('SOURCE_IDENTIFIER_BOUND')
    return value

class Redirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, path):
        super().__init__()
        self.path = path
        self.count = 0
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self.count += 1
        parsed = urllib.parse.urlsplit(newurl)
        if (self.count != 1 or not self.path or parsed.scheme != 'https' or parsed.hostname != 'release-assets.githubusercontent.com'
                or parsed.path != self.path or parsed.port not in (None, 443) or parsed.username or parsed.password or parsed.fragment):
            fail('UNREVIEWED_REDIRECT')
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def open_public(url, path=None):
    if path is None and url != METADATA:
        fail('INITIAL_URL_UNREVIEWED')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), Redirect(path))
    return opener.open(urllib.request.Request(url, headers={'Accept': 'application/json' if path is None else 'application/octet-stream',
        'User-Agent': 'CrystalDeveloper-Starrydata-inspection/1'}), timeout=60)

def verify_metadata(pins):
    with open_public(METADATA) as response:
        if response.status != 200 or response.headers.get_content_type() != 'application/json':
            fail('METADATA_RESPONSE')
        raw = response.read(1048577)
    metadata = strict_json(raw.decode('utf-8'))
    if (metadata['id'] != 462761993 or metadata['tag_name'] != 'data-20261129'
            or metadata['published_at'] != '2026-11-29T23:55:50Z' or metadata['draft'] or metadata['prerelease']):
        fail('RELEASE_IDENTITY')
    for pin in pins['files']:
        assets = [item for item in metadata['assets'] if item['id'] == pin['assetId']]
        if len(assets) != 1:
            fail('ASSET_IDENTITY')
        item = assets[0]
        if (item['name'] != pin['filename'] or item['size'] != pin['bytes'] or item['digest'] != 'sha256:' + pin['sha256']
                or item['browser_download_url'] != pin['url']):
            fail('ASSET_METADATA_MISMATCH')
    return {'releaseId': metadata['id'], 'tag': metadata['tag_name'], 'metadataSHA256': hashlib.sha256(raw).hexdigest()}

def acquire(pin, folder):
    if (pin['url'] != 'https://github.com/starrydata/starrydata_datasets/releases/download/data-20261129/' + pin['filename']
            or not re.fullmatch(r'ThermoelectricMaterials_(?:papers|samples|curves)\.csv\.gz', pin['filename'])
            or not 0 < pin['bytes'] <= 32 * 2**20 or not re.fullmatch(r'[a-f0-9]{64}', pin['sha256'])):
        fail('ASSET_PIN_INVALID')
    target = folder / pin['filename']
    size = 0
    digest = hashlib.sha256()
    with open_public(pin['url'], pin['redirectPath']) as response, target.open('xb') as output:
        if response.status != 200:
            fail('ASSET_RESPONSE')
        while True:
            chunk = response.read(1048576)
            if not chunk:
                break
            size += len(chunk)
            if size > pin['bytes']:
                fail('ASSET_BYTE_BOUND')
            digest.update(chunk)
            output.write(chunk)
    if size != pin['bytes'] or digest.hexdigest() != pin['sha256']:
        fail('ASSET_HASH_MISMATCH')
    return target, {'role': pin['role'], 'bytes': size, 'sha256': digest.hexdigest()}

def unpack(path, maximum):
    target = path.with_suffix('')
    size = 0
    with gzip.open(path, 'rb') as source, target.open('xb') as output:
        while True:
            chunk = source.read(1048576)
            if not chunk:
                break
            size += len(chunk)
            if size > maximum:
                fail('DECOMPRESSED_BYTE_BOUND')
            output.write(chunk)
    return target, size

def rows(path, expected, required):
    csv.field_size_limit(1048576)
    with path.open('r', encoding='utf-8-sig', errors='strict', newline='') as handle:
        reader = csv.DictReader(handle, strict=True)
        fields = reader.fieldnames
        if (not fields or len(fields) > 64 or len(set(fields)) != len(fields)
                or not set(required) <= set(fields) or any(not re.fullmatch(r'[A-Za-z_][A-Za-z0-9_]{0,63}', key) for key in fields)):
            fail('CSV_HEADER')
        count = 0
        for row in reader:
            count += 1
            if count > expected or None in row or any(value is None for value in row.values()):
                fail('CSV_ROW_BOUND_OR_SHAPE')
            yield row
        if count != expected:
            fail('CSV_ROW_COUNT')

def points(row):
    x, y = strict_json(row['x']), strict_json(row['y'])
    if type(x) is not list or type(y) is not list or len(x) != len(y) or not 1 <= len(x) <= 20000:
        fail('CURVE_ARRAY_SHAPE')
    def finite(value):
        if type(value) not in (int, Decimal) or isinstance(value, Decimal) and not value.is_finite():
            fail('CURVE_NONFINITE_OR_NONNUMERIC')
        if abs(value) > Decimal('1e150'):
            fail('CURVE_NUMERIC_BOUND')
        number = float(value)
        if not math.isfinite(number) or value != 0 and number == 0:
            fail('CURVE_UNREPRESENTABLE')
        return number
    return [finite(value) for value in x], [finite(value) for value in y]

def inspect(pins, paths):
    papers = set()
    samples = set()
    descriptors, sample_shapes = Counter(), Counter()
    for row in rows(paths['papers'], 9592, ['SID', 'DOI']):
        key = identity(row['SID'])
        if key in papers:
            fail('DUPLICATE_PAPER_ID')
        papers.add(key)
    missing_papers = 0
    for row in rows(paths['samples'], 55998, ['SID', 'sample_id', 'sample_info']):
        key = (identity(row['SID']), identity(row['sample_id']))
        if key in samples:
            fail('DUPLICATE_COMPOSITE_SAMPLE_ID')
        samples.add(key)
        missing_papers += key[0] not in papers
        try:
            info = strict_json(row['sample_info'])
            if type(info) is not dict or len(info) > 128:
                fail('SAMPLE_INFO_SHAPE')
            sample_shapes['object'] += 1
            for descriptor in DESCRIPTORS:
                if descriptor in info:
                    descriptors[descriptor] += 1
        except (InspectionError, ValueError):
            sample_shapes['unresolved'] += 1
    labels, arrays, missing, variants = Counter(), Counter(), Counter(), defaultdict(lambda: defaultdict(list))
    nonpositive = Counter()
    for row in rows(paths['curves'], 159596, ['SID', 'sample_id', 'figure_id', 'prop_x', 'prop_y', 'unit_x', 'unit_y', 'x', 'y']):
        key = (identity(row['SID']), identity(row['sample_id']))
        identity(row['figure_id'])
        missing['paper'] += key[0] not in papers
        missing['sample'] += key not in samples
        labels[(label(row['prop_x']), label(row['unit_x']), label(row['prop_y']), label(row['unit_y']))] += 1
        if len(labels) > 4096:
            fail('LABEL_VARIANT_BOUND')
        try:
            x, y = points(row)
        except (InspectionError, ValueError) as error:
            arrays[getattr(error, 'code', 'CURVE_JSON_INVALID')] += 1
            continue
        arrays['finiteCurves'] += 1
        arrays['points'] += len(x)
        nonpositive[label(row['prop_y'])] += sum(value <= 0 for value in y)
        if row['prop_x'] == 'Temperature' and row['unit_x'] == 'K' and row['prop_y'] in PROPERTIES and min(x) > 0:
            group = variants[key][row['prop_y']]
            if len(group) >= 1024:
                fail('SAMPLE_CURVE_VARIANT_BOUND')
            group.append((min(x), max(x)))
    availability, triples = Counter(), Counter()
    for properties in variants.values():
        for name in PROPERTIES:
            if name in properties:
                availability[name] += 1
        sets = [properties.get('Seebeck coefficient', []), properties.get('Electrical conductivity', []) + properties.get('Electrical resistivity', []), properties.get('Thermal conductivity', [])]
        if all(sets):
            triples['samplesWithThreeRawPropertyNames'] += 1
            if all(len(group) == 1 for group in sets):
                triples['uniqueCurveVariants'] += 1
                triples['overlappingTemperatureSpans'] += max(group[0][0] for group in sets) <= min(group[0][1] for group in sets)
            else:
                triples['ambiguousCurveVariants'] += 1
    return {'papers': len(papers), 'samples': len(samples), 'curves': 159596, 'samplesMissingPaper': missing_papers,
        'curveMissingReferences': dict(missing), 'sampleInfoShapes': dict(sample_shapes), 'descriptorPresenceOnly': dict(descriptors),
        'curveArrayInspection': dict(arrays), 'nonpositiveRawYCounts': dict(sorted(nonpositive.items())),
        'labelUnits': [{'xProperty': key[0], 'xUnit': key[1], 'yProperty': key[2], 'yUnit': key[3], 'curves': count} for key, count in sorted(labels.items())],
        'rawKelvinCurveSampleAvailability': dict(availability), 'potentialSameSampleTriples': dict(triples),
        'scope': 'Raw source names and temperature-span availability only. Thermal conductivity is not certified total; same key is not proof of compatible direction/carrier/form/method. No normalization, interpolation, PF/ZT computation, training or sample admission.'}

def main():
    report = {'schema': 1, 'task': 'R2-thermoelectric-source-inspection', 'state': 'running',
        **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'), ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]},
        'limitations': ['Aggregate metadata only; source curves and sample prose never returned.', 'Source extraction and unit/context/total-kappa admission remain pending.', 'No model training, active pack, candidate prediction or CD-063 acceptance.']}
    stage = 'hosted-policy'
    controller = None
    try:
        if len(sys.argv) != 1:
            fail('ARGUMENTS_UNSUPPORTED')
        spec = importlib.util.spec_from_file_location('cd_hosted_controller', ROOT / 'data-pipeline/pipeline.py')
        controller = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(controller)
        controller.assert_hosted(json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes()))
        pins = json.loads((ROOT / 'starry-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=unique)
        stage = 'publisher-metadata'
        report['publisher'] = verify_metadata(pins)
        with tempfile.TemporaryDirectory(prefix='cd-starry-inspect-') as temporary:
            paths, acquired = {}, []
            for pin in pins['files']:
                stage = 'acquisition-' + pin['role']
                archive, receipt = acquire(pin, Path(temporary))
                stage = 'bounded-gzip-' + pin['role']
                paths[pin['role']], receipt['decompressedBytes'] = unpack(archive, 256 * 2**20)
                acquired.append(receipt)
            report['acquisition'] = acquired
            report['retrievedAt'] = controller.utc()
            stage = 'aggregate-numeric-csv-inspection'
            report['inspection'] = inspect(pins, paths)
        report['temporarySourceRemoved'] = not Path(temporary).exists()
        if not report['temporarySourceRemoved']:
            fail('CLEANUP_FAILED')
        report['state'] = 'succeeded'
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = {'stage': stage, 'code': error.code if isinstance(error, InspectionError) else controller.safe_failure(error, stage)['code'] if controller else 'CONTROLLER_SETUP_FAILED'}
    files = ['starry-pipeline/inspect.py', 'starry-pipeline/reviewed-pins.json', '.github/workflows/starry-inspection.yml', 'docs/starry-inspection.md', 'tests/starry/test_inspection.py', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {file: hashlib.sha256((ROOT / file).read_bytes()).hexdigest() for file in files}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > 1048576:
        fail('REPORT_BOUND')
    output = ROOT / 'starry-inspection-evidence/report.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(text, encoding='utf-8')
    return 0 if report['state'] == 'succeeded' else 1

if __name__ == '__main__':
    sys.exit(main())
