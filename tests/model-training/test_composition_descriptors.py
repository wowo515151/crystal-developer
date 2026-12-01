"""Independent analytic fixtures, no labels, training, downloaded data or dependencies."""
import copy
from fractions import Fraction
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]


def error_metadata(error, traceback):
    """Fixed exception categories and source positions only; never format a traceback."""
    names = {'AssertionError', 'DescriptorError', 'ImportError', 'ModuleNotFoundError', 'SyntaxError', 'ValueError', 'TypeError', 'KeyError', 'OverflowError', 'RecursionError', 'OSError'}
    result = {'name': type(error).__name__ if type(error).__name__ in names else 'UnclassifiedError'}
    code = getattr(error, 'code', None)
    codes = {'ELEMENT_SCHEMA_PIN', 'ELEMENT_ENUM', 'ELEMENT_LANDMARK', 'INPUT_BOUND', 'JSON_INPUT', 'NONFINITE_JSON',
             'DUPLICATE_JSON_KEY', 'CLOSED_FIELDS', 'ELEMENT_FIELDS', 'COMPOSITION_BASIS_UNRESOLVED', 'ELEMENT_COUNT',
             'UNKNOWN_OR_DUPLICATE_ELEMENT', 'POSITIVE_RATIONAL', 'RATIONAL_WORK_BOUND', 'NORMALIZED_FRACTION',
             'NORMALIZED_NUMERICAL_RANGE', 'NUMERICAL_RANGE'}
    if type(code) is str and code in codes: result['code'] = code
    for _ in range(64):
        if traceback is None: break
        filename = Path(traceback.tb_frame.f_code.co_filename)
        try:
            relative = filename.resolve().relative_to(ROOT).as_posix()
            if (len(relative) <= 256 and all(char.isascii() and (char.isalnum() or char in '/_.-') for char in relative)
                    and filename.is_file()):
                result.update(file=relative, line=traceback.tb_lineno, sourceSHA256=hashlib.sha256(filename.read_bytes()).hexdigest())
        except (ValueError, OSError): pass
        traceback = traceback.tb_next
    return result


spec = importlib.util.spec_from_file_location('cd_composition_descriptors', ROOT / 'model-pipeline/composition-descriptors.py')
m = importlib.util.module_from_spec(spec)
try:
    spec.loader.exec_module(m)
except Exception as error:
    if __name__ == '__main__' and sys.argv[1:] == ['--metadata']:
        print(json.dumps({'schema': 1, 'state': 'failed', 'stage': 'module-import', 'testsRun': 0,
                          'failures': [{'test': 'module_import', **error_metadata(error, error.__traceback__)}]}))
        sys.exit(1)
    raise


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
        self.assertEqual(m.PROFILE_SHA256, '5b37c74191d13227f4d77346dc6cf23710447000af9966738cdfe3df36d70bf7')
        self.assertEqual(len(m.FEATURES), 13)
        raw = (ROOT / m.ELEMENT_SCHEMA).read_bytes()
        git_lf = raw.replace(b'\r\n', b'\n')
        checkout_crlf = git_lf.replace(b'\n', b'\r\n')
        self.assertEqual(hashlib.sha256(git_lf).hexdigest(), m.ELEMENT_SCHEMA_SHA256)
        self.assertEqual(hashlib.sha256(checkout_crlf).hexdigest(), m.ELEMENT_CHECKOUT_SHA256)
        self.assertEqual(m.element_order(git_lf), m.element_order(checkout_crlf))
        with self.assertRaises(m.DescriptorError): m.element_order(git_lf.replace(b'\n', b'\r\n', 1))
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
        self.assertEqual(error_metadata(ValueError('PRIVATE_SOURCE_MESSAGE'), None), {'name': 'ValueError'})


if __name__ == '__main__':
    if sys.argv[1:] == ['--export']:
        print(m.canonical({'profileSHA256':m.PROFILE_SHA256,'featureNames':list(m.FEATURES),
                           'cases':[{'composition':v,'values':list(m.descriptors(v))} for v in FIXTURES]}))
    elif sys.argv[1:] == ['--metadata']:
        class MetadataResult(unittest.TestResult):
            def addFailure(self, test, error): self.failures.append({'test': test._testMethodName, **error_metadata(error[1], error[2])})
            def addError(self, test, error): self.errors.append({'test': test._testMethodName, **error_metadata(error[1], error[2])})
        result = MetadataResult()
        unittest.defaultTestLoader.loadTestsFromTestCase(Descriptors).run(result)
        print(json.dumps({'schema': 1, 'state': 'passed' if result.wasSuccessful() else 'failed', 'stage': 'unit-tests',
                          'testsRun': result.testsRun, 'failureCount': len(result.failures)+len(result.errors),
                          'failures': (result.failures+result.errors)[:16]}, allow_nan=False))
        sys.exit(0 if result.wasSuccessful() else 1)
    else: unittest.main()
