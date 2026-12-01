"""First-party synthetic structures only; no main/acquisition/real-label execution."""
import copy
from fractions import Fraction
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_formation_panels_tests', ROOT / 'model-pipeline/survey-formation-panels.py')
PANELS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PANELS)
POLICY = PANELS.load_policy()
SOURCE, TRAINING = PANELS.dependencies(POLICY)
BASE, ELEMENTS = PANELS.AUDIT.load_policy()
PINS = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())


def record(index, species=None, sg='225'):
    species = species or ['Al', 'Al', 'O', 'O', 'O']
    return {'jid': 'JVASP-' + str(index), 'func': 'OptB88vdW', 'spg_number': sg,
        'atoms': {'lattice_mat': [[4, 0, 0], [0, 4, 0], [0, 0, 4]], 'elements': species,
            'coords': [[(i % 4) / 4, ((i // 4) % 4) / 4, ((i // 16) % 4) / 4] for i in range(len(species))],
            'cartesian': False, 'props': []}, 'formation_energy_peratom': -2, 'ehull': 0}


def prepare(rows):
    result = [PANELS.AUDIT.prepare_record({key: row.get(key) for key in ('jid', 'spg_number', 'atoms')}, BASE, ELEMENTS) for row in rows]
    for row in result:
        row['observationSlots'] = 2
    return result


def run(rows):
    return PANELS.survey(iter(rows), POLICY, PINS, expected_records=len(rows))


def synthetic_population():
    # Fixed finite synthetic design exercises tickets; never search real rows or seeds.
    return [record(index + 1, [element, 'O'], str(sg))
            for index, (element, sg) in enumerate((element, sg)
                for element in SOURCE['domain']['elements'] if element != 'O' for sg in range(1, 25))]


class FormationPanelTests(unittest.TestCase):
    def test_policy_is_fixed_and_old_domain_seed_ratios_and_minima_are_unchanged(self):
        self.assertEqual(POLICY['assignment']['seed'], SOURCE['assignment']['seed'])
        self.assertEqual(POLICY['assignment']['axisWidths'], SOURCE['assignment']['axisWidths'])
        self.assertEqual(TRAINING['elements'], SOURCE['domain']['elements'])
        self.assertEqual(TRAINING['minimumCompositions'], {'training': 200, 'selection': 50, 'calibration': 50, 'evaluation': 50})
        for mutate in [lambda p: p['assignment'].update(seed='changed'),
                       lambda p: p['assignment']['axisWidths'].update(training=6000),
                       lambda p: p.update(fallback='broader-domain'),
                       lambda p: p['features']['modes'].append('labels')]:
            policy = copy.deepcopy(POLICY)
            mutate(policy)
            with self.assertRaises(PANELS.PanelError):
                PANELS.validate_policy(policy)

    def test_tickets_match_independent_literal_sha_and_partition_widths(self):
        prepared = prepare(synthetic_population())
        for axis, key_name in [('chemistry', 'chemistry'), ('family', 'source-symmetry-proxy')]:
            for row in prepared:
                raw = json.dumps([SOURCE['assignment']['seed'], axis, row['keys'][key_name]], sort_keys=True, separators=(',', ':')).encode()
                ticket = int(hashlib.sha256(raw).hexdigest(), 16) % 10000
                expected = 'training' if ticket < 5000 else 'selection' if ticket < 7000 else 'calibration' if ticket < 8500 else 'evaluation'
                self.assertEqual(PANELS.SURVEY.axis_partition(SOURCE, axis, row['keys'][key_name]), expected)

    def test_chemistry_panel_keeps_every_alias_without_family_intersection(self):
        prepared = prepare(synthetic_population())
        membership = PANELS.assign_membership(prepared, 'Pchem', SOURCE)
        self.assertEqual(len(membership), len(prepared))
        self.assertNotIn('purged', {row['role'] for row in membership})
        overlap = PANELS.check_membership(prepared, membership, 'Pchem', SOURCE)
        self.assertEqual(overlap['chemistry']['keysAcrossRoles'], 0)
        self.assertGreater(overlap['source-symmetry-proxy']['keysAcrossRoles'], 0)

    def test_family_bridge_purges_entire_composition_including_good_aliases(self):
        prepared = prepare(synthetic_population())
        membership = PANELS.assign_membership(prepared, 'Pfamily', SOURCE)
        self.assertEqual({row['role'] for row in membership}, {'purged'})
        overlap = PANELS.check_membership(prepared, membership, 'Pfamily', SOURCE)
        self.assertEqual(overlap['source-symmetry-proxy']['keysAcrossRoles'], 0)

    def test_family_panel_uses_one_family_role_even_when_chemistry_ticket_differs(self):
        # One polymorph per distinct composition; no family bridging or chemistry test.
        rows = [record(index + 1, [element, 'O'], '1') for index, element in enumerate(SOURCE['domain']['elements'][1:])]
        prepared = prepare(rows)
        chem = {row['materialId']: row['role'] for row in PANELS.assign_membership(prepared, 'Pchem', SOURCE)}
        family = PANELS.assign_membership(prepared, 'Pfamily', SOURCE)
        expected = PANELS.SURVEY.axis_partition(SOURCE, 'family', prepared[0]['keys']['source-symmetry-proxy'])
        self.assertEqual({row['role'] for row in family}, {expected})
        self.assertTrue(any(chem[row['materialId']] != row['role'] for row in family))
        PANELS.check_membership(prepared, family, 'Pfamily', SOURCE)

    def test_family_panel_reports_actual_chemistry_overlap_without_claiming_joint_holdout(self):
        rows = [record(index, ['Al'] + ['O'] * index, '1') for index in range(1, 21)]
        prepared = prepare(rows)
        membership = PANELS.assign_membership(prepared, 'Pfamily', SOURCE)
        self.assertGreater(len({row['role'] for row in membership}), 1)
        self.assertNotIn('purged', {row['role'] for row in membership})
        overlap = PANELS.check_membership(prepared, membership, 'Pfamily', SOURCE)
        self.assertEqual(overlap['chemistry']['keysAcrossRoles'], 1)
        self.assertEqual(overlap['source-symmetry-proxy']['keysAcrossRoles'], 0)

    def test_label_values_missingness_and_ehull_do_not_change_membership(self):
        rows = synthetic_population()
        first = run(rows)
        changed = copy.deepcopy(rows)
        for index, row in enumerate(changed):
            row['formation_energy_peratom'] = {'code-shaped-untrusted': 'ignored'}
            row['ehull'] = float('nan')
            if index % 2:
                del row['formation_energy_peratom']
        second = run(changed)
        self.assertEqual(first['crossPanelMembershipSHA256'], second['crossPanelMembershipSHA256'])
        self.assertNotEqual(first['sourceObservationSlots'], second['sourceObservationSlots'])
        for panel in PANELS.PANELS:
            self.assertEqual(first['panels'][panel]['membershipSHA256'], second['panels'][panel]['membershipSHA256'])
            self.assertEqual(first['panels'][panel]['trainingFeatureBox'], second['panels'][panel]['trainingFeatureBox'])

    def test_source_order_invariance_and_input_immutability(self):
        rows = synthetic_population()
        original = copy.deepcopy(rows)
        self.assertEqual(run(rows), run(list(reversed(rows))))
        self.assertEqual(rows, original)

    def test_reduced_scaling_and_source_frame_aliases_share_roles(self):
        rows = [record(1), record(2), record(3, ['Al'] * 4 + ['O'] * 6)]
        prepared = prepare(rows)
        self.assertEqual(len({row['keys']['composition'] for row in prepared}), 1)
        self.assertEqual(prepared[0]['keys']['source-geometry-fingerprint'], prepared[1]['keys']['source-geometry-fingerprint'])
        for panel in PANELS.PANELS:
            membership = PANELS.assign_membership(prepared, panel, SOURCE)
            self.assertEqual(len({row['role'] for row in membership}), 1)
            PANELS.check_membership(prepared, membership, panel, SOURCE)
        report = run(rows)
        self.assertEqual(report['compositionAliasRows'], 2)
        self.assertEqual(report['exactSourceFrameAliasRows'], 1)

    def test_canonical_integer_or_string_spacegroups_match_and_bad_strings_reject(self):
        rows = [record(1, sg=225), record(2, sg='225')]
        self.assertEqual(prepare(rows)[0]['keys']['source-symmetry-proxy'], prepare(rows)[1]['keys']['source-symmetry-proxy'])
        for sg in ['0225', ' 225', '231', 0, True, 1.0]:
            report = run([record(1, sg=sg)])
            self.assertEqual(report['rejectedRecords'], 1)

    def test_forged_roles_missing_or_duplicate_members_and_broken_composition_fail(self):
        prepared = prepare([record(1), record(2)])
        good = PANELS.assign_membership(prepared, 'Pchem', SOURCE)
        mutations = [good[:-1], good + [good[0]], [dict(row, role='unreviewed') for row in good]]
        forged = copy.deepcopy(good)
        forged[0]['role'] = 'evaluation' if forged[0]['role'] != 'evaluation' else 'training'
        mutations.append(forged)
        mutations.append([dict(row, role='purged') for row in good])
        for membership in mutations:
            with self.assertRaises(PANELS.PanelError):
                PANELS.check_membership(prepared, membership, 'Pchem', SOURCE)
        altered = copy.deepcopy(prepared)
        altered[0]['keys']['chemistry'] = 'a' * 64
        with self.assertRaises(PANELS.PanelError):
            PANELS.assign_membership(altered, 'Pchem', SOURCE)

    def test_conditions_inherit_verified_material_role_and_orphans_duplicates_fail(self):
        prepared = prepare([record(1), record(2, ['Mg', 'O'])])
        membership = PANELS.assign_membership(prepared, 'Pchem', SOURCE)
        observations = [{'materialId': prepared[0]['materialId'], 'observationId': 'observation:T300'},
                        {'materialId': prepared[0]['materialId'], 'observationId': 'observation:T600'}]
        result = PANELS.observation_membership(observations, prepared, membership, 'Pchem', SOURCE)
        self.assertEqual(len({row['role'] for row in result}), 1)
        for bad in [observations + [observations[0]], [dict(observations[0], materialId='JVASP-999')],
                    [dict(observations[0], observationId='https://untrusted.example/code')]]:
            with self.assertRaises(PANELS.PanelError):
                PANELS.observation_membership(bad, prepared, membership, 'Pchem', SOURCE)
        forged = [dict(row, role='purged') for row in membership]
        with self.assertRaises(PANELS.PanelError):
            PANELS.observation_membership(observations, prepared, forged, 'Pchem', SOURCE)

    def test_population_denominators_and_cross_panel_matrix_include_purges(self):
        rows = synthetic_population() + [record(999, ['Fe', 'O']), record(1000, ['Al']), record(1001, sg='bad')]
        report = run(rows)
        self.assertEqual((report['sourceRecords'], report['domainRecords'], report['outsideDomainRecords'], report['rejectedRecords']), (291, 288, 2, 1))
        self.assertEqual(report['domainCompositions'], 12)
        matrix = report['crossPanelRoleMatrix']
        self.assertEqual(sum(cell['records'] for row in matrix.values() for cell in row.values()), 288)
        self.assertEqual(sum(cell['compositions'] for row in matrix.values() for cell in row.values()), 12)
        self.assertEqual(sum(row['purged']['records'] for row in matrix.values()), 288)
        for panel in PANELS.PANELS:
            self.assertEqual(sum(row['records'] for row in report['panels'][panel]['partitions'].values()), 288)

    def test_feature_box_uses_exact_training_counts_not_holdout_expansion(self):
        prepared = prepare([record(1, ['Al', 'O']), record(2, ['Al', 'O', 'O', 'O']),
                            record(3), record(4, ['Mg', 'O'])])
        membership = [{'materialId': row['materialId'], 'role': role}
                      for row, role in zip(prepared, ['training', 'training', 'selection', 'evaluation'])]
        result = PANELS.support_estimates(prepared, membership, TRAINING)
        for mode in TRAINING['featureGrid']:
            self.assertEqual(result[mode]['roles']['selection']['withinTrainingBox'], 1)
            self.assertEqual(result[mode]['roles']['evaluation']['withinTrainingBox'], 0)
            self.assertIsNone(result[mode]['fittedAvailability'])
            self.assertIsNone(result[mode]['labelAvailability'])
        vector = PANELS.feature_vector([['Al', 2], ['O', 3]], TRAINING['elements'], 'fractions')
        self.assertEqual((vector[0], vector[1]), (Fraction(3, 5), Fraction(2, 5)))
        self.assertEqual(sum(vector), 1)
        membership[3]['role'] = 'purged'
        self.assertEqual(PANELS.support_estimates(prepared, membership, TRAINING)['fractions']['boxSHA256'], result['fractions']['boxSHA256'])

    def test_empty_and_giant_groups_never_become_model_acceptance(self):
        for rows in [[], [record(index + 1) for index in range(80)]]:
            report = run(rows)
            for panel in PANELS.PANELS:
                value = report['panels'][panel]
                self.assertFalse(value['scientificAdmission'])
                self.assertIsNone(value['modelAvailability'])
                self.assertTrue(value['emptyRetainedRoles'])
                self.assertFalse(any(item['meetsFrozenDiagnostic'] for item in value['frozenMinimaDiagnostics'].values()))
                if rows:
                    self.assertEqual(value['largestWholePopulationGroupRecords']['composition'], 80)
                else:
                    self.assertEqual(value['trainingFeatureBox']['fractions']['state'], 'training-empty-support-unknown')

    def test_finite_90_percent_rank_is_optimistic_only_and_has_exact_boundary(self):
        for count, expected_rank, finite in [(0, 1, False), (3, 4, False), (8, 9, False), (9, 9, True), (50, 46, True)]:
            result = PANELS.calibration_rank(count)
            self.assertEqual((result['rank'], result['mathematicallyFinite']), (expected_rank, finite))
            self.assertIsNone(result['actualAvailableCompositions'])
            self.assertIsNone(result['intervalHalfWidth'])
            self.assertFalse(result['coverageGuarantee'])
        for bad in [True, -1, 100001, 1.5]:
            with self.assertRaises(PANELS.PanelError):
                PANELS.calibration_rank(bad)

    def test_pin_count_duplicate_and_resource_guards_are_fatal(self):
        with self.assertRaises(PANELS.PanelError):
            PANELS.survey([record(1)], POLICY, PINS)
        with self.assertRaises(PANELS.PanelError):
            run([record(1), record(1)])
        pins = copy.deepcopy(PINS)
        pins['mapping']['latticeUnit'] = 'nm'
        with self.assertRaises(PANELS.SURVEY.SurveyError):
            PANELS.survey([], POLICY, pins, expected_records=0)
        with self.assertRaises(PANELS.PanelError):
            PANELS.composition_groups([{}] * 100001)
        with self.assertRaises(PANELS.PanelError):
            PANELS.feature_vector([['O', 10001]], TRAINING['elements'], 'fractions')
        with self.assertRaises(PANELS.PanelError):
            PANELS.feature_vector([['Fe', 1]], TRAINING['elements'], 'fractions')

    def test_report_is_bounded_metadata_and_does_not_export_ids_or_labels(self):
        rows = synthetic_population()
        report = run(rows)
        text = json.dumps(report, allow_nan=False)
        self.assertLess(len(text.encode()), POLICY['bounds']['reportBytes'])
        for forbidden in ['JVASP-', 'formation_energy_peratom', 'ehull', 'materialId', 'lattice_mat', 'coords']:
            self.assertNotIn(forbidden, text)
        self.assertFalse(report['targetValuesAccessed'])
        self.assertIsNone(report['targetFiniteAvailability'])
        self.assertFalse(report['trainingPerformed'])
        self.assertFalse(report['scientificAdmission'])


if __name__ == '__main__':
    unittest.main()
