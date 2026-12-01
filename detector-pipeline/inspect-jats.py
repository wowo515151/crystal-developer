"""Inert inspection of one fixed primary article representation; stdlib only."""
import hashlib
import json
import re
import sys
import xml.etree.ElementTree as ET

URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=10475073&retmode=xml'
DOI, PMCID, PMID = '10.1038/s41467-023-40620-3', 'PMC10475073', '37660051'
TITLE = 'Flexible and broadband colloidal quantum dots photodiode array for pixel-level X-ray to near-infrared image fusion'
MAX_BYTES, MAX_NODES, MAX_DEPTH = 4194304, 50000, 64
XLINK = '{http://www.w3.org/1999/xlink}href'


class JATSRejected(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Primary JATS representation rejected')


def require(ok, code):
    if not ok:
        raise JATSRejected(code)


def content(node):
    return re.sub(r'\s+', ' ', ''.join(node.itertext()).replace('\u2212', '-')).strip()


def one(parent, path):
    nodes = parent.findall(path)
    require(len(nodes) == 1, 'JATS_IDENTITY_SHAPE')
    return nodes[0]


def inspect_jats(raw):
    require(type(raw) is bytes and 1024 <= len(raw) <= MAX_BYTES, 'JATS_SIZE')
    try:
        xml = raw.decode('utf-8', errors='strict')
    except UnicodeError:
        raise JATSRejected('JATS_UTF8') from None
    require('\0' not in xml and xml.count('<') <= MAX_NODES, 'JATS_XML_BOUND')
    declaration = re.match(r'^\ufeff?\s*<\?xml\s+([^?]{1,256})\?>', xml)
    if declaration:
        enc = re.search(r'encoding\s*=\s*([\'"])([^\'"]+)\1', declaration[1])
        require(enc is None or enc[2].lower() == 'utf-8', 'JATS_ENCODING')
    require(re.search(r'<!\s*ENTITY\b', xml, re.I) is None, 'JATS_ENTITY_FORBIDDEN')
    require(re.search(r'<\?(?!xml(?:\s|\?>))', xml, re.I) is None, 'JATS_PI_FORBIDDEN')
    # External declarations are inert metadata, irrespective of their URL.
    # Remove the bounded declaration before parsing; never resolve its resource.
    # Internal subsets, entities and unsupported roots remain forbidden.
    starts = list(re.finditer(r'<!DOCTYPE\b', xml, re.I))
    require(len(starts) <= 1, 'JATS_DOCTYPE_FORBIDDEN')
    external_doctype = bool(starts)
    if starts:
        quoted = r'(?:"[^"<>\[\]&]{1,512}"|\'[^\'<>\[\]&]{1,512}\')'
        match = re.match(r'<!DOCTYPE\s+(?:article|pmc-articleset)\s+(?:PUBLIC\s+'
                         + quoted + r'\s+' + quoted + r'|SYSTEM\s+' + quoted + r')\s*>', xml[starts[0].start():])
        require(match is not None, 'JATS_DOCTYPE_FORBIDDEN')
        begin, end = starts[0].start(), starts[0].start() + match.end()
        xml = xml[:begin] + xml[end:]
    try:
        root = ET.fromstring(xml)
    except (ET.ParseError, ValueError):
        raise JATSRejected('JATS_XML_INVALID') from None
    stack, node_count = [(root, 1)], 0
    while stack:
        node, depth = stack.pop()
        node_count += 1
        require(depth <= MAX_DEPTH and node_count <= MAX_NODES and len(node.attrib) <= 64, 'JATS_TREE_BOUND')
        require(not node.tag.startswith('{http://www.w3.org/2001/XInclude}'), 'JATS_XINCLUDE_FORBIDDEN')
        stack.extend((child, depth + 1) for child in node)
    # EFetch may wrap a full article in a collection. Only a single complete
    # article is accepted; metadata-only replies still fail the existing body
    # and rights checks. The source hash covers the complete original entity.
    collection = root.tag == 'pmc-articleset'
    if collection:
        require(not root.attrib and len(root) == 1 and root[0].tag == 'article'
                and not (root.text or '').strip() and not (root[0].tail or '').strip(), 'JATS_COLLECTION_SHAPE')
        root = root[0]
    require(root.tag == 'article', 'JATS_ARTICLE_ROOT')
    front, body = one(root, 'front'), one(root, 'body')
    meta = one(front, 'article-meta')
    def article_id(kinds):
        values = [content(n) for n in meta.findall('article-id') if n.get('pub-id-type') in kinds]
        require(len(values) == 1, 'JATS_IDENTITY_SHAPE')
        return values[0]
    require(article_id({'doi'}) == DOI, 'JATS_DOI')
    require(article_id({'pmc', 'pmcid'}) in (PMCID, PMCID[3:]), 'JATS_PMCID')
    require(article_id({'pmid'}) == PMID, 'JATS_PMID')
    require(content(one(meta, 'title-group/article-title')) == TITLE, 'JATS_TITLE')
    require(content(one(front, 'journal-meta/journal-title-group/journal-title')) == 'Nature Communications', 'JATS_JOURNAL')
    years = [content(n) for n in meta.findall('pub-date/year')]
    require(years and all(year == '2023' for year in years), 'JATS_YEAR')
    require(content(one(meta, 'volume')) == '14' and content(one(meta, 'elocation-id')) == '5352', 'JATS_CITATION')
    permissions = one(meta, 'permissions')
    licenses = permissions.findall('license')
    require(1 <= len(licenses) <= 4, 'JATS_LICENSE')
    rights = []
    for license_node in licenses:
        value = content(license_node)
        links = [n.get(XLINK) or n.get('href') for n in license_node.iter()]
        cc_links = [url for url in links if url and 'creativecommons.org/licenses/' in url]
        require(all(url in ('http://creativecommons.org/licenses/by/4.0/', 'https://creativecommons.org/licenses/by/4.0/') for url in cc_links), 'JATS_LICENSE')
        if ('Creative Commons Attribution 4.0 International License' in value and cc_links
                and re.search(r'third.party', value, re.I) and 'unless' in value.lower()):
            rights.append(value)
    require(len(rights) == 1, 'JATS_LICENSE')
    blocked = {'fig', 'table-wrap', 'supplementary-material', 'ref-list', 'sub-article', 'app', 'code', 'preformat', 'script', 'style'}
    paragraphs, stack, chars = [], [body], 0
    while stack:
        node = stack.pop()
        if node.tag in blocked:
            continue
        if node.tag == 'p' and not any(child.tag in blocked for child in node.iter()):
            value = content(node)
            chars += len(value)
            require(chars <= 8388608 and len(paragraphs) < 4096, 'JATS_PARAGRAPH_BOUND')
            paragraphs.append(value)
        stack.extend(reversed(list(node)))
    responses = [p for p in paragraphs if re.search(r'\bEQE\b', p) and re.search(r'responsivity', p, re.I)
                 and re.search(r'-\s*2\s*V\b', p) and re.search(r'76\.6\s*%', p) and re.search(r'43\.4\s*%', p)]
    require(len(responses) == 1, 'JATS_RESPONSE_PARAGRAPH')
    pairs = [(float(m[1]), re.sub(r'\s+', '', m[2])) for m in re.finditer(r'([0-9]+(?:\.[0-9]+)?)\s*(%|A\s*W\s*-\s*1|nm)(?![A-Za-z])', responses[0])]
    require(pairs[:6] == [(76.6, '%'), (.38, 'AW-1'), (620, 'nm'), (43.4, '%'), (.34, 'AW-1'), (970, 'nm')], 'JATS_RESPONSE_PAIRS')
    require(any(re.search(r'noise current spectral density', p, re.I) and re.search(r'-\s*1\s*V\b', p) for p in paragraphs), 'JATS_NOISE_BIAS')
    require(any(re.search(r'electrical bandwidth\s*\(\s*0\.5\s*Hz\s*\)', p, re.I) for p in paragraphs), 'JATS_BANDWIDTH')
    digest = lambda value: hashlib.sha256(value.encode('utf-8')).hexdigest()
    return {'schema': 1, 'state': 'inspected', 'sourceSHA256': hashlib.sha256(raw).hexdigest(), 'sourceBytes': len(raw),
            'identity': {'articleDOIVerified': True, 'articlePMCIDVerified': True, 'articlePMIDVerified': True,
                         'articleTitleVerified': True, 'journalYearVolumeLocationVerified': True},
            'rights': {'license': 'CC BY 4.0', 'licenseURL': 'https://creativecommons.org/licenses/by/4.0/',
                       'articlePermissionsNoticeObserved': True, 'thirdPartyExclusionsNoticeObserved': True,
                       'scope': 'manual-primary-review-plus-article-permissions-association; not-automated-legal-authority'},
            'facts': {'biasV': -2, 'pairs': [{'wavelengthNm': 620, 'eqePercent': 76.6, 'responsivityAW': .38},
                                          {'wavelengthNm': 970, 'eqePercent': 43.4, 'responsivityAW': .34}],
                      'unmatchedNoiseBiasV': -1, 'reportedElectricalBandwidthHz': .5, 'enbwHz': None,
                      'temperatureK': None, 'orientation': None, 'experimentalUncertainty': None},
            'inspection': {'paragraphCount': len(paragraphs), 'nodeCount': node_count,
                           'responseParagraphSHA256': digest(responses[0]), 'rightsParagraphSHA256': digest(rights[0]),
                           'externalDoctypeIgnored': external_doctype, 'singleArticleCollection': collection,
                           'externalResourcesRead': False}}


if __name__ == '__main__':
    try:
        require(sys.argv[1:] == ['--stdin'], 'JATS_ARGUMENTS')
        result = inspect_jats(sys.stdin.buffer.read(MAX_BYTES + 1))
        print(json.dumps(result, allow_nan=False))
    except Exception as error:
        code = error.code if isinstance(error, JATSRejected) else 'JATS_UNCLASSIFIED'
        print(json.dumps({'schema': 1, 'state': 'failed', 'failure': {'code': code}}))
        sys.exit(1)
