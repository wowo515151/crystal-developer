"""Pinned inert CSV candidate projection. No normalization or data admission."""
from collections import Counter
from decimal import Decimal
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('cd_starry_guard', ROOT / 'starry-pipeline/inspect.py')
GUARD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(GUARD)
SLOTS = ('seebeck', 'conductivity', 'thermal')
PARTS = ('papers', 'samples', 'curves')


def fail(code):
    GUARD.fail(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode('utf-8')).hexdigest()


def load_policy():
    policy = json.loads((ROOT / 'starry-pipeline/selection-policy.json').read_bytes(), object_pairs_hook=GUARD.unique)
    pins = json.loads((ROOT / 'starry-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=GUARD.unique)
    if (policy['schema'] != 1 or policy['sourceId'] != pins['sourceId'] or policy['releaseId'] != 462761993
            or policy['tag'] != 'data-20261129' or pins['tag'] != policy['tag'] or pins['releaseId'] != policy['releaseId']
            or policy['maximumSamples'] != 3 or policy['distinctPaperDOIs'] is not True
            or policy['electricalBranch'] != 'direct-conductivity-required-no-resistivity-inversion'):
        fail('SELECTION_POLICY')
    if policy['purpose'] != 'bounded-primary-paper-review-candidates-only' or policy['admission'] != 'unavailable-total-kappa-direction-form-carrier-boundary-method-and-uncertainty-need-primary-paper-review':
        fail('ADMISSION_UNAVAILABLE')
    expected = {
        'seebeck': {'property': 'Seebeck coefficient', 'sourceUnit': 'V*K^(-1)', 'canonicalUnit': 'V/K', 'ordinateRule': 'finite-signed'},
        'conductivity': {'property': 'Electrical conductivity', 'sourceUnit': 'ohm^(-1)*m^(-1)', 'canonicalUnit': 'S/m', 'ordinateRule': 'finite-nonnegative'},
        'thermal': {'property': 'Thermal conductivity', 'sourceUnit': 'W*m^(-1)*K^(-1)', 'canonicalUnit': 'W/(m*K)', 'ordinateRule': 'finite-positive-contribution-unresolved'},
    }
    if policy['slots'] != expected or policy['xProperty'] != 'Temperature' or policy['xUnit'] != 'K':
        fail('EXACT_LABEL_UNIT_POLICY')
    if policy['ranking'] != 'exact-decimal-common-temperature-first-then-span-only-then-lexical-SID-sample_id':
        fail('DETERMINISTIC_ORDER_POLICY')
    if policy['categories'] != ['DataType', 'Form', 'ElectricalMeasurement', 'ThermalMeasurement']:
        fail('CATEGORY_POLICY')
    if policy['bounds'] != {'papers': 9592, 'samples': 55998, 'curves': 159596, 'curvePoints': 20000,
                            'retainedAxisPoints': 4000000, 'categoryCharacters': 64, 'formulaCharacters': 128,
                            'temperatureSignificantDigits': 40, 'reportBytes': 32768}:
        fail('SELECTION_BOUND_POLICY')
    if {pin['role']: pin['sha256'] for pin in pins['files']} != policy['assetsSHA256'] or len(pins['files']) != 3:
        fail('ASSET_POLICY')
    elements = json.loads((ROOT / 'packages/contracts/schemas/v1/Element.schema.json').read_bytes())['enum']
    return policy, pins, frozenset(elements)


def doi(value):
    if type(value) is not str or len(value) > 240:
        return None
    value = value.strip()
    if value.startswith('https://doi.org/'):
        value = value[len('https://doi.org/'):]
    if not re.fullmatch(r'10\.[0-9]{4,9}/[A-Za-z0-9._;()/+:\-]{1,200}', value):
        return None
    return value.lower()


def formula(value, elements):
    """Bounded source display label, not a native composition/phase binding."""
    if type(value) is not str or not 1 <= len(value) <= 128 or not value.isascii():
        return None
    tokens = re.findall(r'[A-Z][a-z]?|[0-9]+(?:\.[0-9]+)?|[()]', value)
    if ''.join(tokens) != value:
        return None
    depth, previous, counts = 0, None, []
    for token in tokens:
        if token == '(':
            if depth >= 4:
                return None
            depth += 1; counts.append(0); previous = 'open'
        elif token == ')':
            if not depth or not counts[-1]:
                return None
            depth -= 1; counts.pop(); previous = 'close'
            if counts:
                counts[-1] += 1
        elif token[0].isdigit():
            if previous not in ('element', 'close') or Decimal(token) <= 0:
                return None
            previous = 'number'
        else:
            if token not in elements:
                return None
            if counts:
                counts[-1] += 1
            previous = 'element'
    return value if depth == 0 and previous not in (None, 'open') else None


def compact_decimal(value):
    value = Decimal(value)
    if not value.is_finite():
        fail('TEMPERATURE_NONFINITE')
    sign, digits, exponent = value.as_tuple()
    digits = list(digits)
    while len(digits) > 1 and digits[-1] == 0:
        digits.pop(); exponent += 1
    if len(digits) > 40:
        fail('TEMPERATURE_PRECISION_BOUND')
    if value == 0:
        return '0'
    coefficient = ''.join(str(item) for item in digits)
    return ('-' if sign else '') + coefficient + ('e' + str(exponent) if exponent else '')


def curve(row, slot, policy):
    GUARD.points(row)  # Reuse finite/shape/overflow/underflow guards before retaining axes.
    x = [Decimal(item) for item in GUARD.strict_json(row['x'])]
    y = GUARD.strict_json(row['y'])
    if any(value <= 0 for value in x):
        fail('TEMPERATURE_NOT_POSITIVE')
    if len(set(x)) != len(x):
        fail('DUPLICATE_TEMPERATURE_AXIS')
    if any(a >= b for a, b in zip(x, x[1:])):
        fail('TEMPERATURE_AXIS_NOT_INCREASING')
    for value in x:
        compact_decimal(value)
    if slot == 'conductivity' and any(value < 0 for value in y):
        fail('NEGATIVE_CONDUCTIVITY')
    if slot == 'thermal' and any(value <= 0 for value in y):
        fail('NONPOSITIVE_THERMAL_CONDUCTIVITY')
    specification = policy['slots'][slot]
    return {'axis': frozenset(x), 'projection': {
        'slot': slot, 'figure_id': GUARD.identity(row['figure_id']), 'property': specification['property'],
        'sourceUnit': specification['sourceUnit'], 'canonicalUnit': specification['canonicalUnit'],
        'points': len(x), 'minimumTemperatureK': compact_decimal(x[0]), 'maximumTemperatureK': compact_decimal(x[-1]),
        'curveSHA256': digest([row[name] for name in ('SID', 'sample_id', 'figure_id', 'prop_x', 'unit_x', 'prop_y', 'unit_y', 'x', 'y')]),
    }}


def select_candidates(paper_rows, sample_rows, curve_rows, policy, elements):
    papers, samples, groups = {}, {}, {}
    counts = Counter()
    for row in paper_rows:
        counts['paperRows'] += 1
        if counts['paperRows'] > policy['bounds']['papers']:
            fail('PAPER_ROW_BOUND')
        sid = GUARD.identity(row['SID'])
        if sid in papers:
            fail('DUPLICATE_PAPER_ID')
        papers[sid] = doi(row['DOI'])
        counts['paperDOIInvalid'] += papers[sid] is None
    for row in sample_rows:
        counts['sampleRows'] += 1
        if counts['sampleRows'] > policy['bounds']['samples']:
            fail('SAMPLE_ROW_BOUND')
        sid, sample_id = GUARD.identity(row['SID']), GUARD.identity(row['sample_id'])
        key = (sid, sample_id)
        if key in samples:
            fail('DUPLICATE_COMPOSITE_SAMPLE_ID')
        available = sid in papers
        counts['sampleMissingPaper'] += not available
        valid = available and papers[sid] is not None
        if row.get('DOI', '').strip() and doi(row['DOI']) != papers.get(sid):
            valid = False; counts['sampleDOIConflict'] += 1
        categories = {}
        try:
            info = GUARD.strict_json(row['sample_info'])
            if type(info) is not dict or len(info) > 128:
                fail('SAMPLE_INFO_SHAPE')
            for name in policy['categories']:
                entry = info.get(name)
                value = entry.get('category') if type(entry) is dict else None
                if type(value) is str and re.fullmatch(r'[A-Za-z0-9 _.,()+/\-]{1,64}', value) and value.strip():
                    categories[name] = value
                elif value not in (None, ''):
                    counts['sampleCategoryWithheld'] += 1
        except (GUARD.InspectionError, ValueError):
            valid = False; counts['sampleInfoUnresolved'] += 1
        source_formula = formula(row.get('composition'), elements)
        counts['sampleFormulaUnresolved'] += source_formula is None
        samples[key] = {'valid': valid, 'formula': source_formula, 'categories': categories}
    property_slots = {value['property']: name for name, value in policy['slots'].items()}
    retained_points = 0
    for row in curve_rows:
        counts['curveRows'] += 1
        if counts['curveRows'] > policy['bounds']['curves']:
            fail('CURVE_ROW_BOUND')
        sid, sample_id = GUARD.identity(row['SID']), GUARD.identity(row['sample_id'])
        GUARD.identity(row['figure_id'])
        key = (sid, sample_id)
        counts['curveMissingPaper'] += sid not in papers
        counts['curveMissingSample'] += key not in samples
        slot = property_slots.get(row['prop_y'])
        if slot is None:
            counts['otherPropertyCurves'] += 1
            continue
        group = groups.setdefault(key, {'slots': {}, 'invalid': False})
        entry = group['slots'].setdefault(slot, {'variants': 0, 'curve': None})
        entry['variants'] += 1  # Count every raw-name variant, including a malformed one.
        if entry['curve'] is not None:
            retained_points -= len(entry['curve']['axis']); entry['curve'] = None
        if (row['prop_x'] != policy['xProperty'] or row['unit_x'] != policy['xUnit']
                or row['unit_y'] != policy['slots'][slot]['sourceUnit']):
            counts['curveLabelOrUnitMismatch'] += 1; group['invalid'] = True
            continue
        if (key not in samples or not samples[key]['valid'] or sid not in papers or papers[sid] is None):
            counts['curveUnresolvedSourceBinding'] += 1; group['invalid'] = True
            continue
        if row.get('DOI', '').strip() and doi(row['DOI']) != papers[sid]:
            counts['curveDOIConflict'] += 1; group['invalid'] = True
            continue
        try:
            current = curve(row, slot, policy)
        except (GUARD.InspectionError, ValueError) as error:
            code = error.code if isinstance(error, GUARD.InspectionError) else 'CURVE_JSON_INVALID'
            counts[code] += 1; group['invalid'] = True
            continue
        if entry['variants'] == 1:
            entry['curve'] = current; retained_points += len(current['axis'])
        if retained_points > policy['bounds']['retainedAxisPoints']:
            fail('RETAINED_AXIS_POINT_BOUND')
    candidates = []
    for (sid, sample_id), group in sorted(groups.items()):
        if set(group['slots']) != set(SLOTS):
            counts['sampleMissingRequiredProperty'] += 1
            continue
        if any(entry['variants'] != 1 for entry in group['slots'].values()):
            counts['sampleAmbiguousCurveVariants'] += 1
            continue
        if group['invalid'] or any(entry['curve'] is None for entry in group['slots'].values()):
            counts['sampleInvalidRequiredCurve'] += 1
            continue
        axes = [group['slots'][slot]['curve']['axis'] for slot in SLOTS]
        minimum, maximum = max(min(axis) for axis in axes), min(max(axis) for axis in axes)
        if minimum > maximum:
            counts['sampleTemperatureSpansDisjoint'] += 1
            continue
        counts['sampleSpansOverlap'] += 1
        common = len(set.intersection(*[set(axis) for axis in axes]))
        counts['sampleExactCommonTemperature'] += common > 0
        counts['sampleSpanOnly'] += common == 0
        info = samples[(sid, sample_id)]
        candidates.append({'SID': sid, 'sample_id': sample_id, 'DOI': papers[sid], 'formula': info['formula'],
                           'sourceCategories': info['categories'], 'temperatureMatch': 'exact-decimal-grid' if common else 'span-only',
                           'commonTemperatureCount': common, 'minimumOverlapTemperatureK': compact_decimal(minimum),
                           'maximumOverlapTemperatureK': compact_decimal(maximum),
                           'curves': [group['slots'][slot]['curve']['projection'] for slot in SLOTS]})
    selected, used_dois = [], set()
    for candidate in sorted(candidates, key=lambda item: (item['commonTemperatureCount'] == 0, item['SID'], item['sample_id'])):
        if candidate['DOI'] in used_dois:
            counts['candidateSameDOINotSelected'] += 1
            continue
        if len(selected) < policy['maximumSamples']:
            selected.append(candidate); used_dois.add(candidate['DOI'])
    return {'counts': dict(sorted(counts.items())), 'candidates': selected,
            'selectionState': 'primary-paper-review-only', 'admission': False,
            'requiredPrimaryReview': ['same physical specimen/process', 'direction/tensor convention', 'form', 'carrier/doping',
                                      'total-versus-electronic/lattice kappa', 'electrical boundary', 'measurement method', 'uncertainty/digitization'],
            'scope': 'Direct conductivity only. Exact Decimal common axes and span overlap are separate. No source arrays, interpolation, numeric PF/ZT, total-kappa promotion or scientific admission.'}


def main():
    report = {'schema': 1, 'task': 'Starrydata-bounded-reference-selection', 'state': 'running',
              **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'),
                  ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]}}
    stage, controller, temporary = 'hosted-policy', None, None
    try:
        if len(sys.argv) != 1:
            fail('ARGUMENTS_UNSUPPORTED')
        spec = importlib.util.spec_from_file_location('cd_starry_selection_controller', ROOT / 'data-pipeline/pipeline.py')
        controller = importlib.util.module_from_spec(spec); spec.loader.exec_module(controller)
        controller.assert_hosted(json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes()))
        policy, pins, elements = load_policy()
        report['policySHA256'] = digest(policy)
        report['source'] = {'id': pins['sourceId'], 'releaseId': pins['releaseId'], 'tag': pins['tag'],
                            'databaseSnapshot': pins['databaseSnapshot']}
        stage = 'publisher-metadata'; report['publisher'] = GUARD.verify_metadata(pins)
        with tempfile.TemporaryDirectory(prefix='cd-starry-selection-') as temporary:
            paths, acquired = {}, []
            for pin in pins['files']:
                stage = 'acquisition-' + pin['role']; archive, receipt = GUARD.acquire(pin, Path(temporary))
                receipt.update(assetId=pin['assetId'], filename=pin['filename'])
                stage = 'bounded-gzip-' + pin['role']; paths[pin['role']], receipt['decompressedBytes'] = GUARD.unpack(archive, 256 * 2**20)
                acquired.append(receipt)
            report['acquisition'] = acquired; report['retrievedAt'] = controller.utc()
            stage = 'bounded-candidate-projection'
            report['selection'] = select_candidates(
                GUARD.rows(paths['papers'], 9592, ['SID', 'DOI']),
                GUARD.rows(paths['samples'], 55998, ['SID', 'sample_id', 'sample_info']),
                GUARD.rows(paths['curves'], 159596, ['SID', 'sample_id', 'figure_id', 'prop_x', 'prop_y', 'unit_x', 'unit_y', 'x', 'y']), policy, elements)
        report['temporarySourceRemoved'] = not Path(temporary).exists()
        if not report['temporarySourceRemoved']:
            fail('CLEANUP_FAILED')
        report['state'] = 'succeeded'
    except Exception as error:
        report['state'] = 'failed'
        code = error.code if isinstance(error, GUARD.InspectionError) else controller.safe_failure(error, stage)['code'] if controller else 'CONTROLLER_SETUP_FAILED'
        report['failure'] = {'stage': stage, 'code': code}
    if temporary is not None:
        report['temporarySourceRemoved'] = not Path(temporary).exists()
        if not report['temporarySourceRemoved']:
            report['state'] = 'failed'; report['failure'] = {'stage': 'cleanup', 'code': 'CLEANUP_FAILED'}
    files = ['starry-pipeline/select-reference.py', 'starry-pipeline/selection-policy.json', 'tests/starry/test_selection.py',
             'docs/starry-selection.md', '.github/workflows/starry-selection.yml', 'starry-pipeline/inspect.py',
             'starry-pipeline/reviewed-pins.json', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {file: hashlib.sha256((ROOT / file).read_bytes()).hexdigest() for file in files}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > 32768:
        fail('REPORT_BOUND')
    destination = ROOT / 'starry-selection-evidence/report.json'; destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return 0 if report['state'] == 'succeeded' else 1


if __name__ == '__main__':
    sys.exit(main())
