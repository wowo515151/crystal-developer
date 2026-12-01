"""Analytic synthetic labels/numerics only; no real source acquisition or fit."""
from copy import deepcopy
from enum import Enum
from fractions import Fraction
import importlib.util
import json
import math
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_gap_preparation_tests', ROOT / 'model-pipeline/gap-pchem-first-fit.py')
M = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = M
SPEC.loader.exec_module(M)
P = M.load_policy()


def frame(value=2, identifier='JVASP-1'):
    return {'jid': identifier, 'func': 'OptB88vdW', 'spg_number': '1', 'optb88vdw_bandgap': value,
        'atoms': {'lattice_mat': [[2, 0, 0], [0, 3, 0], [0, 0, 4]], 'elements': ['Mg', 'O'],
                  'coords': [[0, 0, 0], [0, 0, 0]], 'cartesian': False, 'props': []}}


def group(rows):
    return [{'materialId': row['jid'], 'composition': [('Mg', 1), ('O', 1)],
             'keys': {'composition': 'a' * 64, 'chemistry': 'b' * 64}} for row in rows]


def reference(rows):
    return M.composition_reference(group(rows), {row['jid']: row for row in rows}, P)


def metric_row(target=2, prediction=2, complete=True, chemistry='synthetic-chemistry'):
    return {'id': 'synthetic-row', 'chemistry': chemistry, 'sourceRecords': 1,
        'sourceLabelStates': {'valid': int(complete), 'unknown': int(not complete)},
        'target': target if complete else None, 'complete': complete, 'vector': (0.0,) * 13,
        'prediction': {'status': 'predicted', 'value': prediction} if prediction is not None
                      else {'status': 'abstained', 'reason': 'SYNTHETIC_UNAVAILABLE'}}


class Tests(unittest.TestCase):
    def rejected(self, code, work, error_type=M.GapError):
        with self.assertRaises(error_type) as found:
            work()
        self.assertEqual(found.exception.code, code)

    def test_frozen_policy_mapping_population_and_decision_scope(self):
        M.dependencies(P)
        self.assertEqual(P['population']['membershipSHA256'], '3de85431bc5d8c8df480ac008cff6c669ad48baf614c303385c37ca424738226')
        self.assertEqual(P['population']['compositions'], {'training': 197, 'selection': 97, 'calibration': 34, 'evaluation': 113})
        self.assertEqual(P['target']['field'], 'optb88vdw_bandgap')
        self.assertEqual(P['target']['unit'], 'eV')
        self.assertEqual(P['target']['gapType'], 'unresolved-fundamental-direct-optical-classification')
        self.assertIn('coarse-static-gap-screening', P['target']['purpose'])
        self.assertFalse(P['target']['temperatureTransferValidated'])
        self.assertFalse(P['target']['directAllowedGap'])
        self.assertEqual(P['target']['fineAbsorberQualification'], 'unknown')
        self.assertIn('formation-and-volume-labels', P['population']['priorExposure'])
        self.assertEqual(P['criteria'], {'minimumAvailability': .8, 'maximumMAE': 1,
            'minimumRelativeImprovement': .05, 'maximumIntervalHalfWidth': 2.5, 'minimumIntervalCoverage': .8,
            'rankingMargin': 2, 'minimumRankingPairs': 20, 'minimumRankingAccuracy': .8, 'unavailablePenalty': 5})

    def test_policy_cannot_relax_thresholds_grid_population_or_mapping(self):
        for mutate in [lambda p: p['criteria'].update(maximumMAE=5), lambda p: p['model']['widthGrid'].append(4),
                       lambda p: p['population']['compositions'].update(evaluation=1),
                       lambda p: p['target'].update(field='mbj_bandgap')]:
            changed = deepcopy(P)
            mutate(changed)
            self.rejected('GAP_POLICY_MISMATCH', lambda: M.validate_policy(changed))

    def test_valid_zero_and_finite_nonnegative_source_values_include_above20(self):
        for value in [0, -0.0, .125, 20, 20.25, 1e308]:
            state, exact, reason = M.source_gap(frame(value), P)
            self.assertEqual(state, 'valid')
            self.assertEqual(exact, Fraction(value))
            self.assertIsNone(reason)
        self.assertEqual(reference([frame(0)])['target'], 0)
        self.assertTrue(reference([frame(0)])['complete'])
        high = reference([frame(25)])
        self.assertEqual(high['target'], 25)
        self.assertEqual(high['sourceReferencesAbovePredictionSupport'], 1)

    def test_missing_nonfinite_negative_and_malformed_sources_stay_explicit(self):
        class Unknown(Enum):
            NAN = 'NaN'
        for value, state in [(None, 'unknown'), ('na', 'unknown'), (Unknown.NAN, 'unknown'),
                (float('nan'), 'unknown'), (float('inf'), 'unknown'), (-.01, 'malformed'),
                (True, 'malformed'), ('0', 'malformed'), ('NaN', 'malformed'), ({}, 'malformed')]:
            self.assertEqual(M.source_gap(frame(value), P)[0], state)
            self.assertFalse(reference([frame(value)])['complete'])
        missing = frame()
        del missing['optb88vdw_bandgap']
        self.assertEqual(M.source_gap(missing, P)[0], 'missing')
        wrong = frame()
        wrong['func'] = 'PBE'
        self.assertEqual(M.source_gap(wrong, P)[0], 'incompatible')

    def test_no_alternate_gap_or_old_target_can_fill_missing_reference(self):
        row = frame(None)
        row.update(mbj_bandgap=2, direct_gap=2, formation_energy_peratom=2, volume=2, slme=2)
        self.assertFalse(reference([row])['complete'])

    def test_every_variant_has_equal_weight_and_one_unknown_invalidates_whole_mean(self):
        rows = [frame(0, 'JVASP-1'), frame(6, 'JVASP-2')]
        before = deepcopy(rows)
        result = reference(rows)
        self.assertEqual(result['target'], 3)
        self.assertEqual(result['sourceRecords'], 2)
        self.assertEqual(result['sourceLabelStates']['valid'], 2)
        self.assertEqual(rows, before)
        rows[1]['optb88vdw_bandgap'] = None
        result = reference(rows)
        self.assertFalse(result['complete'])
        self.assertIsNone(result['target'])
        self.assertEqual(result['sourceLabelStates']['valid'], 1)
        self.assertEqual(result['sourceLabelStates']['unknown'], 1)

    def test_exact_mean_handles_extremes_without_overflow_and_preserves_binary64(self):
        self.assertEqual(reference([frame(1e308, 'JVASP-1'), frame(1e308, 'JVASP-2')])['target'], 1e308)
        rows = [frame(.1, 'JVASP-1'), frame(.2, 'JVASP-2'), frame(.3, 'JVASP-3')]
        self.assertEqual(reference(rows)['target'], float(sum((Fraction(row['optb88vdw_bandgap']) for row in rows), Fraction(0)) / 3))
        self.assertGreater(reference([frame(math.ulp(0.0))])['target'], 0)

    def test_positive_mean_underflow_never_becomes_an_invented_valid_zero(self):
        observed = reference([frame(math.ulp(0.0), 'JVASP-1'), frame(0, 'JVASP-2')])
        self.assertFalse(observed['complete'])
        self.assertIsNone(observed['target'])
        self.assertEqual(observed['referenceReason'], 'POSITIVE_REFERENCE_BINARY64_UNDERFLOW')
        self.assertEqual(observed['sourceLabelStates']['valid'], 2)
        self.assertEqual(observed['sourceReferenceRange'], {'minimum': 0, 'maximum': math.ulp(0.0)})

    def test_group_identity_and_rational_work_bounds_are_checked(self):
        rows = [frame(1, 'JVASP-1'), frame(2, 'JVASP-2')]
        grouped = group(rows)
        grouped[1]['composition'] = [('Mg', 2), ('O', 1)]
        self.rejected('COMPOSITION_GROUP_INCONSISTENT', lambda: M.composition_reference(grouped, {r['jid']: r for r in rows}, P))
        small = deepcopy(P)
        small['bounds']['rationalBits'] = 2
        self.assertEqual(M.source_gap(frame(.1), small)[2], 'SOURCE_GAP_RATIONAL_WORK_BOUND')

    def test_collector_is_gap_value_blind_and_does_not_retain_old_labels(self):
        rows = [frame(0), frame(None)]
        observed = []
        for row in rows:
            row['formation_energy_peratom'] = object()
            row['mbj_bandgap'] = object()
            prepared, raw, membership, summary = M.collect([row], P, expected_records=1)
            self.assertEqual(set(raw[row['jid']]), {'jid', 'func', 'spg_number', 'atoms', 'optb88vdw_bandgap'})
            observed.append((prepared, membership, summary))
            self.rejected('FROZEN_POPULATION_MISMATCH', lambda: M.GapFirstFit(prepared, raw, membership, summary, P), M.VOLUME.VolumeError)
        self.assertEqual(observed[0], observed[1])

    def test_composition_features_do_not_use_geometry_or_any_gap(self):
        a, b = frame(0), frame(20)
        b['atoms']['lattice_mat'][0][0] = 200
        left, right = reference([a]), reference([b])
        self.assertNotEqual(left['target'], right['target'])
        self.assertEqual(left['vector'], right['vector'])
        self.assertEqual(len(left['vector']), 13)

    def test_grid_training_only_centres_normalization_and_first_ordinal_ties(self):
        training = [{'vector': (float(x),) + (0.0,) * 12, 'target': 2, 'weight': 1.0} for x in [-2, -1, 0, 1, 2]]
        selection = [metric_row() for _ in range(3)]
        with patch.object(M.RBF, 'fit', wraps=M.RBF.fit) as spy:
            grid, choices = M.select_model(training, selection, P)
        self.assertEqual(spy.call_count, 12)
        self.assertTrue(all(call.args[0] is training for call in spy.call_args_list))
        self.assertEqual([(r['width'], r['ridge']) for r in grid], [(w, l) for w in [.5, 1, 2] for l in [.01, .1, 1, 10]])
        _, ordinal, model = min(choices, key=lambda row: (row[0], row[1]))
        self.assertEqual(ordinal, 0)
        self.assertEqual(model['input']['means'], [0.0] * 13)
        self.assertLessEqual(len(model['kernel']['centres']), 16)
        self.assertEqual(model['output']['minimum'], 0)
        self.assertEqual(model['output']['maximum'], 20)
        self.assertNotIn('scope', M.numeric_coefficients(model))

    def test_zero_predictions_are_valid_and_range_violations_abstain_without_clipping(self):
        for value in [0, 20, -1, 21]:
            training = [{'vector': [x], 'target': value, 'weight': 1.0} for x in [-1, 0, 1]]
            model = M.RBF.fit(training, requested_landmarks=2, output_bounds=(0, 20))
            row = metric_row()
            row['vector'] = (0,)
            result = M.predict_rows(model, [row])[0]['prediction']
            if 0 <= value <= 20:
                self.assertEqual(result, {'status': 'predicted', 'value': value})
            else:
                self.assertEqual(result, {'status': 'abstained', 'reason': 'OUTPUT_NUMERIC_OR_DECLARED_RANGE'})
            row['vector'] = (2,)
            self.assertEqual(M.predict_rows(model, [row])[0]['prediction']['reason'], 'INPUT_OUT_OF_SUPPORT')

    def test_all_potential_pairs_preserve_reference_unknowns_ties_and_abstentions(self):
        rows = [metric_row(0, 1), metric_row(2, None), metric_row(4, 1), metric_row(complete=False)]
        observed = M.COMMON.ranking(rows, P)
        self.assertEqual(observed['potentialPairs'], 6)
        self.assertEqual(observed['referenceUnavailable'], 3)
        self.assertEqual(observed['eligibleReferencePairs'], 3)
        self.assertEqual(observed['eligibleAbstained'], 2)
        self.assertEqual(observed['eligibleTied'], 1)
        self.assertEqual(observed['accuracyIncludingAbstentions'], 0)

    def test_penalized_score_uses_every_reference_and_full_availability_denominators(self):
        rows = [metric_row(0, 0), metric_row(2, None), metric_row(complete=False)]
        observed = M.metrics(rows, 1, P)
        self.assertEqual(observed['referenceAvailability'], 2 / 3)
        self.assertEqual(observed['scoringAvailability'], 1 / 3)
        self.assertEqual(observed['mae'], 0)
        self.assertEqual(observed['penalizedMAE'], 2.5)
        self.assertEqual(observed['baselineMAE'], 1)
        self.assertFalse(M.COMMON.availability(observed, P))
        self.assertFalse(M.COMMON.engineering_checks(observed, 0, P)['baselineImprovement'])

    def test_stable_metrics_match_common_on_ordinary_values_and_keep_huge_references(self):
        rows = [metric_row(0, 1), metric_row(4, 3), metric_row(9, None), metric_row(complete=False)]
        self.assertEqual(M.metrics(rows, 2, P, 1), M.COMMON.metrics(rows, 2, P, 1))
        extreme = M.metrics([metric_row(1e308, 0), metric_row(1e308, 20)], 2, P)
        self.assertEqual(extreme['penalizedMAE'], 1e308)
        self.assertEqual(extreme['baselineMAE'], 1e308)
        self.assertFalse(M.COMMON.engineering_checks(extreme, None, P)['absoluteMAE'])

    def test_rank32_of34_and_unavailable_chemistry_rank7_are_not_coverage_guarantees(self):
        rows = [metric_row(4, 4 - i / 100, chemistry=str(i % 6)) for i in range(1, 35)]
        observed = M.COMMON.calibrate(rows)
        self.assertEqual(observed['composition']['rank'], 32)
        self.assertEqual(observed['composition']['halfWidth'], abs(4 - (4 - .32)))
        self.assertEqual(observed['chemistry']['usableGroups'], 6)
        self.assertFalse(observed['chemistry']['finiteRankAvailable'])
        self.assertIsNone(observed['chemistry']['halfWidth'])

    def test_stage_order_single_consumption_and_selection_freeze(self):
        unit = M.GapFirstFit.__new__(M.GapFirstFit)
        rows = [frame(i, 'JVASP-' + str(i + 1)) for i in range(4)]
        unit.policy, unit.raw = P, {row['jid']: row for row in rows}
        unit.groups = {role: group([rows[i]]) for i, role in enumerate(M.ROLES)}
        unit.roles = {role: role for role in M.ROLES}
        unit.consumed, unit.selected_fit_hash = set(), None
        unit.report = {'stages': {role: {} for role in M.ROLES}}
        self.rejected('STAGE_ORDER', lambda: unit.stage('evaluation'))
        unit.stage('training')
        self.rejected('STAGE_ALREADY_CONSUMED', lambda: unit.stage('training'))
        unit.stage('selection')
        self.rejected('SELECTION_NOT_FROZEN', lambda: unit.stage('calibration'))
        unit.selected_fit_hash = 'synthetic-frozen-coefficients'
        unit.stage('calibration')
        unit.stage('evaluation')
        self.rejected('STAGE_ALREADY_CONSUMED', lambda: unit.stage('evaluation'))

    def test_synthetic_proposal_assembly_retains_failures_and_never_refits(self):
        unit = M.GapFirstFit.__new__(M.GapFirstFit)
        unit.policy, unit.consumed, unit.state, unit.selected_fit_hash = deepcopy(P), set(), 'ready', None
        unit.report = {'procedureId': P['procedureId'], 'policySHA256': M.digest(P), 'target': P['target'],
            'priorExposure': P['population']['priorExposure'], 'stages': {role: {} for role in M.ROLES}}
        stages = {role: [metric_row() for _ in range(count)] for role, count in zip(M.ROLES, [5, 3, 34, 4])}
        for i, row in enumerate(stages['training']):
            row['vector'] = (float(i - 2),) + (0.0,) * 12
        order = []
        def stage(role):
            self.assertEqual(role, M.ROLES[len(order)])
            if role in ('calibration', 'evaluation'):
                self.assertIsNotNone(unit.selected_fit_hash)
            order.append(role)
            unit.consumed.add(role)
            return deepcopy(stages[role])
        with patch.object(unit, 'stage', side_effect=stage), patch.object(M.RBF, 'fit', wraps=M.RBF.fit) as spy:
            result, proposal = unit.run()
        self.assertEqual(spy.call_count, 12)
        self.assertEqual(order, list(M.ROLES))
        self.assertEqual(result['selectionDecision']['gridOrdinal'], 0)
        self.assertFalse(result['selectionDecision']['refit'])
        self.assertEqual(result['state'], 'gap-proposal-engineering-checks-failed')
        self.assertIn('rankingPopulation', result['failedCriteria'])
        self.assertIn('rankingAccuracy', proposal['failedCriteria'])
        self.assertFalse(proposal['nativeAdmission'])
        self.assertFalse(proposal['scientificAdmission'])
        self.assertEqual(proposal['fineAbsorberQualification'], 'unknown')
        self.assertNotIn('scope', proposal['numericCoefficients'])
        self.rejected('PROCEDURE_ALREADY_CONSUMED', unit.run)

    def test_engineering_thresholds_count_missing_predictions_and_interval_failures(self):
        rows = [metric_row(0, 4), metric_row(4, 0)]
        checks = M.COMMON.engineering_checks(M.metrics(rows, 2, P, .1), 3, P)
        for key in ['absoluteMAE', 'baselineImprovement', 'rankingAccuracy', 'rankingPopulation', 'intervalWidth', 'intervalCoverage']:
            self.assertFalse(checks[key])

    def test_envelope_binds_exact_numeric_data_and_run_identity_before_bounded_write(self):
        report = {'sourceRepository': 'synthetic-owner/fixture', 'sourceCommit': 'a' * 40,
                  'sourceRef': 'refs/heads/synthetic', 'workflowRunId': '1', 'workflowRunAttempt': '1'}
        proposal = {'numeric': [0, 1, 20], 'nativeAdmission': False}
        value = json.loads(M.proposal_envelope(report, proposal, P))
        self.assertTrue(all(value[key] == item for key, item in report.items()))
        self.assertEqual(value['proposalSHA256'], M.digest(proposal))
        self.assertEqual(value['proposal'], proposal)
        small = deepcopy(P)
        small['bounds']['proposalBytes'] = 1
        self.rejected('PROPOSAL_ENVELOPE_BOUND', lambda: M.proposal_envelope(report, proposal, small))

    def test_manual_workflow_has_no_new_dependencies_or_raw_source_artifacts(self):
        workflow = (ROOT / '.github/workflows/gap-pchem.yml').read_text()
        for value in ['workflow_dispatch:', 'github.run_attempt == 1', 'contents: read', 'persist-credentials: false',
                      'gap-pchem-evidence/report.json', 'gap-pchem-evidence/proposal.json']:
            self.assertIn(value, workflow)
        self.assertNotIn('pip ', workflow)
        self.assertNotIn('npm ', workflow)
        controller = (ROOT / 'model-pipeline/gap-pchem-first-fit.py').read_text()
        self.assertIn('controller.assert_hosted(pins)', controller)
        self.assertNotIn('traceback.format_exc', controller)
        self.assertNotIn('record[\'formation_energy_peratom\']', controller)
        self.assertNotIn('VOLUME.VolumeFirstFit(', controller)


if __name__ == '__main__':
    unittest.main()
