"""Synthetic first-party tests only; no real source, labels or network execution."""
import copy
from decimal import Decimal, localcontext
from enum import Enum
import importlib.util
import itertools
import json
import math
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_pchem_test', ROOT / 'formation-pipeline/pchem-first-fit.py')
P = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = P
SPEC.loader.exec_module(P)
POLICY = P.load_policy()


def record(index, species, value=None):
    oxygen = species.count('O') / len(species)
    return {'jid': 'JVASP-' + str(index), 'func': 'OptB88vdW', 'spg_number': '225',
        'atoms': {'lattice_mat': [[4, 0, 0], [0, 4, 0], [0, 0, 4]], 'elements': species,
            'coords': [[i / len(species), 0, 0] for i in range(len(species))], 'cartesian': False, 'props': []},
        'formation_energy_peratom': -2 + 3 * oxygen if value is None else value}


def population():
    # Enumerate the entire finite synthetic chemistry design, never search seeds or labels.
    metals = P.RIDGE.ELEMENTS[1:]
    rows = []
    for size in (1, 2):
        for group in itertools.combinations(metals, size):
            for oxygen in (1, 2, 3, 5):
                rows.append(record(len(rows) + 1, ['O'] * oxygen + list(group)))
    return rows


def controller(rows=None):
    data = population() if rows is None else rows
    prepared, raw, membership, summary = P.collect(iter(data), POLICY, expected_records=len(data))
    return P.FirstFit(prepared, raw, membership, summary, POLICY)


def metric_row(index, target, prediction, *, complete=True, chemistry='a'):
    return {'id': str(index), 'counts': (1, 1) + (0,) * 11, 'chemistry': chemistry,
        'sourceRecords': 1, 'sourceLabelStates': {'valid': int(complete), 'missing': int(not complete), 'unknown': 0, 'malformed': 0, 'incompatible': 0},
        'target': target if complete else None, 'complete': complete,
        'prediction': {'status': 'predicted', 'value': prediction} if prediction is not None else {'status': 'abstained', 'reason': 'SYNTHETIC'}}


class PchemTests(unittest.TestCase):
    def test_policy_retires_only_this_profile_minima_without_changing_old_policy(self):
        self.assertEqual(P.RIDGE.POLICY['minimumCompositions'], {'training': 200, 'selection': 50, 'calibration': 50, 'evaluation': 50})
        self.assertNotIn('minimumCompositions', POLICY)
        self.assertEqual(POLICY['criteria'], P.RIDGE.POLICY['engineeringCriteria'])
        self.assertFalse(POLICY['populationDecision']['surveyCountsAreGates'])
        for key in ('featureGrid', 'lambdaGrid', 'criteria', 'target', 'populationDecision'):
            bad = copy.deepcopy(POLICY)
            bad[key] = {}
            with self.assertRaises(P.PchemError):
                P.validate_policy(bad)

    def test_exact_dependency_source_and_domain_pins(self):
        source = P.dependencies(POLICY)
        self.assertEqual(source['source']['records'], 93902)
        self.assertEqual(source['domain']['elements'], list(P.RIDGE.ELEMENTS))
        self.assertEqual(source['assignment']['seed'], 'jarvis-v11-oxide-diagonal-survey-20261201-1')

    def test_closed_raw_label_states_no_sign_filter_or_numeric_string_conversion(self):
        base = {'func': 'OptB88vdW'}
        self.assertEqual(P.label(base, POLICY['target']), ('missing', None))
        class Marker(Enum):
            NAN = 'NaN'
        for value in (None, 'na', 'unknown', float('nan'), float('inf'), Marker.NAN):
            self.assertEqual(P.label({**base, 'formation_energy_peratom': value}, POLICY['target']), ('unknown', None))
        for value in (True, '-2.1', {}, [], 1e101, 10 ** 1000):
            self.assertEqual(P.label({**base, 'formation_energy_peratom': value}, POLICY['target']), ('malformed', None))
        for value in (-3.0, 0.0, 4.0):
            self.assertEqual(P.label({**base, 'formation_energy_peratom': value}, POLICY['target']), ('valid', value))
        self.assertEqual(P.label({'func': 'other', 'formation_energy_peratom': -2}, POLICY['target']), ('incompatible', None))

    def test_collect_is_label_blind_and_conserves_every_source_record(self):
        rows = population()
        with patch.object(P, 'label', side_effect=AssertionError('labels accessed before freeze')):
            prepared, raw, membership, report = P.collect(rows, POLICY, expected_records=len(rows))
        self.assertEqual(report['sourceMaterials'], len(rows))
        self.assertEqual(report['domainMaterials'], len(prepared))
        self.assertEqual(set(raw), {r['materialId'] for r in membership})
        self.assertIsNone(report['actualPrototypeAudit'])

    def test_source_rejections_outside_domain_duplicate_and_record_count_guards(self):
        rows = [record(1, ['O', 'Al']), record(2, ['C']), record(3, ['O', 'Al'])]
        rows[2]['atoms']['props'] = ['unreviewed', 'unreviewed']
        _, _, _, report = P.collect(rows, POLICY, expected_records=3)
        self.assertEqual((report['domainMaterials'], report['outsideDomainMaterials'], report['structurallyRejectedMaterials']), (1, 1, 1))
        for data, n in (([rows[0], rows[0]], 2), (rows, 4)):
            with self.assertRaises(P.PchemError):
                P.collect(data, POLICY, expected_records=n)

    def test_actual_membership_ticket_and_all_variants_are_checked(self):
        rows = population()
        rows.append(record(999, ['O', 'O', 'Al', 'Al'], -1))
        prepared, raw, membership, report = P.collect(rows, POLICY, expected_records=len(rows))
        lookup = {row['materialId']: row['role'] for row in membership}
        original = next(row for row in prepared if row['materialId'] == 'JVASP-1')
        alias = next(row for row in prepared if row['materialId'] == 'JVASP-999')
        self.assertEqual(original['keys']['composition'], alias['keys']['composition'])
        self.assertEqual(lookup['JVASP-1'], lookup['JVASP-999'])
        forged = copy.deepcopy(membership)
        forged[0]['role'] = next(role for role in P.ROLES if role != forged[0]['role'])
        with self.assertRaises(P.PANELS.PanelError):
            P.FirstFit(prepared, raw, forged, report, POLICY)

    def test_composition_mean_uses_all_polymorphs_and_independent_decimal_oracle(self):
        rows = [record(1, ['O', 'Al'], -2), record(2, ['O', 'O', 'Al', 'Al'], 4), record(3, ['O', 'Al'], 1)]
        prepared, raw, _, _ = P.collect(rows, POLICY, expected_records=3)
        actual = P.composition_reference(prepared, raw, POLICY)
        with localcontext() as context:
            context.prec = 70
            expected = (Decimal(-2) + Decimal(4) + Decimal(1)) / Decimal(3)
        self.assertAlmostEqual(actual['target'], float(expected))
        self.assertEqual(actual['sourceRecords'], 3)
        self.assertEqual(actual['sourceLabelStates']['valid'], 3)

    def test_one_bad_polymorph_makes_entire_composition_unknown_without_finite_mean(self):
        for state in ('missing', 'unknown', 'malformed', 'incompatible'):
            rows = [record(1, ['O', 'Al'], -2), record(2, ['O', 'Al'], 4)]
            prepared, raw, _, _ = P.collect(rows, POLICY, expected_records=2)
            if state == 'missing':
                del raw['JVASP-2']['formation_energy_peratom']
            elif state == 'incompatible':
                raw['JVASP-2']['func'] = 'other'
            else:
                raw['JVASP-2']['formation_energy_peratom'] = None if state == 'unknown' else '4.0'
            result = P.composition_reference(prepared, raw, POLICY)
            self.assertFalse(result['complete'])
            self.assertIsNone(result['target'])
            self.assertEqual(result['sourceLabelStates'][state], 1)

    def test_fixed_eight_candidates_train_only_and_no_refit(self):
        item = controller()
        calls = []
        original = P.RIDGE.fit_candidate
        def fitted(data, mode, lam):
            calls.append((tuple(r.observation for r in data), mode, lam))
            return original(data, mode, lam)
        with patch.object(P.RIDGE, 'fit_candidate', side_effect=fitted):
            report, proposal = item.run()
        self.assertEqual(len(calls), 8)
        self.assertEqual([(mode, lam) for _, mode, lam in calls], list(itertools.product(POLICY['featureGrid'], POLICY['lambdaGrid'])))
        self.assertEqual(len({ids for ids, _, _ in calls}), 1)
        self.assertFalse(report['selectionDecision']['refit'])
        self.assertIsNotNone(proposal)
        self.assertEqual(report['selectionDecision']['fitSHA256'], proposal['fitSHA256'])

    def test_stage_order_selection_freeze_and_one_shot(self):
        item = controller()
        with self.assertRaises(P.PchemError):
            item.stage('evaluation')
        report, _ = item.run()
        self.assertTrue(all(row['state'] == 'labels-consumed-once' for row in report['stages'].values()))
        with self.assertRaises(P.PchemError):
            item.run()
        with self.assertRaises(P.PchemError):
            item.stage('calibration')

    def test_label_access_occurs_only_after_the_selected_fit_is_frozen(self):
        item = controller()
        material_role = {r['materialId']: item.roles[key] for key, group in item.groups.items() for r in group}
        original = P.label
        seen = CounterProxy()
        def guarded(row, target):
            role = material_role[row['jid']]
            if role in ('calibration', 'evaluation'):
                self.assertIsNotNone(item.selected_fit_hash)
            seen[role] += 1
            return original(row, target)
        with patch.object(P, 'label', side_effect=guarded):
            item.run()
        self.assertEqual(sum(seen.values()), len(item.raw))

    def test_evaluation_labels_do_not_change_selection_or_calibration(self):
        left, right = controller(), controller()
        for key, group in right.groups.items():
            if right.roles[key] == 'evaluation':
                for row in group:
                    right.raw[row['materialId']]['formation_energy_peratom'] += 50
        a, p = left.run()
        b, q = right.run()
        self.assertEqual(a['selectionDecision'], b['selectionDecision'])
        self.assertEqual(a['calibration'], b['calibration'])
        self.assertEqual(p['fit'], q['fit'])
        self.assertNotEqual(a['stages']['evaluation']['metrics']['mae'], b['stages']['evaluation']['metrics']['mae'])

    def test_calibration_labels_cannot_change_fit_and_failure_cannot_switch_candidate(self):
        left, right = controller(), controller()
        for key, group in right.groups.items():
            if right.roles[key] == 'calibration':
                for row in group:
                    right.raw[row['materialId']]['formation_energy_peratom'] += 50
        a, _ = left.run()
        b, _ = right.run()
        self.assertEqual(a['selectionDecision'], b['selectionDecision'])
        self.assertIn('intervalWidth', b['failedCriteria'])

    def test_selection_labels_cannot_change_any_training_preprocessing_or_fit(self):
        left, right = controller(), controller()
        for key, group in right.groups.items():
            if right.roles[key] == 'selection':
                for row in group:
                    right.raw[row['materialId']]['formation_energy_peratom'] += 2
        a, _ = left.run()
        b, _ = right.run()
        self.assertEqual([row['fitSHA256'] for row in a['selectionGrid']], [row['fitSHA256'] for row in b['selectionGrid']])

    def test_exact_selection_ties_use_first_fixed_grid_entry_without_baseline_improvement_claim(self):
        rows = population()
        for row in rows:
            row['formation_energy_peratom'] = -1
        result, _ = controller(rows).run()
        self.assertEqual(result['selectionDecision']['gridOrdinal'], 0)
        self.assertIn('baselineImprovement', result['failedCriteria'])

    def test_insufficient_actual_calibration_rank_retains_all_final_denominators_and_no_retry(self):
        item = controller()
        kept = False
        for key, group in sorted(item.groups.items()):
            if item.roles[key] == 'calibration':
                if not kept:
                    kept = True
                else:
                    for row in group:
                        item.raw[row['materialId']]['formation_energy_peratom'] = None
        result, _ = item.run()
        self.assertEqual(result['calibration']['composition']['usableGroups'], 1)
        self.assertEqual(result['calibration']['composition']['rank'], 2)
        self.assertIn('finiteCalibrationRank', result['failedCriteria'])
        self.assertEqual(result['stages']['evaluation']['state'], 'labels-consumed-once')
        self.assertEqual(result['stages']['evaluation']['potentialCompositions'], result['stages']['evaluation']['metrics']['potentialCompositions'])

    def test_training_only_constant_mean_scaling_and_equal_composition_weight(self):
        rows = (P.RIDGE.Row('a', (1, 1) + (0,) * 11, -2), P.RIDGE.Row('b', (2, 1) + (0,) * 11, 2))
        candidate = P.RIDGE.fit_candidate(rows, 'fractions', 0.1)
        self.assertEqual(candidate.fit.baseline, 0)
        self.assertAlmostEqual(candidate.fit.means[0], (0.5 + 2 / 3) / 2)
        # Every grouped mean supplies exactly one row; no composition gets polymorph-count weight.
        self.assertEqual(P.RIDGE.composition_weights(rows), (1.0, 1.0))

    def test_exact_34_composition_rank_32_and_six_chemistry_rank_seven_unavailable(self):
        self.assertEqual(P.quantile_report(list(range(34)), 34)['rank'], 32)
        self.assertEqual(P.quantile_report(list(range(34)), 34)['halfWidth'], 31)
        chemistry = P.quantile_report(list(range(6)), 6)
        self.assertEqual(chemistry['rank'], 7)
        self.assertFalse(chemistry['finiteRankAvailable'])
        self.assertIsNone(chemistry['halfWidth'])
        self.assertFalse(P.quantile_report([], 34)['finiteRankAvailable'])

    def test_calibration_unknown_compositions_exclude_whole_chemistry_max(self):
        rows = [metric_row(i, i, i + 0.2, chemistry=str(i // 2)) for i in range(20)]
        rows[0]['complete'] = False
        rows[0]['target'] = None
        result = P.calibrate(rows)
        self.assertEqual(result['composition']['usableGroups'], 19)
        self.assertEqual(result['chemistry']['potentialGroups'], 10)
        self.assertEqual(result['chemistry']['usableGroups'], 9)
        self.assertEqual(result['chemistry']['rank'], 9)

    def test_full_113_composition_6328_pair_denominator_is_never_sampled(self):
        rows = [metric_row(i, i, i) for i in range(113)]
        result = P.ranking(rows, POLICY)
        self.assertEqual(result['potentialPairs'], 6328)
        self.assertEqual(result['correct'], 6328)
        self.assertEqual(result['accuracyIncludingAbstentions'], 1)

    def test_joint_pair_accounting_unknown_abstained_below_margin_tie_and_wrong(self):
        rows = [metric_row(0, 0, 0), metric_row(1, 0.2, None), metric_row(2, 3, 0), metric_row(3, 5, -1), metric_row(4, None, 2, complete=False)]
        result = P.ranking(rows, POLICY)
        keys = ('referenceUnavailable', 'belowMarginPredicted', 'belowMarginAbstained', 'eligibleAbstained', 'eligibleTied', 'correct', 'incorrect')
        self.assertEqual(sum(result[k] for k in keys), 10)
        self.assertEqual(result['referenceUnavailable'], 4)
        self.assertEqual(result['belowMarginAbstained'], 1)
        self.assertEqual(result['eligibleAbstained'], 2)
        self.assertEqual(result['eligibleTied'], 1)
        self.assertEqual(result['incorrect'], 2)
        self.assertEqual(result['accuracyIncludingAbstentions'], 0)

    def test_metrics_full_population_availability_penalties_and_no_zero_unknown_error(self):
        rows = [metric_row(0, 1, 1.2), metric_row(1, 2, None), metric_row(2, None, 3, complete=False)]
        result = P.metrics(rows, 0, POLICY, 0.5)
        self.assertEqual((result['potentialCompositions'], result['referenceComplete'], result['predicted'], result['scored']), (3, 2, 2, 1))
        self.assertAlmostEqual(result['mae'], 0.2)
        self.assertAlmostEqual(result['penalizedMAE'], 1.1)
        self.assertEqual(result['baselineMAE'], 1.5)
        self.assertEqual(result['abstentionReasons'], {'SYNTHETIC': 1})
        self.assertFalse(P.availability(result, POLICY))
        empty = P.metrics([], 0, POLICY)
        self.assertIsNone(empty['mae'])
        self.assertIsNone(empty['baselineMAE'])

    def test_missing_selection_references_leave_calibration_and_evaluation_unattempted(self):
        item = controller()
        for key, group in item.groups.items():
            if item.roles[key] == 'selection':
                for row in group:
                    del item.raw[row['materialId']]['formation_energy_peratom']
        report, proposal = item.run()
        self.assertIsNone(proposal)
        self.assertEqual(len(report['selectionGrid']), 8)
        self.assertEqual(report['stages']['evaluation']['state'], 'unattempted')
        self.assertEqual(report['stages']['calibration']['state'], 'unattempted')

    def test_numerical_fit_failure_is_a_fixed_grid_failure_not_retry_or_fallback(self):
        item = controller()
        with patch.object(P.RIDGE, 'fit_candidate', side_effect=P.RIDGE.RidgeError('NUMERIC_OVERFLOW')) as fitting:
            report, proposal = item.run()
        self.assertEqual(fitting.call_count, 8)
        self.assertIsNone(proposal)
        self.assertTrue(all(entry['state'] == 'numerical-fit-failed' for entry in report['selectionGrid']))
        self.assertEqual(report['stages']['evaluation']['state'], 'unattempted')

    def test_sensitivity_is_deterministic_and_uses_all_fixed_predictions_without_refit(self):
        rows = [metric_row(i, i, i + 0.1, chemistry=str(i % 3)) for i in range(12)]
        with patch.object(P.RIDGE, 'fit_candidate', side_effect=AssertionError('refit')):
            a = P.sensitivity(rows, 0, POLICY, 0.2)
            b = P.sensitivity(list(reversed(rows)), 0, POLICY, 0.2)
        self.assertEqual(a, b)
        self.assertEqual(sum(row['metrics']['potentialCompositions'] for row in a['perChemistry']), 12)
        self.assertTrue(all(row['metrics']['potentialCompositions'] == 8 for row in a['leaveOneEvaluationChemistryOut']))
        self.assertFalse(a['coverageGuarantee'])

    def test_full_source_order_invariance_and_frozen_output_hash(self):
        a, proposal = controller(population()).run()
        b, other = controller(list(reversed(population()))).run()
        self.assertEqual(a, b)
        self.assertEqual(proposal, other)
        self.assertEqual(a['proposalSHA256'], P.digest(proposal))

    def test_data_proposal_has_no_native_receipt_pins_or_invented_native_hashes(self):
        report, proposal = controller().run()
        self.assertFalse(report['scientificAdmission'])
        self.assertFalse(proposal['nativeAdmission'])
        self.assertIsNone(proposal['nativeFeatureSHA256'])
        self.assertIsNone(proposal['nativeTableSHA256'])
        self.assertIsNone(proposal['nativeCoefficients'])
        self.assertEqual(proposal['weightsRightsReview'], 'pending')
        text = json.dumps({'report': report, 'proposal': proposal}, allow_nan=False)
        self.assertNotIn('JVASP-', text)
        self.assertNotIn('materialId', text)
        self.assertNotIn('atoms', text)
        self.assertNotIn('targetValues', text)

    def test_original_absolute_accuracy_baseline_interval_and_ordering_criteria_remain(self):
        rows = [metric_row(i, i, i) for i in range(30)]
        good = P.metrics(rows, 15, POLICY, 0.1)
        self.assertTrue(all(P.engineering_checks(good, 0.1, POLICY).values()))
        for key, value, failure in [('mae', 0.6, 'absoluteMAE'), ('baselineMAE', 0, 'baselineImprovement'), ('observedCoverage', 0.7, 'intervalCoverage')]:
            bad = copy.deepcopy(good)
            bad[key] = value
            self.assertFalse(P.engineering_checks(bad, 0.1, POLICY)[failure])
        self.assertFalse(P.engineering_checks(good, 1.1, POLICY)['intervalWidth'])

    def test_prediction_abstains_for_extrapolation_and_does_not_clip_teacher_values(self):
        candidate = P.RIDGE.fit_candidate((P.RIDGE.Row('a', (1, 1) + (0,) * 11, -2), P.RIDGE.Row('b', (2, 1) + (0,) * 11, -1)), 'fractions', 0.1)
        self.assertEqual(P.RIDGE.predict(candidate, (9, 1) + (0,) * 11)['status'], 'abstained')
        self.assertEqual(P.label({'func': 'OptB88vdW', 'formation_energy_peratom': 100}, POLICY['target']), ('valid', 100))

    def test_bounded_pair_work_rejects_before_enumerating_an_oversized_population(self):
        with self.assertRaises(P.PchemError) as caught:
            P.ranking([None] * 2001, POLICY)
        self.assertEqual(caught.exception.code, 'RANKING_PAIR_BOUND')


class CounterProxy(dict):
    def __missing__(self, key):
        return 0


if __name__ == '__main__':
    unittest.main()
