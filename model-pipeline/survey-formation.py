"""One fixed label-blind survey. Local imports/tests never acquire source data."""
from collections import Counter, defaultdict
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PARTITIONS = ('training', 'selection', 'calibration', 'evaluation')
POLICY_SHA256 = 'b8de06ef0ba10cfe198f39e063f994298d67363d728a25a9f86cb8764b29fea2'


class SurveyError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Formation population survey rejected')


def reject(code):
    raise SurveyError(code)


def load_owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


AUDIT = load_owned('cd_formation_source_preparation', 'model-pipeline/split-audit.py')


def digest(value):
    return hashlib.sha256(AUDIT.canonical(value).encode('utf-8')).hexdigest()


def validate_policy(policy):
    if digest(policy) != POLICY_SHA256:
        reject('SURVEY_POLICY_MISMATCH')


def load_policy():
    raw = (ROOT / 'model-pipeline/formation-survey-policy.json').read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    policy = json.loads(raw.decode('utf-8'), object_pairs_hook=AUDIT._unique)
    validate_policy(policy)
    return policy


def validate_pins(policy, pins):
    source = pins.get('source', {})
    expected = policy['source']
    if (source.get('id') != expected['id'] or source.get('version') != expected['articleVersion']
            or source.get('fileId') != expected['fileId'] or source.get('sha256') != expected['archiveSHA256']
            or pins.get('mapping', {}).get('latticeUnit') != expected['latticeUnit']
            or pins.get('mapping', {}).get('structureFunctional') != {
                'acceptedSourceValues': [expected['functional']], 'methodId': 'jarvis:optb88vdw'}):
        reject('SURVEY_SOURCE_OR_UNIT_PIN_MISMATCH')


def axis_partition(policy, axis, key):
    if axis not in ('chemistry', 'family') or not re.fullmatch('[a-f0-9]{64}', key):
        reject('AXIS_KEY')
    ticket = int(digest([policy['assignment']['seed'], axis, key]), 16) % 10000
    bound = 0
    for partition in PARTITIONS:
        bound += policy['assignment']['axisWidths'][partition]
        if ticket < bound:
            return partition
    reject('AXIS_WIDTHS')


def assign_membership(prepared, policy):
    """Private memory only. Every composition alias has one common disposition."""
    compositions = defaultdict(list)
    for item in prepared:
        compositions[item['keys']['composition']].append(item)
    result = []
    for group in compositions.values():
        chemistry = group[0]['keys']['chemistry']
        if any(item['keys']['chemistry'] != chemistry for item in group):
            reject('COMPOSITION_CHEMISTRY_CONFLICT')
        partition = axis_partition(policy, 'chemistry', chemistry)
        retained = all(axis_partition(policy, 'family', item['keys']['source-symmetry-proxy']) == partition for item in group)
        for item in group:
            result.append({'materialId': item['materialId'], 'state': 'retained' if retained else 'purged',
                           'partition': partition if retained else None})
    return sorted(result, key=lambda item: item['materialId'])


def check_membership(prepared, membership, policy):
    """Recompute decisions and intersections from actual keys, not pass flags."""
    source = {item['materialId']: item for item in prepared}
    if len(source) != len(prepared):
        reject('DUPLICATE_MATERIAL_ID')
    actual = {}
    for item in membership:
        if (type(item) is not dict or set(item) != {'materialId', 'state', 'partition'}
                or type(item['materialId']) is not str or item['materialId'] in actual
                or item['materialId'] not in source or item['state'] not in ('retained', 'purged')
                or (item['state'] == 'retained' and item['partition'] not in PARTITIONS)
                or (item['state'] == 'purged' and item['partition'] is not None)):
            reject('MEMBERSHIP_SHAPE')
        actual[item['materialId']] = item
    if set(actual) != set(source):
        reject('MEMBERSHIP_POPULATION')
    aliases = defaultdict(list)
    for item in prepared:
        aliases[item['keys']['composition']].append(item)
    for group in aliases.values():
        chemistry_keys = {item['keys']['chemistry'] for item in group}
        if len(chemistry_keys) != 1:
            reject('COMPOSITION_CHEMISTRY_CONFLICT')
        chemistry = axis_partition(policy, 'chemistry', next(iter(chemistry_keys)))
        families = {axis_partition(policy, 'family', item['keys']['source-symmetry-proxy']) for item in group}
        expected = ('retained', chemistry) if families == {chemistry} else ('purged', None)
        if any((actual[item['materialId']]['state'], actual[item['materialId']]['partition']) != expected for item in group):
            reject('DIAGONAL_OR_ALIAS_DISPOSITION_MISMATCH')
    names = ('material', 'chemistry', 'composition', 'source-symmetry-proxy', 'source-geometry-fingerprint', 'near-duplicate-proxy')
    groups = {name: defaultdict(set) for name in names}
    dispositions = defaultdict(set)
    for item in prepared:
        entry = actual[item['materialId']]
        dispositions[item['keys']['source-geometry-fingerprint']].add((entry['state'], entry['partition']))
        if entry['state'] == 'retained':
            for name in names:
                groups[name][item['keys'][name]].add(entry['partition'])
    if any(len(value) != 1 for value in dispositions.values()):
        reject('EXACT_DUPLICATE_DISPOSITION_MISMATCH')
    overlaps = {name: sum(len(parts) > 1 for parts in values.values()) for name, values in groups.items()}
    if any(overlaps.values()):
        reject('RETAINED_KEY_LEAKAGE')
    return overlaps


def observation_membership(observations, prepared, membership, policy):
    """Optional private join; variants cannot request a different assignment."""
    check_membership(prepared, membership, policy)
    by_id = {item['materialId']: item for item in membership}
    seen, result = set(), []
    for item in observations:
        if (len(result) >= policy['bounds']['observationSlots'] or type(item) is not dict
                or set(item) != {'materialId', 'observationId'} or type(item['materialId']) is not str
                or item['materialId'] not in by_id or type(item['observationId']) is not str
                or not re.fullmatch('[A-Za-z0-9:_.@/-]{1,200}', item['observationId'])
                or item['observationId'] in seen):
            reject('OBSERVATION_BINDING')
        seen.add(item['observationId'])
        result.append({**item, 'state': by_id[item['materialId']]['state'], 'partition': by_id[item['materialId']]['partition']})
    return result


def survey(records, policy, pins, *, expected_records=None):
    validate_policy(policy)
    validate_pins(policy, pins)
    base_policy, elements = AUDIT.load_policy()
    prepared, seen, rejects = [], set(), Counter()
    raw_count = observations = rejected_observations = outside = outside_observations = 0
    for row in records:
        raw_count += 1
        if raw_count > policy['bounds']['records']:
            reject('RECORD_BOUND')
        if type(row) is not dict or type(row.get('jid')) is not str or not re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', row['jid']):
            reject('MATERIAL_ID')
        if row['jid'] in seen:
            reject('DUPLICATE_MATERIAL_ID')
        seen.add(row['jid'])
        # Presence counts only. Values, finite masks, y and ehull never enter preparation or assignment.
        slots = sum(field in row for field in policy['observationFields'])
        observations += slots
        if observations > policy['bounds']['observationSlots']:
            reject('OBSERVATION_BOUND')
        try:
            if row.get('func') != policy['source']['functional']:
                reject('FUNCTIONAL_UNREVIEWED')
            structural = {key: row.get(key) for key in ('jid', 'spg_number', 'atoms')}
            item = AUDIT.prepare_record(structural, base_policy, elements)
        except (SurveyError, AUDIT.AuditError) as error:
            rejects[error.code] += 1
            rejected_observations += slots
            continue
        chemistry = {element for element, _ in item['composition']}
        domain = policy['domain']
        if (not domain['minimumElements'] <= len(chemistry) <= domain['maximumElements']
                or domain['requiredElement'] not in chemistry or not chemistry <= set(domain['elements'])):
            outside += 1
            outside_observations += slots
            continue
        item['observationSlots'] = slots
        prepared.append(item)
    expected = policy['source']['records'] if expected_records is None else expected_records
    if raw_count != expected:
        reject('PINNED_RECORD_COUNT_MISMATCH')
    membership = assign_membership(prepared, policy)
    overlaps = check_membership(prepared, membership, policy)
    by_id = {item['materialId']: item for item in membership}
    partitions = {}
    for partition in PARTITIONS:
        rows = [item for item in prepared if by_id[item['materialId']]['partition'] == partition]
        partitions[partition] = {'records': len(rows), 'observationSlots': sum(item['observationSlots'] for item in rows),
            'chemistries': len({item['keys']['chemistry'] for item in rows}),
            'compositions': len({item['keys']['composition'] for item in rows}),
            'sourceFamilies': len({item['keys']['source-symmetry-proxy'] for item in rows})}
    purged = [item for item in prepared if by_id[item['materialId']]['state'] == 'purged']
    retained = sum(value['records'] for value in partitions.values())
    if raw_count != sum(rejects.values()) + outside + len(prepared) or retained + len(purged) != len(prepared):
        reject('POPULATION_ACCOUNTING')
    if observations != rejected_observations + outside_observations + sum(item['observationSlots'] for item in prepared):
        reject('OBSERVATION_ACCOUNTING')
    return {'state': 'population-observed', 'policySHA256': digest(policy), 'sourceRecords': raw_count,
        'sourceObservationSlots': observations, 'rejectedRecords': sum(rejects.values()),
        'rejections': dict(sorted(rejects.items())), 'rejectedObservationSlots': rejected_observations,
        'outsideDomainRecords': outside, 'outsideDomainObservationSlots': outside_observations,
        'domainRecords': len(prepared), 'domainChemistries': len({item['keys']['chemistry'] for item in prepared}),
        'domainCompositions': len({item['keys']['composition'] for item in prepared}),
        'domainSourceFamilies': len({item['keys']['source-symmetry-proxy'] for item in prepared}),
        'compositionAliasRows': len(prepared) - len({item['keys']['composition'] for item in prepared}),
        'exactSourceFrameAliasRows': len(prepared) - len({item['keys']['source-geometry-fingerprint'] for item in prepared}),
        'retainedRecords': retained, 'purgedRecords': len(purged),
        'purgedCompositions': len({item['keys']['composition'] for item in purged}),
        'purgedObservationSlots': sum(item['observationSlots'] for item in purged),
        'partitions': partitions, 'emptyPartitions': [name for name, value in partitions.items() if value['records'] == 0],
        'implementedKeyOverlaps': overlaps, 'membershipSHA256': digest(membership),
        'actualPrototypeAudit': {'state': 'unresolved', 'overlaps': None},
        'nearDuplicateAudit': {'state': 'exact-composition-and-source-frame-only; arbitrary-equivalence-unresolved', 'overlaps': None},
        'trainingPerformed': False, 'scientificAdmission': False}


def main():
    report = {'schema': 1, 'task': 'formation-population-survey-only', 'state': 'running',
        'sourceRepository': os.environ.get('GITHUB_REPOSITORY'), 'sourceCommit': os.environ.get('GITHUB_SHA'),
        'sourceRef': os.environ.get('GITHUB_REF'), 'workflowRunId': os.environ.get('GITHUB_RUN_ID'),
        'workflowRunAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'),
        'limitations': ['No target values, material IDs, structures, comments or source prose return.',
            'Observation slots count presence of sixteen fixed field names, not finite or qualified targets; all values are ignored.',
            '50/20/15/15 are independent axis widths, not promised retained-row ratios; all off-diagonal composition aliases are purged.',
            'Source SG/anonymous-count families are proxies, not verified prototype classifications; arbitrary near-duplicate equivalence is unresolved.',
            'This survey neither trains nor admits a model and imposes no universal classifier prerequisite on later reviewed domain training.']}
    controller, phase, temporary = None, 'load-owned-guards', None
    code = 1
    try:
        if len(sys.argv) != 1:
            reject('NO_COMMAND_LINE_OVERRIDES')
        policy = load_policy()
        controller = load_owned('cd_formation_data_controller', 'data-pipeline/pipeline.py')
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=AUDIT._unique)
        validate_pins(policy, pins)
        phase = 'hosted-environment'
        controller.assert_hosted(pins)
        controller.source_identity(pins['source'])
        report['python'] = pins['python']
        phase = 'publisher-metadata'
        report['publisherMetadata'] = controller.verify_metadata(pins['source'], pins['bounds'])
        with tempfile.TemporaryDirectory(prefix='cd-formation-survey-') as temporary:
            archive_path = Path(temporary) / 'numeric.zip'
            phase = 'acquisition'
            report['acquisition'] = controller.acquire(pins['source'], archive_path)
            report['retrievedAt'] = controller.utc()
            phase = 'bounded-inert-archive'
            with zipfile.ZipFile(archive_path) as archive:
                entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
                with archive.open(entry) as body:
                    phase = 'label-blind-population-and-independent-partition-audit'
                    report['survey'] = survey(controller.normalization.iter_records(body, pins['bounds']), policy, pins)
        if Path(temporary).exists():
            reject('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'], code = 'succeeded', 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = ({'stage': phase, 'code': error.code} if isinstance(error, (SurveyError, AUDIT.AuditError))
                             else controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'})
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
    files = ['model-pipeline/formation-survey-policy.json', 'model-pipeline/survey-formation.py',
        'tests/model-splits/test_formation_survey.py', 'docs/formation-survey.md', '.github/workflows/formation-survey.yml',
        'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json', 'data-pipeline/pipeline.py',
        'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in files}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > 1048576:
        raise SurveyError('METADATA_REPORT_BOUND')
    destination = ROOT / 'formation-survey-evidence/report.json'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
