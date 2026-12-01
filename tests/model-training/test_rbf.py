"""Synthetic 90-digit Decimal oracles; --export emits inert parity fixtures only."""
import copy
from decimal import Decimal, localcontext
import importlib.util
import json
import math
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_rbf_test_owned', ROOT / 'model-pipeline/rbf.py')
R = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = R
SPEC.loader.exec_module(R)


def raw_rows():
    return [{'vector': [i / 4, (i % 3) / 2], 'target': (i / 4) ** 2 - 0.2 * (i % 3), 'weight': 1 + i % 2} for i in range(-4, 5)]


def hand_model():
    # Fictional metadata exercises the numerical declaration, not observed training.
    return {'schemaVersion': 1, 'format': R.FORMAT, 'scope': 'synthetic-numerical-foundation', 'descriptorSemantics': R.SEMANTICS,
        'input': {'dimensions': 2, 'means': [1, -2], 'scales': [2, 4], 'supportBounds': [{'min': -3, 'max': 5}, {'min': -6, 'max': 2}]},
        'kernel': {'width': 1, 'centres': [[0, 0], [1, -1]], 'selection': R.SELECTION},
        'affine': {'means': [0.25, 0.5], 'scales': [0.5, 0.25], 'weights': [2, -3], 'intercept': 1},
        'output': {'dimensions': 1, 'unit': 'unassigned', 'minimum': -100, 'maximum': 100},
        'training': {'rows': 4, 'uniqueVectors': 4, 'requestedLandmarks': 2, 'vectorSHA256': 'a' * 64, 'fittingSHA256': 'b' * 64,
            'regularization': 0.1, 'baseline': 0, 'objective': R.OBJECTIVE, 'objectiveValue': 0, 'relativeResidual': 0}}


GAUSSIANS = [([0], [0], 1), ([1], [0], 1), ([2], [0], 1), ([1, 2], [-1, 0], 2), ([0.25, -0.5], [-0.75, 0.5], 0.5), ([1e-6], [0], 1e-6)]


def decimal_gaussian(left, right, width):
    with localcontext() as context:
        context.prec = 90
        # These fixture values have exact decimal definitions; no binary exp is used.
        distance = sum((Decimal(str(a)) - Decimal(str(b))) ** 2 for a, b in zip(left, right))
        return str((-distance / (2 * Decimal(str(width)) ** 2)).exp())


def parity_fixtures():
    gaussian = [{'left': a, 'right': b, 'width': w, 'decimal90': decimal_gaussian(a, b, w)} for a, b, w in GAUSSIANS]
    with localcontext() as context:
        context.prec = 90
        ehalf, eone, etwohalf = (-Decimal('0.5')).exp(), (-Decimal(1)).exp(), (-Decimal('2.5')).exp()
        hand = [{'vector': [3, -2], 'decimal90': str(6 - 8 * ehalf)},
                {'vector': [1, -2], 'decimal90': str(10 - 12 * eone)},
                {'vector': [5, 2], 'decimal90': str(6 - 8 * etwohalf)}]
    fitted = R.fit(raw_rows(), width=1.5, regularization=0.1, requested_landmarks=4)
    queries = [[-1, 0.5], [0, 0], [0.125, 0.75], [1, 1], [2, 0]]
    return {'schema': 1, 'scope': 'synthetic-only-no-real-training-or-scientific-admission',
        'gaussians': gaussian, 'handModel': hand_model(), 'handOracles': hand,
        'fittedModel': fitted, 'fittedQueries': [{'vector': row, 'python': R.evaluate(fitted, row)} for row in queries]}


class RbfTests(unittest.TestCase):
    def test_gaussian_matches_independent_90_digit_decimal(self):
        for left, right, width in GAUSSIANS:
            self.assertAlmostEqual(R.gaussian(left, right, width), float(decimal_gaussian(left, right, width)), delta=2e-15)

    def test_hand_affine_composition_matches_independent_decimal(self):
        fixtures = parity_fixtures()
        for case in fixtures['handOracles']:
            result = R.evaluate(hand_model(), case['vector'])
            self.assertEqual(result['status'], 'evaluated')
            self.assertAlmostEqual(result['value'], float(case['decimal90']), delta=5e-14)

    def test_symmetric_two_point_ridge_closed_form_and_objective(self):
        model = R.fit([{'vector': [-1], 'target': -1, 'weight': 1}, {'vector': [1], 'target': 1, 'weight': 1}], regularization=0.5, requested_landmarks=2)
        with localcontext() as context:
            context.prec = 90
            beta = Decimal(1) / (Decimal(2) + Decimal('0.5'))
            q = (-Decimal(2)).exp()
            mean, scale = (1 + q) / 2, (1 - q) / 2
        self.assertAlmostEqual(model['affine']['weights'][0], -float(beta), delta=2e-15)
        self.assertAlmostEqual(model['affine']['weights'][1], float(beta), delta=2e-15)
        self.assertAlmostEqual(model['affine']['means'][0], float(mean), delta=2e-15)
        self.assertAlmostEqual(model['affine']['scales'][0], float(scale), delta=2e-15)
        self.assertAlmostEqual(R.evaluate(model, [1])['value'], 0.8, delta=2e-15)
        self.assertAlmostEqual(model['training']['objectiveValue'], 0.2, delta=2e-15)

    def test_weighted_constant_unpenalized_intercept_and_zero_variance(self):
        model = R.fit([{'vector': [3, 4], 'target': -2, 'weight': 1}, {'vector': [3, 4], 'target': 4, 'weight': 3}], requested_landmarks=16)
        self.assertEqual(model['input']['means'], [3, 4])
        self.assertEqual(model['input']['scales'], [1, 1])
        self.assertEqual(model['kernel']['centres'], [[0, 0]])
        self.assertEqual(model['affine']['weights'], [0])
        self.assertEqual(R.evaluate(model, [3, 4])['value'], 2.5)
        self.assertEqual(model['training']['objectiveValue'], 6.75)

    def test_landmarks_are_target_blind_and_source_order_invariant(self):
        rows = raw_rows()
        other = copy.deepcopy(rows)
        for i, row in enumerate(other):
            row['target'] = 100 - i * 7
        first = R.fit(rows, requested_landmarks=4)
        altered = R.fit(other, requested_landmarks=4)
        self.assertEqual(first['input'], altered['input'])
        self.assertEqual(first['kernel'], altered['kernel'])
        self.assertEqual(first['training']['vectorSHA256'], altered['training']['vectorSHA256'])
        self.assertNotEqual(first['training']['fittingSHA256'], altered['training']['fittingSHA256'])
        self.assertEqual(first, R.fit(list(reversed(rows)), requested_landmarks=4))

    def test_farthest_first_selection_and_lexical_ties_are_independent(self):
        data = [(0, 0), (1, 0), (0, 1), (-1, 0), (0, -1), (1, 0)]
        selected = R.landmarks(data, 4)
        self.assertEqual(selected, ((-1.0, 0.0), (1.0, 0.0), (0.0, -1.0), (0.0, 1.0)))
        self.assertEqual(selected, R.landmarks(list(reversed(data)), 4))

    def test_landmark_deduplication_and_requested_bounds(self):
        self.assertEqual(R.landmarks([[1], [1], [2]], 16), ((1.0,), (2.0,)))
        for count in (0, 17, 1.5, True):
            with self.assertRaises(R.RbfError):
                R.landmarks([[1]], count)

    def test_32_dimensions_and_16_landmarks_with_one_explicit_output(self):
        rows = [{'vector': [float(i)] * 32, 'target': float(i), 'weight': 1} for i in range(20)]
        model = R.fit(rows, requested_landmarks=16)
        self.assertEqual(len(model['kernel']['centres']), 16)
        self.assertEqual(model['input']['dimensions'], 32)
        self.assertEqual(model['output']['dimensions'], 1)
        self.assertEqual(R.evaluate(model, [10] * 32)['status'], 'evaluated')

    def test_raw_input_means_scales_and_landmarks_do_not_use_future_query(self):
        model = R.fit(raw_rows(), requested_landmarks=4)
        before = copy.deepcopy(model)
        result = R.evaluate(model, [999, 0])
        self.assertEqual(result['reason'], 'INPUT_OUT_OF_SUPPORT')
        self.assertEqual(model, before)

    def test_support_box_inclusive_boundaries_and_no_extrapolation(self):
        model = hand_model()
        self.assertEqual(R.evaluate(model, [-3, -6])['status'], 'evaluated')
        self.assertEqual(R.evaluate(model, [5, 2])['status'], 'evaluated')
        self.assertEqual(R.evaluate(model, [math.nextafter(5, math.inf), 2])['reason'], 'INPUT_OUT_OF_SUPPORT')

    def test_gaussian_underflow_zero_is_legal_numerical_basis_not_physical_zero(self):
        self.assertEqual(R.gaussian([-1e6], [1e6], 1e-6), 0)
        self.assertEqual(R.gaussian([1e6], [1e6], 1e-6), 1)
        result = R.evaluate(hand_model(), [3, -2])
        self.assertFalse(result['scientificAdmission'])
        self.assertFalse(result['nativeAdmission'])

    def test_width_numeric_and_dimension_boundaries(self):
        for width in (0, -1, 1e-7, 1e7, float('nan'), float('inf'), True):
            with self.assertRaises(R.RbfError):
                R.gaussian([0], [0], width)
        for left, right in (([], []), ([0] * 33, [0] * 33), ([0], [0, 0]), ([1e7], [0]), ([float('inf')], [0])):
            with self.assertRaises(R.RbfError):
                R.gaussian(left, right, 1)
        self.assertEqual(R.gaussian([0], [0], 1e6), 1)

    def test_fit_row_weight_target_and_regularization_resource_limits(self):
        for rows in ([], raw_rows() * 58, [{'vector': [0] * 33, 'target': 1, 'weight': 1}], [{'vector': [0], 'target': 1, 'weight': 0}], [{'vector': [0], 'target': float('nan'), 'weight': 1}], [{'vector': [0], 'target': 1, 'weight': 1, 'source': 'extra'}]):
            with self.assertRaises((R.RbfError, R.RIDGE.RidgeError)):
                R.fit(rows)
        for lam in (0, -1, 1e-7, 1e7, float('inf')):
            with self.assertRaises(R.RbfError):
                R.fit(raw_rows(), regularization=lam)
        for weight in (1e-12, 1e6):
            boundary = R.fit([{'vector': [0], 'target': 1, 'weight': weight}] * 512)
            self.assertEqual(boundary['training']['rows'], 512)
            self.assertEqual(R.evaluate(boundary, [0])['value'], 1)

    def test_closed_model_format_scope_and_one_output(self):
        for mutate in (lambda m: m.update(format='affine-f64-v1'), lambda m: m.update(scope='real-model'), lambda m: m.update(descriptorSemantics='density'), lambda m: m['output'].update(unit='eV/atom'), lambda m: m['output'].update(dimensions=2), lambda m: m.update(approval=True), lambda m: m.update(schemaVersion=True)):
            model = hand_model()
            mutate(model)
            with self.assertRaises(R.RbfError):
                R.validate_model(model)

    def test_model_shapes_scales_duplicates_support_and_hash_metadata_reject(self):
        mutations = [lambda m: m['input']['scales'].__setitem__(0, 0), lambda m: m['input']['means'].__setitem__(0, float('inf')),
            lambda m: m['kernel'].update(centres=[[0, 0], [0, 0]]), lambda m: m['kernel']['centres'][0].__setitem__(0, 3),
            lambda m: m['affine']['means'].__setitem__(0, 2), lambda m: m['affine']['weights'].append(0),
            lambda m: m['training'].update(uniqueVectors=1), lambda m: m['training'].update(vectorSHA256='bad'),
            lambda m: m['training'].update(objective='other'), lambda m: m['training'].update(relativeResidual=1e-5)]
        for mutate in mutations:
            model = hand_model()
            mutate(model)
            with self.assertRaises(R.RbfError):
                R.validate_model(model)

    def test_output_limits_and_normalization_numeric_abstention(self):
        model = hand_model()
        model['output'].update(minimum=0, maximum=0)
        self.assertEqual(R.evaluate(model, [3, -2])['reason'], 'OUTPUT_NUMERIC_OR_DECLARED_RANGE')
        model = hand_model()
        model['input']['scales'][0] = 1e-100
        model['kernel']['centres'] = [[0, 0], [0, -1]]
        self.assertEqual(R.evaluate(model, [3, -2])['reason'], 'NORMALIZATION_RANGE')

    def test_affine_overflow_and_underflow_abstain_without_favorable_zero(self):
        model = hand_model()
        model['affine']['weights'] = [1e100, 0]
        model['affine']['scales'][0] = 1e-100
        self.assertEqual(R.evaluate(model, [3, -2])['reason'], 'OUTPUT_NUMERIC_OR_DECLARED_RANGE')
        model = hand_model()
        model['affine']['weights'] = [1e-300, 0]
        model['affine']['scales'][0] = 1e100
        self.assertEqual(R.evaluate(model, [3, -2])['reason'], 'NUMERIC_UNDERFLOW')
        model = hand_model()
        model['kernel']['width'] = 1e-6
        model['affine']['means'][0] = 1e-300
        model['affine']['scales'][0] = 1e100
        self.assertEqual(R.evaluate(model, [5, 2])['reason'], 'NUMERIC_UNDERFLOW')

    def test_export_fixtures_are_numeric_synthetic_and_have_no_authority(self):
        value = parity_fixtures()
        self.assertEqual(len(value['gaussians']), 6)
        self.assertTrue(all(len(row['decimal90']) >= 80 or row['decimal90'] == '1' for row in value['gaussians']))
        self.assertNotIn('NativeModel', json.dumps(value))


if __name__ == '__main__':
    if sys.argv[1:] == ['--export']:
        print(json.dumps(parity_fixtures(), allow_nan=False))
    else:
        unittest.main()
