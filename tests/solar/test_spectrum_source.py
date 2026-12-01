"""Stdlib synthetic source/notice/transport guards; no acquisition or external code."""
import copy
from email.message import Message
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import struct
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('cd_solar_source', ROOT / 'solar-pipeline/propose-spectrum.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
POLICY = MODULE.load_policy()
PROFILE = {'member': 'synthetic.csv', 'preambleRows': [['ASTM G173 synthetic test only']],
           'columns': ['Wavelength synthetic', 'Etr synthetic', 'Global synthetic', 'Direct synthetic'], 'roles': MODULE.ROLES}
NOTICE = ('<div class="sfContentBlock sf-Long-text"><h1>Disclaimer</h1><h2>Data and Software</h2>'
          '<p>Keep this entire notice and credit the U.S. Department of Energy. '
          'Do not endorse or promote without written permission. Support is not obligated.</p>'
          '<p>We do not guarantee or endorse any result. INDEMNIFY. AS IS. Not LIABLE.</p></div>')


def packed(content=b'header\n1,2,3,4\n', names=('synthetic.csv',), compression=zipfile.ZIP_STORED, mode=None, comment=b''):
    target = io.BytesIO()
    with zipfile.ZipFile(target, 'w', compression=compression) as archive:
        archive.comment = comment
        for name in names:
            entry = zipfile.ZipInfo(name)
            entry.compress_type = compression
            if mode is not None:
                entry.create_system = 3; entry.external_attr = mode << 16
            archive.writestr(entry, content)
    return target.getvalue()


def table():
    # Hand-declared G173-shaped grid, entirely synthetic ordinates; no measured spectrum.
    axis = [str(MODULE.Decimal(280) + MODULE.Decimal(i) / 2) for i in range(241)]
    axis += [str(i) for i in range(401, 1701)] + ['1702'] + [str(i) for i in range(1705, 4001, 5)]
    return ([','.join(row) for row in PROFILE['preambleRows'] + [PROFILE['columns']]]
            + [','.join([x, '1.00', '2.00', '3.00']) for x in axis])


class Response:
    def __init__(self, raw=b'abc', status=200, media='application/zip', location=None):
        self.status = status; self.raw = raw; self.headers = Message(); self.headers['Content-Type'] = media
        self.headers['Content-Length'] = str(len(raw))
        if location is not None:
            self.headers['Location'] = location
        self.reads = 0
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
    def read(self, limit):
        self.reads += 1
        return self.raw[:limit]


class SourceTests(unittest.TestCase):
    def reject(self, code, action):
        with self.assertRaises(MODULE.SourceError) as found:
            action()
        self.assertEqual(found.exception.code, code)

    def test_prepared_policy_preserves_observed_pins_but_declined_source_is_disabled(self):
        self.assertEqual(POLICY['url'], MODULE.ZIP_URL)
        self.assertEqual(POLICY['reviewedRedirects'], [])
        self.assertEqual(POLICY['state'], 'disabled-operator-declined-terms')
        self.assertEqual(POLICY['expectedCompressedBytes'], 25833)
        self.assertEqual(POLICY['expectedCompressedSHA256'], 'de6ed831cd7426d9a7147d5c0a48b1e67a483cb7f8ecd6d3ae846848154a5657')
        self.assertEqual(POLICY['csvProfile']['member'], 'ASTMG173.csv')
        self.assertEqual(POLICY['termsApproval']['state'], 'declined')
        self.assertFalse(POLICY['adopted']); self.assertFalse(POLICY['scientificInference'])

    def test_notice_retains_all_section_paragraphs_excludes_scripts_and_footer(self):
        raw = ('<main><script>PRIVATE PROGRAM</script><h2>Other</h2><p>PRIVATE WEBSITE</p>' + NOTICE
               + '</main><footer><p>PRIVATE FOOTER</p></footer>').encode()
        result = MODULE.notice(raw)
        self.assertEqual(result['paragraphs'], 2); self.assertTrue(result['wholeSection'])
        self.assertEqual(result['rawHTMLSHA256'], hashlib.sha256(raw).hexdigest())
        self.assertEqual(result['sha256'], hashlib.sha256(result['text'].encode()).hexdigest())
        self.assertNotIn('PRIVATE', result['text']); self.assertIn('INDEMNIFY', result['text'])
        self.assertIn('written permission', result['text'])

    def test_notice_missing_section_terms_or_unclosed_paragraph_rejects(self):
        self.reject('NOTICE_SECTION_SHAPE', lambda: MODULE.notice(b'<h2>Other</h2><p>text</p>'))
        self.reject('NOTICE_REQUIRED_TERMS', lambda: MODULE.notice(NOTICE.replace('INDEMNIFY', 'omitted').encode()))
        self.reject('NOTICE_SECTION_SHAPE', lambda: MODULE.notice(NOTICE[:-6].encode()))

    def test_notice_duplicate_sections_nonparagraph_terms_and_size_reject(self):
        self.reject('NOTICE_SECTION_SHAPE', lambda: MODULE.notice((NOTICE + NOTICE).encode()))
        self.reject('NOTICE_NONPARAGRAPH_CONTENT', lambda: MODULE.notice(NOTICE.replace('<p>Keep', 'extra<p>Keep').encode()))
        self.reject('NOTICE_HTML_BOUND', lambda: MODULE.notice(b'x' * (MODULE.BOUNDS['noticeHTMLBytes'] + 1)))

    def test_realistic_content_wrapper_closes_before_share_and_last_updated(self):
        raw = ('<div id="content"><div class="container"><div class="row"><div class="sf_colsIn col-lg-9"><div>'
               + NOTICE + '</div></div></div></div><div class="container"><div class="page-tools">'
               '<p>Share</p><p>Last Updated Dec. 10, 2025</p></div></div></div>').encode()
        result = MODULE.notice(raw)
        self.assertEqual(result['paragraphs'], 2)
        self.assertNotIn('Share', result['text']); self.assertNotIn('Last Updated', result['text'])
        self.assertEqual(result['boundary']['end'], 'matching-container-close')

    def test_notice_keeps_all_legal_words_and_rejects_additional_in_container_paragraph(self):
        text = NOTICE.replace('Keep this', 'Share and Last Updated are literal legal words. Keep this')
        result = MODULE.notice(text.encode())
        self.assertIn('Share and Last Updated are literal legal words.', result['text'])
        self.reject('NOTICE_SECTION_SHAPE', lambda: MODULE.notice(NOTICE.replace('</div>', '<p>additional legal terms</p></div>').encode()))

    def test_notice_wrong_or_missing_container_changed_section_and_pin_reject(self):
        self.reject('NOTICE_CONTENT_CONTAINER', lambda: MODULE.notice(NOTICE.replace('sf-Long-text', 'other').encode()))
        self.reject('NOTICE_SECTION_BOUNDARY', lambda: MODULE.notice(NOTICE.replace('</div>', '<h2>New section</h2></div>').encode()))
        self.reject('EXACT_NOTICE_PIN_MISMATCH', lambda: MODULE.notice(NOTICE.encode(), {'expectedSHA256': '0' * 64}))
        result = MODULE.notice(NOTICE.encode())
        self.assertEqual(MODULE.notice(NOTICE.encode(), {'expectedSHA256': result['sha256']})['sha256'], result['sha256'])

    def test_declined_pending_or_wrong_terms_approval_cannot_cross_network_gate(self):
        self.reject('OPERATOR_TERMS_DECLINED', lambda: MODULE.assert_terms_approval(POLICY))
        fixture = copy.deepcopy(POLICY); fixture['termsApproval']['state'] = 'approved'
        self.reject('OPERATOR_TERMS_DECLINED', lambda: MODULE.assert_terms_approval(fixture))
        fixture['state'] = 'prepared-pending-operator-terms-approval'; fixture['termsApproval']['state'] = 'pending'
        self.reject('OPERATOR_TERMS_APPROVAL_PENDING', lambda: MODULE.assert_terms_approval(fixture))
        fixture['termsApproval']['state'] = 'approved'
        self.reject('OPERATOR_TERMS_APPROVAL_BINDING', lambda: MODULE.assert_terms_approval(fixture))
        fixture['state'] = 'reviewed-exact-byte-and-layout-proposal'
        fixture['termsApproval']['approvedNoticeSHA256'] = fixture['noticeProfile']['expectedSHA256']
        # Pure native gate fixture only: no fetch/controller invocation or authorization of real terms.
        MODULE.assert_terms_approval(fixture)

    def test_zip_one_csv_size_crc_sha_and_regular_file(self):
        content = b'1,2,3,4\n'; unpacked, record = MODULE.archive(packed(content, mode=stat.S_IFREG | 0o644))
        self.assertEqual(unpacked, content); self.assertEqual(record['bytes'], len(content))
        self.assertEqual(record['sha256'], hashlib.sha256(content).hexdigest())
        self.assertEqual(record['crc32'], format(MODULE.zlib.crc32(content), '08x'))

    def test_zip_traversal_absolute_directory_backslash_and_non_ascii_reject(self):
        for name in ['../table.csv', '/table.csv', 'a/table.csv', 'a\\table.csv', 'a..csv', 'data/', 'é.csv']:
            self.reject('ZIP_MEMBER_PROFILE', lambda name=name: MODULE.archive(packed(names=(name,))))

    def test_zip_executable_source_archive_encrypted_and_extras_reject(self):
        for name in ['script.py', 'library.js', 'program.exe', 'nested.zip', 'table.csv.exe']:
            self.reject('ZIP_MEMBER_PROFILE', lambda name=name: MODULE.archive(packed(names=(name,))))
        for names in [('a.csv', 'extra.txt'), ('a.csv', 'b.csv')]:
            self.reject('ZIP_MEMBER_COUNT_OR_COMMENT', lambda names=names: MODULE.archive(packed(names=names)))
        raw = bytearray(packed()); central = raw.index(b'PK\x01\x02')
        struct.pack_into('<H', raw, 6, 1); struct.pack_into('<H', raw, central + 8, 1)
        self.reject('ZIP_MEMBER_PROFILE', lambda: MODULE.archive(bytes(raw)))

    def test_zip_symlink_and_other_special_file_reject(self):
        for mode in [stat.S_IFLNK | 0o777, stat.S_IFIFO | 0o600, stat.S_IFDIR | 0o755]:
            self.reject('ZIP_MEMBER_PROFILE', lambda mode=mode: MODULE.archive(packed(mode=mode)))

    def test_zip_duplicate_names_reject(self):
        with __import__('warnings').catch_warnings():
            __import__('warnings').simplefilter('ignore', UserWarning)
            self.reject('ZIP_MEMBER_COUNT_OR_COMMENT', lambda: MODULE.archive(packed(names=('same.csv', 'same.csv'))))

    def test_zip_crc_corruption_rejects(self):
        raw = bytearray(packed(b'not-a-real-spectrum\n'))
        offset = 30 + len('synthetic.csv'); raw[offset] ^= 1
        with self.assertRaises(zipfile.BadZipFile):
            MODULE.archive(bytes(raw))

    def test_zip_compression_bomb_size_ratio_unsupported_method_and_container_reject(self):
        self.reject('ZIP_MEMBER_PROFILE', lambda: MODULE.archive(packed(b'a' * 100000, compression=zipfile.ZIP_DEFLATED)))
        self.reject('ZIP_CONTAINER_PROFILE', lambda: MODULE.archive(b'x' * (MODULE.BOUNDS['compressedBytes'] + 1)))
        self.reject('ZIP_MEMBER_PROFILE', lambda: MODULE.archive(packed(compression=zipfile.ZIP_BZIP2)))
        self.reject('ZIP_CONTAINER_PROFILE', lambda: MODULE.archive(b'EXE' + packed()))
        self.reject('ZIP_CONTAINER_PROFILE', lambda: MODULE.archive(packed() + b'trailer'))
        self.reject('ZIP_CONTAINER_PROFILE', lambda: MODULE.archive(packed(comment=b'comment')))

    def test_exact_reviewed_header_and_column_roles_required(self):
        self.reject('CSV_REVIEWED_PROFILE', lambda: MODULE.profile(None))
        wrong = copy.deepcopy(PROFILE); wrong['roles'] = ['wavelength_nm'] * 4
        self.reject('CSV_REVIEWED_PROFILE', lambda: MODULE.profile(wrong))
        data = table(); data[1] = 'different,header,is,unsupported'
        self.reject('CSV_EXACT_HEADER', lambda: MODULE.numeric_table(('\n'.join(data) + '\n').encode(), PROFILE))

    def test_all_2002_original_grid_values_preserved_without_irradiance_renormalization(self):
        result = MODULE.numeric_table(('\n'.join(table()) + '\n').encode(), PROFILE)
        self.assertEqual(result['rowCount'], 2002); self.assertEqual(result['rows'][0], ['280', '1.00', '2.00', '3.00'])
        self.assertEqual(result['rows'][-1], ['4000', '1.00', '2.00', '3.00'])
        self.assertTrue(result['sourceOrderPreserved']); self.assertEqual(result['renormalization'], 'none')
        self.assertFalse(result['scientificInference'])
        self.assertTrue(all(row[2] == '2.00' for row in result['rows']))

    def test_numeric_axis_duplicates_order_nonpositive_wrong_endpoints_or_count_reject(self):
        for row_index, row_text in [(2, '0,1,2,3'), (3, '280,1,2,3'), (2, '281,1,2,3')]:
            data = table(); data[row_index] = row_text
            self.reject('CSV_AXIS_ORDER_OR_SUPPORT', lambda data=data: MODULE.numeric_table('\n'.join(data).encode(), PROFILE))
        data = table(); data.pop()
        self.reject('CSV_EXACT_COUNT_OR_ENDPOINTS', lambda: MODULE.numeric_table('\n'.join(data).encode(), PROFILE))
        data = table() + ['4001,1,2,3']
        self.reject('CSV_ROW_SHAPE_OR_BOUND', lambda: MODULE.numeric_table('\n'.join(data).encode(), PROFILE))

    def test_nonfinite_negative_underflow_overflow_and_code_tokens_reject(self):
        for token, code in [('NaN', 'CSV_NUMERIC_TOKEN'), ('Infinity', 'CSV_NUMERIC_TOKEN'), ('print(1)', 'CSV_NUMERIC_TOKEN'),
                            ('-1', 'CSV_NUMERIC_RANGE'), ('1e-999', 'CSV_NUMERIC_RANGE'), ('1e999', 'CSV_NUMERIC_RANGE')]:
            data = table(); data[2] = '280,' + token + ',2,3'
            self.reject(code, lambda data=data: MODULE.numeric_table('\n'.join(data).encode(), PROFILE))

    def test_column_projection_uses_reviewed_roles_not_assumed_webpage_order(self):
        profile = copy.deepcopy(PROFILE); profile['roles'] = ['wavelength_nm', 'extraterrestrial', 'directNormal', 'global37Tilt']
        result = MODULE.numeric_table('\n'.join(table()).encode(), profile)
        self.assertEqual(result['rows'][0], ['280', '1.00', '3.00', '2.00'])

    def test_unknown_headers_report_only_safe_labels_and_hashes_not_numeric_or_code(self):
        hints = MODULE.header_hints(b'ASTM G173 synthetic test only\nprint(1),280,Global tilt,Direct normal\n')
        text = json.dumps(hints)
        self.assertNotIn('print(1)', text); self.assertNotIn('"text": "280"', text)
        self.assertIn('Global tilt', text); self.assertTrue(hints[1][0]['withheld'])
        malicious = MODULE.header_hints(b'ASTM G173 synthetic test only\nGlobal print(1),Global import os,Direct x=1,Etr\n')
        self.assertTrue(all(item.get('withheld') for item in malicious[1][:3]))

    def test_unreviewed_redirect_stops_before_following_or_reading_body(self):
        response = Response(status=302, location='https://other.invalid/private?token=SECRET')
        observations = []
        with patch.object(MODULE.urllib.request, 'build_opener') as build:
            build.return_value.open.return_value = response
            self.reject('UNREVIEWED_REDIRECT', lambda: MODULE.fetch(MODULE.ZIP_URL, 100, POLICY, observations))
            self.assertEqual(build.return_value.open.call_count, 1)
        self.assertEqual(response.reads, 0); self.assertNotIn('SECRET', json.dumps(observations))

    def test_only_exact_reviewed_https_redirect_follows_and_transport_is_bounded(self):
        policy = copy.deepcopy(POLICY); target = 'https://www.nlr.gov/approved-metadata-test.zip'
        policy['reviewedRedirects'] = [{'from': MODULE.ZIP_URL, 'to': target}]
        with patch.object(MODULE.urllib.request, 'build_opener') as build:
            build.return_value.open.side_effect = [Response(status=302, location=target), Response(raw=b'abc')]
            raw, receipt = MODULE.fetch(MODULE.ZIP_URL, 3, policy, [])
            self.assertEqual(raw, b'abc'); self.assertEqual(receipt['finalURL'], target)
            self.assertEqual(build.return_value.open.call_count, 2)

    def test_transport_unknown_initial_url_type_size_and_declared_size_reject(self):
        self.reject('INITIAL_URL_UNREVIEWED', lambda: MODULE.fetch('https://example.invalid/a.zip', 10, POLICY, []))
        for response, limit, code in [(Response(media='text/html'), 10, 'HTTP_CONTENT_TYPE'),
                                       (Response(raw=b'abcd'), 3, 'HTTP_BYTE_BOUND')]:
            with patch.object(MODULE.urllib.request, 'build_opener') as build:
                build.return_value.open.return_value = response
                self.reject(code, lambda: MODULE.fetch(MODULE.ZIP_URL, limit, POLICY, []))
        response = Response(); response.headers.replace_header('Content-Length', '9')
        with patch.object(MODULE.urllib.request, 'build_opener') as build:
            build.return_value.open.return_value = response
            self.reject('HTTP_DECLARED_SIZE', lambda: MODULE.fetch(MODULE.ZIP_URL, 10, POLICY, []))


if __name__ == '__main__':
    unittest.main()
