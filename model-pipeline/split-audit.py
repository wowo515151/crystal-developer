"""Inert, stdlib-only split preparation. No acquisition, training or admission.

Future hosted callers must reuse the reviewed source controller's exact archive,
duplicate-key/nonfinite markers and bounded incremental parsing. This module does
not claim that a caller-supplied iterator independently proves that acquisition.
"""
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
PARTITIONS = ('training', 'selection', 'calibration', 'evaluation')
PIN = 'f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5'
GROUPS = ('material', 'chemistry', 'composition', 'source-symmetry-proxy', 'source-geometry-fingerprint', 'near-duplicate-proxy')


class AuditError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Bounded split preparation rejected')


def reject(code):
    raise AuditError(code)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode('utf-8')).hexdigest()


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            reject('DUPLICATE_JSON_KEY')
        result[key] = value
    return result


def load_policy():
    text = (ROOT / 'model-pipeline/split-policy.json').read_text(encoding='utf-8')
    if len(text.encode('utf-8')) > 32768:
        reject('POLICY_BOUND')
    policy = json.loads(text, object_pairs_hook=_unique)
    validate_policy(policy)
    table = json.loads((ROOT / policy['elementTable']['path']).read_text(encoding='utf-8'), object_pairs_hook=_unique)
    if digest(table['enum']) != policy['elementTable']['enumSHA256']:
        reject('ELEMENT_TABLE_INTEGRITY')
    elements = frozenset(table['enum'])
    if len(elements) != 118:
        reject('ELEMENT_TABLE_COUNT')
    return policy, elements


def validate_policy(policy):
    expected = {'schema', 'id', 'version', 'purpose', 'source', 'elementTable', 'bounds', 'grouping',
                'assignment', 'targetFields', 'targetPolicy', 'featurePolicy', 'admission'}
    if type(policy) is not dict or set(policy) != expected or type(policy['schema']) is not int or policy['schema'] != 1:
        reject('POLICY_SHAPE')
    if policy['id'] != 'jarvis-v11-split-preparation' or policy['version'] != '1.0.0':
        reject('POLICY_VERSION')
    if policy['elementTable'] != {'path': 'packages/contracts/schemas/v1/Element.schema.json',
                                  'enumSHA256': 'e7c518bd6ab95bd3defb2fd214d3b7037184911d9759eccbc191090d7c426300'}:
        reject('ELEMENT_TABLE_PIN')
    source = policy['source']
    if source != {'id': 'jarvis-dft-6815699-v11', 'articleVersion': 11, 'fileId': 64391379,
                  'archiveSHA256': PIN, 'records': 93902, 'targetKind': 'computed-method-specific'}:
        reject('SOURCE_PIN')
    if policy['purpose'] != 'aggregate-policy-diagnostic-only' or policy['admission'] != 'unavailable-no-prototype-or-complete-near-duplicate-classifier':
        reject('ADMISSION_UNAVAILABLE')
    grouping = policy['grouping']
    if grouping != {'chemistry': 'sorted-source-element-set', 'composition': 'exact-integer-ordered-site-counts-reduced-by-gcd',
                    'sourceSymmetry': 'canonical-integer-or-decimal-string-1-through-230',
                    'symmetryProxy': 'source-spacegroup-plus-anonymous-reduced-counts',
                    'geometryFingerprint': 'source-cell-frame-wrapped-fractional-f64hex-sorted-sites-v1',
                    'nearDuplicateProxy': 'chemistry-plus-reduced-composition-plus-source-spacegroup',
                    'connect': 'transitive-union-of-any-shared-key', 'prototypeCompleteness': 'unresolved',
                    'nearDuplicateCompleteness': 'unresolved'}:
        reject('CLASSIFIER_UNRESOLVED')
    assignment = policy['assignment']
    if type(assignment) is not dict or set(assignment) != {'algorithm', 'seed', 'partitions', 'minimumGroupsPerPartition', 'maximumComponentFraction', 'maximumRowFractionDeviation'}:
        reject('ASSIGNMENT_POLICY')
    if assignment['partitions'] != dict(zip(PARTITIONS, (7000, 1000, 1000, 1000))):
        reject('PARTITION_POLICY')
    if assignment['algorithm'] != 'sha256-policy-seed-and-component-membership-modulo-10000' or not re.fullmatch(r'[A-Za-z0-9:_.-]{1,128}', assignment['seed']):
        reject('ASSIGNMENT_POLICY')
    if (assignment['minimumGroupsPerPartition'] != 1 or assignment['maximumComponentFraction'] != 0.25
            or assignment['maximumRowFractionDeviation'] != 0.20):
        reject('FEASIBILITY_POLICY')
    if policy['bounds'] != {'records': 100000, 'sitesPerRecord': 10000, 'geometryAbsolute': 1000000,
                            'groupKeysPerMaterial': 6, 'reportBytes': 1048576}:
        reject('BOUNDS_POLICY')
    fields = policy['targetFields']
    if (type(fields) is not list or not 1 <= len(fields) <= 32
            or any(type(field) is not str or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]{0,63}', field) for field in fields)
            or len(set(fields)) != len(fields)):
        reject('TARGET_FIELDS')
    if policy['targetPolicy'] != 'raw-availability-only-no-unit-conversion-or-condition-imputation':
        reject('TARGET_MAPPING_UNREVIEWED')
    if policy['featurePolicy'] != 'no-features-or-fit; future-preprocessing-training-only':
        reject('FEATURE_POLICY')


def spacegroup(value):
    if type(value) is int and 1 <= value <= 230:
        return value
    if type(value) is str and re.fullmatch(r'[1-9][0-9]{0,2}', value) and 1 <= int(value) <= 230:
        return int(value)
    reject('SPACEGROUP_INVALID_OR_UNRESOLVED')


def number(value, limit):
    if type(value) not in (int, float) or abs(value) > limit or not math.isfinite(value):
        reject('GEOMETRY_NUMBER')
    return float(value)


def finite_target(value):
    return (type(value) is float and math.isfinite(value)
            or type(value) is int and value.bit_length() <= 1023)


def determinant(rows):
    a, b, c = rows
    return a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])


def prepare_record(row, policy, elements):
    if type(row) is not dict:
        reject('RECORD_SHAPE')
    jid = row.get('jid')
    if type(jid) is not str or not re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', jid):
        reject('MATERIAL_ID')
    sg = spacegroup(row.get('spg_number'))
    atoms = row.get('atoms')
    if type(atoms) is not dict or set(atoms) - {'lattice_mat', 'coords', 'elements', 'abc', 'angles', 'cartesian', 'props'}:
        reject('ATOM_FIELDS')
    species, coords, lattice = atoms.get('elements'), atoms.get('coords'), atoms.get('lattice_mat')
    if (type(species) is not list or type(coords) is not list or not 1 <= len(species) <= policy['bounds']['sitesPerRecord']
            or len(species) != len(coords) or any(type(item) is not str or item not in elements for item in species)):
        reject('ORDERED_SITE_IDENTITY')
    props = atoms.get('props')
    if not (props is None or props == [] or type(props) is list and len(props) == len(species) and all(type(item) is str and item == '' for item in props)):
        reject('OCCUPANCY_OR_SITE_METADATA_UNREVIEWED')
    if type(atoms.get('cartesian')) is not bool or type(lattice) is not list or len(lattice) != 3:
        reject('COORDINATE_CONVENTION')
    limit = policy['bounds']['geometryAbsolute']
    def vector(value):
        if type(value) is not list or len(value) != 3:
            reject('VECTOR_SHAPE')
        return [number(item, limit) for item in value]
    lattice = [vector(value) for value in lattice]
    volume = determinant(lattice)
    lengths = [math.hypot(*value) for value in lattice]
    if (volume <= 1e-12 or any(length <= 1e-6 for length in lengths)
            or volume / math.prod(lengths) <= 1e-10):
        reject('LATTICE_INVALID')
    fractional = []
    for element, value in zip(species, coords):
        point = vector(value)
        if atoms['cartesian']:
            # A^T f = cartesian; lattice vectors are rows. No foreign geometry code.
            point = [determinant([point if i == axis else lattice[i] for i in range(3)]) / volume for axis in range(3)]
        if any(not math.isfinite(item) or abs(item) > limit for item in point):
            reject('FRACTIONAL_BOUND')
        wrapped = [item - math.floor(item) if item - math.floor(item) != 0 else 0.0 for item in point]
        fractional.append([element, *[float(item).hex() for item in wrapped]])
    counts = Counter(species)
    common = math.gcd(*counts.values())
    composition = sorted((element, count // common) for element, count in counts.items())
    chemistry = sorted(counts)
    # Source frame only: not a basis/rotation/translation/supercell matcher.
    geometry = digest({'lattice': [[item.hex() for item in vector] for vector in lattice], 'sites': sorted(fractional)})
    keys = {
        'material': digest(['material', jid]),
        'chemistry': digest(chemistry),
        'composition': digest(composition),
        'source-symmetry-proxy': digest([sg, sorted(count for _, count in composition)]),
        'source-geometry-fingerprint': geometry,
        'near-duplicate-proxy': digest([chemistry, composition, sg]),
    }
    if len(keys) != policy['bounds']['groupKeysPerMaterial']:
        reject('GROUP_KEY_BOUND')
    return {'materialId': jid, 'keys': keys, 'spacegroup': sg, 'composition': composition,
            'finiteTargets': [field for field in policy['targetFields'] if finite_target(row.get(field))],
            'adverseTargets': [field for field in policy['targetFields'] if finite_target(row.get(field)) and row[field] <= 0]}


def component_members(prepared):
    """Reconstruct connected components from the source grouping keys."""
    parents = list(range(len(prepared)))
    def root(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index
    seen = {}
    ids = set()
    for index, row in enumerate(prepared):
        if row['materialId'] in ids:
            reject('DUPLICATE_MATERIAL_ID')
        ids.add(row['materialId'])
        if set(row['keys']) != set(GROUPS):
            reject('GROUP_KEYS')
        for name, key in row['keys'].items():
            pair = (name, key)
            if pair in seen:
                a, b = root(index), root(seen[pair])
                if a != b:
                    parents[max(a, b)] = min(a, b)
            else:
                seen[pair] = index
    components = defaultdict(list)
    for index, row in enumerate(prepared):
        components[root(index)].append(row['materialId'])
    return components


def draft_membership(prepared, policy):
    """Private membership; callers must never put material rows in JSON reports."""
    if len(prepared) > policy['bounds']['records']:
        reject('RECORD_BOUND')
    components = component_members(prepared)
    member_component = {member: index for index, members in components.items() for member in members}
    component_data = {}
    for index, members in components.items():
        component_hash = digest(sorted(members))
        ticket = int(digest([policy['assignment']['seed'], component_hash]), 16) % 10000
        bound = 0
        for partition in PARTITIONS:
            width = policy['assignment']['partitions'][partition]
            bound += width
            if ticket < bound:
                component_data[index] = (component_hash, partition)
                break
    return sorted([{'materialId': row['materialId'], 'groupSHA256': component_data[member_component[row['materialId']]][0],
                    'partition': component_data[member_component[row['materialId']]][1]} for row in prepared], key=lambda row: row['materialId'])


def check_membership(prepared, membership):
    """Independently recompute overlaps from actual source keys, not group flags."""
    expected = {row['materialId'] for row in prepared}
    actual, claimed_groups = {}, {}
    for item in membership:
        if (type(item) is not dict or set(item) != {'materialId', 'groupSHA256', 'partition'}
                or type(item['materialId']) is not str or item['materialId'] in actual or item['partition'] not in PARTITIONS
                or type(item['groupSHA256']) is not str or not re.fullmatch(r'[a-f0-9]{64}', item['groupSHA256'])):
            reject('MEMBERSHIP_SHAPE')
        actual[item['materialId']] = item['partition']
        claimed_groups[item['materialId']] = item['groupSHA256']
    if set(actual) != expected or len(expected) != len(prepared):
        reject('MEMBERSHIP_POPULATION')
    groups = {name: defaultdict(set) for name in GROUPS}
    for row in prepared:
        if set(row['keys']) != set(GROUPS):
            reject('GROUP_KEYS')
        for name, key in row['keys'].items():
            groups[name][key].add(actual[row['materialId']])
    overlaps = {name: sum(len(parts) > 1 for parts in values.values()) for name, values in groups.items()}
    if any(overlaps.values()):
        reject('GROUP_LEAKAGE')
    for members in component_members(prepared).values():
        expected_hash = digest(sorted(members))
        if any(claimed_groups[member] != expected_hash for member in members):
            reject('GROUP_IDENTITY_MISMATCH')
    return overlaps


def observation_membership(observations, membership, prepared):
    """Private join only: condition/method variants cannot choose a new split."""
    check_membership(prepared, membership)
    materials = {item['materialId']: item['partition'] for item in membership}
    result, seen = [], set()
    for observation in observations:
        if len(result) >= 2000000:
            reject('OBSERVATION_BOUND')
        if (type(observation) is not dict or set(observation) != {'observationId', 'materialId'}
                or type(observation['observationId']) is not str
                or not re.fullmatch(r'[A-Za-z0-9:_.@/-]{1,200}', observation['observationId'])
                or observation['observationId'] in seen or type(observation['materialId']) is not str
                or observation['materialId'] not in materials):
            reject('OBSERVATION_BINDING')
        seen.add(observation['observationId'])
        result.append({'observationId': observation['observationId'], 'materialId': observation['materialId'],
                       'partition': materials[observation['materialId']]})
    return result


def audit_records(records, policy, elements):
    validate_policy(policy)
    prepared, quarantines, target_counts, adverse_counts, seen = [], Counter(), Counter(), Counter(), set()
    raw_count = 0
    for row in records:
        raw_count += 1
        if raw_count > policy['bounds']['records']:
            reject('RECORD_BOUND')
        if type(row) is not dict or type(row.get('jid')) is not str or not re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', row['jid']):
            reject('MATERIAL_ID')
        if row['jid'] in seen:
            reject('DUPLICATE_MATERIAL_ID')
        seen.add(row['jid'])
        try:
            item = prepare_record(row, policy, elements)
        except AuditError as error:
            quarantines[error.code] += 1
            continue
        prepared.append(item)
        target_counts.update(item['finiteTargets']); adverse_counts.update(item['adverseTargets'])
    membership = draft_membership(prepared, policy)
    overlaps = check_membership(prepared, membership)
    by_id = {row['materialId']: row for row in membership}
    component_sizes = Counter(row['groupSHA256'] for row in membership)
    rows_per_partition = Counter(row['partition'] for row in membership)
    group_partitions = defaultdict(set)
    for row in membership:
        group_partitions[row['groupSHA256']].add(row['partition'])
    groups_per_partition = Counter(next(iter(values)) for values in group_partitions.values())
    key_groups = defaultdict(lambda: defaultdict(set))
    target_partition_counts = {partition: Counter() for partition in PARTITIONS}
    for row in prepared:
        partition = by_id[row['materialId']]['partition']
        target_partition_counts[partition].update(row['finiteTargets'])
        for name, key in row['keys'].items():
            key_groups[name][key].add(partition)
    reasons = []
    if raw_count != policy['source']['records']:
        reasons.append('PINNED_RECORD_COUNT_MISMATCH')
    if quarantines:
        reasons.append('QUARANTINED_SOURCE_RECORDS')
    if any(rows_per_partition[partition] == 0 or groups_per_partition[partition] < 1 for partition in PARTITIONS):
        reasons.append('EMPTY_DRAFT_PARTITION')
    if membership and max(component_sizes.values()) / len(membership) > policy['assignment']['maximumComponentFraction']:
        reasons.append('ADVERSELY_LARGE_CONNECTED_COMPONENT')
    for partition, width in policy['assignment']['partitions'].items():
        actual = rows_per_partition[partition] / len(membership) if membership else 0
        if abs(actual - width / 10000) > policy['assignment']['maximumRowFractionDeviation']:
            reasons.append('DRAFT_PARTITION_IMBALANCED')
            break
    report = {
        'schema': 1, 'state': 'diagnostic-only', 'purpose': policy['purpose'], 'policySHA256': digest(policy),
        'sourcePins': dict(policy['source']), 'sourceBinding': 'declared-policy-pin; acquisition-not-performed-or-proved-here',
        'rawRecords': raw_count, 'preparedMaterials': len(prepared), 'quarantines': dict(sorted(quarantines.items())),
        'targetStatisticsScope': 'prepared-geometry-and-source-spacegroup-only; not-full-raw-population',
        'sourceSpaceGroupLabels': len({row['spacegroup'] for row in prepared}),
        'groupCounts': {name: len(groups) for name, groups in sorted(key_groups.items())},
        'componentCount': len(component_sizes), 'largestComponentSizes': sorted(component_sizes.values(), reverse=True)[:10],
        'membershipSHA256': digest(membership),
        'partitions': {partition: {'materials': rows_per_partition[partition], 'groups': groups_per_partition[partition],
                                   'membershipSHA256': digest([row for row in membership if row['partition'] == partition]),
                                   'finiteRawTargets': dict(sorted(target_partition_counts[partition].items()))} for partition in PARTITIONS},
        'observedGroupingKeyOverlaps': overlaps,
        'prototypeAudit': {'status': 'unresolved', 'overlaps': None},
        'nearDuplicateCompletenessAudit': {'status': 'unresolved', 'overlaps': None},
        'draftAssessment': {'usable': False, 'structuralFeasibility': not reasons, 'reasons': sorted(set(reasons))},
        'rawTargetAvailability': dict(sorted(target_counts.items())), 'rawNegativeOrZeroTargets': dict(sorted(adverse_counts.items())),
        'trainingEligible': False, 'admissionEligible': False,
        'limitations': [
            'Source space-group strings are validated labels, not hypothetical prototype classifications.',
            'Proxy/exact-source-frame fingerprints are not a complete near-duplicate matcher.',
            'Unresolved prototype/matching/target conditions prohibit an admissible split receipt or training.',
            'No target values influence grouping/assignment; all targets and condition variants of one material inherit one partition.',
            'Raw negative/zero availability is retained; no clipping, unit conversion, condition imputation or model feature fitting.',
            'Future preprocessing must fit training only; selection, calibration and untouched evaluation remain distinct.',
        ],
    }
    if len(canonical(report).encode('utf-8')) > policy['bounds']['reportBytes']:
        reject('REPORT_BOUND')
    return report
