"""Fixed, label-blind marginal panels. Only main may acquire pinned inert data."""
from collections import Counter, defaultdict
from fractions import Fraction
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
PANELS = ('Pchem', 'Pfamily')
ROLES = ('training', 'selection', 'calibration', 'evaluation', 'purged')
POLICY_SHA256 = 'e147e3e89d3db4f0b9681af6fb16097e0a9fe2f5974a64e2d3516185bc16e0a2'
KEYS = ('material', 'chemistry', 'composition', 'source-symmetry-proxy',
        'source-geometry-fingerprint', 'near-duplicate-proxy')


class PanelError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Formation panel preparation rejected')


def reject(code):
    raise PanelError(code)


def load_owned(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SURVEY = load_owned('cd_panels_existing_survey', 'model-pipeline/survey-formation.py')
AUDIT = SURVEY.AUDIT
digest = SURVEY.digest


def validate_policy(policy):
    if digest(policy) != POLICY_SHA256:
        reject('PANEL_POLICY_MISMATCH')


def load_policy():
    raw = (ROOT / 'model-pipeline/formation-panel-policy.json').read_bytes()
    if len(raw) > 32768:
        reject('POLICY_BOUND')
    policy = json.loads(raw, object_pairs_hook=AUDIT._unique)
    validate_policy(policy)
    return policy


def dependencies(policy):
    validate_policy(policy)
    source = SURVEY.load_policy()
    raw = (ROOT / policy['trainingPolicy']['path']).read_bytes()
    if len(raw) > 32768:
        reject('TRAINING_POLICY_BOUND')
    training = json.loads(raw, object_pairs_hook=AUDIT._unique)
    if (digest(source) != policy['sourcePolicy']['canonicalSHA256']
            or digest(training) != policy['trainingPolicy']['canonicalSHA256']
            or policy['assignment']['seed'] != source['assignment']['seed']
            or policy['assignment']['axisWidths'] != source['assignment']['axisWidths']):
        reject('POLICY_DEPENDENCY_MISMATCH')
    return source, training


def composition_groups(prepared):
    if len(prepared) > 100000:
        reject('RECORD_BOUND')
    groups, seen = defaultdict(list), set()
    for row in prepared:
        identifier = row['materialId']
        if identifier in seen:
            reject('DUPLICATE_MATERIAL_ID')
        seen.add(identifier)
        groups[row['keys']['composition']].append(row)
    for rows in groups.values():
        if len({row['keys']['chemistry'] for row in rows}) != 1:
            reject('COMPOSITION_CHEMISTRY_CONFLICT')
    return groups


def assign_membership(prepared, panel, source):
    if panel not in PANELS:
        reject('PANEL_NAME')
    result = []
    for rows in composition_groups(prepared).values():
        if panel == 'Pchem':
            role = SURVEY.axis_partition(source, 'chemistry', rows[0]['keys']['chemistry'])
        else:
            roles = {SURVEY.axis_partition(source, 'family', row['keys']['source-symmetry-proxy']) for row in rows}
            role = next(iter(roles)) if len(roles) == 1 else 'purged'
        result.extend({'materialId': row['materialId'], 'role': role} for row in rows)
    return sorted(result, key=lambda row: row['materialId'])


def check_membership(prepared, membership, panel, source):
    """Verify actual tickets, whole-composition aliases and key overlaps, never flags."""
    if panel not in PANELS:
        reject('PANEL_NAME')
    groups = composition_groups(prepared)
    actual = {}
    for row in membership:
        if (type(row) is not dict or set(row) != {'materialId', 'role'}
                or type(row['materialId']) is not str or row['materialId'] in actual
                or row['role'] not in ROLES):
            reject('MEMBERSHIP_SHAPE')
        actual[row['materialId']] = row['role']
    if set(actual) != {row['materialId'] for row in prepared}:
        reject('MEMBERSHIP_POPULATION')
    for rows in groups.values():
        roles = {actual[row['materialId']] for row in rows}
        if len(roles) != 1:
            reject('COMPOSITION_ROLE_OVERLAP')
        role = next(iter(roles))
        if panel == 'Pchem':
            expected = SURVEY.axis_partition(source, 'chemistry', rows[0]['keys']['chemistry'])
        else:
            tickets = {SURVEY.axis_partition(source, 'family', row['keys']['source-symmetry-proxy']) for row in rows}
            expected = next(iter(tickets)) if len(tickets) == 1 else 'purged'
        if role != expected:
            reject('MEMBERSHIP_TICKET_MISMATCH')
    keys = {name: defaultdict(set) for name in KEYS}
    for row in prepared:
        role = actual[row['materialId']]
        if role != 'purged':
            for name in KEYS:
                keys[name][row['keys'][name]].add(role)
    overlaps = {}
    for name, values in keys.items():
        overlaps[name] = {
            'keysAcrossRoles': sum(len(roles) > 1 for roles in values.values()),
            'rolePairs': {a + ':' + b: sum(a in roles and b in roles for roles in values.values())
                          for index, a in enumerate(ROLES[:-1]) for b in ROLES[index + 1:-1]}}
    required = {'material', 'composition', 'source-geometry-fingerprint', 'near-duplicate-proxy',
                'chemistry' if panel == 'Pchem' else 'source-symmetry-proxy'}
    if any(overlaps[name]['keysAcrossRoles'] for name in required):
        reject('REQUIRED_KEY_ROLE_OVERLAP')
    return overlaps


def observation_membership(observations, prepared, membership, panel, source):
    """Private future condition-variant join; values/conditions cannot change a role."""
    check_membership(prepared, membership, panel, source)
    source_ids = {row['materialId'] for row in prepared}
    lookup = {row['materialId']: row['role'] for row in membership}
    if set(lookup) != source_ids or len(lookup) != len(membership):
        reject('OBSERVATION_MEMBERSHIP_POPULATION')
    seen, result = set(), []
    for row in observations:
        if len(result) >= 1600000:
            reject('OBSERVATION_BOUND')
        if (type(row) is not dict or set(row) != {'materialId', 'observationId'}
                or row['materialId'] not in source_ids or type(row['observationId']) is not str
                or not re.fullmatch(r'[A-Za-z0-9:_.-]{1,200}', row['observationId'])
                or row['observationId'] in seen):
            reject('OBSERVATION_JOIN')
        seen.add(row['observationId'])
        result.append({'observationId': row['observationId'], 'role': lookup[row['materialId']]})
    return sorted(result, key=lambda row: row['observationId'])


def feature_vector(composition, elements, mode):
    counts = dict(composition)
    total = sum(counts.values())
    if (mode not in ('fractions', 'fractions-and-presence') or not 0 < total <= 10000
            or any(type(value) is not int or value < 1 for value in counts.values())
            or not set(counts) <= set(elements)):
        reject('FEATURE_COMPOSITION')
    result = tuple(Fraction(counts.get(element, 0), total) for element in elements)
    if mode == 'fractions-and-presence':
        result += tuple(Fraction(int(element in counts)) for element in elements)
    if len(result) > 26:
        reject('FEATURE_BOUND')
    return result


def support_estimates(prepared, membership, training):
    by_id = {row['materialId']: row['role'] for row in membership}
    unique = {}
    for row in prepared:
        unique[row['keys']['composition']] = (by_id[row['materialId']], row['composition'])
    result = {}
    for mode in training['featureGrid']:
        vectors = [(role, feature_vector(composition, training['elements'], mode)) for role, composition in unique.values()]
        train = [vector for role, vector in vectors if role == 'training']
        box = tuple((min(axis), max(axis)) for axis in zip(*train)) if train else ()
        encoded_box = [[[value.numerator, value.denominator] for value in axis] for axis in box]
        result[mode] = {
            'state': 'support-estimate-only' if train else 'training-empty-support-unknown',
            'trainingCompositions': len(train), 'boxSHA256': digest(encoded_box) if train else None,
            'dimensions': len(box) if train else (13 if mode == 'fractions' else 26),
            'roles': {role: {
                'populationCompositions': sum(actual == role for actual, _ in vectors),
                'withinTrainingBox': sum(actual == role and all(low <= value <= high for value, (low, high) in zip(vector, box))
                                         for actual, vector in vectors) if train else None}
                for role in ROLES},
            'fittedAvailability': None, 'labelAvailability': None}
    return result


def calibration_rank(m):
    if type(m) is not int or not 0 <= m <= 100000:
        reject('CALIBRATION_COUNT')
    rank = (9 * (m + 1) + 9) // 10
    return {'compositionUpperBound': m, 'numerator': 9, 'denominator': 10,
        'rank': rank, 'mathematicallyFinite': rank <= m, 'actualAvailableCompositions': None,
        'intervalHalfWidth': None, 'coverageGuarantee': False}


def summarize_panel(prepared, membership, panel, source, training):
    overlaps = check_membership(prepared, membership, panel, source)
    lookup = {row['materialId']: row['role'] for row in membership}
    partitions = {}
    for role in ROLES:
        rows = [row for row in prepared if lookup[row['materialId']] == role]
        group_counts = {name: Counter(row['keys'][name] for row in rows) for name in KEYS}
        partitions[role] = {'records': len(rows), 'observationSlots': sum(row['observationSlots'] for row in rows),
            'groups': {name: len(counts) for name, counts in group_counts.items()},
            'largestGroupRecords': {name: max(counts.values(), default=0) for name, counts in group_counts.items()}}
    minima = {role: {'required': minimum, 'observedCompositions': partitions[role]['groups']['composition'],
                     'meetsFrozenDiagnostic': partitions[role]['groups']['composition'] >= minimum}
              for role, minimum in training['minimumCompositions'].items()}
    m = partitions['calibration']['groups']['composition']
    return {'partitions': partitions, 'emptyRetainedRoles': [role for role in ROLES[:-1] if partitions[role]['records'] == 0],
        'wholePopulationGroups': {name: len({row['keys'][name] for row in prepared}) for name in KEYS},
        'largestWholePopulationGroupRecords': {name: max(Counter(row['keys'][name] for row in prepared).values(), default=0) for name in KEYS},
        'implementedKeyOverlaps': overlaps, 'membershipSHA256': digest(membership),
        'frozenMinimaDiagnostics': minima,
        'optimisticCalibrationRank': calibration_rank(m),
        'trainingFeatureBox': support_estimates(prepared, membership, training),
        'actualPrototypeAudit': {'state': 'unresolved', 'overlaps': None},
        'arbitraryNearDuplicateAudit': {'state': 'unresolved', 'overlaps': None},
        'trainingPerformed': False, 'modelAvailability': None, 'scientificAdmission': False}


def cross_panel(prepared, memberships):
    lookup = {panel: {row['materialId']: row['role'] for row in memberships[panel]} for panel in PANELS}
    records, compositions = Counter(), defaultdict(set)
    for row in prepared:
        pair = (lookup['Pchem'][row['materialId']], lookup['Pfamily'][row['materialId']])
        records[pair] += 1
        compositions[pair].add(row['keys']['composition'])
    return {left: {right: {'records': records[left, right], 'compositions': len(compositions[left, right])}
                   for right in ROLES} for left in ROLES}


def survey(records, policy, pins, expected_records=None):
    source, training = dependencies(policy)
    SURVEY.validate_pins(source, pins)
    base, elements = AUDIT.load_policy()
    prepared, seen, rejected = [], set(), Counter()
    count = slots_total = rejected_slots = outside = outside_slots = 0
    for row in records:
        count += 1
        if count > policy['bounds']['records']:
            reject('RECORD_BOUND')
        if type(row) is not dict or type(row.get('jid')) is not str or not re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', row['jid']):
            reject('MATERIAL_ID')
        if row['jid'] in seen:
            reject('DUPLICATE_MATERIAL_ID')
        seen.add(row['jid'])
        # Only key presence is counted. No target/ehull values or finite masks are accessed.
        slots = sum(field in row for field in source['observationFields'])
        slots_total += slots
        if slots_total > policy['bounds']['observationSlots']:
            reject('OBSERVATION_BOUND')
        try:
            if row.get('func') != source['source']['functional']:
                reject('FUNCTIONAL_UNREVIEWED')
            structural = {key: row.get(key) for key in ('jid', 'spg_number', 'atoms')}
            item = AUDIT.prepare_record(structural, base, elements)
        except (PanelError, AUDIT.AuditError) as error:
            rejected[error.code] += 1
            rejected_slots += slots
            continue
        chemistry = {element for element, _ in item['composition']}
        domain = source['domain']
        if (not domain['minimumElements'] <= len(chemistry) <= domain['maximumElements']
                or domain['requiredElement'] not in chemistry or not chemistry <= set(domain['elements'])):
            outside += 1
            outside_slots += slots
            continue
        item['observationSlots'] = slots
        prepared.append(item)
    if count != (source['source']['records'] if expected_records is None else expected_records):
        reject('PINNED_RECORD_COUNT_MISMATCH')
    if (count != len(prepared) + outside + sum(rejected.values())
            or slots_total != outside_slots + rejected_slots + sum(row['observationSlots'] for row in prepared)):
        reject('POPULATION_ACCOUNTING')
    memberships = {panel: assign_membership(prepared, panel, source) for panel in PANELS}
    panels = {panel: summarize_panel(prepared, memberships[panel], panel, source, training) for panel in PANELS}
    matrix = cross_panel(prepared, memberships)
    if (sum(cell['records'] for row in matrix.values() for cell in row.values()) != len(prepared)
            or sum(cell['compositions'] for row in matrix.values() for cell in row.values()) != len(composition_groups(prepared))):
        reject('CROSS_PANEL_ACCOUNTING')
    return {'state': 'label-blind-preparation-only', 'policySHA256': digest(policy),
        'sourcePolicySHA256': digest(source), 'trainingPolicySHA256': digest(training),
        'sourceRecords': count, 'sourceObservationSlots': slots_total,
        'rejectedRecords': sum(rejected.values()), 'rejections': dict(sorted(rejected.items())),
        'rejectedObservationSlots': rejected_slots, 'outsideDomainRecords': outside,
        'outsideDomainObservationSlots': outside_slots, 'domainRecords': len(prepared),
        'domainObservationSlots': sum(row['observationSlots'] for row in prepared),
        'domainCompositions': len(composition_groups(prepared)),
        'compositionAliasRows': len(prepared) - len(composition_groups(prepared)),
        'exactSourceFrameAliasRows': len(prepared) - len({row['keys']['source-geometry-fingerprint'] for row in prepared}),
        'panels': panels, 'crossPanelRoleMatrix': matrix,
        'crossPanelMembershipSHA256': digest(memberships), 'targetValuesAccessed': False,
        'targetFiniteAvailability': None,
        'conditionInheritance': {'rule': 'all-variants-inherit-material-and-whole-composition-role',
            'sourceConditionMapping': 'unimplemented-no-conditions-inferred'},
        'fullPopulationDenominatorsFrozen': True, 'trainingPerformed': False, 'scientificAdmission': False}


def main():
    report = {'schema': 1, 'task': 'formation-marginal-panel-preparation-only', 'state': 'running',
        'sourceRepository': os.environ.get('GITHUB_REPOSITORY'), 'sourceCommit': os.environ.get('GITHUB_SHA'),
        'sourceRef': os.environ.get('GITHUB_REF'), 'workflowRunId': os.environ.get('GITHUB_RUN_ID'),
        'workflowRunAttempt': os.environ.get('GITHUB_RUN_ATTEMPT'),
        'limitations': [
            'Two separately trained procedures/artifacts would be required; no pooled evaluation or better-panel selection.',
            'No target values, finite availability, ehull, IDs, raw structures or source prose return.',
            'Observation slots count fixed field-name presence only; future unknown-label mapping remains unimplemented.',
            'Source family and exact source-frame proxies do not establish verified prototypes or arbitrary near-duplicate completeness.',
            'Feature-box counts are label-blind support estimates, not fitted availability or guaranteed coverage.',
            'Frozen minima are AI profile diagnostics, not human thresholds or admission; no automatic seed/domain fallback.']}
    controller, temporary, phase, code = None, None, 'load-owned-guards', 1
    try:
        if len(sys.argv) != 1:
            reject('NO_COMMAND_LINE_OVERRIDES')
        policy = load_policy()
        source, _ = dependencies(policy)
        controller = load_owned('cd_panel_data_controller', 'data-pipeline/pipeline.py')
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes(), object_pairs_hook=AUDIT._unique)
        SURVEY.validate_pins(source, pins)
        phase = 'hosted-environment'
        controller.assert_hosted(pins)
        controller.source_identity(pins['source'])
        report['python'] = pins['python']
        phase = 'publisher-metadata'
        report['publisherMetadata'] = controller.verify_metadata(pins['source'], pins['bounds'])
        with tempfile.TemporaryDirectory(prefix='cd-formation-panels-') as temporary:
            archive_path = Path(temporary) / 'numeric.zip'
            phase = 'acquisition'
            report['acquisition'] = controller.acquire(pins['source'], archive_path)
            report['retrievedAt'] = controller.utc()
            phase = 'bounded-inert-archive'
            with zipfile.ZipFile(archive_path) as archive:
                entry = controller.normalization.inspect_archive(archive, pins['bounds'], pins['source']['archiveEntry'])
                with archive.open(entry) as body:
                    phase = 'label-blind-marginal-panels'
                    report['survey'] = survey(controller.normalization.iter_records(body, pins['bounds']), policy, pins)
        if Path(temporary).exists():
            reject('TEMPORARY_SOURCE_CLEANUP_FAILED')
        report['state'], code = 'succeeded', 0
    except Exception as error:
        report['state'] = 'failed'
        report['failure'] = ({'stage': phase, 'code': error.code}
            if isinstance(error, (PanelError, SURVEY.SurveyError, AUDIT.AuditError))
            else controller.safe_failure(error, phase) if controller else {'stage': phase, 'code': 'FIRST_PARTY_SETUP_FAILED'})
    finally:
        report['temporarySourceRemoved'] = temporary is not None and not Path(temporary).exists()
    files = ['model-pipeline/formation-panel-policy.json', 'model-pipeline/survey-formation-panels.py',
        'tests/model-splits/test_formation_panels.py', 'docs/formation-panels.md', '.github/workflows/formation-panels.yml',
        'model-pipeline/formation-survey-policy.json', 'model-pipeline/survey-formation.py',
        'model-pipeline/formation-training-policy.json', 'model-pipeline/split-audit.py', 'model-pipeline/split-policy.json',
        'packages/contracts/schemas/v1/Element.schema.json', 'data-pipeline/pipeline.py',
        'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']
    report['sourceHashes'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in files}
    text = json.dumps(report, indent=2, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > 1048576:
        reject('METADATA_REPORT_BOUND')
    destination = ROOT / 'formation-panels-evidence/report.json'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return code


if __name__ == '__main__':
    sys.exit(main())
