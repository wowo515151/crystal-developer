"""Synthetic analytic fixtures only: no dataset reader, third-party library or real fit."""
import copy
from dataclasses import FrozenInstanceError
from decimal import Decimal, localcontext
import importlib.util
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_ridge_test_owned', ROOT / 'model-pipeline/ridge.py')
RIDGE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = RIDGE
SPEC.loader.exec_module(RIDGE)


def counts(oxygen, aluminum, silicon=0):
    return [oxygen, aluminum, silicon] + [0] * 10


def sample(name, oxygen, aluminum, offset=0):
    return {'id': name, 'counts': counts(oxygen, aluminum), 'target': -2 + 3 * oxygen / (oxygen + aluminum) + offset}


def panels():
    training = [sample('t' + str(i), i, 10 - i) for i in range(1, 10)]
    selection = [sample('s' + str(i), i, 20 - i) for i in [3, 7, 13, 17]]
    calibration = [sample('c' + str(i), i, 100 - i) for i in [11, 21, 31, 41, 51, 61, 71, 81, 16, 26, 36, 46, 56, 66, 76, 86]]
    evaluation = [sample('e' + str(i), i, 1000 - i) for i in range(101, 251) if i % 10 not in (0, 5)][:100]
    return training, selection, calibration, evaluation


class RidgeTests(unittest.TestCase):
    def assertClose(self, actual, expected, tolerance=1e-12):
        self.assertLessEqual(abs(actual - float(expected)), tolerance)

    def test_policy_is_frozen_before_real_labels_and_not_universal(self):
        for mutate in [lambda p: p['lambdaGrid'].append(0),
                       lambda p: p['minimumCompositions'].update(calibration=3),
                       lambda p: p['engineeringCriteria'].update(maximumMAE=100),
                       lambda p: p['source'].update(unit='K'),
                       lambda p: p['elements'].append('Fe')]:
            value = copy.deepcopy(RIDGE.POLICY)
            mutate(value)
            with self.assertRaises(RIDGE.RidgeError):
                RIDGE.validate_policy(value)

    def test_one_feature_hand_ridge_solution_and_unpenalized_intercept(self):
        fitted = RIDGE.fit_weighted([[-1], [1]], [1, 3], [1, 1], 1)
        self.assertEqual(fitted.means, (0.0,))
        self.assertEqual(fitted.scales, (1.0,))
        self.assertClose(fitted.coefficients[0], Decimal(1) / 2)
        self.assertClose(fitted.intercept, 2)
        self.assertClose(fitted.baseline, 2)
        self.assertClose(fitted.objective, Decimal(1) / 2)
        self.assertLessEqual(fitted.relative_residual, 1e-12)

    def test_weighted_closed_form_matches_independent_decimal_oracle(self):
        fitted = RIDGE.fit_weighted([[0], [2]], [0, 4], [1, 3], 1)
        with localcontext() as context:
            context.prec = 60
            scale = (Decimal(3) / 4).sqrt()
            coefficient = Decimal(3).sqrt() / 2
        self.assertClose(fitted.means[0], Decimal('1.5'))
        self.assertClose(fitted.scales[0], scale)
        self.assertClose(fitted.coefficients[0], coefficient)
        self.assertClose(fitted.intercept, 3)
        self.assertClose(fitted.objective, Decimal('1.5'))
        self.assertClose(fitted.intercept + fitted.coefficients[0] * ((0 - fitted.means[0]) / fitted.scales[0]), Decimal('1.5'))
        self.assertClose(fitted.intercept + fitted.coefficients[0] * ((2 - fitted.means[0]) / fitted.scales[0]), Decimal('3.5'))

    def test_collinearity_is_regularized_without_silent_pseudoinverse(self):
        fitted = RIDGE.fit_weighted([[-1, -1], [1, 1]], [-1, 1], [1, 1], 1)
        for value in fitted.coefficients:
            self.assertClose(value, Decimal(1) / 3)
        self.assertClose(fitted.objective, Decimal(1) / 3)
        with self.assertRaises(RIDGE.RidgeError) as found:
            RIDGE.fit_weighted([[-1, -1], [1, 1]], [-1, 1], [1, 1], 0)
        self.assertEqual(found.exception.code, 'SINGULAR_OR_ILL_CONDITIONED_SYSTEM')
        with self.assertRaises(RIDGE.RidgeError):
            RIDGE._solve([[1, 0], [0, 1e-14]], [1, 1])

    def test_exact_zero_variance_has_scale_one_and_zero_coefficient(self):
        fitted = RIDGE.fit_weighted([[2], [2], [2]], [1, 2, 3], [1, 2, 7], 0.1)
        self.assertEqual(fitted.means, (2.0,))
        self.assertEqual(fitted.scales, (1.0,))
        self.assertEqual(fitted.coefficients, (0.0,))
        self.assertClose(fitted.intercept, Decimal('2.6'))

    def test_composition_equal_weighting_includes_scaled_polymorph_aliases(self):
        data = RIDGE.rows([{'id': 'a', 'counts': counts(3, 2), 'target': 0},
                           {'id': 'b', 'counts': counts(6, 4), 'target': 2},
                           {'id': 'c', 'counts': counts(1, 1), 'target': 3}])
        weights = RIDGE.composition_weights(data)
        by_composition = {}
        for row, weight in zip(data, weights):
            by_composition[row.counts] = by_composition.get(row.counts, 0) + weight
        self.assertEqual(set(by_composition.values()), {1.0})
        fitted = RIDGE.fit_candidate(data, 'fractions', 1)
        self.assertClose(fitted.fit.baseline, 2)
        self.assertNotEqual(fitted.fit.baseline, 5 / 3)

    def test_training_normalization_never_depends_on_training_target_values(self):
        a = RIDGE.fit_weighted([[0, 1], [1, 3], [2, 2]], [1, 2, 4], [1, 2, 3], 0.1)
        b = RIDGE.fit_weighted([[0, 1], [1, 3], [2, 2]], [-8, 9, -10], [1, 2, 3], 0.1)
        self.assertEqual(a.means, b.means)
        self.assertEqual(a.scales, b.scales)
        self.assertEqual(a.feature_bounds, b.feature_bounds)
        self.assertNotEqual(a.baseline, b.baseline)

    def test_fixed_grid_selection_no_evaluation_argument_or_refit(self):
        training, selection, _, _ = panels()
        t, s = RIDGE.rows(training), RIDGE.rows(selection)
        chosen = RIDGE.select_candidate(t, s)
        self.assertEqual(chosen.mode, 'fractions')
        self.assertEqual(chosen.fit.regularization, 0.01)
        expected = RIDGE.fit_candidate(t, chosen.mode, chosen.fit.regularization)
        self.assertEqual(chosen.fit, expected.fit)
        self.assertEqual(chosen.training_ids, frozenset(row.observation for row in t))
        self.assertEqual(chosen.selection_ids, frozenset(row.observation for row in s))

    def test_exact_finite_sample_quantile_ranks_no_clamping_or_interpolation(self):
        for n, rank in [(9, 9), (10, 10), (19, 18), (99, 90)]:
            q, actual = RIDGE.finite_sample_quantile(list(range(1, n + 1)))
            self.assertEqual((q, actual), (float(rank), rank))
        self.assertEqual(RIDGE.finite_sample_quantile(list(range(1, 20)), 1, 20), (19.0, 19))
        for residuals in [[1, 2, 3], [1] * 8]:
            with self.assertRaises(RIDGE.RidgeError) as found:
                RIDGE.finite_sample_quantile(residuals)
            self.assertEqual(found.exception.code, 'QUANTILE_RANK_UNAVAILABLE')
        with self.assertRaises(RIDGE.RidgeError):
            RIDGE.finite_sample_quantile([1] * 9 + [-1])

    def test_calibration_uses_composition_maxima_not_polymorph_pseudoreplication(self):
        training, selection, calibration, _ = panels()
        chosen = RIDGE.select_candidate(RIDGE.rows(training), RIDGE.rows(selection))
        calibration += [{'id': 'extra-alias', 'counts': [value * 2 for value in calibration[0]['counts']], 'target': 7}]
        prepared = RIDGE.calibrate(chosen, RIDGE.rows(calibration))
        self.assertEqual(prepared.calibration_total, 16)
        self.assertEqual(prepared.calibration_available, 16)
        self.assertEqual(prepared.rank, 16)
        prediction = RIDGE.predict(chosen, calibration[0]['counts'])['value']
        self.assertClose(prepared.half_width, abs(7 - prediction))

    def test_evaluation_labels_cannot_change_fit_choice_normalization_or_calibration(self):
        training, selection, calibration, evaluation = panels()
        chosen = RIDGE.select_candidate(RIDGE.rows(training), RIDGE.rows(selection))
        prepared = RIDGE.calibrate(chosen, RIDGE.rows(calibration))
        before = (prepared, RIDGE.feature_content(chosen, 'a' * 64), RIDGE.coefficients(chosen, 'b' * 64))
        a = RIDGE.evaluate(prepared, evaluation)
        changed = copy.deepcopy(evaluation)
        for item in changed:
            item['target'] += 5
        b = RIDGE.evaluate(prepared, changed)
        self.assertNotEqual(a['metrics'], b['metrics'])
        self.assertEqual(before, (prepared, RIDGE.feature_content(chosen, 'a' * 64), RIDGE.coefficients(chosen, 'b' * 64)))
        changed_cal = copy.deepcopy(calibration)
        for item in changed_cal:
            item['target'] += 1
        other = RIDGE.calibrate(chosen, RIDGE.rows(changed_cal))
        self.assertEqual(prepared.candidate, other.candidate)
        self.assertNotEqual(prepared.half_width, other.half_width)

    def test_duplicate_ids_and_cross_partition_composition_aliases_are_rejected(self):
        training, selection, _, _ = panels()
        with self.assertRaises(RIDGE.RidgeError):
            RIDGE.rows(training + training[:1])
        alias = copy.deepcopy(training[0])
        alias['id'] = 'different-id'
        alias['counts'] = [value * 2 for value in alias['counts']]
        with self.assertRaises(RIDGE.RidgeError):
            RIDGE.select_candidate(RIDGE.rows(training), RIDGE.rows(selection + [alias]))

    def test_real_stage_minima_require_prefit_profile_decision_not_silent_lowering(self):
        training, selection, calibration, evaluation = panels()
        with self.assertRaises(RIDGE.RidgeError) as found:
            RIDGE.prepare(training, selection, calibration)
        self.assertEqual(found.exception.code, 'PREFIT_POPULATION_PROFILE_DECISION_REQUIRED')
        chosen = RIDGE.select_candidate(RIDGE.rows(training), RIDGE.rows(selection))
        prepared = RIDGE.calibrate(chosen, RIDGE.rows(calibration))
        with self.assertRaises(RIDGE.RidgeError):
            RIDGE.evaluate(prepared, evaluation[:7])

    def test_identity_feature_table_native_specs_and_affine_export_parity(self):
        training, _, _, _ = panels()
        data = RIDGE.rows(training)
        for mode, dimension in [('fractions', 13), ('fractions-and-presence', 26)]:
            candidate = RIDGE.fit_candidate(data, mode, 0.1)
            table = RIDGE.identity_table('c' * 64)
            content = RIDGE.feature_content(candidate, 'a' * 64)
            coefficients = RIDGE.coefficients(candidate, 'b' * 64)
            self.assertEqual(set(coefficients), {'schemaVersion', 'featuresSHA256', 'outputIds', 'weights', 'intercepts'})
            self.assertNotIn('sha256', content)
            self.assertEqual(len(content['specs']), dimension)
            self.assertEqual(len(content['means']), dimension)
            amounts = counts(7, 13)
            native_features = []
            for spec in content['specs']:
                field = next(i for i, value in enumerate(table['fields']) if value['id'] == spec['field'])
                entries = [(table['elements'][i]['values'][field], amount) for i, amount in enumerate(amounts) if amount]
                value = sum(entry * amount / sum(amounts) for entry, amount in entries) if spec['kind'] == 'element_mean' else max(entry for entry, _ in entries)
                native_features.append(value)
            value = coefficients['intercepts'][0]
            for i, feature in enumerate(native_features):
                value += coefficients['weights'][0][i] * ((feature - content['means'][i]) / content['scales'][i])
            self.assertEqual(value, RIDGE.predict(candidate, amounts)['value'])
            self.assertEqual(len(json.dumps(coefficients).encode()) < 65536, True)
        for value in [None, 'not-a-digest', 'A' * 64]:
            with self.assertRaises(RIDGE.RidgeError):
                RIDGE.coefficients(candidate, value)

    def test_prediction_availability_and_abstentions_are_in_metrics_denominator(self):
        candidate = RIDGE.fit_candidate(RIDGE.rows([sample('a', 1, 9), sample('b', 9, 1)]), 'fractions', 0.1)
        data = RIDGE.rows([sample('in', 1, 1), {'id': 'out', 'counts': counts(3, 2, 1), 'target': 1}])
        observed = RIDGE.metrics(candidate, data)
        self.assertEqual(observed['compositions'], 2)
        self.assertEqual(observed['available'], 1)
        self.assertEqual(observed['availability'], 0.5)
        self.assertEqual(observed['abstentions'], {'FEATURE_OUT_OF_DOMAIN': 1})
        self.assertGreaterEqual(observed['penalizedMAE'], 1)
        self.assertEqual(RIDGE.predict(candidate, counts(0, 1))['status'], 'abstained')

    def test_interval_coverage_uses_whole_composition_calibration_unit(self):
        candidate = RIDGE.fit_candidate(RIDGE.rows([sample('a', 1, 9), sample('b', 9, 1)]), 'fractions', 0.1)
        predicted = RIDGE.predict(candidate, counts(1, 1))['value']
        data = RIDGE.rows([{'id': 'first', 'counts': counts(1, 1), 'target': predicted},
                           {'id': 'second', 'counts': counts(2, 2), 'target': predicted + 3}])
        observed = RIDGE.metrics(candidate, data, 0.5)
        self.assertEqual(observed['intervalCoverage'], 0)
        self.assertEqual(observed['intervalObservationCoverage'], 0.5)
        for width in [-1, float('nan'), float('inf')]:
            with self.assertRaises(RIDGE.RidgeError):
                RIDGE.metrics(candidate, data, width)

    def test_out_of_range_prediction_is_unknown_without_clipping(self):
        from dataclasses import replace
        candidate = RIDGE.fit_candidate(RIDGE.rows([sample('a', 1, 9), sample('b', 9, 1)]), 'fractions', 0.1)
        extreme = replace(candidate, fit=replace(candidate.fit, intercept=100))
        self.assertEqual(RIDGE.predict(extreme, counts(1, 1)), {'status': 'abstained', 'reason': 'PREDICTION_NUMERIC_OR_PHYSICAL_RANGE'})

    def test_nonfinite_overflow_underflow_shapes_weights_and_resources(self):
        for bad in [True, float('nan'), float('inf'), 10 ** 500]:
            with self.assertRaises(RIDGE.RidgeError):
                RIDGE.fit_weighted([[bad], [1]], [1, 2], [1, 1], 0.1)
        for weights in [[0, 1], [-1, 1], [1e-20, 1], [1e20, 1]]:
            with self.assertRaises(RIDGE.RidgeError):
                RIDGE.fit_weighted([[0], [1]], [1, 2], weights, 0.1)
        for matrix in [[], [[0] * 27], [[0], [1, 2]], [[0]] * 20001]:
            with self.assertRaises(RIDGE.RidgeError):
                RIDGE.fit_weighted(matrix, [1] * len(matrix), [1] * len(matrix), 0.1)
        with self.assertRaises(RIDGE.RidgeError) as found:
            RIDGE.fit_weighted([[1e-200], [2e-200]], [1, 2], [1, 1], 0.1)
        self.assertEqual(found.exception.code, 'NUMERIC_UNDERFLOW')
        with self.assertRaises(RIDGE.RidgeError):
            RIDGE.finite_sample_quantile([float('inf')] * 10)

    def test_deterministic_source_order_and_frozen_results(self):
        training, selection, calibration, _ = panels()
        a = RIDGE.select_candidate(RIDGE.rows(training), RIDGE.rows(selection))
        b = RIDGE.select_candidate(RIDGE.rows(list(reversed(training))), RIDGE.rows(list(reversed(selection))))
        self.assertEqual(a, b)
        self.assertEqual(RIDGE.calibrate(a, RIDGE.rows(calibration)), RIDGE.calibrate(b, RIDGE.rows(list(reversed(calibration)))))
        with self.assertRaises(FrozenInstanceError):
            a.fit.intercept = 999


if __name__ == '__main__':
    unittest.main()
