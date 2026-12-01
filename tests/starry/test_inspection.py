"""Synthetic first-party stdlib guards. No acquisition or third-party execution."""
import gzip
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_starry_inspection', ROOT / 'starry-pipeline/inspect.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

class InspectionTests(unittest.TestCase):
    def test_duplicate_and_nonfinite_json_reject(self):
        for text in ['{"x":1,"x":2}', '[NaN]', '[Infinity]', '-Infinity']:
            with self.assertRaises(MODULE.InspectionError):
                MODULE.strict_json(text)

    def test_numeric_curve_variants_preserve_signed_zero_values(self):
        x, y = MODULE.points({'x': '[300,400]', 'y': '[-0.001,0]'})
        self.assertEqual(x, [300, 400])
        self.assertEqual(y, [-0.001, 0])

    def test_array_overflow_underflow_and_invalid_shapes_reject(self):
        for x, y in [('[300]', '[1e999]'), ('[300]', '[1e-999]'), ('[300]', '[null]'), ('[]', '[]'), ('[300]', '[1,2]'), ('{}', '[1]')]:
            with self.assertRaises((MODULE.InspectionError, ValueError)):
                MODULE.points({'x': x, 'y': y})

    def test_composite_identifiers_cannot_coerce_ambiguous_values(self):
        self.assertNotEqual((MODULE.identity('1'), MODULE.identity('23')), (MODULE.identity('12'), MODULE.identity('3')))
        for value in ['', None, ' 1', '1/2', 'x' * 129]:
            with self.assertRaises(MODULE.InspectionError):
                MODULE.identity(value)

    def test_raw_labels_are_bounded_or_only_hashed(self):
        self.assertEqual(MODULE.label('Seebeck coefficient'), 'Seebeck coefficient')
        for value in ['a\nsource text', '<script>untrusted</script>', 'x' * 100]:
            result = MODULE.label(value)
            self.assertTrue(result.startswith('sha256:') and len(result) == 71)
            self.assertNotIn(value, result)

    def test_duplicate_headers_and_wrong_row_shapes_or_counts_reject(self):
        for text, count in [('SID,SID\n1,2\n', 1), ('SID,sample_id\n1\n', 1), ('SID,sample_id\n1,2,3\n', 1), ('SID,sample_id\n1,2\n', 2)]:
            with tempfile.TemporaryDirectory(prefix='cd-starry-csv-test-') as directory:
                path = Path(directory) / 'fixture.csv'
                path.write_text(text, encoding='utf-8')
                with self.assertRaises(MODULE.InspectionError):
                    list(MODULE.rows(path, count, ['SID', 'sample_id']))

    def test_gzip_expansion_is_bounded_before_csv_parsing(self):
        with tempfile.TemporaryDirectory(prefix='cd-starry-gzip-test-') as directory:
            path = Path(directory) / 'fixture.csv.gz'
            path.write_bytes(gzip.compress(b'x' * 1024))
            with self.assertRaises(MODULE.InspectionError):
                MODULE.unpack(path, 100)

    def test_redirect_has_exact_asset_identity_and_one_hop(self):
        redirect = MODULE.Redirect('/github-production-release-asset/1/exact')
        for url in ['http://release-assets.githubusercontent.com/github-production-release-asset/1/exact',
                    'https://example.com/github-production-release-asset/1/exact',
                    'https://release-assets.githubusercontent.com/github-production-release-asset/1/other']:
            with self.assertRaises(MODULE.InspectionError):
                redirect.redirect_request(None, None, 302, '', {}, url)

if __name__ == '__main__':
    unittest.main()
