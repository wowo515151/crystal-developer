"""Synthetic stdlib-only fixtures; never call main or acquire any source."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_formation_survey_tests', ROOT / 'model-pipeline/survey-formation.py')
SURVEY = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SURVEY)
POLICY = SURVEY.load_policy()
PINS = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())
BASE, ELEMENTS = SURVEY.AUDIT.load_policy()


def record(index, species=None, sg='225'):
    species = species or ['Al', 'Al', 'O', 'O', 'O']
    return {'jid': 'JVASP-' + str(index), 'func': 'OptB88vdW', 'spg_number': sg,
        'atoms': {'lattice_mat': [[4, 0, 0], [0, 4, 0], [0, 0, 4]], 'elements': species,
            'coords': [[(i % 4) / 4, ((i // 4) % 4) / 4, ((i // 16) % 4) / 4] for i in range(len(species))],
            'cartesian': False, 'props': []},
        'formation_energy_peratom': -2, 'optb88vdw_bandgap': 0, 'ehull': 100}


def prepare(rows):
    return [SURVEY.AUDIT.prepare_record({key: row.get(key) for key in ('jid', 'spg_number', 'atoms')}, BASE, ELEMENTS) for row in rows]


def run(rows, **options):
    return SURVEY.survey(iter(rows), POLICY, PINS, expected_records=len(rows), **options)


def synthetic_families():
    # Fixed seed and bounded hand-authored synthetic domains, not a source/seed search.
    rows = []
    for element in ['Al', 'Si', 'Mg', 'Ca', 'Sr', 'Ba', 'Ti', 'Zr', 'Zn', 'Ga', 'In', 'Sn']:
        for sg in range(1, 25):
            rows.append(record(len(rows) + 1, [element, 'O'], str(sg)))
    return prepare(rows)


class FormationSurveyTests(unittest.TestCase):
    def test_fixed_policy_rejects_seed_ratio_domain_pin_and_scope_changes(self):
        for mutate in [lambda p: p['assignment'].update(seed='another-seed'),
                       lambda p: p['assignment']['axisWidths'].update(training=6000),
                       lambda p: p['domain']['elements'].append('Fe'),
                       lambda p: p['source'].update(archiveSHA256='a' * 64),
                       lambda p: p.update(scope='train-and-admit')]:
            value = copy.deepcopy(POLICY)
            mutate(value)
            with self.assertRaises(SURVEY.SurveyError):
                SURVEY.validate_policy(value)

    def test_assignment_matches_independent_canonical_hash_ticket(self):
        for axis in ('chemistry', 'family'):
            for value in range(20):
                key = hashlib.sha256(str(value).encode()).hexdigest()
                raw = json.dumps([POLICY['assignment']['seed'], axis, key], sort_keys=True, separators=(',', ':')).encode()
                ticket = int(hashlib.sha256(raw).hexdigest(), 16) % 10000
                expected = 'training' if ticket < 5000 else 'selection' if ticket < 7000 else 'calibration' if ticket < 8500 else 'evaluation'
                self.assertEqual(SURVEY.axis_partition(POLICY, axis, key), expected)
        with self.assertRaises(SURVEY.SurveyError):
            SURVEY.axis_partition(POLICY, 'unreviewed-axis', 'a' * 64)

    def test_source_count_and_duplicate_id_are_fatal_not_silent_quarantines(self):
        with self.assertRaises(SURVEY.SurveyError) as found:
            SURVEY.survey([record(1)], POLICY, PINS)
        self.assertEqual(found.exception.code, 'PINNED_RECORD_COUNT_MISMATCH')
        with self.assertRaises(SURVEY.SurveyError) as found:
            run([record(1), record(1)])
        self.assertEqual(found.exception.code, 'DUPLICATE_MATERIAL_ID')

    def test_domain_requires_oxygen_two_or_three_elements_and_exact_allowlist(self):
        rows = [record(1, ['Al', 'O']), record(2, ['Al', 'Si', 'O']), record(3, ['Al']),
                record(4, ['Al', 'Si']), record(5, ['O']), record(6, ['Fe', 'O']),
                record(7, ['Al', 'Si', 'Ti', 'O'])]
        report = run(rows)
        self.assertEqual(report['domainRecords'], 2)
        self.assertEqual(report['outsideDomainRecords'], 5)
        self.assertEqual(report['rejectedRecords'], 0)
        self.assertEqual(report['sourceRecords'], 7)

    def test_unit_occupancy_functional_and_geometry_reject_without_guessing(self):
        for mutate in [lambda r: r['atoms'].update(lattice_unit='nm'),
                       lambda r: r['atoms'].update(props=[{'occupancy': 0.5}] * 5),
                       lambda r: r.update(func='PBE'),
                       lambda r: r['atoms']['lattice_mat'].__setitem__(2, [0, 0, 0]),
                       lambda r: r['atoms']['coords'][0].__setitem__(0, float('nan'))]:
            row = record(1)
            mutate(row)
            report = run([row])
            self.assertEqual(report['rejectedRecords'], 1)
            self.assertEqual(report['domainRecords'], 0)
        pins = copy.deepcopy(PINS)
        pins['mapping']['latticeUnit'] = 'nm'
        with self.assertRaises(SURVEY.SurveyError):
            SURVEY.survey([], POLICY, pins, expected_records=0)

    def test_spacegroup_strings_are_strict_and_invalids_stay_rejected(self):
        for value in ['1', '225', '230', 1, 225, 230]:
            self.assertEqual(run([record(1, sg=value)])['domainRecords'], 1)
        for value in [True, 1.0, 0, 231, '01', ' 225', '225.0', 'na']:
            report = run([record(1, sg=value)])
            self.assertEqual(report['rejections'], {'SPACEGROUP_INVALID_OR_UNRESOLVED': 1})

    def test_cross_axis_bridge_purges_whole_composition_instead_of_transitive_merge(self):
        values = synthetic_families()
        retained = next(item for item in values if SURVEY.axis_partition(POLICY, 'chemistry', item['keys']['chemistry']) == SURVEY.axis_partition(POLICY, 'family', item['keys']['source-symmetry-proxy']))
        bridge = next(item for item in values if item['keys']['composition'] == retained['keys']['composition'] and SURVEY.axis_partition(POLICY, 'family', item['keys']['source-symmetry-proxy']) != SURVEY.axis_partition(POLICY, 'chemistry', item['keys']['chemistry']))
        self.assertEqual(SURVEY.assign_membership([retained], POLICY)[0]['state'], 'retained')
        combined = SURVEY.assign_membership([retained, bridge], POLICY)
        self.assertTrue(all(item['state'] == 'purged' and item['partition'] is None for item in combined))
        self.assertTrue(all(value == 0 for value in SURVEY.check_membership([retained, bridge], combined, POLICY).values()))

    def test_formula_scaling_aliases_and_exact_source_frame_duplicates_stay_together(self):
        a = record(1)
        b = record(2, ['Al'] * 4 + ['O'] * 6)
        c = copy.deepcopy(a)
        c['jid'] = 'JVASP-3'
        values = prepare([a, b, c])
        self.assertEqual(len({item['keys']['composition'] for item in values}), 1)
        membership = SURVEY.assign_membership(values, POLICY)
        self.assertEqual(len({(item['state'], item['partition']) for item in membership}), 1)
        report = run([a, b, c])
        self.assertEqual(report['compositionAliasRows'], 2)
        self.assertEqual(report['exactSourceFrameAliasRows'], 1)

    def test_independent_audit_rejects_forged_partition_purge_missing_and_duplicate_members(self):
        values = prepare([record(1), record(2)])
        original = SURVEY.assign_membership(values, POLICY)
        bad = copy.deepcopy(original)
        bad[0] = {**bad[0], 'state': 'retained', 'partition': next(name for name in SURVEY.PARTITIONS if name != bad[0]['partition'])}
        for membership in [bad, original[:-1], original + original[:1]]:
            with self.assertRaises(SURVEY.SurveyError):
                SURVEY.check_membership(values, membership, POLICY)

    def test_false_purge_of_a_retained_group_is_rejected_independently(self):
        item = next(item for item in synthetic_families() if SURVEY.axis_partition(POLICY, 'chemistry', item['keys']['chemistry']) == SURVEY.axis_partition(POLICY, 'family', item['keys']['source-symmetry-proxy']))
        forged = [{'materialId': item['materialId'], 'state': 'purged', 'partition': None}]
        with self.assertRaises(SURVEY.SurveyError) as found:
            SURVEY.check_membership([item], forged, POLICY)
        self.assertEqual(found.exception.code, 'DIAGONAL_OR_ALIAS_DISPOSITION_MISMATCH')

    def test_all_method_carrier_temperature_observation_variants_inherit_disposition(self):
        values = prepare([record(1)])
        membership = SURVEY.assign_membership(values, POLICY)
        observations = [{'materialId': 'JVASP-1', 'observationId': name} for name in
                        ['optb88-gap', 'mbj-gap', 'n-Seebeck:300K', 'p-Seebeck:600K']]
        result = SURVEY.observation_membership(observations, values, membership, POLICY)
        self.assertEqual({(item['state'], item['partition']) for item in result}, {(membership[0]['state'], membership[0]['partition'])})
        for bad in [observations + observations[:1], [{'materialId': 'JVASP-999', 'observationId': 'missing'}],
                    [{**observations[0], 'partition': 'training'}]]:
            with self.assertRaises(SURVEY.SurveyError):
                SURVEY.observation_membership(bad, values, membership, POLICY)

    def test_order_site_order_and_every_target_value_are_assignment_independent(self):
        rows = [record(1), record(2, ['Si', 'O'], '1'), record(3, ['Ca', 'Al', 'O'], '2')]
        original = run(rows)
        changed = copy.deepcopy(rows)
        for row in changed:
            for field in POLICY['observationFields']:
                if field in row:
                    row[field] = {'unusable': 'arbitrary nonnumeric label ignored'}
            row['atoms']['elements'].reverse()
            row['atoms']['coords'].reverse()
        self.assertEqual(original, run(list(reversed(changed))))

    def test_missing_or_nonfinite_target_slots_never_change_membership(self):
        original = [record(1), record(2, ['Si', 'O'], '1')]
        changed = copy.deepcopy(original)
        del changed[0]['formation_energy_peratom']
        changed[0]['slme'] = float('nan')
        changed[1]['ehull'] = float('inf')
        a, b = run(original), run(changed)
        self.assertEqual(a['membershipSHA256'], b['membershipSHA256'])
        for field in ['domainRecords', 'retainedRecords', 'purgedRecords', 'implementedKeyOverlaps']:
            self.assertEqual(a[field], b[field])

    def test_empty_partitions_and_unresolved_audits_are_observations_not_training_ban(self):
        report = run([])
        self.assertEqual(report['emptyPartitions'], list(SURVEY.PARTITIONS))
        self.assertEqual(report['actualPrototypeAudit'], {'state': 'unresolved', 'overlaps': None})
        self.assertFalse(report['trainingPerformed'])
        self.assertFalse(report['scientificAdmission'])
        self.assertNotIn('trainingEligible', report)

    def test_aggregate_only_report_and_observation_accounting(self):
        rows = [record(1), record(2, ['Fe', 'O']), record(3, sg='na')]
        report = run(rows)
        self.assertEqual(report['sourceObservationSlots'], 9)
        self.assertEqual(report['sourceObservationSlots'], report['rejectedObservationSlots'] + report['outsideDomainObservationSlots'] + report['purgedObservationSlots'] + sum(value['observationSlots'] for value in report['partitions'].values()))
        text = json.dumps(report, allow_nan=False)
        for forbidden in ['JVASP-', 'lattice_mat', 'coords', 'formation_energy_peratom', 'source prose', 'weights']:
            self.assertNotIn(forbidden, text)


if __name__ == '__main__':
    unittest.main()
