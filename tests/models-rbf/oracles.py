"""Invented native deployment fixtures, independently evaluated with Decimal90.

No production implementation or third-party code is imported. Numeric tolerances
were fixed in tolerances.json before this generator was written. Model metadata
declares fictional training; it is neither a fit nor an observed validation.
"""
from decimal import Decimal, localcontext
import json
import unittest


def model(dimensions=2):
    means = [2, 300] if dimensions == 2 else [2]
    scales = [2, 10] if dimensions == 2 else [2]
    bounds = [{'min': 2, 'max': 6}, {'min': 290, 'max': 310}][:dimensions]
    return {'schemaVersion': 1, 'format': 'rbf-landmark-f64-v1',
        'scope': 'synthetic-numerical-foundation', 'descriptorSemantics': 'unassigned-vector-no-physical-domain',
        'input': {'dimensions': dimensions, 'means': means, 'scales': scales, 'supportBounds': bounds},
        'kernel': {'width': 1, 'centres': [[0] * dimensions, [2, 1][:dimensions]],
                   'selection': 'train-only-target-blind-farthest-point-v1'},
        'affine': {'means': [0.25, 0.5], 'scales': [0.5, 0.25], 'weights': [2, -0.3], 'intercept': 10},
        'output': {'dimensions': 1, 'unit': 'unassigned', 'minimum': 0.001, 'maximum': 100},
        'training': {'rows': 4, 'uniqueVectors': 4, 'requestedLandmarks': 2,
            'vectorSHA256': 'a' * 64, 'fittingSHA256': 'b' * 64, 'regularization': 0.1, 'baseline': 10,
            'objective': 'sum(w*(y-intercept-normalizedPhi*beta)^2)/sum(w)+lambda*sum(beta^2); unpenalized intercept',
            'objectiveValue': 0, 'relativeResidual': 0}}


def oracle(m, raw):
    with localcontext() as context:
        context.prec = 90
        d = lambda item: Decimal(str(item))
        z = [(d(x) - d(mean)) / d(scale) for x, mean, scale in zip(raw, m['input']['means'], m['input']['scales'])]
        phi = [(-sum((a - d(b)) ** 2 for a, b in zip(z, centre)) / (2 * d(m['kernel']['width']) ** 2)).exp()
               for centre in m['kernel']['centres']]
        value = d(m['affine']['intercept']) + sum(d(w) * (p - d(mean)) / d(scale)
            for w, p, mean, scale in zip(m['affine']['weights'], phi, m['affine']['means'], m['affine']['scales']))
        return {'raw': raw, 'standardized': [str(x) for x in z], 'basis': [str(x) for x in phi], 'value': str(value)}


def fixtures():
    first, second = model(), model(1)
    return {'schemaVersion': 1, 'scope': 'synthetic-native-rbf-deployment-only', 'models': {'v1': first, 'v2': second},
        'cases': {'v1': [oracle(first, vector) for vector in ([4, 300], [3, 310], [2, 290], [6, 310])],
                  'v2': [oracle(second, vector) for vector in ([4], [3], [2], [6])]},
        'outside': {'v1': [[1.999999, 300], [4, 310.000001]], 'v2': [[6.000001]]}}


class OracleTests(unittest.TestCase):
    def test_independent_decimal_identity(self):
        m = model(1)
        m['affine'] = {'means': [0, 0], 'scales': [1, 1], 'weights': [1, 0], 'intercept': 0}
        self.assertEqual(Decimal(oracle(m, [2])['value']), Decimal(1))

    def test_no_query_or_target_mutation(self):
        m = model()
        before = json.dumps(m, sort_keys=True)
        a, b = oracle(m, [4, 300]), oracle(m, [3, 310])
        self.assertNotEqual(a['value'], b['value'])
        self.assertEqual(before, json.dumps(m, sort_keys=True))
        self.assertEqual(len(a['basis']), 2)

    def test_finite_positive_fixture_outputs(self):
        f = fixtures()
        for rows in f['cases'].values():
            for row in rows:
                self.assertTrue(Decimal('0.001') < Decimal(row['value']) < Decimal(100))


if __name__ == '__main__':
    import sys
    if sys.argv[1:] == ['--export']:
        print(json.dumps(fixtures(), allow_nan=False, separators=(',', ':')))
    else:
        unittest.main()
