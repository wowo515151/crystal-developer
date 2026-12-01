"""Own synthetic CDF metadata only; no acquisition, external parser or numeric data."""
from email.message import Message
import importlib.util
import io
import json
from pathlib import Path
import ssl
import struct
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_lasp_metadata_tests', ROOT / 'solar-pipeline/inspect-lasp-spectrum.py')
M = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(M)
U = lambda value: struct.pack('>I', value)


def string(value):
    raw = value.encode() if isinstance(value, str) else value
    return U(len(raw)) + raw + b'\0' * ((-len(raw)) % 4)


def attrs(values):
    if not values:
        return U(0) + U(0)
    result = U(12) + U(len(values))
    for name, kind, raw in values:
        result += string(name) + U(kind) + U(len(raw) // M.TYPES[kind][1]) + raw + b'\0' * ((-len(raw)) % 4)
    return result


def fixture(version=1, dimensions=None, variables=None, numrecs=0, legal='CC BY 4.0', extra_attrs=None):
    dimensions = [('wavelength', 3)] if dimensions is None else dimensions
    variables = [('wavelength', 6, [0], 'nm'), ('irradiance', 6, [0], 'W/m^2/nm'), ('uncertainty', 6, [0], 'W/m^2/nm')] if variables is None else variables
    header = b'CDF' + bytes([version]) + U(numrecs)
    header += U(10) + U(len(dimensions)) if dimensions else U(0) + U(0)
    for name, length in dimensions:
        header += string(name) + U(length)
    global_attrs = [] if legal is None else [('license', 2, legal.encode())]
    global_attrs += extra_attrs or []
    header += attrs(global_attrs)
    header += U(11) + U(len(variables)) if variables else U(0) + U(0)
    patches, sizes = [], []
    for name, kind, ids, unit in variables:
        header += string(name) + U(len(ids)) + b''.join(U(i) for i in ids)
        header += attrs([] if unit is None else [('units', 2, unit.encode())]) + U(kind)
        record = bool(ids and dimensions[ids[0]][1] == 0)
        elements = 1
        for i in ids[1:] if record else ids:
            elements *= dimensions[i][1]
        size = elements * M.TYPES[kind][1]; vsize = size + (-size) % 4
        header += U(vsize); patches.append(len(header)); header += b'\0' * (4 if version == 1 else 8)
        sizes.append((record, size, vsize))
    cursor = len(header); data = b''
    for i, (record, size, padded) in enumerate(sizes):
        if not record:
            encoded = U(cursor) if version == 1 else struct.pack('>Q', cursor)
            header = header[:patches[i]] + encoded + header[patches[i] + len(encoded):]
            data += b'X' * padded; cursor += padded
    record_count = sum(record for record, _, _ in sizes)
    stride = sum(padded for record, _, padded in sizes if record)
    if record_count == 1:
        j = next(i for i, item in enumerate(sizes) if item[0])
        if variables[j][1] in (1, 2, 3):
            stride = sizes[j][1]
    for i, (record, size, padded) in enumerate(sizes):
        if record:
            encoded = U(cursor) if version == 1 else struct.pack('>Q', cursor)
            header = header[:patches[i]] + encoded + header[patches[i] + len(encoded):]
            cursor += padded
    data += b'X' * (stride * numrecs)
    return header + data, len(header), patches


class Response:
    def __init__(self, raw, status=200, media='application/x-netcdf', declared=None, encoding=None, location=None, final=M.URL):
        self.stream = io.BytesIO(raw); self.status = status; self.headers = Message(); self.final = final; self.reads = 0
        self.headers['Content-Type'] = media
        self.headers['Content-Length'] = str(len(raw)) if declared is None else declared
        if encoding is not None: self.headers['Content-Encoding'] = encoding
        if location is not None: self.headers['Location'] = location
    def __enter__(self): return self
    def __exit__(self, *args): pass
    def geturl(self): return self.final
    def read(self, count):
        self.reads += 1
        return self.stream.read(count)


class Tests(unittest.TestCase):
    def rejected(self, code, action):
        with self.assertRaises(M.SourceError) as found: action()
        self.assertEqual(found.exception.code, code)

    def test_closed_metadata_policy_and_separate_AM0_rights(self):
        policy = M.load_policy()
        self.assertEqual(policy['mode'], 'metadata-only'); self.assertEqual(policy['expectedSHA256'], None)
        self.assertFalse(policy['adopted']); self.assertFalse(policy['scientificInference'])
        self.assertEqual(policy['reviewedRedirects'], []); self.assertEqual(policy['publisherLicense'], 'CC-BY-4.0')
        self.assertNotIn('nlr.gov', policy['url']); self.assertIn('not-AM1.5G', policy['scope'])
        self.assertEqual(policy['datasetVersion'], 2); self.assertEqual(policy['version'], 'c2022-11-30')

    def test_duplicate_policy_keys_reject(self):
        self.rejected('DUPLICATE_POLICY_KEY', lambda: json.loads('{"a":1,"a":2}', object_pairs_hook=M.unique))

    def test_CDF1_fixed_metadata_and_units_without_numeric_ordinates(self):
        raw, size, _ = fixture(); result = M.inspect_header(raw)
        self.assertEqual(result['format'], 'CDF-1'); self.assertEqual(result['headerBytes'], size)
        self.assertEqual([v['name'] for v in result['variables']], ['wavelength', 'irradiance', 'uncertainty'])
        self.assertEqual(result['variables'][1]['shape'], [3]); self.assertFalse(result['numericPayloadDecoded'])
        self.assertEqual(result['variables'][1]['attributes'][0]['unitText'], 'W/m^2/nm')
        self.assertNotIn('values', result['variables'][1])

    def test_CDF2_64bit_offsets_are_inspected(self):
        raw, size, _ = fixture(version=2); result = M.inspect_header(raw)
        self.assertEqual(result['format'], 'CDF-2'); self.assertEqual(result['variables'][0]['begin'], size)

    def test_reader_stops_exactly_at_header_end(self):
        raw, header, _ = fixture()
        class HeaderOnly(io.BytesIO):
            def read(self, count):
                if self.tell() + count > header: raise AssertionError('Numeric payload touched')
                return super().read(count)
        result = M.Header(HeaderOnly(raw), len(raw)).parse()
        self.assertEqual(result['maximumHeaderReadOffset'], header)

    def test_record_interleaving_and_single_small_record_padding_exception(self):
        raw, _, _ = fixture(dimensions=[('record', 0), ('wave', 3)], variables=[('time', 4, [0], None), ('spectrum', 6, [0, 1], 'W/m^2/nm')], numrecs=2)
        result = M.inspect_header(raw); self.assertEqual(result['recordStrideBytes'], 28); self.assertEqual(result['variables'][1]['shape'], [2, 3])
        raw, _, _ = fixture(dimensions=[('record', 0), ('n', 3)], variables=[('tag', 2, [0, 1], None)], numrecs=2)
        self.assertEqual(M.inspect_header(raw)['recordStrideBytes'], 3)

    def test_HDF5_unknown_and_CDF5_stop_without_numeric_parser(self):
        for raw, kind in [(b'\x89HDF\r\n\x1a\n', 'HDF5-NetCDF4-not-established'), (b'CDF\x05xxxx', 'CDF-5-unsupported'), (b'unknown!', 'unknown')]:
            self.assertEqual(M.format_of(raw), kind)
            self.rejected('FORMAT_METADATA_REVIEW_REQUIRED', lambda: M.inspect_header(raw))

    def test_truncated_header_and_header_byte_limit(self):
        raw, header, _ = fixture()
        for cut in [0, 3, 9, header - 1]:
            with self.assertRaises(M.SourceError): M.inspect_header(raw[:cut])
        parser = M.Header(io.BytesIO(b'x' * 10), 10)
        self.rejected('HEADER_BOUND', lambda: parser.take(M.BOUNDS['headerBytes'] + 1))

    def test_invalid_names_padding_and_list_tags_reject(self):
        for name in ['../escape', 'source/code', 'x\ncontrol', 'document.location=x']:
            raw, _, _ = fixture(dimensions=[(name, 3)])
            self.rejected('HEADER_NAME_PROFILE', lambda: M.inspect_header(raw))
        raw, _, _ = fixture(); changed = bytearray(raw); changed[8:12] = U(99)
        self.rejected('HEADER_LIST_PROFILE', lambda: M.inspect_header(bytes(changed)))
        parser = M.Header(io.BytesIO(U(1) + b'aBAD'), 8)
        self.rejected('HEADER_PADDING', parser.name)

    def test_dimension_duplicates_and_multiple_record_dimensions_reject(self):
        for dimensions, code in [([('x', 2), ('x', 3)], 'DIMENSION_PROFILE'), ([('r', 0), ('s', 0)], 'MULTIPLE_UNLIMITED_DIMENSIONS')]:
            raw, _, _ = fixture(dimensions=dimensions, variables=[])
            self.rejected(code, lambda: M.inspect_header(raw))

    def test_streaming_records_are_explicitly_unsupported(self):
        raw, _, _ = fixture(); raw = raw[:4] + U(0xffffffff) + raw[8:]
        self.rejected('STREAMING_RECORD_COUNT_UNSUPPORTED', lambda: M.inspect_header(raw))

    def test_duplicate_variable_and_invalid_dimension_reference(self):
        raw, _, _ = fixture(variables=[('x', 6, [0], None), ('x', 6, [0], None)])
        self.rejected('VARIABLE_PROFILE', lambda: M.inspect_header(raw))
        raw, _, _ = fixture(); changed = bytearray(raw)
        # Find a metadata-only variable prefix and alter its dimension id.
        prefix = string('wavelength') + U(1); at = raw.index(prefix, 28) + len(prefix)
        changed[at:at + 4] = U(31)
        self.rejected('VARIABLE_DIMENSION_REFERENCE', lambda: M.inspect_header(bytes(changed)))

    def test_vsize_and_header_data_overlap_reject(self):
        raw, _, patches = fixture(); changed = bytearray(raw); changed[patches[0] - 4:patches[0]] = U(1)
        self.rejected('VARIABLE_VSIZE', lambda: M.inspect_header(bytes(changed)))
        changed = bytearray(raw); changed[patches[0]:patches[0] + 4] = U(4)
        self.rejected('VARIABLE_HEADER_OVERLAP', lambda: M.inspect_header(bytes(changed)))

    def test_fixed_variable_overlap_and_out_of_file_CDF2_offsets(self):
        raw, header, patches = fixture(); changed = bytearray(raw); changed[patches[1]:patches[1] + 4] = U(header)
        self.rejected('VARIABLE_DATA_LAYOUT', lambda: M.inspect_header(bytes(changed)))
        raw, _, patches = fixture(version=2); changed = bytearray(raw); changed[patches[0]:patches[0] + 8] = struct.pack('>Q', 1 << 60)
        self.rejected('VARIABLE_TYPE_OR_OFFSET', lambda: M.inspect_header(bytes(changed)))

    def test_record_extent_and_layout_reject(self):
        raw, _, patches = fixture(dimensions=[('r', 0)], variables=[('a', 4, [0], None), ('b', 4, [0], None)], numrecs=2)
        self.rejected('RECORD_DATA_BOUND', lambda: M.inspect_header(raw[:-5]))
        changed = bytearray(raw); changed[patches[1]:patches[1] + 4] = U(len(raw))
        self.rejected('RECORD_LAYOUT', lambda: M.inspect_header(bytes(changed)))

    def test_unknown_legal_notices_and_other_prose_are_complete_hash_evidence_only(self):
        legal = 'Creative Commons Attribution 4.0 International\nhttps://creativecommons.org/licenses/by/4.0/\nNo warranties; retain credit.'
        raw, _, _ = fixture(legal=legal, extra_attrs=[('history', 2, b'PRIVATE SOURCE PROSE'), ('scale_factor', 6, struct.pack('>d', 2))])
        parser = M.Header(io.BytesIO(raw), len(raw))
        self.rejected('FILE_RIGHTS_REVIEW_REQUIRED', parser.parse)
        result = parser.metadata; notice = result['globalAttributes'][0]
        self.assertEqual(notice['bytes'], len(legal.encode()))
        self.assertEqual(notice['count'], len(legal.encode()))
        self.assertEqual(notice['sha256'], M.sha(legal.encode()))
        self.assertEqual(notice['legalStatus'], 'unreviewed-notice')
        self.assertNotIn('legalText', notice)
        encoded = json.dumps(result); self.assertNotIn('PRIVATE SOURCE PROSE', encoded)
        self.assertNotIn('No warranties', encoded)
        self.assertNotIn('value', result['globalAttributes'][2]); self.assertEqual(result['globalAttributes'][2]['bytes'], 8)

    def test_exact_standard_license_identifiers_never_emit_source_notice_text(self):
        for identifier in sorted(M.LICENSE_IDENTIFIERS):
            raw, _, _ = fixture(legal=identifier.decode())
            result = M.inspect_header(raw); notice = result['globalAttributes'][0]
            self.assertEqual(notice['licenseId'], 'CC-BY-4.0')
            self.assertEqual(notice['legalStatus'], 'recognized-license-identifier')
            self.assertEqual(notice['sha256'], M.sha(identifier))
            self.assertNotIn('legalText', json.dumps(result))

    def test_license_marker_with_python_or_unknown_prose_retains_no_source_body(self):
        for suffix in ['import os\nprint(123)', 'ordinary unreviewed source notice',
                       'from os import system', 'sh -c command', 'Additional conditions apply.']:
            legal = 'CC BY 4.0\n' + suffix
            raw, header, _ = fixture(legal=legal)
            parser = M.Header(io.BytesIO(raw), len(raw))
            self.rejected('FILE_RIGHTS_REVIEW_REQUIRED', parser.parse)
            result = parser.metadata
            self.assertEqual(result['maximumHeaderReadOffset'], header)
            self.assertEqual(result['rights'], 'file-rights-unreviewed-notice-review-required')
            self.assertEqual(result['globalAttributes'][0]['sha256'], M.sha(legal.encode()))
            self.assertNotIn(suffix, json.dumps(result))
            self.assertNotIn('legalText', json.dumps(result))

    def test_known_license_cannot_override_another_unreviewed_notice(self):
        raw, _, _ = fixture(extra_attrs=[('rights', 2, b'All rights reserved')])
        parser = M.Header(io.BytesIO(raw), len(raw))
        self.rejected('FILE_RIGHTS_REVIEW_REQUIRED', parser.parse)
        notices = parser.metadata['globalAttributes']
        self.assertEqual([notice['legalStatus'] for notice in notices],
                         ['recognized-license-identifier', 'unreviewed-notice'])
        self.assertNotIn('All rights reserved', json.dumps(parser.metadata))

    def test_multi_record_final_padding_is_required_in_CDF1_and_CDF2(self):
        for version in (1, 2):
            for count in (1, 2):
                raw, _, _ = fixture(version=version, dimensions=[('record', 0)],
                                    variables=[('a', 1, [0], None), ('b', 1, [0], None)], numrecs=count)
                self.assertEqual(M.inspect_header(raw)['recordStrideBytes'], 8)
                for removed in (1, 2, 3):
                    self.rejected('RECORD_DATA_BOUND', lambda: M.inspect_header(raw[:-removed]))

    def test_single_small_record_variable_stays_unpadded_but_complete(self):
        for kind in (1, 2, 3):
            raw, _, _ = fixture(dimensions=[('record', 0), ('n', 3)],
                                variables=[('only', kind, [0, 1], None)], numrecs=2)
            self.assertEqual(M.inspect_header(raw)['recordStrideBytes'], 3 * M.TYPES[kind][1])
            self.rejected('RECORD_DATA_BOUND', lambda: M.inspect_header(raw[:-1]))

    def test_missing_unknown_conflicting_or_code_shaped_rights_fail_closed(self):
        for legal in [None, 'All rights reserved', 'CC BY-NC 4.0', 'CC BY 4.0; indemnify us', 'CC BY 4.0 <script>bad</script>', 'CC BY 4.0\0']:
            raw, _, _ = fixture(legal=legal)
            with self.assertRaises(M.SourceError): M.inspect_header(raw)

    def test_license_marker_cannot_smuggle_source_or_nonweb_URIs(self):
        for payload in ['while True: pass', 'document.location = x', 'curl -fsSL example.invalid/path',
                        'file:///private/source', 'ftp://example.invalid/private', '{"source":"PRIVATE"}', 'def execute(): pass']:
            raw, _, _ = fixture(legal='CC BY 4.0\n' + payload)
            self.rejected('FILE_RIGHTS_REVIEW_REQUIRED', lambda: M.inspect_header(raw))

    def test_missing_file_rights_retains_only_safe_header_proposal_before_failure(self):
        raw, header, _ = fixture(legal=None)
        parser = M.Header(io.BytesIO(raw), len(raw))
        self.rejected('FILE_RIGHTS_METADATA_MISSING', parser.parse)
        self.assertEqual(parser.metadata['maximumHeaderReadOffset'], header)
        self.assertEqual(parser.metadata['rights'], 'file-rights-missing-review-required')
        self.assertFalse(parser.metadata['numericPayloadDecoded'])

    def test_dimension_variable_rank_and_attribute_lists_are_bounded(self):
        for tag, bound in [(10, 'dimensions'), (11, 'variables'), (12, 'attributesPerList')]:
            parser = M.Header(io.BytesIO(U(tag) + U(M.BOUNDS[bound] + 1)), 8)
            self.rejected('HEADER_LIST_PROFILE', lambda: parser.count(tag, M.BOUNDS[bound]))
        raw, _, _ = fixture(extra_attrs=[('license', 2, b'CC BY 4.0')])
        self.rejected('ATTRIBUTE_IDENTITY_OR_TYPE', lambda: M.inspect_header(raw))
        raw, _, _ = fixture(dimensions=[('x', 3)], variables=[('many', 6, [0] * 9, None)])
        self.rejected('VARIABLE_PROFILE', lambda: M.inspect_header(raw))

    def test_legal_attribute_and_other_attribute_byte_bounds(self):
        raw, _, _ = fixture(legal='CC BY 4.0' + 'x' * M.BOUNDS['legalBytes'])
        self.rejected('LEGAL_ATTRIBUTE_PROFILE', lambda: M.inspect_header(raw))
        raw, _, _ = fixture(extra_attrs=[('history', 2, b'x' * (M.BOUNDS['attributeBytes'] + 1))])
        self.rejected('ATTRIBUTE_BYTE_BOUND', lambda: M.inspect_header(raw))

    def test_units_are_short_metadata_not_arbitrary_text(self):
        for unit in ['file:///private', 'exec(x)', 'print(1)', 'nm\nPRIVATE']:
            raw, _, _ = fixture(variables=[('wave', 6, [0], unit)])
            # Parenthesized scientific units remain permitted; code-shaped units do not.
            with self.assertRaises(M.SourceError): M.inspect_header(raw)

    def test_exact_transport_URL_and_bounded_success(self):
        response = Response(b'CDF\x01test')
        http = {}
        with patch.object(M, 'opener') as factory:
            factory.return_value.open.return_value = response
            self.assertEqual(M.fetch(M.URL, [], http), b'CDF\x01test')
            self.assertEqual(factory.return_value.open.call_args.kwargs['timeout'], 30)
        self.assertEqual(http['status'], 200)
        self.assertEqual(http['contentType']['mimeToken'], 'application/x-netcdf')
        self.rejected('URL_UNREVIEWED', lambda: M.fetch('https://outside.invalid/a.nc', []))

    def test_unaccepted_MIME_is_observed_before_rejection_without_parameters_or_body(self):
        response = Response(b'PRIVATE BODY', media='Text/Html; note=PRIVATE_PARAMETER')
        http, redirects = {}, []
        with patch.object(M, 'opener') as factory:
            factory.return_value.open.return_value = response
            self.rejected('HTTP_CONTENT_TYPE', lambda: M.fetch(M.URL, redirects, http))
        self.assertEqual(response.reads, 0); self.assertEqual(redirects, [])
        self.assertEqual(http['status'], 200)
        self.assertEqual(http['contentType']['mimeToken'], 'text/html')
        self.assertTrue(http['contentType']['parametersPresent'])
        self.assertEqual(http['contentType']['headerSHA256'], M.sha(b'Text/Html; note=PRIVATE_PARAMETER'))
        self.assertNotIn('PRIVATE', json.dumps(http))

    def test_MIME_shape_diagnostics_do_not_emit_malformed_or_oversized_header_text(self):
        for header in ['PRIVATE SOURCE PROSE', 'text/plain\nPRIVATE', 'text/' + 'x' * 125, 'text/print(123)']:
            response = Response(b'PRIVATE BODY', media=header)
            result = M.response_metadata(response)['contentType']
            self.assertEqual(result['state'], 'unsupported-shape')
            self.assertNotIn('mimeToken', result)
            self.assertEqual(result['headerCharacters'], len(header))
            self.assertEqual(result['headerSHA256'], M.sha(header.encode()))
            self.assertNotIn(header, json.dumps(result))

    def test_missing_and_multiple_MIME_headers_remain_distinguishable_metadata(self):
        response = Response(b'PRIVATE BODY'); del response.headers['Content-Type']
        http = {}
        with patch.object(M, 'opener') as factory:
            factory.return_value.open.return_value = response
            self.rejected('HTTP_CONTENT_TYPE', lambda: M.fetch(M.URL, [], http))
        self.assertEqual(response.reads, 0)
        self.assertEqual(http['contentType'], {'headerCount': 0, 'state': 'missing'})
        response.headers['Content-Type'] = 'text/plain'
        response.headers['Content-Type'] = 'text/html; note=PRIVATE'
        result = M.response_metadata(response)
        self.assertEqual(result['contentType']['headerCount'], 2)
        self.assertEqual(result['contentType']['mimeToken'], 'text/plain')
        self.assertNotIn('PRIVATE', json.dumps(result))

    def test_observed_exact_plain_MIME_requires_classic_binary_magic(self):
        for version in (1, 2):
            raw, _, _ = fixture(version=version)
            response, observed = Response(raw, media='text/plain'), {}
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                self.assertEqual(M.fetch(M.URL, [], observed), raw)
            self.assertEqual(observed['payloadFormatGate'], 'exact-publisher-text/plain-with-classic-CDF-1-or-2-magic')
            self.assertFalse(M.inspect_header(raw)['numericPayloadDecoded'])

    def test_plain_MIME_rejects_source_prose_HTML_and_unsupported_magic_after_four_bytes(self):
        for raw in (b'import os;PRIVATE', b'<html>PRIVATE', b'CDF\x05PRIVATE', b'\x89HDFPRIVATE', b'CDF', b''):
            response, observed = Response(raw, media='text/plain'), {}
            # Empty transport fails its declared-size bound before any read.
            code = 'HTTP_DECLARED_SIZE' if not raw else 'PLAINTEXT_CLASSIC_CDF_MAGIC_REQUIRED'
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                self.rejected(code, lambda: M.fetch(M.URL, [], observed))
            self.assertLessEqual(response.stream.tell(), 4)
            self.assertNotIn('PRIVATE', json.dumps(observed))
            self.assertNotIn('payloadFormatGate', observed)

    def test_plain_MIME_exception_cannot_expand_headers_origin_or_byte_bounds(self):
        raw, _, _ = fixture()
        for kwargs in ({'media': 'text/plain; charset=utf-8'}, {'media': 'text/plain', 'final': 'https://outside.invalid/a.nc'},
                       {'media': 'text/plain', 'declared': str(M.BOUNDS['fileBytes'] + 1)}):
            response = Response(raw, **kwargs)
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                with self.assertRaises(M.SourceError): M.fetch(M.URL, [])
            self.assertEqual(response.reads, 0)

    def test_redirect_is_metadata_only_no_follow_no_query_leak(self):
        response = Response(b'', status=302, location='https://outside.invalid/asset.nc?secret=PRIVATE')
        observations = []
        with patch.object(M, 'opener') as factory:
            factory.return_value.open.return_value = response
            self.rejected('REDIRECT_METADATA_REVIEW_REQUIRED', lambda: M.fetch(M.URL, observations))
            self.assertEqual(factory.return_value.open.call_count, 1)
        self.assertNotIn('PRIVATE', json.dumps(observations)); self.assertEqual(response.reads, 0)

    def test_TLS_uses_default_CA_verification_and_no_inherited_proxy(self):
        real = ssl.create_default_context(); self.assertEqual(real.verify_mode, ssl.CERT_REQUIRED); self.assertTrue(real.check_hostname)
        with patch.object(M.ssl, 'create_default_context', return_value=real), patch.object(M.urllib.request, 'build_opener') as build:
            M.opener(); handlers = build.call_args.args
            self.assertEqual(handlers[0].proxies, {}); self.assertIsInstance(handlers[1], M.NoRedirect)
            self.assertIsInstance(handlers[2], M.urllib.request.HTTPSHandler)
        self.assertIsNone(M.NoRedirect().redirect_request(None, None, 302, '', {}, M.URL))

    def test_HTTP_profiles_and_size_fail_before_read(self):
        for kwargs in [{'status': 404}, {'media': 'text/html'}, {'encoding': 'gzip'}, {'declared': str(M.BOUNDS['fileBytes'] + 1)}, {'final': 'https://outside.invalid/a.nc'}]:
            response = Response(b'CDF\x01test', **kwargs)
            with patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                with self.assertRaises(M.SourceError): M.fetch(M.URL, [])
            self.assertEqual(response.reads, 0)

    def test_truncated_transport_and_stream_overflow(self):
        for response, code in [(Response(b'x', declared='2'), 'HTTP_DECLARED_SIZE'), (Response(b'x' * 9, declared='8'), 'HTTP_BYTE_BOUND')]:
            with patch.object(M, 'BOUNDS', {**M.BOUNDS, 'fileBytes': 8}), patch.object(M, 'opener') as factory:
                factory.return_value.open.return_value = response
                self.rejected(code, lambda: M.fetch(M.URL, []))

    def test_workflow_and_report_exclude_dependency_install_and_raw_error_text(self):
        workflow = (ROOT / '.github/workflows/solar-spectrum-lasp.yml').read_text()
        self.assertIn('workflow_dispatch:', workflow); self.assertIn('HOSTED_EXECUTION_AUTHORIZED', workflow)
        self.assertIn('persist-credentials: false', workflow); self.assertIn('timeout-minutes: 15', workflow)
        self.assertNotIn('pip install', workflow); self.assertNotIn('npm ', workflow)
        self.assertIn('solar-spectrum-lasp-evidence/report.json', workflow)
        source = (ROOT / 'solar-pipeline/inspect-lasp-spectrum.py').read_text()
        self.assertNotIn('traceback', source); self.assertNotIn('str(error)', source)
        self.assertIn("'numericPayloadDecoded': False", source)


if __name__ == '__main__':
    unittest.main()
