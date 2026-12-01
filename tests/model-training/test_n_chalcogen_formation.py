"""Synthetic signed labels and table-equivalence checks only; no real source fit."""
from copy import deepcopy
from enum import Enum
from fractions import Fraction
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_nch_formation_tests', ROOT / 'model-pipeline/n-chalcogen-formation-first-fit.py')
M = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = M
SPEC.loader.exec_module(M)
P = M.load_policy()
PINS = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())


def frame(index=1, value=-2, species=None):
    species = ['Ga', 'N'] if species is None else species
    return {'jid': 'JVASP-' + str(index), 'func': 'OptB88vdW', 'spg_number': '1',
        'formation_energy_peratom': value, 'optb88vdw_bandgap': object(),
        'atoms': {'lattice_mat': [[4, 0, 0], [0, 4, 0], [0, 0, 4]], 'elements': species,
                  'coords': [[i / 16, 0, 0] for i in range(len(species))], 'cartesian': False, 'props': []}}


def group(rows):
    return [{'materialId': row['jid'], 'composition': [('Ga', 1), ('N', 1)],
             'keys': {'composition': 'a' * 64, 'chemistry': 'b' * 64}} for row in rows]


def reference(rows):
    return M.composition_reference(group(rows), {row['jid']: row for row in rows}, P)


def metric_row(target=-2, prediction=-2, complete=True, chemistry='synthetic'):
    return {'id': 'synthetic', 'chemistry': chemistry, 'sourceRecords': 1,
        'sourceLabelStates': {'valid': int(complete), 'unknown': int(not complete)},
        'complete': complete, 'target': target if complete else None, 'vector': (0.0,) * 26,
        'prediction': {'status': 'predicted', 'value': prediction} if prediction is not None
            else {'status': 'abstained', 'reason': 'SYNTHETIC_UNAVAILABLE'}}


class Tests(unittest.TestCase):
    def rejected(self, code, work, error_type=M.FormationError):
        with self.assertRaises(error_type) as found:
            work()
        self.assertEqual(found.exception.code, code)

    def test_policy_freezes_exact_new_population_criteria_and_signed_bounds(self):
        M.dependencies(P, PINS)
        self.assertEqual(P['population']['domainRecords'], 925)
        self.assertEqual(P['population']['domainCompositions'], 470)
        self.assertEqual(P['population']['membershipSHA256'], 'ecfc4c5c6862b4f55b3723bad4cb3617c2d41ab5720357585d7a35bdd660deee')
        self.assertEqual(P['population']['compositions'], {'training': 229, 'selection': 103, 'calibration': 71, 'evaluation': 67})
        self.assertEqual(P['population']['chemistries'], {'training': 75, 'selection': 30, 'calibration': 22, 'evaluation': 22})
        self.assertEqual(P['population']['recordsByRole'], {'training': 487, 'selection': 207, 'calibration': 106, 'evaluation': 125})
        self.assertEqual(P['population']['sourceFamilyProxyKeysAcrossRoles'], 105)
        self.assertEqual(P['model']['outputBounds'], [-50, 50])
        self.assertEqual(P['criteria'], {'minimumAvailability': .8, 'maximumMAE': .5, 'minimumRelativeImprovement': .1,
            'maximumIntervalHalfWidth': 1, 'minimumIntervalCoverage': .8, 'rankingMargin': .5,
            'minimumRankingPairs': 20, 'minimumRankingAccuracy': .8, 'unavailablePenalty': 2})
        self.assertIn('unknown', P['priorReferenceExposure']['overlapAudit'])

    def test_policy_rejects_target_table_population_or_grid_changes(self):
        for mutate in [lambda p: p['target'].update(field='ehull'), lambda p: p['features'].update(dimensions=13),
                lambda p: p['population'].update(domainCompositions=441), lambda p: p['model']['widthGrid'].append(4),
                lambda p: p['criteria'].update(maximumMAE=1)]:
            changed = deepcopy(P)
            mutate(changed)
            self.rejected('FORMATION_POLICY_MISMATCH', lambda: M.dependencies(changed, PINS))

    def test_table_rights_and_all169_indicators_are_exactly_bound(self):
        table = M.feature_table(P)
        self.assertEqual(hashlib.sha256((ROOT / P['features']['tablePath']).read_bytes()).hexdigest(), P['features']['tableRawSHA256'])
        self.assertEqual(hashlib.sha256((ROOT / P['features']['rightsPath']).read_bytes()).hexdigest(), P['features']['rightsSHA256'])
        self.assertEqual(table['rightsSHA256'], P['features']['rightsSHA256'])
        self.assertEqual(sum(len(row['values']) for row in table['elements']), 169)
        for index, row in enumerate(table['elements']):
            self.assertTrue(all(type(value) is int and value == int(index == column) for column, value in enumerate(row['values'])))

    def test_all26_features_equal_existing_element_mean_then_max_table_semantics(self):
        table = M.feature_table(P)
        lookup = {row['element']: row['values'] for row in table['elements']}
        cases = [[('Ga', 1), ('N', 1)], [('Ga', 1), ('N', 2)], [('Al', 2), ('N', 3), ('O', 1), ('S', 4)],
                 [('In', 1), ('Se', 3)], [('Sn', 4), ('Te', 1)]]
        for composition in cases:
            total = sum(count for _, count in composition)
            fractions = [float(Fraction(count, total)) for _, count in composition]
            # Independent literal evaluation of native features.ts: one table
            # entry per present element, weighted sum for means and max for maxima.
            expected = [sum(lookup[name][j] * fraction for (name, _), fraction in zip(composition, fractions)) for j in range(13)]
            expected += [max(lookup[name][j] for name, _ in composition) for j in range(13)]
            self.assertEqual(M.vector(composition, P), tuple(expected))
            self.assertEqual(M.vector([(name, count * 3) for name, count in composition], P), tuple(expected))
        self.assertEqual([spec['kind'] for spec in P['features']['specs']], ['element_mean'] * 13 + ['element_max'] * 13)
        self.assertEqual([spec['field'] for spec in P['features']['specs'][:13]], ['indicator:' + name for name in P['features']['elements']])

    def test_features_do_not_depend_on_geometry_label_or_old_gap_field(self):
        a, b = frame(value=-2), frame(value=90)
        b['atoms']['lattice_mat'][0][0] = 400
        self.assertEqual(reference([a])['vector'], reference([b])['vector'])
        self.assertEqual(len(reference([a])['vector']), 26)

    def test_source_signed_zero_and_beyond_prediction_bounds_are_retained(self):
        for value in [-1e308, -51, -2, -0.0, 0, 2, 51, 1e308]:
            state, exact = M.source_label(frame(value=value), P)
            self.assertEqual(state, 'valid')
            self.assertEqual(exact, Fraction(value))
            self.assertEqual(reference([frame(value=value)])['target'], value)
        self.assertEqual(reference([frame(value=-51)])['sourceReferencesOutsidePredictionBounds'], 1)

    def test_unknown_missing_malformed_and_incompatible_labels_never_get_alternatives(self):
        class Unknown(Enum):
            NAN = 'NaN'
        for value, state in [(None, 'unknown'), ('na', 'unknown'), ('Unknown', 'unknown'), (Unknown.NAN, 'unknown'),
                (float('nan'), 'unknown'), (float('inf'), 'unknown'), ('-2', 'malformed'), (True, 'malformed'), ({}, 'malformed')]:
            self.assertEqual(M.source_label(frame(value=value), P)[0], state)
            self.assertFalse(reference([frame(value=value)])['complete'])
        missing = frame()
        del missing['formation_energy_peratom']
        missing['ehull'] = -2
        self.assertEqual(M.source_label(missing, P)[0], 'missing')
        wrong = frame()
        wrong['func'] = 'PBE'
        self.assertEqual(M.source_label(wrong, P)[0], 'incompatible')

    def test_all_variants_equal_mean_and_any_unknown_invalidates_composition(self):
        rows = [frame(1, -6), frame(2, 2)]
        self.assertEqual(reference(rows)['target'], -2)
        self.assertEqual(reference(rows)['sourceRecords'], 2)
        rows[1]['formation_energy_peratom'] = None
        result = reference(rows)
        self.assertFalse(result['complete'])
        self.assertIsNone(result['target'])
        self.assertEqual(result['sourceLabelStates']['valid'], 1)
        self.assertEqual(result['sourceLabelStates']['unknown'], 1)

    def test_exact_cancellation_zero_and_nonzero_underflow_remain_distinct(self):
        self.assertEqual(reference([frame(1, -1e308), frame(2, 1e308)])['target'], 0)
        for tiny in [math.ulp(0.0), -math.ulp(0.0)]:
            result = reference([frame(1, tiny), frame(2, 0)])
            self.assertFalse(result['complete'])
            self.assertIsNone(result['target'])
            self.assertEqual(result['referenceReason'], 'NONZERO_REFERENCE_BINARY64_UNDERFLOW')

    def test_authorized_capture_occurs_only_after_new_domain_eligibility_and_default_is_identical(self):
        old = frame(1, object(), ['Mg', 'O'])
        eligible = frame(2, -2)
        outside = frame(3, object(), ['Ti', 'N'])
        malformed = frame(4, object())
        malformed['atoms']['props'] = [.5, 1]
        rows = [old, eligible, outside, malformed]
        survey = M.NCH.load_policy()
        baseline = M.NCH.collect(rows, survey, PINS, expected_records=4)
        seen = []
        with_callback = M.NCH.collect(rows, survey, PINS, expected_records=4,
            on_eligible=lambda record, item: seen.append((record['jid'], item['materialId'])))
        self.assertEqual(baseline, with_callback)
        self.assertEqual(seen, [('JVASP-2', 'JVASP-2')])
        population, raw = M.collect(rows, P, PINS, expected_records=4)
        self.assertEqual(set(raw), {'JVASP-2'})
        self.assertEqual(set(raw['JVASP-2']), {'func', 'formation_energy_peratom'})
        text = M.NCH.report_text(M.NCH.aggregate(population, survey), survey)
        self.assertNotIn('JVASP-', text)
        self.assertNotIn('formation_energy_peratom\": -2', text)
        self.rejected('EXPOSED_COHORT_BINDING_MISMATCH', lambda: M.population_binding(population, P), M.NCH.SurveyError)

    def test_negative_rbf_predictions_stay_signed_and_policy_bounds_are_not_gap_bounds(self):
        for value in [-51, -50, -2, 0, 20, 50, 51]:
            training = [{'vector': [x], 'target': value, 'weight': 1.0} for x in [-1, 0, 1]]
            model = M.RBF.fit(training, requested_landmarks=2, output_bounds=tuple(P['model']['outputBounds']))
            row = metric_row()
            row['vector'] = [0]
            result = M.NUM.predict_rows(model, [row])[0]['prediction']
            self.assertEqual(result['status'], 'predicted' if -50 <= value <= 50 else 'abstained')
            if result['status'] == 'predicted':
                self.assertAlmostEqual(result['value'], value)

    def test_12_candidates_use_training_only_and_signed_selection_ties_choose_first(self):
        training = [{'vector': (float(x),) + (0.0,) * 25, 'target': -2, 'weight': 1.0} for x in [-2, -1, 0, 1, 2]]
        with patch.object(M.RBF, 'fit', wraps=M.RBF.fit) as spy:
            grid, choices = M.NUM.select_model(training, [metric_row() for _ in range(3)], P)
        self.assertEqual(spy.call_count, 12)
        self.assertTrue(all(call.args[0] is training for call in spy.call_args_list))
        self.assertTrue(all(call.kwargs['output_bounds'] == (-50, 50) for call in spy.call_args_list))
        self.assertEqual([(row['width'], row['ridge']) for row in grid], [(w, l) for w in [.5, 1, 2] for l in [.01, .1, 1, 10]])
        _, ordinal, model = min(choices, key=lambda row: (row[0], row[1]))
        self.assertEqual(ordinal, 0)
        self.assertEqual(len(model['input']['means']), 26)
        self.assertLessEqual(len(model['kernel']['centres']), 16)

    def test_signed_pairs_half_eV_margin_and_full_reference_penalties_include_abstentions(self):
        rows = [metric_row(-2, -2), metric_row(-1.5, None), metric_row(0, 0), metric_row(complete=False)]
        observed = M.NUM.metrics(rows, -1, P)
        self.assertEqual(observed['ranking']['eligibleReferencePairs'], 3)
        self.assertEqual(observed['ranking']['eligibleAbstained'], 2)
        self.assertEqual(observed['ranking']['accuracyIncludingAbstentions'], 1 / 3)
        self.assertEqual(observed['penalizedMAE'], 2 / 3)
        self.assertEqual(observed['scoringAvailability'], .5)
        self.assertFalse(M.COMMON.availability(observed, P))

    def test_stage_order_once_only_and_frozen_selection_before_calibration(self):
        unit = M.FormationFirstFit.__new__(M.FormationFirstFit)
        rows = [frame(i + 1, -i) for i in range(4)]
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
        unit.selected_fit_hash = 'synthetic-frozen-fit'
        unit.stage('calibration')
        unit.stage('evaluation')

    def test_signed_numerical_adapter_proposal_keeps_new_feature_metadata_and_failures(self):
        unit = M.FormationFirstFit.__new__(M.FormationFirstFit)
        unit.policy, unit.consumed, unit.state, unit.selected_fit_hash = deepcopy(P), set(), 'ready', None
        unit.report = {'procedureId': P['procedureId'], 'policySHA256': M.digest(P), 'target': P['target'],
            'priorExposure': P['population']['priorExposure'], 'stages': {role: {} for role in M.ROLES}}
        stages = {role: [metric_row() for _ in range(count)] for role, count in zip(M.ROLES, [5, 3, 71, 4])}
        for i, row in enumerate(stages['training']):
            row['vector'] = (float(i - 2),) + (0.0,) * 25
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
        self.assertEqual(result['calibration']['composition']['rank'], 65)
        self.assertEqual(result['state'], 'formation-proposal-engineering-checks-failed')
        self.assertIn('rankingPopulation', proposal['failedCriteria'])
        self.assertIn('rankingAccuracy', proposal['failedCriteria'])
        self.assertEqual(proposal['numericCoefficients']['output']['minimum'], -50)
        self.assertEqual(proposal['numericCoefficients']['training']['baseline'], -2)
        self.assertEqual(len(proposal['featureNames']), 26)
        self.assertEqual(proposal['featureProfileSHA256'], M.digest(P['features']))
        self.assertEqual(proposal['featureDefinition'], P['features'])
        self.assertNotIn('descriptorProfileSHA256', proposal)
        self.assertNotIn('fineAbsorberQualification', proposal)
        self.assertNotIn('scope', proposal['numericCoefficients'])
        self.assertEqual(result['proposalSHA256'], M.digest(proposal))
        self.assertFalse(proposal['nativeAdmission'])
        self.assertFalse(proposal['scientificAdmission'])
        self.assertIsNone(proposal['nativeSourceModelSHA256'])
        self.assertIn('CPython', proposal['digestPreimages']['structuredEncoding'])
        self.assertIn('JavaScript', proposal['digestPreimages']['nativeSourceModelSHA256'])
        self.rejected('PROCEDURE_ALREADY_CONSUMED', unit.run, M.NUM.GapError)

    def test_envelope_exact_bytes_are_distinct_from_python_data_digest_and_bound_run(self):
        report = {'sourceRepository': 'synthetic-owner/fixture', 'sourceCommit': 'a' * 40,
            'sourceRef': 'refs/heads/synthetic', 'workflowRunId': '1', 'workflowRunAttempt': '1'}
        proposal = {'numeric': [-2.0, 0.0, 50.0], 'nativeAdmission': False}
        text = M.proposal_envelope(report, proposal, P)
        parsed = json.loads(text)
        self.assertTrue(all(parsed[key] == value for key, value in report.items()))
        self.assertEqual(parsed['proposalSHA256'], M.digest(proposal))
        self.assertNotEqual(hashlib.sha256(text.encode()).hexdigest(), M.digest(proposal))
        restricted = deepcopy(P)
        restricted['bounds']['proposalBytes'] = 1
        self.rejected('PROPOSAL_ENVELOPE_BOUND', lambda: M.proposal_envelope(report, proposal, restricted))

    def test_manual_workflow_is_guarded_and_no_dependencies_or_old_campaign_dispatch(self):
        workflow = (ROOT / '.github/workflows/n-chalcogen-formation.yml').read_text()
        for value in ['workflow_dispatch:', 'github.run_attempt == 1', 'contents: read', 'persist-credentials: false',
                      'n-chalcogen-formation-evidence/report.json', 'n-chalcogen-formation-evidence/proposal.json']:
            self.assertIn(value, workflow)
        self.assertNotIn('pip ', workflow)
        self.assertNotIn('npm ', workflow)
        controller = (ROOT / 'model-pipeline/n-chalcogen-formation-first-fit.py').read_text()
        self.assertIn('controller.assert_hosted(pins)', controller)
        self.assertNotIn('traceback.format_exc', controller)
        self.assertNotIn('NUM.source_gap(', controller)
        self.assertNotIn('NUM.DESCRIPTORS =', controller)


if __name__ == '__main__':
    unittest.main()
