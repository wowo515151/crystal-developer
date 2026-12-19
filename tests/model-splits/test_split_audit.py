"""Synthetic stdlib fixtures only. No source acquisition or model execution."""
import copy
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_split_preparation', ROOT / 'model-pipeline/split-audit.py')
AUDIT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(AUDIT)
POLICY, ELEMENTS = AUDIT.load_policy()


def record(index, species=None, sg='225'):
    species = species or ['Al', 'Al', 'O', 'O', 'O']
    return {'jid': 'JVASP-' + str(index), 'spg_number': sg,
            'atoms': {'lattice_mat': [[2, 0, 0], [0, 2, 0], [0, 0, 2]], 'elements': species,
                      'coords': [[(i % 2) / 2, ((i // 2) % 2) / 2, ((i // 4) % 2) / 2] for i in range(len(species))],
                      'cartesian': False, 'props': []},
            'optb88vdw_bandgap': 0, 'mbj_bandgap': 'na', 'n-Seebeck': -100, 'p-Seebeck': 110}


def prepared(*records):
    return [AUDIT.prepare_record(row, POLICY, ELEMENTS) for row in records]


class SplitAuditTests(unittest.TestCase):
    def test_policy_pins_and_unresolved_classifiers_cannot_be_promoted(self):
        for mutate in [lambda p: p['source'].update(archiveSHA256='a' * 64),
                       lambda p: p['grouping'].update(prototypeCompleteness='complete'),
                       lambda p: p.update(admission='available'),
                       lambda p: p['assignment'].update(maximumComponentFraction=1),
                       lambda p: p['elementTable'].update(path='../private.json')]:
            value = copy.deepcopy(POLICY)
            mutate(value)
            with self.assertRaises(AUDIT.AuditError):
                AUDIT.validate_policy(value)

    def test_canonical_string_spacegroups_are_not_lost_or_coerced(self):
        for value in ['1', '225', '230', 1, 225, 230]:
            self.assertEqual(AUDIT.spacegroup(value), int(value))
        for value in [True, False, 1.0, 0, 231, '01', '225.0', ' 225', '225 ', '+225', '2.25e2', 'na', None]:
            with self.assertRaises(AUDIT.AuditError):
                AUDIT.spacegroup(value)

    def test_ordered_counts_are_exact_and_formula_scaling_does_not_split_composition(self):
        a, b = prepared(record(1), record(2, ['Al'] * 4 + ['O'] * 6, sg=225))
        self.assertEqual(a['composition'], [('Al', 2), ('O', 3)])
        self.assertEqual(a['keys']['composition'], b['keys']['composition'])
        bad = record(3)
        bad['atoms']['props'] = [{'occupancy': 0.999999999} for _ in bad['atoms']['elements']]
        with self.assertRaises(AUDIT.AuditError):
            prepared(bad)

    def test_source_geometry_fingerprint_is_site_order_invariant_and_bounded(self):
        a = record(1)
        b = copy.deepcopy(a)
        b['jid'] = 'JVASP-2'
        b['atoms']['elements'].reverse()
        b['atoms']['coords'].reverse()
        first, second = prepared(a, b)
        self.assertEqual(first['keys']['source-geometry-fingerprint'], second['keys']['source-geometry-fingerprint'])
        for value in [float('inf'), float('nan'), True, 1000001, 10 ** 1000]:
            bad = record(3)
            bad['atoms']['coords'][0][0] = value
            with self.assertRaises(AUDIT.AuditError):
                prepared(bad)
        bad = record(4)
        bad['atoms']['lattice_mat'][2] = [0, 0, 0]
        with self.assertRaises(AUDIT.AuditError):
            prepared(bad)

    def test_cartesian_row_vector_conversion_preserves_simple_exact_frame(self):
        a = record(1, ['Al', 'O'])
        b = copy.deepcopy(a)
        b['jid'] = 'JVASP-2'
        b['atoms']['cartesian'] = True
        b['atoms']['coords'] = [[2 * x for x in row] for row in a['atoms']['coords']]
        first, second = prepared(a, b)
        self.assertEqual(first['keys']['source-geometry-fingerprint'], second['keys']['source-geometry-fingerprint'])

    def test_union_of_any_key_is_transitive_instead_of_a_composite_tuple(self):
        # A/B share chemistry despite different source symmetry. B/C share the
        # conservative symmetry/anonymous-count proxy across different chemistry.
        values = prepared(record(1, ['Al', 'O'], '1'), record(2, ['Al', 'O'], '2'), record(3, ['C', 'Si'], '2'))
        membership = AUDIT.draft_membership(values, POLICY)
        self.assertEqual(len({row['groupSHA256'] for row in membership}), 1)
        self.assertEqual(len({row['partition'] for row in membership}), 1)
        forged = copy.deepcopy(membership)
        forged[0]['partition'] = next(name for name in AUDIT.PARTITIONS if name != forged[0]['partition'])
        with self.assertRaisesRegex(AUDIT.AuditError, 'Bounded split preparation rejected'):
            AUDIT.check_membership(values, forged)

    def test_independent_leakage_audit_rejects_chemistry_proxy_or_exact_repeat_crossovers(self):
        for raw in [(record(1, ['Al', 'O'], '1'), record(2, ['Al', 'O'], '2')),
                    (record(1, ['Al', 'O'], '1'), record(2, ['C', 'Si'], '1')),
                    (record(1), record(2))]:
            values = prepared(*raw)
            forged = [{'materialId': row['materialId'], 'groupSHA256': str(index + 1) * 64,
                       'partition': AUDIT.PARTITIONS[index]} for index, row in enumerate(values)]
            with self.assertRaises(AUDIT.AuditError) as found:
                AUDIT.check_membership(values, forged)
            self.assertEqual(found.exception.code, 'GROUP_LEAKAGE')

    def test_group_identity_is_reconstructed_even_without_partition_overlap(self):
        values = prepared(record(1, ['Al', 'O'], '1'), record(2, ['Al', 'O'], '2'),
                          record(3, ['C', 'Si'], '2'))
        membership = AUDIT.draft_membership(values, POLICY)
        self.assertTrue(all(value == 0 for value in AUDIT.check_membership(values, membership).values()))
        forged = copy.deepcopy(membership)
        for row in forged:
            row['groupSHA256'] = 'a' * 64
        with self.assertRaises(AUDIT.AuditError) as found:
            AUDIT.check_membership(values, forged)
        self.assertEqual(found.exception.code, 'GROUP_IDENTITY_MISMATCH')

    def test_draft_assignment_is_order_and_target_independent(self):
        originals = [record(i + 1, [element], str(i + 1)) for i, element in enumerate(sorted(ELEMENTS)[:60])]
        values = prepared(*originals)
        first = AUDIT.draft_membership(values, POLICY)
        altered = copy.deepcopy(originals)
        for row in altered:
            row['optb88vdw_bandgap'] = 99999
            row['mbj_bandgap'] = 1
            row['n-Seebeck'] *= -1
        second = AUDIT.draft_membership(prepared(*reversed(altered)), POLICY)
        self.assertEqual(first, second)
        self.assertEqual(set(row['partition'] for row in first), set(AUDIT.PARTITIONS))
        report = AUDIT.audit_records(originals, POLICY, ELEMENTS)
        self.assertTrue(all(row['materials'] > 0 for row in report['partitions'].values()))
        self.assertFalse(report['trainingEligible'])
        self.assertFalse(report['admissionEligible'])

    def test_method_carrier_and_temperature_variants_inherit_material_partition(self):
        values = prepared(record(1), record(2, ['Si'], '227'))
        membership = AUDIT.draft_membership(values, POLICY)
        observations = [{'materialId': 'JVASP-1', 'observationId': name} for name in
                        ['optb88-gap', 'mbj-gap', 'n-Seebeck:300K', 'p-Seebeck:600K']]
        joined = AUDIT.observation_membership(observations, membership, values)
        self.assertEqual(len({row['partition'] for row in joined}), 1)
        for bad in [[{'materialId': 'JVASP-999', 'observationId': 'unknown'}], [observations[0], observations[0]]]:
            with self.assertRaises(AUDIT.AuditError):
                AUDIT.observation_membership(bad, membership, values)

    def test_adverse_giant_components_and_empty_partitions_are_not_accepted(self):
        report = AUDIT.audit_records([record(i) for i in range(1, 9)], POLICY, ELEMENTS)
        reasons = report['draftAssessment']['reasons']
        self.assertIn('ADVERSELY_LARGE_CONNECTED_COMPONENT', reasons)
        self.assertIn('EMPTY_DRAFT_PARTITION', reasons)
        self.assertFalse(report['draftAssessment']['usable'])
        self.assertIsNone(report['prototypeAudit']['overlaps'])
        self.assertIsNone(report['nearDuplicateCompletenessAudit']['overlaps'])
        self.assertEqual(report['rawNegativeOrZeroTargets']['n-Seebeck'], 8)
        self.assertEqual(report['rawNegativeOrZeroTargets']['optb88vdw_bandgap'], 8)
        self.assertNotIn('mbj_bandgap', report['rawTargetAvailability'])
        self.assertEqual(report['sourceSpaceGroupLabels'], 1)
        self.assertFalse(report['trainingEligible'])
        # Inert report has hashes/counts; no material/observation rows or values.
        text = json.dumps(report)
        self.assertNotIn('JVASP-1', text)
        self.assertNotIn('lattice_mat', text)
        self.assertFalse(AUDIT.finite_target(10 ** 1000))

    def test_duplicate_population_and_quarantine_are_explicit(self):
        with self.assertRaises(AUDIT.AuditError):
            AUDIT.audit_records([record(1), record(1)], POLICY, ELEMENTS)
        good, bad = record(1), record(2, sg='225.0')
        report = AUDIT.audit_records([good, bad], POLICY, ELEMENTS)
        self.assertEqual(report['quarantines'], {'SPACEGROUP_INVALID_OR_UNRESOLVED': 1})
        self.assertEqual(report['rawRecords'], 2)
        self.assertEqual(report['preparedMaterials'], 1)
        member = AUDIT.draft_membership(prepared(good), POLICY)
        with self.assertRaises(AUDIT.AuditError):
            AUDIT.check_membership(prepared(good), member + member)


if __name__ == '__main__':
    unittest.main()
