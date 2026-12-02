"""First-party, label-blind structural edge and frozen-split audit helpers.

The matcher is injected so synthetic invariants can run without importing the
third-party matcher. No model fitting, partition reassignment, or admission lives
in this module. A future caller must derive chemistry, reduced composition and
site count from the exact species array already accepted by the first-party
source validator; these summary fields are not a substitute for validating the
complete source structure. Structure construction and matcher semantics are
proposed against the official pymatgen core API:
https://pymatgen.org/pymatgen.core.html#pymatgen.core.structure.Structure
https://pymatgen.org/pymatgen.core.html#pymatgen.core.structure_matcher.StructureMatcher
"""
from collections import Counter, defaultdict
import hashlib
import json
import math
import re
import time

ROLES = ('training', 'selection', 'calibration', 'evaluation')
MAX_RECORDS = 925
MAX_RELATION_PAIRS = MAX_RECORDS * (MAX_RECORDS - 1) // 2
MAX_TOTAL_PAIR_CALLS = MAX_RELATION_PAIRS * 3
ELEMENT = re.compile(r'[A-Z][a-z]{0,2}\Z')


class StructuralAuditError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Structural grouping audit rejected')


def reject(code):
    raise StructuralAuditError(code)


def _canonical(value):
    return json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def _sha(value):
    return hashlib.sha256(value).hexdigest()


def _relation_key(entry, relation):
    composition = entry['composition']
    counts = tuple(count for _, count in composition)
    if relation == 'same-species-near-duplicate':
        return composition
    if relation == 'anonymous-prototype':
        # Anonymous fitting maps element identities while preserving reduced
        # stoichiometric multiplicities. This prefilter is required by that
        # matcher contract; source space-group/site-count proxies are not used.
        return (len(composition), tuple(sorted(counts)))
    reject('RELATION_UNSUPPORTED')


def _candidate_pairs(entries, relation):
    buckets = defaultdict(list)
    for index, entry in enumerate(entries):
        buckets[_relation_key(entry, relation)].append(index)
    pairs = []
    excluded = Counter()
    for key in sorted(buckets):
        indexes = buckets[key]
        for offset, left in enumerate(indexes):
            for right in indexes[offset + 1:]:
                pairs.append((left, right))
    eligible_indexes = [indexes for indexes in buckets.values()]
    signature_pairs = sum(len(indexes) * (len(indexes) - 1) // 2 for indexes in eligible_indexes)
    exclusion_reason = ('reduced-composition-mismatch' if relation == 'same-species-near-duplicate'
                        else 'anonymous-stoichiometry-ratio-mismatch')
    excluded[exclusion_reason] = MAX_RELATION_PAIRS - signature_pairs
    return pairs, dict(sorted(excluded.items()))


class _Components:
    def __init__(self, count):
        self.parent = list(range(count))
        self.size = [1] * count

    def root(self, value):
        while self.parent[value] != value:
            self.parent[value] = self.parent[self.parent[value]]
            value = self.parent[value]
        return value

    def join(self, left, right):
        left, right = self.root(left), self.root(right)
        if left == right:
            return
        if self.size[left] < self.size[right]:
            left, right = right, left
        self.parent[right] = left
        self.size[left] += self.size[right]


def validate_entries(entries, expected_membership_sha256):
    if not isinstance(entries, list) or len(entries) != MAX_RECORDS:
        reject('FROZEN_COHORT_SIZE_MISMATCH')
    if not isinstance(expected_membership_sha256, str) or not re.fullmatch(r'[a-f0-9]{64}', expected_membership_sha256):
        reject('MEMBERSHIP_HASH_INVALID')
    seen = set()
    membership = []
    normalized = []
    for entry in entries:
        if type(entry) is not dict or set(entry) != {'materialId', 'role', 'chemistry', 'composition', 'siteCount', 'structure'}:
            reject('ENTRY_SHAPE_INVALID')
        material_id, role = entry['materialId'], entry['role']
        if type(material_id) is not str or not re.fullmatch(r'JVASP-[1-9][0-9]{0,9}', material_id) or material_id in seen:
            reject('MATERIAL_ID_INVALID')
        seen.add(material_id)
        if role not in ROLES:
            reject('ROLE_INVALID')
        chemistry, composition = entry['chemistry'], entry['composition']
        if type(chemistry) is not tuple or not chemistry:
            reject('CHEMISTRY_INVALID')
        if any(type(element) is not str or not ELEMENT.fullmatch(element) for element in chemistry):
            reject('CHEMISTRY_INVALID')
        if tuple(sorted(set(chemistry))) != chemistry:
            reject('CHEMISTRY_INVALID')
        if type(composition) is not tuple or not composition:
            reject('COMPOSITION_INVALID')
        parsed = []
        for pair in composition:
            if (type(pair) is not tuple or len(pair) != 2 or type(pair[0]) is not str
                    or not ELEMENT.fullmatch(pair[0]) or type(pair[1]) is not int or pair[1] <= 0):
                reject('COMPOSITION_INVALID')
            parsed.append(pair)
        if tuple(sorted(parsed)) != composition or len({name for name, _ in composition}) != len(composition):
            reject('COMPOSITION_INVALID')
        if tuple(name for name, _ in composition) != chemistry:
            reject('CHEMISTRY_COMPOSITION_MISMATCH')
        if type(entry['siteCount']) is not int or not 1 <= entry['siteCount'] <= 10000:
            reject('SITE_COUNT_INVALID')
        reduced_gcd = math.gcd(*[count for _, count in composition])
        reduced_sites = sum(count for _, count in composition)
        if reduced_gcd != 1 or entry['siteCount'] % reduced_sites != 0:
            reject('COMPOSITION_SITE_COUNT_MISMATCH')
        membership.append({'materialId': material_id, 'role': role})
        normalized.append(entry)
    actual_membership = _sha(_canonical(sorted(membership, key=lambda row: row['materialId'])))
    if actual_membership != expected_membership_sha256:
        reject('FROZEN_MEMBERSHIP_HASH_MISMATCH')
    if {entry['role'] for entry in normalized} != set(ROLES):
        reject('FROZEN_ROLE_MISSING')
    return sorted(normalized, key=lambda entry: entry['materialId'])


def _audit_relation(entries, matcher, relation, max_pair_calls, deadline):
    pairs, exclusions = _candidate_pairs(entries, relation)
    components = _Components(len(entries))
    attempted = matched = known_nonmatches = unknown = cross_role_edges = calls = 0
    edge_digest = hashlib.sha256()
    error_types = Counter()
    for left, right in pairs:
        required_calls = 1 if relation == 'same-species-near-duplicate' else 2
        if calls + required_calls > max_pair_calls or time.monotonic() >= deadline:
            break
        attempted += 1
        a, b = entries[left], entries[right]
        try:
            if relation == 'same-species-near-duplicate':
                calls += 1
                result = matcher.fit(a['structure'], b['structure'], symmetric=True)
                if type(result) is not bool:
                    unknown += 1
                    continue
                is_match = result
            else:
                # The pre-check reserves both directional operations against
                # the budget, but report only calls actually reached.
                calls += 1
                ab = matcher.fit_anonymous(a['structure'], b['structure'])
                calls += 1
                ba = matcher.fit_anonymous(b['structure'], a['structure'])
                if type(ab) is not bool or type(ba) is not bool:
                    unknown += 1
                    continue
                is_match = ab and ba
        except Exception as error:
            unknown += 1
            name = type(error).__name__
            error_types[name if re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,63}', name) else 'OtherError'] += 1
            continue
        if not is_match:
            known_nonmatches += 1
            continue
        matched += 1
        components.join(left, right)
        if a['role'] != b['role']:
            cross_role_edges += 1
        commitment = _canonical([relation, *sorted((a['materialId'], b['materialId']))])
        edge_digest.update(len(commitment).to_bytes(4, 'big'))
        edge_digest.update(commitment)
    unexamined = len(pairs) - attempted
    component_roles = defaultdict(set)
    for index, entry in enumerate(entries):
        component_roles[components.root(index)].add(entry['role'])
    cross_role_components = sum(len(roles) > 1 for roles in component_roles.values())
    complete = unexamined == 0 and unknown == 0
    return {
        'relation': relation,
        'candidatePairs': len(pairs),
        'signatureExcludedPairs': sum(exclusions.values()),
        'signatureExclusionsByReason': exclusions,
        'attemptedPairs': attempted,
        'matcherCalls': calls,
        'knownNonmatchPairs': known_nonmatches,
        'unexaminedPairs': unexamined,
        'unknownPairs': unknown,
        'matchEdges': matched,
        'crossRoleMatchEdges': cross_role_edges,
        'connectedComponents': len(component_roles),
        'componentsSpanningRoles': cross_role_components,
        'edgeCommitmentSHA256': edge_digest.hexdigest(),
        'matcherErrorTypes': dict(sorted(error_types.items())),
        'state': 'complete' if complete else 'incomplete-unknown',
        'zeroCrossRoleClaimAllowed': complete and cross_role_edges == 0,
    }


def audit(entries, matcher, membership_sha256, *, max_pair_calls=MAX_TOTAL_PAIR_CALLS, timeout_seconds=2400):
    """Compare all stoichiometry-compatible pairs without changing frozen roles.

    The caller supplies source-bound roles and an injected matcher. An incomplete
    traversal or a matcher exception is unknown, never a nonmatch. Reports omit
    source IDs and structure content; edge commitments bind observed matches.
    """
    if type(max_pair_calls) is not int or not 1 <= max_pair_calls <= MAX_TOTAL_PAIR_CALLS:
        reject('PAIR_CALL_BUDGET_INVALID')
    if type(timeout_seconds) is not int or not 1 <= timeout_seconds <= 2400:
        reject('TIME_BUDGET_INVALID')
    entries = validate_entries(entries, membership_sha256)
    deadline = time.monotonic() + timeout_seconds
    remaining = max_pair_calls
    results = []
    for relation in ('same-species-near-duplicate', 'anonymous-prototype'):
        result = _audit_relation(entries, matcher, relation, remaining, deadline)
        remaining -= result['matcherCalls']
        results.append(result)
        if time.monotonic() >= deadline or remaining <= 0:
            # Still emit candidate/exclusion counts for any relation not started.
            continue
    complete = all(result['state'] == 'complete' for result in results)
    return {
        'schemaVersion': 1,
        'kind': 'frozen-structure-grouping-audit',
        'state': 'complete' if complete else 'incomplete-unknown',
        'sourceRecordCount': len(entries),
        'cohortMembershipSHA256': membership_sha256,
        'partitionsChanged': False,
        'targetValuesUsed': False,
        'modelFittingPerformed': False,
        'scientificAdmission': False,
        'results': results,
        'completion': {
            'allCandidatePairsExamined': complete,
            'zeroCrossRoleClaimAllowed': complete and all(item['zeroCrossRoleClaimAllowed'] for item in results),
            'leakageDetected': any(item.get('crossRoleMatchEdges', 0) for item in results),
            'criteriaChanged': False,
        },
    }


def make_pymatgen_matcher():
    """Create the pinned matcher adapter only in the separately reviewed hosted job."""
    from pymatgen.core.structure_matcher import StructureMatcher

    class Adapter:
        def __init__(self):
            self.exact = StructureMatcher(ltol=0.2, stol=0.3, angle_tol=5.0, primitive_cell=True,
                                          scale=True, attempt_supercell=True, allow_subset=False)
            self.anonymous = StructureMatcher(ltol=0.2, stol=0.3, angle_tol=5.0, primitive_cell=True,
                                              scale=True, attempt_supercell=True, allow_subset=False)

        def fit(self, left, right, *, symmetric):
            if symmetric is not True:
                reject('EXACT_MATCH_MUST_BE_SYMMETRIC')
            return self.exact.fit(left, right, symmetric=True)

        def fit_anonymous(self, left, right):
            return self.anonymous.fit_anonymous(left, right)

    return Adapter()


def make_pymatgen_structure(atoms):
    """Construct from validated arrays only; never deserialize publisher objects."""
    from pymatgen.core import Structure

    if type(atoms) is not dict or set(atoms) - {'lattice_mat', 'coords', 'elements', 'abc', 'angles', 'cartesian', 'props'}:
        reject('SOURCE_ATOM_SHAPE_INVALID')
    lattice, coords, species = atoms.get('lattice_mat'), atoms.get('coords'), atoms.get('elements')
    if type(lattice) is not list or len(lattice) != 3 or type(coords) is not list or type(species) is not list:
        reject('SOURCE_GEOMETRY_SHAPE_INVALID')
    if len(coords) != len(species) or len(species) < 1 or len(species) > 10000:
        reject('SOURCE_SITE_COUNT_INVALID')
    if type(atoms.get('cartesian')) is not bool:
        reject('SOURCE_COORDINATE_CONVENTION_INVALID')
    for row in lattice:
        if type(row) is not list or len(row) != 3 or any(type(value) not in (int, float) or not math.isfinite(value) for value in row):
            reject('SOURCE_LATTICE_INVALID')
    for point in coords:
        if type(point) is not list or len(point) != 3 or any(type(value) not in (int, float) or not math.isfinite(value) for value in point):
            reject('SOURCE_COORDINATES_INVALID')
    if any(type(element) is not str or not ELEMENT.fullmatch(element) for element in species):
        reject('SOURCE_SPECIES_INVALID')
    return Structure(lattice, species, coords, validate_proximity=False, to_unit_cell=True,
                     coords_are_cartesian=atoms['cartesian'])
