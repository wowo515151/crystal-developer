"""Independent analytic fixtures, no labels, training, downloaded data or dependencies."""
import copy
from fractions import Fraction
import importlib.util
import json
import math
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('cd_composition_descriptors', ROOT / 'model-pipeline/composition-descriptors.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def composition(*pairs):
    return {'basis': 'atom-count-ratio', 'basisStatus': 'exact', 'elements': [{'element': e, 'amount': a} for e, a in pairs]}


FIXTURES = [composition(('H', '2'), ('O', '1')), composition(('Na', '1'), ('Cl', '1')),
            composition(('H', '1'), ('C', '1'), ('O', '1')), composition(('H', '2'), ('C', '1'), ('O', '1')),
            composition(('Og', '1')), composition(('O', '1')), composition(*[(e, '1') for e in m.ELEMENTS]),
            composition(('H', '9007199254740993'), ('O', '1')),
            composition(('H', '9' * 40), ('O', '1/' + '9' * 40))]


class Descriptors(unittest.TestCase):
    def close(self, actual, expected):
        self.assertEqual(len(actual), len(expected))
        for a, b in zip(actual, expected): self.assertTrue(math.isclose(a, b, rel_tol=2e-13, abs_tol=2e-13))

    def test_accepted_atomic_order_and_closed_profile(self):
        self.assertEqual(len(m.ELEMENTS), 118)
        self.assertEqual(len(set(m.ELEMENTS)), 118)
        self.assertEqual([m.Z[e] for e in ('H', 'He', 'C', 'O', 'Fe', 'Og')], [1, 2, 6, 8, 26, 118])
        self.assertEqual(m.PROFILE_SHA256, '58ade93d16a7f7b04afadd9bc0e647663b6bd111b8abd7198b46c67882c20720')
        self.assertEqual(len(m.FEATURES), 13)
        raw = (ROOT / m.ELEMENT_SCHEMA).read_bytes()
        for bad in (raw + b' ', raw.replace(b'"Og"', b'"XX"')):
            with self.assertRaises(m.DescriptorError): m.element_order(bad)

    def test_water_independent_binary(self):
        self.close(m.descriptors(FIXTURES[0]), [2, math.sqrt(5)/3, 9**(1/3)/3, 33**(1/5)/3, 129**(1/7)/3, 1025**.1/3,
            math.log(3)-2*math.log(2)/3, 10/3, 7*math.sqrt(2)/3, 1, 8, 7, 1/3])

    def test_equal_binary(self):
        self.close(m.descriptors(FIXTURES[1]), [2, *[2**(1/p-1) for p in (2,3,5,7,10)], math.log(2), 14, 3, 11,17,6,0])

    def test_equal_ternary(self):
        self.close(m.descriptors(FIXTURES[2]), [3, *[3**(1/p-1) for p in (2,3,5,7,10)], math.log(3), 5, math.sqrt(26/3),1,8,7,1/3])

    def test_unequal_ternary(self):
        values = m.descriptors(FIXTURES[3])
        self.close(values[6:], [1.5*math.log(2),4,math.sqrt(9.5),1,8,7,.25])

    def test_pure_element_and_absent_oxygen(self):
        self.close(m.descriptors(FIXTURES[4]), [1,1,1,1,1,1,0,118,0,118,118,0,0])
        self.assertEqual(m.descriptors(FIXTURES[5])[-1], 1)

    def test_full_element_bound(self):
        values = m.descriptors(FIXTURES[6])
        self.close(values[6:], [math.log(118),59.5,math.sqrt((118**2-1)/12),1,118,117,1/118])

    def test_proportional_and_order_invariance(self):
        expected = m.descriptors(FIXTURES[0])
        for value in (composition(('O','2'),('H','4')), composition(('O','1/4'),('H','1/2'))): self.assertEqual(m.descriptors(value), expected)

    def test_exact_fraction_rounding_beyond_integer_float_precision(self):
        self.assertEqual(m.descriptors(FIXTURES[7])[-1], float(Fraction(1,9007199254740994)))
        for n,d in ((1,3),(2,3),(2**53+1,2**54),(2**53+3,2**54),(1,10**80)):
            self.assertEqual(m.nearest_fraction(n,d), float(Fraction(n,d)))

    def test_extreme_valid_amounts_remain_finite_and_present(self):
        values=m.descriptors(FIXTURES[8]); self.assertTrue(all(math.isfinite(v) for v in values)); self.assertGreater(values[-1],0)
        self.assertEqual(values[0],2)

    def test_rejected_amounts_and_elements(self):
        for amount in ('0','-1','1.0','01','1/0','1/01','1e3','x','9'*41,True,math.inf):
            with self.assertRaises(m.DescriptorError): m.descriptors(composition(('H',amount)))
        for value in (composition(),composition(('Xx','1')),composition(('H','1'),('H','2')),composition(*[('H','1')]*119)):
            with self.assertRaises(m.DescriptorError): m.descriptors(value)

    def test_unknown_basis_guest_features_and_input_not_mutated(self):
        good=FIXTURES[0]; before=copy.deepcopy(good); m.descriptors(good); self.assertEqual(good,before)
        for field,value in (('basis','formula-unit'),('basisStatus','unknown'),('basisStatus','approximate'),('features',[0]),('prototypeId','known')):
            bad=copy.deepcopy(good); bad[field]=value
            with self.assertRaises(m.DescriptorError): m.descriptors(bad)

    def test_json_duplicate_nonfinite_surrogate_depth_and_byte_bounds(self):
        for text in ('{"basis":1,"basis":2}', '{"x":NaN}', '"\ud800"', '['*2000+'0'+']'*2000, ' '*32769):
            with self.assertRaises(m.DescriptorError): m.parse_input(text)
        self.assertEqual(m.parse_input(json.dumps(FIXTURES[0])),m.descriptors(FIXTURES[0]))

    def test_explicit_arithmetic_limits(self):
        for n,d in ((0,1),(1,0),(2,1),(1,1<<1100)):
            with self.assertRaises(m.DescriptorError): m.nearest_fraction(n,d)


if __name__ == '__main__':
    if sys.argv[1:] == ['--export']:
        print(m.canonical({'profileSHA256':m.PROFILE_SHA256,'featureNames':list(m.FEATURES),
                           'cases':[{'composition':v,'values':list(m.descriptors(v))} for v in FIXTURES]}))
    else: unittest.main()
