"""Hosted inert G173 source proposal. No code acquisition, normalization or adoption."""
import csv
import datetime
from decimal import Decimal, InvalidOperation
import hashlib
from html.parser import HTMLParser
import importlib.util
import io
import json
import math
import os
from pathlib import Path
import re
import stat
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib

ROOT = Path(__file__).resolve().parents[1]
ZIP_URL = 'https://www.nlr.gov/media/docs/libraries/grid/zip/astmg173.zip?sfvrsn=1ef05e45_5'
NOTICE_URL = 'https://www.nlr.gov/disclaimer'
ROLES = ['wavelength_nm', 'extraterrestrial', 'global37Tilt', 'directNormal']
BOUNDS = {'compressedBytes': 1048576, 'uncompressedBytes': 2097152, 'compressionRatio': 100, 'archiveMembers': 1,
          'noticeHTMLBytes': 524288, 'noticeCharacters': 24000, 'csvFieldCharacters': 240, 'rows': 2002, 'reportBytes': 1048576}
FILES = ['solar-pipeline/spectrum-source.json', 'solar-pipeline/propose-spectrum.py', 'tests/solar/test_spectrum_source.py',
         'docs/solar-spectrum-source.md', '.github/workflows/solar-spectrum-source.yml']


class SourceError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Bounded source proposal rejected')


def fail(code):
    raise SourceError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def unique(items):
    result = {}
    for key, value in items:
        if key in result:
            fail('DUPLICATE_JSON_KEY')
        result[key] = value
    return result


def load_policy():
    policy = json.loads((ROOT / FILES[0]).read_bytes(), object_pairs_hook=unique)
    if (set(policy) != {'schema', 'id', 'state', 'url', 'landingURL', 'noticeURL', 'reviewedRedirects', 'expectedCompressedBytes',
                       'expectedCompressedSHA256', 'csvProfile', 'noticeSection', 'noticeProfile', 'termsApproval', 'inspectionReceipt',
                       'bounds', 'quantities', 'scientificInference', 'adopted'}
            or policy['schema'] != 1 or policy['id'] != 'nlr-astm-g173-03-global37-source-proposal-v1'
            or policy['url'] != ZIP_URL or policy['noticeURL'] != NOTICE_URL or policy['noticeSection'] != 'Data and Software'
            or policy['landingURL'] != 'https://www.nlr.gov/grid/solar-resource/spectra-am1.5' or policy['bounds'] != BOUNDS
            or policy['quantities'] != {role: 'nm' if role == 'wavelength_nm' else 'W/(m2*nm)' for role in ROLES}
            or policy['scientificInference'] is not False or policy['adopted'] is not False):
        fail('SOURCE_POLICY')
    redirects = policy['reviewedRedirects']
    if type(redirects) is not list or len(redirects) > 4:
        fail('REDIRECT_POLICY')
    for pair in redirects:
        if type(pair) is not dict or set(pair) != {'from', 'to'}:
            fail('REDIRECT_POLICY')
        for url in pair.values():
            parsed = urllib.parse.urlsplit(url)
            if (parsed.scheme != 'https' or parsed.hostname != 'www.nlr.gov' or parsed.port not in (None, 443)
                    or parsed.username or parsed.password or parsed.fragment or len(url) > 512):
                fail('REDIRECT_POLICY')
        for url in pair.values():
            path = urllib.parse.urlsplit(url).path
            if path not in ('/disclaimer', '/disclaimer/') and not path.lower().endswith('/astmg173.zip'):
                fail('REDIRECT_RESOURCE_PROFILE')
    reviewed = policy['state'] in ('prepared-pending-operator-terms-approval', 'reviewed-exact-byte-and-layout-proposal', 'disabled-operator-declined-terms')
    if reviewed:
        if (type(policy['expectedCompressedBytes']) is not int or not 0 < policy['expectedCompressedBytes'] <= BOUNDS['compressedBytes']
                or type(policy['expectedCompressedSHA256']) is not str or not re.fullmatch('[a-f0-9]{64}', policy['expectedCompressedSHA256'])):
            fail('EXACT_BYTE_PIN_REQUIRED')
        profile(policy['csvProfile'])
    elif (policy['state'] != 'inspection-before-exact-byte-and-layout-review'
            or any(policy[key] is not None for key in ['expectedCompressedBytes', 'expectedCompressedSHA256', 'csvProfile'])):
        fail('SOURCE_REVIEW_STATE')
    expected_notice = policy['noticeProfile']
    if (type(expected_notice) is not dict or set(expected_notice) != {'heading', 'containerTag', 'containerClasses', 'paragraphs', 'expectedSHA256'}
            or expected_notice['heading'] != 'Data and Software' or expected_notice['containerTag'] != 'div'
            or expected_notice['containerClasses'] != ['sfContentBlock', 'sf-Long-text'] or expected_notice['paragraphs'] != 2
            or not re.fullmatch('[a-f0-9]{64}', expected_notice['expectedSHA256'])):
        fail('NOTICE_PROFILE')
    approval = policy['termsApproval']
    if (type(approval) is not dict or set(approval) != {'state', 'approvedNoticeSHA256'}
            or approval['state'] not in ('pending', 'approved', 'declined')
            or approval['state'] in ('pending', 'declined') and approval['approvedNoticeSHA256'] is not None):
        fail('OPERATOR_TERMS_APPROVAL_PROFILE')
    if type(policy['inspectionReceipt']) is not dict or policy['inspectionReceipt'].get('workflowRunId') != '46652576357':
        fail('INSPECTION_RECEIPT')
    return policy


def assert_terms_approval(policy):
    if policy['state'] == 'disabled-operator-declined-terms' or policy['termsApproval']['state'] == 'declined':
        fail('OPERATOR_TERMS_DECLINED')
    if policy['termsApproval']['state'] != 'approved':
        fail('OPERATOR_TERMS_APPROVAL_PENDING')
    if (policy['termsApproval']['approvedNoticeSHA256'] != policy['noticeProfile']['expectedSHA256']
            or policy['state'] != 'reviewed-exact-byte-and-layout-proposal'):
        fail('OPERATOR_TERMS_APPROVAL_BINDING')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def redirect_hint(location):
    parsed = urllib.parse.urlsplit(location)
    result = {'locationSHA256': sha(location.encode('utf-8')), 'queryPresent': bool(parsed.query)}
    if parsed.scheme == 'https' and parsed.hostname and re.fullmatch('[A-Za-z0-9.-]{1,253}', parsed.hostname):
        result['scheme'] = 'https'; result['host'] = parsed.hostname
        if re.fullmatch('/[A-Za-z0-9_./%+-]{0,256}', parsed.path):
            result['path'] = parsed.path
    return result


def fetch(url, limit, policy, observations):
    if url not in (ZIP_URL, NOTICE_URL):
        fail('INITIAL_URL_UNREVIEWED')
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    current, visited = url, set()
    for _ in range(3):
        if current in visited:
            fail('REDIRECT_CYCLE')
        visited.add(current)
        request = urllib.request.Request(current, headers={'User-Agent': 'CrystalDeveloper-G173-source-review/1', 'Accept-Encoding': 'identity'})
        try:
            response = opener.open(request, timeout=30)
        except urllib.error.HTTPError as error:
            if error.code not in (301, 302, 303, 307, 308):
                raise
            response = error
        with response:
            if response.status in (301, 302, 303, 307, 308):
                location = response.headers.get('Location', '')
                if not location or len(location) > 2048 or any(ord(char) < 32 for char in location):
                    fail('REDIRECT_LOCATION')
                target = urllib.parse.urljoin(current, location)
                observations.append({'status': response.status, **redirect_hint(target)})
                if {'from': current, 'to': target} not in policy['reviewedRedirects']:
                    fail('UNREVIEWED_REDIRECT')
                current = target; continue
            if response.status != 200 or response.headers.get('Content-Encoding', 'identity').lower() != 'identity':
                fail('HTTP_RESPONSE_PROFILE')
            media = response.headers.get_content_type()
            if url == NOTICE_URL and media != 'text/html' or url == ZIP_URL and media not in ('application/zip', 'application/x-zip-compressed', 'application/octet-stream'):
                fail('HTTP_CONTENT_TYPE')
            raw = response.read(limit + 1)
            if len(raw) > limit:
                fail('HTTP_BYTE_BOUND')
            declared = response.headers.get('Content-Length')
            if declared is not None and (not declared.isdigit() or int(declared) != len(raw)):
                fail('HTTP_DECLARED_SIZE')
            return raw, {'initialURL': url, 'finalURL': current, 'bytes': len(raw), 'sha256': sha(raw), 'contentType': media}
    fail('REDIRECT_LIMIT')


class NoticeParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.heading = None; self.heading_text = []; self.active = False; self.sections = 0
        self.paragraph = None; self.paragraphs = []; self.ignored = 0
        self.div_depth = 0; self.content_blocks = []; self.target_depth = None; self.boundary_closed = False

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'template', 'noscript'):
            self.ignored += 1
        if self.ignored:
            return
        if tag == 'div':
            self.div_depth += 1
            classes = dict(attrs).get('class', '').split()
            if {'sfContentBlock', 'sf-Long-text'} <= set(classes):
                self.content_blocks.append(self.div_depth)
        if tag in ('footer', 'nav'):
            self.active = False
        if tag in ('h1', 'h2', 'h3'):
            if self.active:
                fail('NOTICE_SECTION_BOUNDARY')
            self.active = False; self.heading = tag; self.heading_text = []
        if self.active and tag == 'p':
            if self.paragraph is not None or self.div_depth != self.target_depth:
                fail('NOTICE_PARAGRAPH_SHAPE')
            self.paragraph = []
        if self.active and tag == 'br' and self.paragraph is not None:
            self.paragraph.append(' ')

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'template', 'noscript'):
            self.ignored = max(0, self.ignored - 1); return
        if self.ignored:
            return
        if self.heading == tag:
            if ' '.join(''.join(self.heading_text).split()) == 'Data and Software':
                if not self.content_blocks or self.content_blocks[-1] != self.div_depth:
                    fail('NOTICE_CONTENT_CONTAINER')
                self.sections += 1; self.active = True
                self.target_depth = self.div_depth
            self.heading = None
        if self.active and tag == 'p' and self.paragraph is not None:
            self.paragraphs.append(' '.join(''.join(self.paragraph).split())); self.paragraph = None
        if tag in ('main', 'footer'):
            self.active = False
        if tag == 'div':
            if self.active and self.div_depth == self.target_depth:
                if self.paragraph is not None:
                    fail('NOTICE_PARAGRAPH_SHAPE')
                self.active = False; self.boundary_closed = True
            if self.content_blocks and self.content_blocks[-1] == self.div_depth:
                self.content_blocks.pop()
            self.div_depth -= 1

    def handle_data(self, data):
        if self.ignored:
            return
        if self.heading:
            self.heading_text.append(data)
        elif self.active:
            if self.paragraph is not None:
                self.paragraph.append(data)
            elif data.strip():
                fail('NOTICE_NONPARAGRAPH_CONTENT')


def notice(raw, expected=None):
    if len(raw) > BOUNDS['noticeHTMLBytes']:
        fail('NOTICE_HTML_BOUND')
    parser = NoticeParser(); parser.feed(raw.decode('utf-8', errors='strict')); parser.close()
    text = 'Data and Software\n\n' + '\n\n'.join(parser.paragraphs)
    if (parser.sections != 1 or parser.paragraph is not None or not parser.boundary_closed
            or len(parser.paragraphs) != 2 or len(text) > BOUNDS['noticeCharacters']):
        fail('NOTICE_SECTION_SHAPE')
    for phrase in ['entire notice', 'credit the U.S.', 'Department of Energy', 'endorse or promote', 'written permission',
                   'not obligated', 'not guarantee or endorse', 'INDEMNIFY', 'AS IS', 'LIABLE']:
        if phrase not in text:
            fail('NOTICE_REQUIRED_TERMS')
    if expected is not None and sha(text.encode('utf-8')) != expected['expectedSHA256']:
        fail('EXACT_NOTICE_PIN_MISMATCH')
    return {'sourceURL': NOTICE_URL, 'heading': 'Data and Software', 'text': text, 'sha256': sha(text.encode('utf-8')),
            'rawHTMLSHA256': sha(raw), 'paragraphs': len(parser.paragraphs), 'wholeSection': True,
            'boundary': {'containerTag': 'div', 'containerClasses': ['sfContentBlock', 'sf-Long-text'], 'end': 'matching-container-close'},
            'textEncoding': 'UTF8-visible-text-HTML-entities-decoded-whitespace-collapsed',
            'credit': 'U.S. Department of Energy (DOE)/NLR/ALLIANCE', 'endorsementPermission': False}


def archive(raw):
    if len(raw) > BOUNDS['compressedBytes'] or not raw.startswith(b'PK\x03\x04') or raw[-22:-18] != b'PK\x05\x06':
        fail('ZIP_CONTAINER_PROFILE')
    with zipfile.ZipFile(io.BytesIO(raw)) as packed:
        entries = packed.infolist()
        if len(entries) != 1 or packed.comment:
            fail('ZIP_MEMBER_COUNT_OR_COMMENT')
        item = entries[0]
        if (not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\\.csv', item.filename) or '..' in item.filename
                or item.header_offset != 0 or item.is_dir() or item.flag_bits & 1
                or stat.S_IFMT(item.external_attr >> 16) not in (0, stat.S_IFREG)
                or item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                or not 0 < item.file_size <= BOUNDS['uncompressedBytes'] or item.compress_size <= 0
                or item.file_size > item.compress_size * BOUNDS['compressionRatio']):
            fail('ZIP_MEMBER_PROFILE')
        with packed.open(item) as handle:
            content = handle.read(BOUNDS['uncompressedBytes'] + 1)
        if len(content) != item.file_size or zlib.crc32(content) != item.CRC:
            fail('ZIP_SIZE_OR_CRC')
        return content, {'name': item.filename, 'compressedBytes': item.compress_size, 'bytes': len(content),
                         'compression': item.compress_type, 'crc32': format(item.CRC, '08x'), 'sha256': sha(content)}


def profile(value):
    if (type(value) is not dict or set(value) != {'member', 'preambleRows', 'columns', 'roles'}
            or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\\.csv', value['member'])
            or type(value['preambleRows']) is not list or len(value['preambleRows']) > 1
            or type(value['columns']) is not list or len(value['columns']) != 4
            or any(type(cell) is not str for cell in value['columns']) or len(set(value['columns'])) != 4
            or type(value['roles']) is not list or sorted(value['roles']) != sorted(ROLES)):
        fail('CSV_REVIEWED_PROFILE')
    for row in value['preambleRows'] + [value['columns']]:
        if type(row) is not list or not 1 <= len(row) <= 4 or any(type(cell) is not str or len(cell) > 240 for cell in row):
            fail('CSV_REVIEWED_HEADER')
    return value


def csv_rows(raw):
    csv.field_size_limit(BOUNDS['csvFieldCharacters'])
    return csv.reader(io.StringIO(raw.decode('utf-8-sig', errors='strict'), newline=''), strict=True)


def header_hints(raw):
    rows = csv_rows(raw); hints = []
    for _ in range(2):
        row = next(rows, None)
        if row is None or len(row) > 4:
            fail('CSV_HEADER_SHAPE')
        result = []
        for cell in row:
            safe_label = re.fullmatch(r'(?:ASTM G173|Wvlgth|Wavelength|Etr|Global|Direct)[A-Za-z0-9 .*^()/+,_-]{0,230}', cell)
            if cell == '' or (safe_label and not re.search(r'\b(?:eval|exec|print|import|require|function|lambda|return|os|sys)\b|\b[A-Za-z_][A-Za-z0-9_.]*\(', cell, re.IGNORECASE)):
                result.append({'text': cell})
            else:
                result.append({'withheld': True, 'characters': len(cell), 'sha256': sha(cell.encode('utf-8'))})
        hints.append(result)
    return hints


def numeric_table(raw, reviewed):
    reviewed = profile(reviewed); reader = csv_rows(raw)
    for expected in reviewed['preambleRows'] + [reviewed['columns']]:
        if next(reader, None) != expected:
            fail('CSV_EXACT_HEADER')
    result, previous = [], Decimal(0)
    for row in reader:
        if len(row) != 4 or len(result) >= 2002:
            fail('CSV_ROW_SHAPE_OR_BOUND')
        values = []
        for cell in row:
            if not re.fullmatch(r'[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]{1,3})?', cell) or len(cell) > 80:
                fail('CSV_NUMERIC_TOKEN')
            try:
                exact = Decimal(cell); binary = float(exact)
            except (InvalidOperation, ValueError, OverflowError):
                fail('CSV_NUMERIC_RANGE')
            if not exact.is_finite() or exact < 0 or not math.isfinite(binary) or exact != 0 and binary == 0:
                fail('CSV_NUMERIC_RANGE')
            values.append(exact)
        point = dict(zip(reviewed['roles'], values)); wavelength = point['wavelength_nm']
        if not 280 <= wavelength <= 4000 or wavelength <= previous:
            fail('CSV_AXIS_ORDER_OR_SUPPORT')
        previous = wavelength
        result.append([str(point[role]) for role in ROLES])
    if len(result) != 2002 or Decimal(result[0][0]) != 280 or Decimal(result[-1][0]) != 4000:
        fail('CSV_EXACT_COUNT_OR_ENDPOINTS')
    return {'columns': ROLES, 'units': ['nm', 'W/(m2*nm)', 'W/(m2*nm)', 'W/(m2*nm)'], 'rows': result,
            'encoding': 'exact-source-decimal-values-as-strings', 'rowCount': 2002, 'sourceOrderPreserved': True,
            'renormalization': 'none', 'interpolation': 'not-assigned', 'scientificInference': False}


def main():
    report = {'schema': 1, 'task': 'G173-bounded-source-proposal', 'state': 'proposed', 'complete': False, 'adopted': False,
              'scientificInference': False, 'temporaryFilesCreated': 0, 'rawPayloadPersistence': 'none',
              **{key: os.environ.get(env) for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'),
                  ('sourceRef', 'GITHUB_REF'), ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]}}
    stage, controller = 'hosted-policy', None
    try:
        if len(sys.argv) != 1:
            fail('ARGUMENTS_UNSUPPORTED')
        spec = importlib.util.spec_from_file_location('cd_solar_source_controller', ROOT / 'data-pipeline/pipeline.py')
        controller = importlib.util.module_from_spec(spec); spec.loader.exec_module(controller)
        controller.assert_hosted(json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes()))
        policy = load_policy(); report['policySHA256'] = sha((ROOT / FILES[0]).read_bytes()); report['redirects'] = []
        stage = 'operator-terms-approval'; assert_terms_approval(policy)
        stage = 'data-notice'; html, report['noticeRetrieval'] = fetch(NOTICE_URL, BOUNDS['noticeHTMLBytes'], policy, report['redirects'])
        report['notice'] = notice(html, policy['noticeProfile']); del html
        stage = 'official-numeric-zip'; raw, report['source'] = fetch(ZIP_URL, BOUNDS['compressedBytes'], policy, report['redirects'])
        report['retrievedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        if policy['expectedCompressedSHA256'] is not None and (sha(raw) != policy['expectedCompressedSHA256'] or len(raw) != policy['expectedCompressedBytes']):
            fail('EXACT_COMPRESSED_PIN_MISMATCH')
        stage = 'safe-zip-inventory'; content, inventory = archive(raw); report['inventory'] = [inventory]; del raw
        report['observedHeaders'] = header_hints(content)
        stage = 'reviewed-csv-profile'
        if policy['csvProfile'] is None:
            fail('CSV_PROFILE_AND_BYTE_PIN_UNREVIEWED')
        if inventory['name'] != policy['csvProfile']['member']:
            fail('CSV_MEMBER_IDENTITY')
        report['spectrum'] = numeric_table(content, policy['csvProfile']); del content
        report['complete'] = True
    except Exception as error:
        code = error.code if isinstance(error, SourceError) else controller.safe_failure(error, stage)['code'] if controller else 'CONTROLLER_SETUP_FAILED'
        report['failure'] = {'stage': stage, 'code': code}
        report['proposalKind'] = 'metadata-only'; report.pop('spectrum', None)
    report['sourceHashes'] = {name: sha((ROOT / name).read_bytes()) for name in FILES + ['data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']}
    text = json.dumps(report, ensure_ascii=True, indent=2, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > BOUNDS['reportBytes']:
        report.pop('spectrum', None); report['complete'] = False; report['failure'] = {'stage': 'report', 'code': 'REPORT_BOUND'}
        text = json.dumps(report, ensure_ascii=True, indent=2, allow_nan=False) + '\n'
    if len(text.encode('utf-8')) > BOUNDS['reportBytes']:
        fail('REPORT_BOUND')
    destination = ROOT / 'solar-spectrum-source-evidence/report.json'; destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return 0 if report['complete'] else 1


if __name__ == '__main__':
    sys.exit(main())
