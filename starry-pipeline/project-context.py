"""Exact pinned CSV bindings -> short unverified context hints. Never science admission."""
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
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('cd_starry_context_selection', ROOT / 'starry-pipeline/select-reference.py')
SELECTION = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SELECTION)
GUARD = SELECTION.GUARD
DESCRIPTORS = ['DataType', 'Form', 'FabricationProcess', 'ElectricalMeasurement', 'ThermalMeasurement',
               'Direction', 'ElectricalDirection', 'ThermalDirection', 'ThermalConductivityContribution',
               'ElectricalBoundary', 'CarrierType', 'Doping']
FIELDS = ['category', 'comment', 'extracted']
OWN_FILES = ['starry-pipeline/project-context.py', 'starry-pipeline/context-selection.json',
             'tests/starry/test_context.py', 'docs/starry-context.md', '.github/workflows/starry-context.yml']


def fail(code):
    GUARD.fail(code)


def value_digest(value):
    """Hash canonical ASCII JSON, including the original string, without displaying it."""
    return hashlib.sha256(json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(',', ':'),
                                    allow_nan=False, default=lambda item: {'decimal': str(item)} if type(item) is Decimal else fail('HINT_VALUE_SHAPE')).encode('ascii')).hexdigest()


def load_policy():
    policy = GUARD.strict_json((ROOT / 'starry-pipeline/context-selection.json').read_text(encoding='utf-8'))
    selection, pins, _ = SELECTION.load_policy()
    if (set(policy) != {'schema', 'id', 'sourceId', 'releaseId', 'tag', 'purpose', 'selectionReceipt', 'bounds',
                        'sampleInfoDescriptors', 'sampleInfoFields', 'assetsSHA256', 'candidates', 'admission'}
            or policy['schema'] != 1 or policy['id'] != 'starry-exact-context-review-v1'
            or policy['purpose'] != 'short-unverified-primary-context-hints-only' or policy['admission'] is not False
            or any(policy[key] != pins[key] for key in ['sourceId', 'releaseId', 'tag'])
            or policy['assetsSHA256'] != selection['assetsSHA256']
            or policy['bounds'] != {'textCharacters': 160, 'titleCharacters': 240, 'descriptorWords': 24, 'reportBytes': 32768}
            or policy['sampleInfoDescriptors'] != DESCRIPTORS or policy['sampleInfoFields'] != FIELDS):
        fail('CONTEXT_POLICY')
    receipt = policy['selectionReceipt']
    if (set(receipt) != {'workflowRunId', 'sourceCommit', 'reportSHA256'} or receipt['workflowRunId'] != '46643250494'
            or receipt['sourceCommit'] != 'b657a5d76931ac341424faf1ccd106dbd174b29f'
            or receipt['reportSHA256'] != '21a3840a24687546c6bbca1c617e22c11b3ec75f40f51166f67cf86f56eeecbe'):
        fail('SELECTION_RECEIPT')
    expected = {('11523', '8270', '10.1039/c5tc01731a'), ('119', '1405', '10.1002/aenm.201401391'),
                ('1249', '1530', '10.1016/j.intermet.2011.03.006')}
    candidates = policy['candidates']
    if type(candidates) is not list or len(candidates) != 3:
        fail('CANDIDATE_PIN_COUNT')
    if {(row['SID'], row['sample_id'], row['DOI']) for row in candidates} != expected:
        fail('CANDIDATE_IDENTITY')
    figures = set()
    for row in candidates:
        if set(row) != {'SID', 'sample_id', 'DOI', 'formula', 'curves'} or len(row['curves']) != 3:
            fail('CANDIDATE_PIN_SHAPE')
        if {item['slot'] for item in row['curves']} != set(SELECTION.SLOTS):
            fail('CURVE_SLOT_PINS')
        for item in row['curves']:
            if (set(item) != {'slot', 'figure_id', 'property', 'sourceUnit', 'curveSHA256'}
                    or item['property'] != selection['slots'][item['slot']]['property']
                    or item['sourceUnit'] != selection['slots'][item['slot']]['sourceUnit']
                    or not re.fullmatch('[a-f0-9]{64}', item['curveSHA256']) or item['figure_id'] in figures):
                fail('CURVE_PIN_SHAPE')
            GUARD.identity(item['figure_id']); figures.add(item['figure_id'])
    return policy, selection, pins


def hint(value, maximum=160, words=24):
    """Conservative complete single-fact display; no truncation, interpretation or instruction authority."""
    if value is None or value == '':
        return {'status': 'absent'}
    if type(value) is not str:
        # Do not serialize arbitrary nested source objects/arrays into the report.
        return {'status': 'withheld', 'reason': 'not-text', 'valueSHA256': value_digest(value)}
    metadata = {'characters': len(value), 'valueSHA256': value_digest(value)}
    reason = None
    if not value.strip():
        reason = 'blank-label'
    elif len(value) > maximum:
        reason = 'length'
    elif any(unicodedata.category(char).startswith('C') for char in value) or any(char in value for char in '\u2028\u2029'):
        reason = 'control-or-multiline'
    elif len(value.split()) > words or len(re.findall(r'[.!?](?:\s|$)', value)) > 1:
        reason = 'paragraph-or-multiple-facts'
    elif re.search(r'(?<![A-Za-z0-9_])[A-Za-z][A-Za-z0-9+.-]{0,31}:(?=\S)|www\.|\b\S+@\S+|\b(?:doi|mailto):|\b(?:email|e-mail|phone|fax)\b', value, re.IGNORECASE):
        reason = 'contact-or-url'
    elif re.search(r'\[[^\]]*,[^\]]*\]', value):
        reason = 'array-shaped'
    elif re.search(r'[{};`]|=>|</?\w|\b(?:eval|exec|fetch|require|import|function|javascript|__proto__|constructor|print|lambda|subprocess|powershell)\b|\b(?:os|sys)\.|\b[A-Za-z_][A-Za-z0-9_.]*\s*\(\s*[\"\']', value, re.IGNORECASE):
        reason = 'code-shaped'
    elif re.search(r'^\s*(?:while|for|if|elif|else|try|except|finally|with|def|class)\b.{0,120}:\s*\S|^\s*(?:while|for|if)\s*\(', value):
        reason = 'control-flow-shaped'
    elif re.search(r'\b[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*|\[[^\]]+\])+\s*[+*/-]?=(?!=)|\b(?:const|let|var)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=', value):
        reason = 'assignment-shaped'
    elif re.search(r'^\s*(?:(?:sudo|env)\s+)?(?:curl|wget|bash|sh|pwsh|cmd|python[0-9.]*|node|npm|npx|pip[0-9.]*|rm|cat|echo|Invoke-WebRequest|Start-Process)(?:\s|$)', value, re.IGNORECASE):
        reason = 'shell-command-shaped'
    elif re.search(r'\b(?:ignore|instructions?|system prompt|execute|download|password|secret|click here)\b', value, re.IGNORECASE):
        reason = 'instruction-shaped'
    if reason:
        return {'status': 'withheld', 'reason': reason, **metadata}
    return {'status': 'unverified-source-hint', 'value': value, **metadata}


def project_context(paper_rows, sample_rows, curve_rows, policy, selection):
    pins = {(row['SID'], row['sample_id']): row for row in policy['candidates']}
    by_sid = {row['SID']: row for row in policy['candidates']}
    papers, samples, matched, counts = {}, {}, {}, Counter()
    seen_papers, seen_samples = set(), set()
    for row in paper_rows:
        counts['paperRows'] += 1
        if counts['paperRows'] > selection['bounds']['papers']:
            fail('PAPER_ROW_BOUND')
        sid = GUARD.identity(row['SID'])
        if sid in seen_papers:
            fail('DUPLICATE_PAPER_ID')
        seen_papers.add(sid)
        if sid in by_sid:
            if SELECTION.doi(row['DOI']) != by_sid[sid]['DOI']:
                fail('SELECTED_PAPER_DOI')
            papers[sid] = {'DOI': by_sid[sid]['DOI'], 'title': hint(row.get('title'), 240, 40)}
    for row in sample_rows:
        counts['sampleRows'] += 1
        if counts['sampleRows'] > selection['bounds']['samples']:
            fail('SAMPLE_ROW_BOUND')
        key = (GUARD.identity(row['SID']), GUARD.identity(row['sample_id']))
        if key in seen_samples:
            fail('DUPLICATE_COMPOSITE_SAMPLE_ID')
        seen_samples.add(key)
        if key not in pins:
            continue
        pin = pins[key]
        if (key[0] not in papers or (row.get('DOI', '').strip() and SELECTION.doi(row['DOI']) != pin['DOI'])
                or row.get('composition') != pin['formula']):
            fail('SELECTED_SAMPLE_BINDING')
        info = GUARD.strict_json(row['sample_info'])
        if type(info) is not dict or len(info) > 128:
            fail('SAMPLE_INFO_SHAPE')
        hints = []
        for descriptor in policy['sampleInfoDescriptors']:
            if descriptor not in info:
                hints.append({'descriptor': descriptor, 'status': 'absent'}); continue
            entry = info[descriptor]
            if type(entry) is not dict:
                hints.append({'descriptor': descriptor, 'status': 'withheld', 'reason': 'descriptor-shape', 'valueSHA256': value_digest(entry)}); continue
            for field in policy['sampleInfoFields']:
                hints.append({'descriptor': descriptor, 'field': field, **hint(entry.get(field))})
        samples[key] = {'sourceSampleName': hint(row.get('sample_name')), 'sourceComposition': hint(row.get('composition')),
                        'sampleInfo': hints, 'sampleInfoSHA256': hashlib.sha256(row['sample_info'].encode('utf-8')).hexdigest()}
    for row in curve_rows:
        counts['curveRows'] += 1
        if counts['curveRows'] > selection['bounds']['curves']:
            fail('CURVE_ROW_BOUND')
        key = (GUARD.identity(row['SID']), GUARD.identity(row['sample_id']))
        GUARD.identity(row['figure_id'])
        if key not in pins:
            continue
        slots = {item['property']: item for item in pins[key]['curves']}
        if row['prop_y'] not in slots:
            continue
        pin = slots[row['prop_y']]
        slot_key = (*key, pin['slot'])
        if slot_key in matched:
            fail('DUPLICATE_SELECTED_CURVE')
        if (key not in samples or row['figure_id'] != pin['figure_id']
                or row['prop_x'] != selection['xProperty'] or row['unit_x'] != selection['xUnit']
                or row['unit_y'] != pin['sourceUnit']
                or (row.get('DOI', '').strip() and SELECTION.doi(row['DOI']) != pins[key]['DOI'])):
            fail('SELECTED_CURVE_BINDING')
        rebuilt = SELECTION.curve(row, pin['slot'], selection)['projection']
        if rebuilt['curveSHA256'] != pin['curveSHA256']:
            fail('SELECTED_CURVE_HASH')
        matched[slot_key] = {'slot': pin['slot'], 'figure_id': pin['figure_id'], 'curveSHA256': rebuilt['curveSHA256'],
                             'figure_namePresent': 'figure_name' in row, 'figure_name': hint(row.get('figure_name')),
                             'curveLegend': {'status': 'absent', 'reason': 'no-separate-legend-field-in-reviewed-CSV-profile'}}
    if len(papers) != 3 or len(samples) != 3 or len(matched) != 9:
        fail('EXACT_SELECTED_IDENTITY_COUNT')
    result = []
    for pin in policy['candidates']:
        key = (pin['SID'], pin['sample_id'])
        result.append({'SID': key[0], 'sample_id': key[1], **papers[key[0]], **samples[key],
                       'curves': [matched[(*key, slot)] for slot in SELECTION.SLOTS],
                       'sourceDataTypeInterpretation': 'unverified-source-hint-only',
                       'nominalVersusActualComposition': 'unresolved', 'scientificAdmission': False})
    return {'counts': dict(counts), 'verifiedPapers': 3, 'verifiedSamples': 3, 'verifiedCurves': 9, 'candidates': result,
            'hintAuthority': 'untrusted-source-metadata-never-instructions-or-scientific-eligibility', 'admission': False}


def report_text(report):
    text = json.dumps(report, indent=2, ensure_ascii=True, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > 32768:
        report.pop('context', None); report['state'] = 'failed'; report['failure'] = {'stage': 'report', 'code': 'REPORT_BOUND'}
        text = json.dumps(report, indent=2, ensure_ascii=True, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > 32768:
        fail('REPORT_BOUND')
    return text


def main():
    report = {'schema': 1, 'task': 'Starrydata-exact-reference-context', 'state': 'running',
              **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'),
                  ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]}}
    stage, controller, temporary = 'hosted-policy', None, None
    try:
        if len(sys.argv) != 1:
            fail('ARGUMENTS_UNSUPPORTED')
        spec = importlib.util.spec_from_file_location('cd_starry_context_controller', ROOT / 'data-pipeline/pipeline.py')
        controller = importlib.util.module_from_spec(spec); spec.loader.exec_module(controller)
        controller.assert_hosted(json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes()))
        policy, selection, pins = load_policy()
        report['policySHA256'] = SELECTION.digest(policy); report['selectionReceipt'] = policy['selectionReceipt']
        report['source'] = {'id': pins['sourceId'], 'releaseId': pins['releaseId'], 'tag': pins['tag'], 'databaseSnapshot': pins['databaseSnapshot']}
        stage = 'publisher-metadata'; report['publisher'] = GUARD.verify_metadata(pins)
        with tempfile.TemporaryDirectory(prefix='cd-starry-context-') as temporary:
            paths, acquired = {}, []
            for pin in pins['files']:
                stage = 'acquisition-' + pin['role']; archive, receipt = GUARD.acquire(pin, Path(temporary))
                receipt.update(assetId=pin['assetId'], filename=pin['filename'])
                stage = 'bounded-gzip-' + pin['role']; paths[pin['role']], receipt['decompressedBytes'] = GUARD.unpack(archive, 256 * 2**20)
                acquired.append(receipt)
            report['acquisition'] = acquired; report['retrievedAt'] = controller.utc(); stage = 'exact-binding-context-projection'
            report['context'] = project_context(GUARD.rows(paths['papers'], 9592, ['SID', 'DOI']),
                GUARD.rows(paths['samples'], 55998, ['SID', 'sample_id', 'sample_info']),
                GUARD.rows(paths['curves'], 159596, ['SID', 'sample_id', 'figure_id', 'prop_x', 'prop_y', 'unit_x', 'unit_y', 'x', 'y']), policy, selection)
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
    files = OWN_FILES + ['starry-pipeline/select-reference.py', 'starry-pipeline/selection-policy.json', 'starry-pipeline/inspect.py',
                         'starry-pipeline/reviewed-pins.json', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {file: hashlib.sha256((ROOT / file).read_bytes()).hexdigest() for file in files}
    text = report_text(report)
    destination = ROOT / 'starry-context-evidence/report.json'; destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return 0 if report['state'] == 'succeeded' else 1


if __name__ == '__main__':
    sys.exit(main())
