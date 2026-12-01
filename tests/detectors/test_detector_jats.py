"""First-party synthetic JATS fixtures; no source acquisition or third-party XML."""
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('cd_detector_jats', ROOT / 'detector-pipeline/inspect-jats.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def fixture():
    return ('<?xml version="1.0" encoding="UTF-8"?><article xmlns:xlink="http://www.w3.org/1999/xlink">'
            '<front><journal-meta><journal-title-group><journal-title>Nature Communications</journal-title></journal-title-group></journal-meta>'
            '<article-meta><article-id pub-id-type="doi">' + m.DOI + '</article-id><article-id pub-id-type="pmc">' + m.PMCID
            + '</article-id><article-id pub-id-type="pmid">' + m.PMID + '</article-id><title-group><article-title>' + m.TITLE
            + '</article-title></title-group><pub-date><year>2023</year></pub-date><volume>14</volume><elocation-id>5352</elocation-id>'
            '<permissions><license><license-p>Creative Commons Attribution 4.0 International License; third-party terms apply unless credited otherwise. '
            '<ext-link xlink:href="https://creativecommons.org/licenses/by/4.0/">License</ext-link></license-p></license></permissions>'
            '</article-meta></front><body><sec><p>EQE and responsivity at −2 V: 76.6% and 0.38 A W<sup>−1</sup> at 620 nm; '
            '43.4% and 0.34 A W<sup>−1</sup> at 970 nm.</p><p>Noise current spectral density at −1 V.</p>'
            '<p>Reported electrical bandwidth (0.5 Hz).</p></sec></body></article>').encode('utf-8')


class JATS(unittest.TestCase):
    def rejected(self, raw, code=None):
        with self.assertRaises(m.JATSRejected) as caught:
            m.inspect_jats(raw)
        if code:
            self.assertEqual(caught.exception.code, code)

    def test_fixed_primary_identity_numeric_fields_and_source_hash(self):
        raw = fixture()
        result = m.inspect_jats(raw)
        self.assertEqual(result['sourceSHA256'], hashlib.sha256(raw).hexdigest())
        self.assertEqual(result['facts']['pairs'][0], {'wavelengthNm': 620, 'eqePercent': 76.6, 'responsivityAW': .38})
        self.assertEqual(result['facts']['pairs'][1], {'wavelengthNm': 970, 'eqePercent': 43.4, 'responsivityAW': .34})
        self.assertIsNone(result['facts']['temperatureK'])
        self.assertIsNone(result['facts']['enbwHz'])
        self.assertTrue(all(result['identity'].values()))
        self.assertFalse(result['inspection']['externalResourcesRead'])

    def test_wrong_or_duplicate_article_doi(self):
        self.rejected(fixture().replace(m.DOI.encode(), b'10.0000/wrong'), 'JATS_DOI')
        duplicate = ('<article-id pub-id-type="doi">' + m.DOI + '</article-id>').encode()
        self.rejected(fixture().replace(b'<title-group>', duplicate + b'<title-group>'), 'JATS_IDENTITY_SHAPE')

    def test_single_efetch_article_collection_preserves_complete_source_hash(self):
        article = fixture().split(b'?>', 1)[1]
        raw = b'<pmc-articleset>' + article + b'</pmc-articleset>'
        result = m.inspect_jats(raw)
        self.assertEqual(result['sourceSHA256'], hashlib.sha256(raw).hexdigest())
        self.assertTrue(result['inspection']['singleArticleCollection'])
        self.assertEqual(result['facts'], m.inspect_jats(fixture())['facts'])

    def test_collection_cannot_hide_duplicate_articles_or_metadata_only_response(self):
        article = fixture().split(b'?>', 1)[1]
        for payload in (article + article, article + b'<error/>', b'unexpected' + article):
            self.rejected(b'<pmc-articleset>' + payload + b'</pmc-articleset>', 'JATS_COLLECTION_SHAPE')
        begin, end = article.index(b'<body>'), article.index(b'</body>') + len(b'</body>')
        metadata_only = article[:begin] + article[end:] + b'<!--' + b'padding ' * 128 + b'-->'
        self.rejected(b'<pmc-articleset>' + metadata_only + b'</pmc-articleset>', 'JATS_IDENTITY_SHAPE')

    def test_wrong_primary_repository_and_pubmed_ids(self):
        self.rejected(fixture().replace(m.PMCID.encode(), b'PMC00000000'), 'JATS_PMCID')
        self.rejected(fixture().replace(m.PMID.encode(), b'00000000'), 'JATS_PMID')
        self.assertTrue(m.inspect_jats(fixture().replace(m.PMCID.encode(), m.PMCID[3:].encode()))['identity']['articlePMCIDVerified'])

    def test_title_journal_year_volume_and_location_are_required(self):
        for before, after in [(m.TITLE.encode(), b'Another title'), (b'>Nature Communications<', b'>Another journal<'),
                              (b'>2023<', b'>2024<'), (b'>14<', b'>15<'), (b'>5352<', b'>5353<')]:
            self.rejected(fixture().replace(before, after))

    def test_rights_must_be_in_primary_article_permissions(self):
        self.rejected(fixture().replace(b'<permissions>', b'<other>').replace(b'</permissions>', b'</other>'), 'JATS_IDENTITY_SHAPE')
        self.rejected(fixture().replace(b'licenses/by/4.0/', b'licenses/by-nc/4.0/'), 'JATS_LICENSE')
        self.rejected(fixture().replace(b'Creative Commons Attribution 4.0', b'Unresolved license'), 'JATS_LICENSE')

    def test_changed_pairs_bias_and_ambiguous_paragraphs_are_rejected(self):
        self.rejected(fixture().replace(b'0.38 A', b'0.39 A'), 'JATS_RESPONSE_PAIRS')
        self.rejected(fixture().replace('−2 V'.encode(), '−3 V'.encode()), 'JATS_RESPONSE_PARAGRAPH')
        self.rejected(fixture().replace(b'</sec>', '<p>EQE responsivity -2 V 76.6% 43.4%</p></sec>'.encode()), 'JATS_RESPONSE_PARAGRAPH')

    def test_conflicting_noise_and_bandwidth_context_must_remain_observed(self):
        self.rejected(fixture().replace('−1 V'.encode(), '−2 V'.encode()), 'JATS_NOISE_BIAS')
        self.rejected(fixture().replace(b'0.5 Hz', b'1 Hz'), 'JATS_BANDWIDTH')
        self.assertEqual(m.inspect_jats(fixture())['facts']['unmatchedNoiseBiasV'], -1)

    def test_figure_or_reference_prose_cannot_supply_response_pairs(self):
        raw = fixture()
        begin, end = raw.index(b'<p>EQE'), raw.index(b'</p>') + 4
        paragraph = raw[begin:end]
        for tag in (b'fig', b'ref-list', b'supplementary-material', b'code'):
            self.rejected(raw[:begin] + b'<' + tag + b'>' + paragraph + b'</' + tag + b'>' + raw[end:], 'JATS_RESPONSE_PARAGRAPH')

    def test_standard_external_jats_doctype_is_removed_without_resource_reads(self):
        doctype = b'<!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Archiving DTD v1.3//EN" "https://jats.nlm.nih.gov/fixture-only.dtd">'
        raw = fixture().replace(b'<article ', doctype + b'<article ', 1)
        original, calls = m.ET.fromstring, []
        def without_doctype(value):
            self.assertNotIn('<!DOCTYPE', value)
            calls.append(True)
            return original(value)
        with patch('builtins.open', side_effect=AssertionError('external resource read')), patch.object(m.ET, 'fromstring', side_effect=without_doctype):
            result = m.inspect_jats(raw)
        self.assertEqual(calls, [True])
        self.assertEqual(result['sourceSHA256'], hashlib.sha256(raw).hexdigest())
        self.assertTrue(result['inspection']['externalDoctypeIgnored'])
        self.assertFalse(result['inspection']['externalResourcesRead'])

    def test_entity_and_internal_subset_constructs_never_reach_elementtree(self):
        for declaration in (b'<!DOCTYPE article [<!ENTITY a "x">]>', b'<!DOCTYPE article [<!ENTITY a SYSTEM "file:///private">]>',
                            b'<!DOCTYPE article [<!ENTITY % a SYSTEM "https://example.invalid/">%a;]>',
                            b'<!DOCTYPE article []>', b'<!DOCTYPE wrong SYSTEM "https://example.invalid/dtd">'):
            raw = fixture().replace(b'<article ', declaration + b'<article ', 1)
            with patch.object(m.ET, 'fromstring', side_effect=AssertionError('unsafe XML parse')):
                self.rejected(raw)

    def test_external_system_collection_doctype_is_removed_without_resource_reads(self):
        article = fixture().split(b'?>', 1)[1]
        original = m.ET.fromstring
        for declaration in (b'<!DOCTYPE pmc-articleset SYSTEM "https://example.invalid/dtd">',
                            b'<!DOCTYPE pmc-articleset PUBLIC "inert identifier" "file:///private">'):
            raw = declaration + b'<pmc-articleset>' + article + b'</pmc-articleset>'
            def without_doctype(value):
                self.assertNotIn('<!DOCTYPE', value)
                return original(value)
            with patch('builtins.open', side_effect=AssertionError('external read')), patch.object(m.ET, 'fromstring', side_effect=without_doctype):
                result = m.inspect_jats(raw)
            self.assertTrue(result['inspection']['externalDoctypeIgnored'])
            self.assertTrue(result['inspection']['singleArticleCollection'])
            self.assertFalse(result['inspection']['externalResourcesRead'])
            self.assertEqual(result['sourceSHA256'], hashlib.sha256(raw).hexdigest())

    def test_xinclude_and_stylesheet_processing_instructions_are_rejected(self):
        self.rejected(fixture().replace(b'<body>', b'<body><xi:include xmlns:xi="http://www.w3.org/2001/XInclude" href="file:///private"/>'), 'JATS_XINCLUDE_FORBIDDEN')
        self.rejected(fixture().replace(b'<body>', b'<?xml-stylesheet href="https://example.invalid/style"?><body>'), 'JATS_PI_FORBIDDEN')

    def test_utf8_encoding_size_depth_and_node_bounds(self):
        self.rejected(fixture() + b'\xff', 'JATS_UTF8')
        self.rejected(fixture().replace(b'UTF-8', b'UTF-16'), 'JATS_ENCODING')
        self.rejected(bytes(m.MAX_BYTES + 1), 'JATS_SIZE')
        self.rejected(fixture().replace(b'<body>', b'<body>' + b'<sec>' * 65).replace(b'</body>', b'</sec>' * 65 + b'</body>'), 'JATS_TREE_BOUND')
        self.rejected(fixture().replace(b'<body>', b'<body>' + b'<p/>' * m.MAX_NODES), 'JATS_XML_BOUND')


if __name__ == '__main__':
    if sys.argv[1:] == ['--metadata']:
        class MetadataResult(unittest.TestResult):
            def addFailure(self, test, error):
                self.failures.append({'test': test._testMethodName, 'code': 'JATS_SYNTHETIC_ASSERTION_FAILED'})
            def addError(self, test, error):
                code = error[1].code if isinstance(error[1], m.JATSRejected) else 'JATS_SYNTHETIC_UNCLASSIFIED'
                self.errors.append({'test': test._testMethodName, 'code': code})
        result = MetadataResult()
        unittest.defaultTestLoader.loadTestsFromTestCase(JATS).run(result)
        print(json.dumps({'schema': 1, 'state': 'passed' if result.wasSuccessful() else 'failed', 'testsRun': result.testsRun,
                          'failures': (result.failures + result.errors)[:12]}, allow_nan=False))
        sys.exit(0 if result.wasSuccessful() else 1)
    else:
        unittest.main()
