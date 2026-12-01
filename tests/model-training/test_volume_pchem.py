"""First-party synthetic cells/algebra only; never acquire or fit real-source data."""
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
SPEC = importlib.util.spec_from_file_location('cd_volume_preparation_tests', ROOT / 'model-pipeline/fit-volume-pchem.py')
M = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = M
SPEC.loader.exec_module(M)
P = M.load_policy()


def frame(lattice=None, elements=None, identifier='JVASP-1'):
    elements = ['Mg', 'O'] if elements is None else elements
    return {'jid': identifier, 'func': 'OptB88vdW', 'spg_number': '1', 'atoms': {
        'lattice_mat': [[2, 0, 0], [0, 3, 0], [0, 0, 4]] if lattice is None else lattice,
        'elements': list(elements), 'coords': [[0, 0, 0] for _ in elements], 'cartesian': False, 'props': []}}


def group(records):
    # Source-level ownership remains the real constructor's independent concern.
    return [{'materialId': row['jid'], 'composition': [('Mg', 1), ('O', 1)],
             'keys': {'composition': 'a' * 64, 'chemistry': 'b' * 64}} for row in records]


def metric_row(target=10, prediction=10, complete=True, chemistry='synthetic-chemistry'):
    return {'id': 'synthetic-row', 'chemistry': chemistry, 'sourceRecords': 1,
        'sourceLabelStates': {'valid': int(complete), 'unknown': int(not complete)},
        'target': target if complete else None, 'complete': complete,
        'vector': (0.0,) * 13, 'featureReason': None,
        'prediction': {'status': 'predicted', 'value': prediction} if prediction is not None
                      else {'status': 'abstained', 'reason': 'SYNTHETIC_UNAVAILABLE'}}


class Tests(unittest.TestCase):
    def rejected(self, code, work):
        with self.assertRaises(M.VolumeError) as found:
            work()
        self.assertEqual(found.exception.code, code)

    def test_frozen_policy_grid_criteria_source_and_exposure(self):
        M.dependencies(P)
        self.assertEqual(P['population']['compositions'], {'training': 197, 'selection': 97, 'calibration': 34, 'evaluation': 113})
        self.assertEqual(P['model']['widthGrid'], [.5, 1, 2])
        self.assertEqual(P['model']['lambdaGrid'], [.01, .1, 1, 10])
        self.assertEqual(P['criteria'], {'minimumAvailability': .8, 'maximumMAE': 3, 'minimumRelativeImprovement': .1,
            'maximumIntervalHalfWidth': 8, 'minimumIntervalCoverage': .8, 'rankingMargin': 10,
            'minimumRankingPairs': 20, 'minimumRankingAccuracy': .8, 'unavailablePenalty': 20})
        self.assertFalse(P['target']['equilibriumVerified'])
        self.assertFalse(P['features']['sourceGeometryAsFeature'])
        self.assertIn('formation-labels-for-all441', P['population']['priorExposure'])

    def test_policy_change_cannot_silently_relax_criteria_or_repartition(self):
        for mutate in [lambda p: p['criteria'].update(maximumMAE=30), lambda p: p['model']['widthGrid'].append(4),
                       lambda p: p['population']['compositions'].update(evaluation=1)]:
            changed = deepcopy(P)
            mutate(changed)
            self.rejected('VOLUME_POLICY_MISMATCH', lambda: M.validate_policy(changed))

    def test_orthogonal_volume_is_absolute_determinant_over_actual_ordered_sites(self):
        observed = M.source_volume(frame(), [('Mg', 1), ('O', 1)], P)
        self.assertEqual(observed['state'], 'valid')
        self.assertEqual(observed['exact'], Fraction(12))
        self.assertEqual(observed['orderedAtoms'], 2)

    def test_skewed_cell_matches_independent_hand_determinant(self):
        # 2*(3*4)-1*(0*4-1*1) = 25 A^3, divided by 2 atoms.
        observed = M.source_volume(frame([[2, 1, 0], [0, 3, 1], [1, 0, 4]]), [('Mg', 1), ('O', 1)], P)
        self.assertEqual(observed['exact'], Fraction(25, 2))

    def test_left_handed_basis_and_supercell_count_do_not_change_per_atom_value(self):
        left = frame([[-2, 0, 0], [0, 3, 0], [0, 0, 4]])
        doubled = frame([[4, 0, 0], [0, 3, 0], [0, 0, 4]], ['Mg', 'O', 'Mg', 'O'])
        for row in [left, doubled]:
            self.assertEqual(M.source_volume(row, [('Mg', 1), ('O', 1)], P)['exact'], Fraction(12))

    def test_float_geometry_uses_exact_supplied_binary64_not_decimal_reinterpretation(self):
        row = frame([[.1, 0, 0], [0, 1, 0], [0, 0, 1]])
        result = M.source_volume(row, [('Mg', 1), ('O', 1)], P)
        self.assertEqual(result['exact'], Fraction.from_float(.1) / 2)
        self.assertNotEqual(result['exact'], Fraction(1, 20))

    def test_nonfinite_unknowns_bool_and_numeric_strings_do_not_become_valid_labels(self):
        class Unknown(Enum):
            NOT_FINITE = 'PRIVATE_NONFINITE_MARKER'
        for value, state in [(None, 'unknown'), (float('nan'), 'unknown'), (float('inf'), 'unknown'),
                             (Unknown.NOT_FINITE, 'unknown'), (True, 'malformed'), ('2', 'malformed')]:
            row = frame()
            row['atoms']['lattice_mat'][0][0] = value
            result = M.source_volume(row, [('Mg', 1), ('O', 1)], P)
            self.assertEqual(result['state'], state)
            self.assertIsNone(result['exact'])

    def test_missing_atoms_initial_geometry_and_claimed_units_never_supply_a_fallback(self):
        missing = frame()
        missing['initial_atoms'] = missing.pop('atoms')
        self.assertEqual(M.source_volume(missing, [('Mg', 1), ('O', 1)], P)['state'], 'missing')
        wrong_unit = frame()
        wrong_unit['atoms']['unit'] = 'metre'
        self.assertEqual(M.source_volume(wrong_unit, [('Mg', 1), ('O', 1)], P)['reason'], 'SOURCE_ATOMS_FIELDS')
        wrong_method = frame()
        wrong_method['func'] = 'PBE'
        self.assertEqual(M.source_volume(wrong_method, [('Mg', 1), ('O', 1)], P)['state'], 'incompatible')

    def test_singular_cells_wrong_composition_occupancy_and_site_mismatch_are_explicit(self):
        examples = []
        row = frame([[1, 0, 0], [2, 0, 0], [0, 0, 1]])
        examples.append((row, 'SINGULAR_SOURCE_CELL'))
        row = frame()
        row['atoms']['coords'].pop()
        examples.append((row, 'ORDERED_SITE_COUNT_OR_IDENTITY'))
        row = frame()
        row['atoms']['props'] = [.5, 1]
        examples.append((row, 'OCCUPANCY_UNREVIEWED'))
        row = frame(elements=['Al', 'O'])
        examples.append((row, 'SOURCE_COMPOSITION_MISMATCH'))
        for row, reason in examples:
            self.assertEqual(M.source_volume(row, [('Mg', 1), ('O', 1)], P)['reason'], reason)

    def test_exact_composition_mean_retains_every_polymorph_record(self):
        rows = [frame(identifier='JVASP-1'), frame([[2, 0, 0], [0, 3, 0], [0, 0, 8]], identifier='JVASP-2')]
        before = deepcopy(rows)
        reference = M.composition_reference(group(rows), {row['jid']: row for row in rows}, P)
        self.assertEqual(reference['target'], 18)  # mean of 12 and 24, not the smaller phase.
        self.assertEqual(reference['sourceRecords'], 2)
        self.assertEqual(reference['sourceLabelStates']['valid'], 2)
        self.assertEqual(rows, before)

    def test_one_incomplete_record_prevents_finite_only_composition_mean(self):
        rows = [frame(identifier='JVASP-1'), frame(identifier='JVASP-2')]
        rows[1]['atoms'] = None
        reference = M.composition_reference(group(rows), {row['jid']: row for row in rows}, P)
        self.assertFalse(reference['complete'])
        self.assertIsNone(reference['target'])
        self.assertEqual(reference['sourceRecords'], 2)
        self.assertEqual(reference['sourceLabelStates']['valid'], 1)
        self.assertEqual(reference['sourceLabelStates']['unknown'], 1)

    def test_forged_group_cannot_average_different_compositions(self):
        rows = [frame(identifier='JVASP-1'), frame(identifier='JVASP-2')]
        grouped = group(rows)
        grouped[1]['composition'] = [('Mg', 2), ('O', 1)]
        self.rejected('COMPOSITION_GROUP_INCONSISTENT', lambda: M.composition_reference(grouped, {r['jid']: r for r in rows}, P))

    def test_positive_exact_volume_underflow_never_becomes_a_zero_target(self):
        rows = [frame([[1e-110, 0, 0], [0, 1e-110, 0], [0, 0, 1e-110]])]
        observed = M.source_volume(rows[0], [('Mg', 1), ('O', 1)], P)
        self.assertGreater(observed['exact'], 0)
        reference = M.composition_reference(group(rows), {rows[0]['jid']: rows[0]}, P)
        self.assertIsNone(reference['target'])
        self.assertEqual(reference['referenceReason'], 'TARGET_BINARY64_RANGE_OR_POSITIVE_UNDERFLOW')

    def test_rational_and_coordinate_work_are_bounded(self):
        restricted = deepcopy(P)
        restricted['bounds']['rationalBits'] = 2
        self.assertEqual(M.source_volume(frame(), [('Mg', 1), ('O', 1)], restricted)['reason'], 'TARGET_RATIONAL_WORK_BOUND')
        row = frame()
        row['atoms']['coords'][0][0] = 1000001
        self.assertEqual(M.source_volume(row, [('Mg', 1), ('O', 1)], P)['reason'], 'GEOMETRY_NUMBER_BOUND')

    def test_structural_collector_does_not_access_or_retain_formation_labels(self):
        row = frame()
        row['formation_energy_peratom'] = object()  # Would not be JSON serializable or a valid old target.
        prepared, raw, membership, summary = M.collect([row], P, expected_records=1)
        self.assertEqual(len(prepared), 1)
        self.assertEqual(set(raw[row['jid']]), {'jid', 'func', 'spg_number', 'atoms'})
        self.assertNotIn('formation_energy_peratom', raw[row['jid']])
        self.rejected('FROZEN_POPULATION_MISMATCH', lambda: M.VolumeFirstFit(prepared, raw, membership, summary, P))

    def test_real_population_binding_is_not_replaced_by_caller_flags(self):
        prepared, raw, membership, summary = M.collect([frame()], P, expected_records=1)
        forged = deepcopy(P['population'])
        forged['domainRecords'] = 1
        self.rejected('FROZEN_POPULATION_MISMATCH', lambda: M.VolumeFirstFit(prepared, raw, membership, summary, P, population=forged))

    def test_feature_vector_depends_on_composition_not_geometry_or_volume(self):
        first = frame()
        second = frame([[20, 0, 0], [0, 30, 0], [0, 0, 40]])
        a = M.composition_reference(group([first]), {first['jid']: first}, P)
        b = M.composition_reference(group([second]), {second['jid']: second}, P)
        self.assertNotEqual(a['target'], b['target'])
        self.assertEqual(a['vector'], b['vector'])
        self.assertEqual(len(a['vector']), 13)

    def test_fixed_grid_uses_only_synthetic_training_rows_for_fit_and_ties_first(self):
        train = [{'vector': (float(x),) + (0.0,) * 12, 'target': 10, 'weight': 1.0} for x in [-2, -1, 0, 1, 2]]
        selection = [metric_row(10, 10) for _ in range(3)]
        with patch.object(M.RBF, 'fit', wraps=M.RBF.fit) as spy:
            grid, choices = M.select_model(train, selection, P)
        self.assertEqual(spy.call_count, 12)
        self.assertTrue(all(call.args[0] is train for call in spy.call_args_list))
        self.assertEqual([(r['width'], r['ridge']) for r in grid], [(w, l) for w in [.5, 1, 2] for l in [.01, .1, 1, 10]])
        _, ordinal, selected = min(choices, key=lambda row: (row[0], row[1]))
        self.assertEqual(ordinal, 0)
        self.assertEqual(selected['input']['means'], [0.0] * 13)
        self.assertLessEqual(len(selected['kernel']['centres']), 16)
        self.assertFalse('scope' in M.numeric_coefficients(selected))

    def test_selection_grid_bound_and_out_of_support_abstention_remain(self):
        train = [{'vector': [x], 'target': x + 10, 'weight': 1.0} for x in [-1, 0, 1]]
        model = M.RBF.fit(train, requested_landmarks=2, output_bounds=(0, 6e18))
        row = metric_row()
        row['vector'] = (2,)
        result = M.predict_rows(model, [row])[0]['prediction']
        self.assertEqual(result, {'status': 'abstained', 'reason': 'INPUT_OUT_OF_SUPPORT'})
        changed = deepcopy(P)
        changed['bounds']['fitCandidates'] = 0
        self.rejected('FIT_GRID_BOUND', lambda: M.select_model(train, [], changed))

    def test_nonpositive_numerical_prediction_is_not_a_favorable_zero_volume(self):
        raw = [{'vector': [x], 'target': 0, 'weight': 1.0} for x in [-1, 0, 1]]
        model = M.RBF.fit(raw, requested_landmarks=2, output_bounds=(0, 6e18))
        row = metric_row()
        row['vector'] = (0,)
        self.assertEqual(M.predict_rows(model, [row])[0]['prediction'], {'status': 'abstained', 'reason': 'NONPOSITIVE_VOLUME_PREDICTION'})

    def test_all_reference_pairs_include_margin_equality_unknowns_and_abstentions(self):
        rows = [metric_row(10, 12), metric_row(20, None), metric_row(30, 29), metric_row(complete=False)]
        observed = M.COMMON.ranking(rows, P)
        self.assertEqual(observed['potentialPairs'], 6)
        self.assertEqual(observed['referenceUnavailable'], 3)
        self.assertEqual(observed['eligibleReferencePairs'], 3)
        self.assertEqual(observed['eligibleAbstained'], 2)
        self.assertEqual(observed['accuracyIncludingAbstentions'], 1 / 3)

    def test_full_population_availability_and_penalty_not_only_scored_successes(self):
        rows = [metric_row(10, 10), metric_row(20, None), metric_row(complete=False)]
        observed = M.COMMON.metrics(rows, 15, P)
        self.assertEqual(observed['referenceAvailability'], 2 / 3)
        self.assertEqual(observed['scoringAvailability'], 1 / 3)
        self.assertEqual(observed['penalizedMAE'], 10)
        self.assertFalse(M.COMMON.availability(observed, P))

    def test_composition_rank32_of34_does_not_invent_a_six_chemistry_interval(self):
        rows = [metric_row(target=40, prediction=40 - i, chemistry=str(i % 6)) for i in range(1, 35)]
        observed = M.COMMON.calibrate(rows)
        self.assertEqual(observed['composition']['rank'], 32)
        self.assertEqual(observed['composition']['halfWidth'], 32)
        self.assertEqual(observed['chemistry']['usableGroups'], 6)
        self.assertFalse(observed['chemistry']['finiteRankAvailable'])
        self.assertIsNone(observed['chemistry']['halfWidth'])

    def test_stage_sequencing_algebra_seam_cannot_make_real_population_eligible(self):
        # __new__ isolates sequencing for an explicitly synthetic unit fixture.
        # Real __init__ admission remains independently rejected above.
        unit = M.VolumeFirstFit.__new__(M.VolumeFirstFit)
        rows = [frame(identifier='JVASP-' + str(i + 1)) for i in range(4)]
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

    def test_engineering_failure_is_retained_not_reclassified_as_scientific_admission(self):
        rows = [metric_row(10, 30), metric_row(30, 10)]
        observed = M.COMMON.metrics(rows, 20, P, half_width=1)
        checks = M.COMMON.engineering_checks(observed, 1, P)
        self.assertFalse(checks['absoluteMAE'])
        self.assertFalse(checks['baselineImprovement'])
        self.assertFalse(checks['rankingAccuracy'])
        self.assertFalse(checks['intervalCoverage'])

    def test_numeric_proposal_assembly_consumes_synthetic_stages_once_without_admission(self):
        # Exercise the numerical/report assembly separately from source admission.
        # The real source-cohort constructor rejects these toy populations above.
        unit = M.VolumeFirstFit.__new__(M.VolumeFirstFit)
        unit.policy, unit.consumed, unit.state, unit.selected_fit_hash = deepcopy(P), set(), 'ready', None
        unit.report = {'kind': 'synthetic-numerical-assembly-unit-fixture', 'stages': {role: {} for role in M.ROLES}}
        stages = {role: [metric_row() for _ in range(count)]
                  for role, count in zip(M.ROLES, [5, 3, 34, 4])}
        for i, row in enumerate(stages['training']):
            row['vector'] = (float(i - 2),) + (0.0,) * 12
        order = []
        def synthetic_stage(role):
            self.assertEqual(role, M.ROLES[len(order)])
            if role in ('calibration', 'evaluation'):
                self.assertIsNotNone(unit.selected_fit_hash)
            order.append(role)
            unit.consumed.add(role)
            return deepcopy(stages[role])
        with patch.object(unit, 'stage', side_effect=synthetic_stage):
            result, proposal = unit.run()
        self.assertEqual(order, list(M.ROLES))
        self.assertEqual(len(result['selectionGrid']), 12)
        self.assertEqual(result['selectionDecision']['gridOrdinal'], 0)
        self.assertFalse(result['selectionDecision']['refit'])
        self.assertEqual(result['calibration']['composition']['rank'], 32)
        self.assertEqual(result['state'], 'volume-proposal-engineering-checks-failed')
        self.assertIn('rankingPopulation', result['failedCriteria'])
        self.assertFalse(proposal['nativeAdmission'])
        self.assertFalse(proposal['scientificAdmission'])
        self.assertFalse(proposal['equilibriumVolumeAdmission'])
        self.assertNotIn('scope', proposal['numericCoefficients'])
        self.rejected('PROCEDURE_ALREADY_CONSUMED', unit.run)

    def test_workflow_is_hosted_only_no_new_dependencies_or_raw_body_artifacts(self):
        workflow = (ROOT / '.github/workflows/volume-pchem.yml').read_text()
        self.assertIn('github.run_attempt == 1', workflow)
        self.assertIn('contents: read', workflow)
        self.assertIn('persist-credentials: false', workflow)
        self.assertNotIn('pip ', workflow)
        self.assertNotIn('npm ', workflow)
        self.assertIn('volume-pchem-evidence/report.json', workflow)
        self.assertIn('volume-pchem-evidence/proposal.json', workflow)
        controller = (ROOT / 'model-pipeline/fit-volume-pchem.py').read_text()
        self.assertNotIn('traceback.format_exc', controller)
        self.assertNotIn("record['formation_energy_peratom']", controller)
        self.assertNotIn('COMMON.FirstFit(', controller)

    def test_complete_envelope_binds_run_identity_and_exact_data_hash_before_write(self):
        report = {'sourceRepository': 'synthetic-owner/fixture', 'sourceCommit': 'a' * 40,
                  'sourceRef': 'refs/heads/synthetic', 'workflowRunId': '1', 'workflowRunAttempt': '1'}
        proposal = {'numeric': [1, 2, 3], 'nativeAdmission': False}
        text = M.proposal_envelope(report, proposal, P)
        value = json.loads(text)
        self.assertTrue(all(value[key] == item for key, item in report.items()))
        self.assertEqual(value['proposalSHA256'], M.digest(proposal))
        self.assertEqual(value['proposal'], proposal)
        tiny = deepcopy(P)
        tiny['bounds']['proposalBytes'] = 1
        self.rejected('PROPOSAL_ENVELOPE_BOUND', lambda: M.proposal_envelope(report, proposal, tiny))


if __name__ == '__main__':
    unittest.main()
