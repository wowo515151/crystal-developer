"""Synthetic source shapes only; no data acquisition, real labels, features or fit."""
from copy import deepcopy
from enum import Enum
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_nch_survey_tests', ROOT / 'model-pipeline/n-chalcogen-survey.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
P = M.load_policy()
PINS = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())


def frame(index=1, species=None, value=1, sg='1'):
    species = ['Ga', 'N'] if species is None else species
    return {'jid': 'JVASP-' + str(index), 'func': 'OptB88vdW', 'spg_number': sg,
        'atoms': {'lattice_mat': [[4, 0, 0], [0, 4, 0], [0, 0, 4]], 'elements': species,
            'coords': [[i / 16, 0, 0] for i in range(len(species))], 'cartesian': False, 'props': []},
        'formation_energy_peratom': value, 'optb88vdw_bandgap': value}


def collect(rows):
    return M.collect(iter(rows), P, PINS, expected_records=len(rows))


def summary(rows):
    # Algebra/aggregation fixture only. The real entry point also requires the
    # exact old exposed cohort/source count binding, independently tested below.
    return M.aggregate(collect(rows), P)


class Tests(unittest.TestCase):
    def rejected(self, code, work):
        with self.assertRaises(M.SurveyError) as found:
            work()
        self.assertEqual(found.exception.code, code)

    def test_policy_freezes_distinct_domain_seed_exposure_and_availability_scope(self):
        M.dependencies(P, PINS)
        self.assertEqual(P['domain']['elements'], ['N', 'O', 'S', 'Se', 'Te', 'Al', 'Si', 'Mg', 'Ca', 'Zn', 'Ga', 'In', 'Sn'])
        self.assertEqual(P['domain']['requiredAny'], ['N', 'S', 'Se', 'Te'])
        self.assertEqual((P['domain']['minimumElements'], P['domain']['maximumElements']), (2, 4))
        self.assertEqual(P['assignment']['seed'], 'jarvis-v11-n-chalcogen-availability-20261201-1')
        self.assertEqual(P['assignment']['axisWidths'], {'training': 5000, 'selection': 2000, 'calibration': 1500, 'evaluation': 1500})
        self.assertEqual(P['assignment']['panel'], 'Pchem')
        self.assertEqual(P['oldExposure']['compositions'], 441)
        self.assertEqual(P['priorReferenceExposure']['publicJarvisRecords'], 143)
        self.assertIn('unknown', P['priorReferenceExposure']['overlapAudit'])
        self.assertFalse(P['priorReferenceExposure']['freshUnseenPopulationClaim'])
        self.assertEqual(set(P['oldExposure']['history']), {'formation', 'volume', 'staticGap'})

    def test_policy_rejects_reseed_domain_changes_and_target_availability_filtering(self):
        for mutate in [lambda p: p['assignment'].update(seed='search-another'),
                lambda p: p['domain']['elements'].append('Ti'),
                lambda p: p['domain'].update(minimumElements=1),
                lambda p: p['domain'].update(requiredAny=['O']),
                lambda p: p['assignment'].update(panel='Pfamily'),
                lambda p: p['availability'].update(scalar='positive-only')]:
            changed = deepcopy(P)
            mutate(changed)
            self.rejected('SURVEY_POLICY_MISMATCH', lambda: M.validate_policy(changed))

    def test_domain_requires_anchor_two_to_four_and_declared_elements(self):
        for species in [['Ga', 'N'], ['Zn', 'S'], ['In', 'Se'], ['Sn', 'Te'], ['Ga', 'N', 'O', 'S']]:
            self.assertTrue(M.in_domain(set(species), P['domain']))
        for species in [['N'], ['Ga', 'O'], ['Ga', 'N', 'O', 'S', 'Se'], ['Ti', 'N']]:
            self.assertFalse(M.in_domain(set(species), P['domain']))

    def test_old_entire_cohort_is_explicitly_excluded_and_never_overlaps_new_domain(self):
        rows = [frame(1, ['Mg', 'O']), frame(2, ['Ga', 'N']), frame(3, ['Si']), frame(4, ['Ti', 'N'])]
        population = collect(rows)
        self.assertEqual((len(population['old']), len(population['prepared']), population['outsideDomainRecords']), (1, 1, 2))
        observed = M.aggregate(population, P)
        self.assertEqual(observed['excludedOldExposedRecords'], 1)
        self.assertEqual(observed['excludedOldExposedCompositions'], 1)
        self.assertEqual(observed['oldExposedCompositionOverlap'], 0)
        self.assertEqual(observed['sourceRecords'], 4)
        self.assertFalse(observed['freshUnseenPopulationClaim'])
        self.rejected('EXPOSED_COHORT_BINDING_MISMATCH', lambda: M.old_binding(population, P))

    def test_old_labels_are_never_touched_when_excluding_cohort(self):
        row = frame(species=['Mg', 'O'], value=object())
        with patch.object(M, 'classify', side_effect=AssertionError('Old label access')):
            population = collect([row])
        self.assertEqual(population['statuses'], {})
        self.assertEqual(len(population['old']), 1)

    def test_finite_presence_has_no_sign_zero_magnitude_or_value_dependence(self):
        observed = [summary([frame(value=value)]) for value in [-1e100, -1, 0, 1, 20, 1e308]]
        self.assertTrue(all(item == observed[0] for item in observed))
        state = observed[0]['fieldAvailability']['optb88vdw_bandgap']
        self.assertEqual(state['availableRecords'], 1)
        self.assertEqual(state['allVariantsAvailableCompositions'], 1)

    def test_missing_markers_scalar_types_and_nonfinite_states_are_explicit(self):
        class Missing(Enum):
            NAN = 'NaN'
        for value, state in [(None, 'unknown'), ('na', 'unknown'), (Missing.NAN, 'source-nonfinite'),
                (float('nan'), 'nonfinite-number'), (float('inf'), 'nonfinite-number'),
                (True, 'boolean'), ('1', 'string'), ({'unreviewed': 3}, 'object')]:
            self.assertEqual(M.classify(value, P), state)
            self.assertEqual(summary([frame(value=value)])['fieldAvailability']['optb88vdw_bandgap']['availableRecords'], 0)
        row = frame()
        del row['optb88vdw_bandgap']
        self.assertEqual(summary([row])['fieldAvailability']['optb88vdw_bandgap']['states']['absent'], 1)

    def test_array_shape_classification_never_qualifies_a_scalar_target(self):
        for value, state in [([], 'empty-array'), ([1, 2], 'finite-vector'), ([[1, 2], [3, 4]], 'finite-matrix'),
                ([[[1]]], 'finite-array'), ([1, float('nan')], 'nonfinite-array'), ([1, 'na'], 'nonnumeric-array'),
                ([[1], [2, 3]], 'nonnumeric-array'), ([[[1], [1, 2]], [[3], [3, 4]]], 'nonnumeric-array')]:
            self.assertEqual(M.classify(value, P), state)
            report = summary([frame(value=value)])
            self.assertEqual(report['fieldAvailability']['optb88vdw_bandgap']['availableRecords'], 0)
            M.report_text(report, P)
        self.assertEqual(M.classify([0] * 1025, P), 'array-work-bound')
        self.assertEqual(M.classify([[[[[[1]]]]]], P), 'array-work-bound')

    def test_one_missing_variant_invalidates_whole_composition_availability(self):
        rows = [frame(1, value=1), frame(2, value=None)]
        report = summary(rows)
        field = report['fieldAvailability']['optb88vdw_bandgap']
        self.assertEqual(field['records'], 2)
        self.assertEqual(field['availableRecords'], 1)
        self.assertEqual(field['compositions'], 1)
        self.assertEqual(field['allVariantsAvailableCompositions'], 0)
        self.assertEqual(field['incompleteCompositions'], 1)
        self.assertEqual(report['compositionAliasRows'], 1)
        self.assertEqual(report['exactSourceFrameAliasRows'], 1)
        volume = report['fieldAvailability'][P['volumeInputKey']]
        self.assertEqual(volume['allVariantsAvailableCompositions'], 1)

    def test_structural_projection_does_not_allow_targets_to_change_tickets(self):
        a, b = frame(value=1), frame(value=None)
        left, right = collect([a]), collect([b])
        self.assertEqual(left['prepared'], right['prepared'])
        self.assertEqual(left['prepared'][0]['finiteTargets'], [])
        self.assertEqual(left['prepared'][0]['adverseTargets'], [])
        first = M.PANELS.assign_membership(left['prepared'], 'Pchem', P)
        second = M.PANELS.assign_membership(right['prepared'], 'Pchem', P)
        self.assertEqual(first, second)

    def test_tickets_match_independent_literal_sha_and_all_variants_stay_together(self):
        rows = [frame(1, ['Ga', 'N'], sg='1'), frame(2, ['Ga', 'N'], sg='2'), frame(3, ['Ga', 'Ga', 'N'], sg='3')]
        prepared = collect(rows)['prepared']
        membership = M.PANELS.assign_membership(prepared, 'Pchem', P)
        ticket = int(hashlib.sha256(json.dumps([P['assignment']['seed'], 'chemistry', prepared[0]['keys']['chemistry']],
            sort_keys=True, separators=(',', ':')).encode()).hexdigest(), 16) % 10000
        expected = 'training' if ticket < 5000 else 'selection' if ticket < 7000 else 'calibration' if ticket < 8500 else 'evaluation'
        self.assertTrue(all(row['role'] == expected for row in membership))
        M.PANELS.check_membership(prepared, membership, 'Pchem', P)

    def test_aggregate_counts_conserve_records_compositions_and_status_denominators(self):
        rows = [frame(index + 1, [element, 'N']) for index, element in enumerate(['Ga', 'In', 'Al', 'Si', 'Mg', 'Ca', 'Zn', 'Sn'])]
        report = summary(rows)
        self.assertEqual(sum(role['records'] for role in report['partitions'].values()), 8)
        self.assertEqual(sum(role['compositions'] for role in report['partitions'].values()), 8)
        for field in report['fieldAvailability'].values():
            self.assertEqual(sum(field['states'].values()), 8)
            self.assertEqual(field['allVariantsAvailableCompositions'] + field['incompleteCompositions'], 8)
        self.assertFalse(report['trainingPerformed'])
        self.assertFalse(report['featuresPrepared'])
        self.assertFalse(report['targetSignsOrRangesInspected'])
        self.assertEqual(report['actualPrototypeAudit']['state'], 'unknown')
        self.assertEqual(report['arbitraryEquivalenceAudit']['state'], 'unknown')

    def test_duplicate_ids_invalid_structures_and_source_count_mismatch_reject_or_account(self):
        self.rejected('DUPLICATE_MATERIAL_ID', lambda: collect([frame(), frame()]))
        self.rejected('PINNED_RECORD_COUNT_MISMATCH', lambda: M.collect([frame()], P, PINS, expected_records=2))
        row = frame()
        row['atoms']['props'] = [.5, 1]
        population = collect([row])
        self.assertEqual(population['rejections'], {'OCCUPANCY_OR_SITE_METADATA_UNREVIEWED': 1})
        self.assertEqual(population['prepared'], [])

    def test_metadata_encoder_rejects_arrays_floats_raw_rows_and_oversize(self):
        for value in [[1, 2], 1.25, float('nan')]:
            self.rejected('REPORT_NONCOUNT_OR_ARRAY_VALUE', lambda: M.report_text({'unsafe': value}, P))
        self.rejected('REPORT_STRING_BOUND', lambda: M.report_text({'unsafe': 'x' * 513}, P))
        self.rejected('REPORT_STRING_BOUND', lambda: M.report_text({'unsafe': 'source\nprose'}, P))
        small = deepcopy(P)
        small['bounds']['reportBytes'] = 1
        self.rejected('METADATA_REPORT_BOUND', lambda: M.report_text({'count': 1}, small))
        text = M.report_text(summary([frame(value=123.456)]), P)
        self.assertNotIn('123.456', text)
        self.assertNotIn('JVASP-', text)
        self.assertNotIn('lattice_mat', text)

    def test_manual_hosted_workflow_is_one_attempt_no_dependencies_fit_or_raw_artifacts(self):
        workflow = (ROOT / '.github/workflows/n-chalcogen-survey.yml').read_text()
        for value in ['workflow_dispatch:', 'github.run_attempt == 1', 'contents: read', 'persist-credentials: false',
                      'n-chalcogen-survey-evidence/report.json']:
            self.assertIn(value, workflow)
        self.assertNotIn('pip ', workflow)
        self.assertNotIn('npm ', workflow)
        self.assertNotIn('proposal.json', workflow)
        controller = (ROOT / 'model-pipeline/n-chalcogen-survey.py').read_text()
        self.assertIn('controller.assert_hosted(pins)', controller)
        self.assertNotIn('traceback', controller)
        self.assertNotIn('RBF.fit', controller)
        self.assertNotIn('composition-descriptors.py', controller)


if __name__ == '__main__':
    unittest.main()
