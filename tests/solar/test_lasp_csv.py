"""Synthetic standard-library data only; never call main or acquire source bytes."""
from decimal import Decimal
from email.message import Message
import importlib.util
import io
import json
from pathlib import Path
import ssl
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_lasp_csv_tests', ROOT / 'solar-pipeline/inspect-lasp-csv.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
POLICY = M.load_policy()
HEADER = ','.join(POLICY['wireProfile']['columns']) + '\n'


def inspect(rows='', header=HEADER):
    result = {}
    M.inspect_csv((header + rows).encode('ascii'), POLICY, result)
    return result


class Response:
    def __init__(self, raw, status=200, media='text/csv', declared=True, encoding=None, final=M.URL):
        self.body = io.BytesIO(raw)
        self.status, self.final, self.reads, self.closed = status, final, 0, False
        self.headers = Message()
        if media is not None:
            self.headers['Content-Type'] = media
        if declared:
            self.headers['Content-Length'] = str(len(raw))
        if encoding is not None:
            self.headers['Content-Encoding'] = encoding

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.closed = True
        self.body.close()

    def geturl(self):
        return self.final

    def read(self, count):
        self.reads += 1
        return self.body.read(count)


class Tests(unittest.TestCase):
    def rejected(self, code, action):
        with self.assertRaises(M.CSVError) as found:
            action()
        self.assertEqual(found.exception.code, code)

    def test_fixed_policy_endpoint_rights_semantics_and_nonadmission(self):
        self.assertEqual(POLICY['url'], M.URL)
        self.assertEqual(POLICY['datasetVersion'], 2)
        self.assertEqual(POLICY['publisherLicense'], 'CC-BY-4.0')
        self.assertFalse(POLICY['adopted']); self.assertFalse(POLICY['scientificAdmission'])
        self.assertEqual(POLICY['wireProfile']['status'], 'predeclared-not-observed-wire-header')
        self.assertIsNone(POLICY['expectedRows']); self.assertIsNone(POLICY['expectedSHA256'])
        self.assertEqual(POLICY['semantics']['wavelength']['medium'], 'vacuum')
        self.assertIn('not-AM1.5G', POLICY['semantics']['scope'])

    def test_policy_duplicate_keys_and_changed_pins_refuse(self):
        self.rejected('DUPLICATE_POLICY_KEY', lambda: json.loads('{"x":1,"x":2}', object_pairs_hook=M.unique))
        raw = json.dumps({**POLICY, 'adopted': True}).encode()
        with patch.object(Path, 'read_bytes', return_value=raw):
            self.rejected('SOURCE_POLICY_MISMATCH', M.load_policy)

    def test_exact_header_and_three_rows_with_independent_decimal_sum(self):
        result = inspect('115,1.1,0.1\n116,2.2,0.2\n117,0,0\n')
        self.assertEqual(result['validRows'], 3)
        self.assertEqual(result['observations']['wavelengthRangeNm'], ['115', '117'])
        self.assertEqual(Decimal(result['rectangleDiagnostic']['value']), Decimal('3.3'))
        self.assertEqual(result['rectangleDiagnostic']['unit'], 'W/m^2')
        self.assertIsNone(result['rectangleDiagnostic']['uncertaintyOfTotal'])
        self.assertFalse(result['rectangleDiagnostic']['fullReferenceIntegralCertified'])
        self.assertEqual(result['sourceSpectrumCompleteness'], 'unverified-no-observed-row-count-pin')

    def test_header_unknown_prose_or_code_is_hash_only_and_no_numeric_rows_are_touched(self):
        for header in ['PRIVATE SOURCE,irradiance,uncertainty\n', 'print(123),irradiance,uncertainty\n',
                       'wavelength,irradiance,uncertainty\n', 'wavelength (m),irradiance,uncertainty\n']:
            result = {}
            self.rejected('CSV_HEADER_PROFILE_REVIEW_REQUIRED', lambda: M.inspect_csv((header + 'NOT NUMERIC\n').encode(), POLICY, result))
            self.assertNotIn('validRows', result)
            encoded = json.dumps(result)
            self.assertNotIn('PRIVATE SOURCE', encoded); self.assertNotIn('print(123)', encoded)
            self.assertNotIn('NOT NUMERIC', encoded)
            self.assertEqual(result['header']['sha256'], M.sha(header.encode()))

    def test_unknown_wire_form_can_project_only_exact_known_identifier_and_unit_tokens(self):
        value = M.header_cell('wavelength[nm]')
        self.assertEqual((value['identifier'], value['unit'], value['wireForm']), ('wavelength', 'nm', 'brackets'))
        self.assertEqual(M.header_cell('wavelength')['classification'], 'recognized-identifier')
        self.assertEqual(M.header_cell('irradiance (nm)')['classification'], 'recognized-tokens-incompatible-unit')
        for cell in ['wavelength nm PRIVATE', 'file:///private', 'import os', 'wavelength (nm) extra']:
            projection = M.header_cell(cell)
            self.assertEqual(projection['classification'], 'unknown')
            self.assertEqual(set(projection), {'characters', 'sha256', 'classification'})

    def test_reordered_missing_extra_or_incompatible_unit_header_refuses(self):
        for columns in [list(reversed(POLICY['wireProfile']['columns'])), POLICY['wireProfile']['columns'][:2],
                        POLICY['wireProfile']['columns'] + ['private'],
                        ['wavelength (nm)', 'irradiance (nm)', 'uncertainty (W/m^2/nm)']]:
            self.rejected('CSV_HEADER_PROFILE_REVIEW_REQUIRED', lambda: inspect('115,1,1\n', ','.join(columns) + '\n'))

    def test_quoted_csv_header_and_numeric_fields_remain_data_only(self):
        header = ','.join('"' + value + '"' for value in POLICY['wireProfile']['columns']) + '\r\n'
        result = inspect('"115","1.25",".5"\r\n"116","+2e-1","0"', header)
        self.assertEqual(Decimal(result['rectangleDiagnostic']['value']), Decimal('1.45'))

    def test_non_ascii_and_bounded_header_never_emit_raw_text(self):
        result = {}
        raw = b'\xffPRIVATE\n115,1,1\n'
        self.rejected('CSV_HEADER_PROFILE_REVIEW_REQUIRED', lambda: M.inspect_csv(raw, POLICY, result))
        self.assertEqual(set(result['header']), {'bytes', 'sha256', 'columnCount'})
        self.rejected('CSV_HEADER_BOUND', lambda: M.inspect_csv(b'x' * (M.BOUNDS['headerBytes'] + 1), POLICY, {}))

    def test_decimal_lexemes_reject_code_nonfinite_separators_spaces_and_booleans(self):
        for token in ['NaN', 'Inf', '-Infinity', '1/2', '1_000', ' 1', '1 ', 'True', 'eval(1)', '0x10', '', '--1']:
            self.rejected('CSV_NUMERIC_TOKEN', lambda: M.number(token))
        for token, expected in [('1.2e-3', '0.0012'), ('.5', '0.5'), ('+1', '1'), ('1.', '1')]:
            self.assertEqual(M.number(token), Decimal(expected))

    def test_decimal_digit_exponent_magnitude_and_token_bounds(self):
        for token in ['1e9999999999999999999999', '1e-129', '1e101', '1000000000001', '0.' + '1' * 49]:
            self.rejected('CSV_NUMERIC_BOUND', lambda: M.number(token))
        self.rejected('CSV_NUMERIC_TOKEN', lambda: M.number('1' * 65))
        self.assertEqual(M.number('1e-128'), Decimal('1e-128'))
        self.assertEqual(M.number('1000000000000'), Decimal('1000000000000'))

    def test_sum_preserves_small_terms_without_float_or_display_rounding(self):
        result = inspect('115,1,0\n116,1e-128,0\n')
        self.assertEqual(result['rectangleDiagnostic']['value'], '1.' + '0' * 127 + '1')

    def test_positive_wavelength_and_nonnegative_ordinate_and_uncertainty(self):
        for row, code in [('0,1,1\n', 'WAVELENGTH_POSITIVE_REQUIRED'), ('-1,1,1\n', 'WAVELENGTH_POSITIVE_REQUIRED'),
                          ('115,-1,1\n', 'IRRADIANCE_OR_UNCERTAINTY_NEGATIVE'), ('115,1,-1\n', 'IRRADIANCE_OR_UNCERTAINTY_NEGATIVE')]:
            self.rejected(code, lambda: inspect(row))
        self.assertEqual(inspect('115,0,0\n')['validRows'], 1)

    def test_global_duplicates_reverse_and_non_one_nm_gaps_are_counted_then_rejected(self):
        for rows, duplicates, reverse, nonunit in [
            ('115,1,0\n115,2,0\n', 1, 1, 1),
            ('115,1,0\n116,2,0\n115,3,0\n', 1, 1, 1),
            ('115,1,0\n117,2,0\n', 0, 0, 1),
            ('115,1,0\n115.5,2,0\n', 0, 0, 1)]:
            result = {}
            self.rejected('WAVELENGTH_GRID_REVIEW_REQUIRED', lambda: M.inspect_csv((HEADER + rows).encode(), POLICY, result))
            actual = result['observations']
            self.assertEqual((actual['duplicateWavelengths'], actual['nonincreasingAdjacentPairs'], actual['nonOneNmAdjacentPairs']), (duplicates, reverse, nonunit))
            self.assertNotIn('rectangleDiagnostic', result)

    def test_source_coverage_is_observed_not_invented_from_row_count(self):
        result = inspect('115.5,1,0\n116.5,1,0\n')
        self.assertEqual(result['observations']['wavelengthRangeNm'], ['115.5', '116.5'])
        self.assertIn('unverified', result['sourceSpectrumCompleteness'])
        for rows in ['114.5,1,0\n', '200000.5,1,0\n']:
            self.rejected('WAVELENGTH_RANGE_REVIEW_REQUIRED', lambda: inspect(rows))

    def test_empty_blank_malformed_multiline_and_wrong_column_data_refuse(self):
        self.rejected('CSV_EMPTY_DATA', lambda: inspect())
        for row, code in [('\n', 'CSV_COLUMN_COUNT'), ('115,1\n', 'CSV_COLUMN_COUNT'),
                          ('115,1,1,1\n', 'CSV_COLUMN_COUNT'), ('"115\n', 'CSV_LINE_PROFILE')]:
            self.rejected(code, lambda: inspect(row))

    def test_row_line_and_file_bounds_are_finite(self):
        with patch.object(M, 'BOUNDS', {**M.BOUNDS, 'rows': 2}):
            self.rejected('CSV_ROW_BOUND', lambda: inspect('115,1,0\n116,1,0\n117,1,0\n'))
        self.rejected('CSV_LINE_BOUND', lambda: inspect('1' * (M.BOUNDS['lineBytes'] + 1)))
        self.rejected('FILE_BOUND', lambda: M.inspect_csv(b'', POLICY, {}))
        with patch.object(M, 'BOUNDS', {**M.BOUNDS, 'fileBytes': 3}):
            self.rejected('FILE_BOUND', lambda: M.inspect_csv(b'1234', POLICY, {}))

    def test_report_has_only_bounded_aggregate_values_no_arrays_or_source_rows(self):
        result = inspect('115,1.23456789,0.1\n116,2.34567891,0.2\n')
        text = json.dumps(result, allow_nan=False)
        self.assertLess(len(text.encode()), M.BOUNDS['reportBytes'])
        self.assertNotIn('115,1.23456789', text)
        self.assertNotIn('values', result); self.assertNotIn('rows', result)
        self.assertFalse(result['rawValuesRetained'])

    def test_exact_transport_and_content_types_close_owned_response(self):
        for media in POLICY['wireProfile']['contentTypes']:
            response = Response(b'CSV', media=media)
            observed = {}
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                self.assertEqual(M.fetch(M.URL, POLICY, observed), b'CSV')
                self.assertEqual(factory.return_value.open.call_args.kwargs['timeout'], 30)
            self.assertTrue(response.closed)
            self.assertEqual(observed['mimeToken'], media)
        self.rejected('URL_UNREVIEWED', lambda: M.fetch('https://outside.invalid/data.csv', POLICY, {}))

    def test_redirect_errors_and_other_HTTP_profiles_do_not_read_bodies(self):
        for options, code in [({'status': 302}, 'REDIRECT_REVIEW_REQUIRED'), ({'status': 404}, 'HTTP_IDENTITY_OR_STATUS'),
                              ({'final': 'https://outside.invalid/data.csv'}, 'HTTP_IDENTITY_OR_STATUS'),
                              ({'encoding': 'gzip'}, 'HTTP_ENCODING'), ({'media': 'text/html'}, 'HTTP_CONTENT_TYPE'),
                              ({'media': None}, 'HTTP_CONTENT_TYPE')]:
            response = Response(b'PRIVATE BODY', **options)
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                self.rejected(code, lambda: M.fetch(M.URL, POLICY, {}))
                self.assertEqual(factory.return_value.open.call_count, 1)
            self.assertEqual(response.reads, 0); self.assertTrue(response.closed)

    def test_MIME_diagnostics_withhold_header_parameters_and_malformed_prose(self):
        for media in ['text/html; private=PRIVATE', 'PRIVATE SOURCE PROSE']:
            response, observed = Response(b'PRIVATE BODY', media=media), {}
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                self.rejected('HTTP_CONTENT_TYPE', lambda: M.fetch(M.URL, POLICY, observed))
            self.assertNotIn('PRIVATE', json.dumps(observed))

    def test_duplicate_and_invalid_length_truncation_and_stream_overflow_refuse(self):
        for mode in ('duplicate-type', 'duplicate-length', 'oversized', 'truncated'):
            response = Response(b'CSV')
            if mode == 'duplicate-type': response.headers['Content-Type'] = 'text/csv'
            if mode == 'duplicate-length': response.headers['Content-Length'] = '3'
            if mode in ('oversized', 'truncated'):
                del response.headers['Content-Length']
                response.headers['Content-Length'] = str(M.BOUNDS['fileBytes'] + 1) if mode == 'oversized' else '4'
            expected = 'HTTP_CONTENT_TYPE' if mode == 'duplicate-type' else 'HTTP_DECLARED_SIZE'
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                self.rejected(expected, lambda: M.fetch(M.URL, POLICY, {}))
        response = Response(b'x' * 9, declared=False)
        with patch.object(M, 'BOUNDS', {**M.BOUNDS, 'fileBytes': 8}), patch.object(M, 'opener') as factory:
            factory.return_value.open.return_value = response
            self.rejected('HTTP_BYTE_BOUND', lambda: M.fetch(M.URL, POLICY, {}))

    def test_TLS_default_CA_no_proxies_no_redirect_follow(self):
        context = ssl.create_default_context()
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED); self.assertTrue(context.check_hostname)
        with patch.object(M.ssl, 'create_default_context', return_value=context), patch.object(M.urllib.request, 'build_opener') as build:
            M.opener()
            handlers = build.call_args.args
            self.assertEqual(handlers[0].proxies, {})
            self.assertIsInstance(handlers[1], M.NoRedirect)
            self.assertIsInstance(handlers[2], M.urllib.request.HTTPSHandler)
        self.assertIsNone(M.NoRedirect().redirect_request(None, None, 302, '', {}, M.URL))

    def test_workflow_and_source_boundary_are_first_party_metadata_only(self):
        workflow = (ROOT / '.github/workflows/solar-spectrum-lasp-csv.yml').read_text()
        for value in ['workflow_dispatch:', 'HOSTED_EXECUTION_AUTHORIZED', 'github.event.repository.default_branch',
                      'persist-credentials: false', 'timeout-minutes: 15', 'solar-spectrum-lasp-csv-evidence/report.json']:
            self.assertIn(value, workflow)
        self.assertNotIn('pip install', workflow); self.assertNotIn('npm ', workflow)
        source = (ROOT / 'solar-pipeline/inspect-lasp-csv.py').read_text()
        self.assertNotIn('eval(', source); self.assertNotIn('exec(', source)
        self.assertNotIn('str(error)', source); self.assertNotIn('traceback', source)


if __name__ == '__main__':
    unittest.main()
