"""First-party invariant checks for the injected structural-audit contract."""
import hashlib
import importlib.util
import itertools
import math
from pathlib import Path
import unittest

MODULE_PATH = Path(__file__).with_name('structural-group-audit.py')
SPEC = importlib.util.spec_from_file_location('cd_structural_group_audit', MODULE_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError('AUDIT_MODULE_UNAVAILABLE')
AUDIT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(AUDIT)


def cohort():
    symbols = ('H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg',
               'Al', 'Si', 'P', 'S', 'Cl', 'Ar', 'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr',
               'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr',
               'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd')
    entries = []
    # Three same-chemistry/same-stoichiometry records exercise both relations.
    for index, label in enumerate(('a', 'a', 'b')):
        entries.append({
            'materialId': f'JVASP-{index + 1}',
            'role': AUDIT.ROLES[index],
            'chemistry': ('H', 'Li'),
            'composition': (('H', 1), ('Li', 1)),
            'siteCount': 2,
            'structure': {'marker': label},
        })
    element_pairs = itertools.cycle(itertools.combinations(symbols, 2))
    for left_count in range(1, 64):
        for right_count in range(left_count, 64):
            if math.gcd(left_count, right_count) != 1:
                continue
            if left_count == right_count == 1:
                continue
            left, right = next(element_pairs)
            composition = tuple(sorted(((left, left_count), (right, right_count))))
            index = len(entries)
            entries.append({
                'materialId': f'JVASP-{index + 1}',
                'role': AUDIT.ROLES[index % len(AUDIT.ROLES)],
                'chemistry': tuple(name for name, _ in composition),
                'composition': composition,
                'siteCount': sum(count for _, count in composition),
                'structure': {'marker': f'unique-{index}'},
            })
            if len(entries) == AUDIT.MAX_RECORDS:
                break
        if len(entries) == AUDIT.MAX_RECORDS:
            break
    if len(entries) != AUDIT.MAX_RECORDS:
        raise RuntimeError('SYNTHETIC_COHORT_SIZE')
    membership = [{'materialId': row['materialId'], 'role': row['role']} for row in entries]
    digest = hashlib.sha256(AUDIT._canonical(sorted(membership, key=lambda row: row['materialId']))).hexdigest()
    return entries, digest


class MarkerMatcher:
    def fit(self, left, right, *, symmetric):
        if symmetric is not True:
            raise AssertionError('exact comparison was not symmetric')
        return left['marker'] == right['marker']

    def fit_anonymous(self, left, right):
        return left['marker'] == right['marker']


class OneDirectionErrorMatcher(MarkerMatcher):
    def fit(self, left, right, *, symmetric):
        if 'b' in (left['marker'], right['marker']):
            raise RuntimeError('synthetic matcher failure')
        return super().fit(left, right, symmetric=symmetric)


class DirectionalAnonymousMatcher(MarkerMatcher):
    def fit_anonymous(self, left, right):
        return left['marker'] == 'a' and right['marker'] == 'b'


class StructuralAuditChecks(unittest.TestCase):
    def test_anonymous_same_chemistry_pairs_are_candidates(self):
        entries, _ = cohort()
        pairs, exclusions = AUDIT._candidate_pairs(entries, 'anonymous-prototype')
        same = [pair for pair in pairs if entries[pair[0]]['chemistry'] == ('H', 'Li')]
        self.assertEqual(len(same), 3)
        self.assertEqual(sum(exclusions.values()) + len(pairs), AUDIT.MAX_RELATION_PAIRS)

    def test_reduced_formula_must_match_site_count(self):
        entries, digest = cohort()
        entries[0]['composition'] = (('H', 2), ('Li', 2))
        with self.assertRaises(AUDIT.StructuralAuditError) as raised:
            AUDIT.validate_entries(entries, digest)
        self.assertEqual(raised.exception.code, 'COMPOSITION_SITE_COUNT_MISMATCH')
        entries[0]['composition'] = (('H', 1), ('Li', 1))
        entries[0]['siteCount'] = 3
        with self.assertRaises(AUDIT.StructuralAuditError) as raised:
            AUDIT.validate_entries(entries, digest)
        self.assertEqual(raised.exception.code, 'COMPOSITION_SITE_COUNT_MISMATCH')

    def test_order_invariant_edges_and_complete_nonmatch_accounting(self):
        entries, digest = cohort()
        first = AUDIT.audit(entries, MarkerMatcher(), digest, max_pair_calls=9)
        reversed_report = AUDIT.audit(list(reversed(entries)), MarkerMatcher(), digest, max_pair_calls=9)
        self.assertEqual(first, reversed_report)
        exact, anonymous = first['results']
        self.assertEqual((exact['candidatePairs'], exact['matchEdges'], exact['knownNonmatchPairs']), (3, 1, 2))
        self.assertEqual((anonymous['candidatePairs'], anonymous['matchEdges'], anonymous['knownNonmatchPairs']), (3, 1, 2))
        self.assertTrue(first['completion']['allCandidatePairsExamined'])
        for result in (exact, anonymous):
            self.assertEqual(result['attemptedPairs'] + result['unexaminedPairs'], result['candidatePairs'])
            self.assertEqual(result['knownNonmatchPairs'] + result['matchEdges'] + result['unknownPairs'], result['attemptedPairs'])

    def test_budget_accounts_for_two_anonymous_calls_and_unknowns(self):
        entries, digest = cohort()
        report = AUDIT.audit(entries, MarkerMatcher(), digest, max_pair_calls=4)
        exact, anonymous = report['results']
        self.assertEqual(exact['matcherCalls'], 3)
        self.assertEqual(anonymous['matcherCalls'], 0)
        self.assertEqual(anonymous['attemptedPairs'], 0)
        self.assertEqual(anonymous['unexaminedPairs'], anonymous['candidatePairs'])
        self.assertLessEqual(sum(row['matcherCalls'] for row in report['results']), 4)
        self.assertFalse(anonymous['zeroCrossRoleClaimAllowed'])

    def test_matcher_errors_remain_unknown_not_nonmatches(self):
        entries, digest = cohort()
        report = AUDIT.audit(entries, OneDirectionErrorMatcher(), digest, max_pair_calls=9)
        exact = report['results'][0]
        self.assertEqual(exact['unknownPairs'], 2)
        self.assertEqual(exact['knownNonmatchPairs'], 0)
        self.assertEqual(exact['matchEdges'], 1)
        self.assertEqual(exact['state'], 'incomplete-unknown')
        self.assertFalse(exact['zeroCrossRoleClaimAllowed'])

    def test_anonymous_relation_requires_both_directions(self):
        entries, digest = cohort()
        report = AUDIT.audit(entries, DirectionalAnonymousMatcher(), digest, max_pair_calls=9)
        anonymous = report['results'][1]
        self.assertEqual(anonymous['knownNonmatchPairs'], 3)
        self.assertEqual(anonymous['matchEdges'], 0)
        self.assertTrue(anonymous['zeroCrossRoleClaimAllowed'])


if __name__ == '__main__':
    unittest.main()
