"""Hosted, data-only AM0 header proposal. Importing this module performs no acquisition."""
import datetime
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import ssl
import struct
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
URL = 'https://lasp.colorado.edu/lisird/resources/lasp/hsrs/v2/binned_fs_hybrid_reference_spectrum_c2022-11-30_with_unc.nc'
BOUNDS = {'fileBytes': 16777216, 'headerBytes': 262144, 'dimensions': 32, 'variables': 32,
          'attributesPerList': 32, 'totalAttributes': 256, 'attributeBytes': 32768, 'legalBytes': 16384,
          'totalLegalBytes': 32768, 'rank': 8, 'nameBytes': 128, 'reportBytes': 262144}
FILES = ['solar-pipeline/lasp-spectrum-source.json', 'solar-pipeline/inspect-lasp-spectrum.py',
         'tests/solar/test_lasp_spectrum_source.py', 'docs/solar-spectrum-lasp.md', '.github/workflows/solar-spectrum-lasp.yml']
TYPES = {1: ('byte', 1), 2: ('char', 1), 3: ('short', 2), 4: ('int', 4), 5: ('float', 4), 6: ('double', 8)}
LEGAL_KEYS = {'license', 'licence', 'rights', 'usage_rights', 'license_statement', 'data_license'}
# Exact standard identifiers only, never arbitrary source notices or prose.
# Recognition is metadata classification, not source adoption or a rights grant.
LICENSE_IDENTIFIERS = frozenset({
    b'CC BY 4.0', b'CC-BY-4.0',
    b'Creative Commons Attribution 4.0 International',
    b'https://creativecommons.org/licenses/by/4.0/',
})


class SourceError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__('Bounded LASP metadata inspection rejected')


def fail(code):
    raise SourceError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            fail('DUPLICATE_POLICY_KEY')
        result[key] = value
    return result


def load_policy():
    raw = (ROOT / FILES[0]).read_bytes()
    if len(raw) > 16384:
        fail('POLICY_BOUND')
    value = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    if (set(value) != {'schema', 'id', 'state', 'mode', 'url', 'landingURL', 'version', 'datasetVersion', 'scope',
                       'publisherLicense', 'licenseURL', 'legalCodeURL', 'attribution', 'rightsReview', 'reviewedRedirects',
                       'expectedBytes', 'expectedSHA256', 'adopted', 'scientificInference', 'bounds'}
            or value['schema'] != 1 or value['id'] != 'lasp-tsis1-hsrs-full-spectrum-v2-metadata'
            or value['state'] != 'metadata-inspection-proposal-only' or value['mode'] != 'metadata-only'
            or value['url'] != URL or value['landingURL'] != 'https://lasp.colorado.edu/lisird/data/tsis1_hsrs_binned_fs'
            or value['version'] != 'c2022-11-30' or value['datasetVersion'] != 2
            or value['scope'] != 'extraterrestrial-AM0-solar-minimum; not-AM1.5G'
            or value['publisherLicense'] != 'CC-BY-4.0' or value['licenseURL'] != 'https://creativecommons.org/licenses/by/4.0/'
            or value['legalCodeURL'] != 'https://creativecommons.org/licenses/by/4.0/legalcode.en'
            or value['reviewedRedirects'] != [] or value['bounds'] != BOUNDS
            or value['expectedBytes'] is not None or value['expectedSHA256'] is not None
            or value['adopted'] is not False or value['scientificInference'] is not False):
        fail('SOURCE_POLICY')
    for key in ['attribution', 'rightsReview']:
        if type(value[key]) is not str or not 1 <= len(value[key]) <= 1024:
            fail('SOURCE_POLICY')
    return value


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def opener():
    # System trust roots and normal hostname/certificate verification; no proxy inheritance.
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect(),
                                      urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def response_metadata(response):
    """Header diagnostics only; never retain parameters, prose or response bodies."""
    values = response.headers.get_all('Content-Type', [])
    media = {'headerCount': len(values), 'state': 'missing'}
    if values:
        raw = values[0]
        if type(raw) is not str:
            media['state'] = 'unsupported-shape'
        else:
            media.update({'headerCharacters': len(raw), 'headerSHA256': sha(raw.encode('utf-8', errors='surrogatepass')),
                          'parametersPresent': ';' in raw, 'state': 'unsupported-shape'})
            token = raw.split(';', 1)[0].strip().lower()
            if (1 <= len(token) <= 128 and re.fullmatch(r'[a-z0-9][a-z0-9.+_-]*/[a-z0-9][a-z0-9.+_-]*', token)
                    and not any(ord(char) < 32 or ord(char) == 127 for char in raw)):
                media.update({'state': 'token', 'mimeToken': token})
    status = response.status if type(response.status) is int and 100 <= response.status <= 599 else None
    return {'status': status, 'contentType': media}


def fetch(url, observations, http_observation=None):
    if url != URL:
        fail('URL_UNREVIEWED')
    request = urllib.request.Request(url, headers={'User-Agent': 'CrystalDeveloper-LASP-metadata-review/1', 'Accept-Encoding': 'identity'})
    try:
        response = opener().open(request, timeout=30)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        if http_observation is not None:
            http_observation.update(response_metadata(response))
        if response.status in (301, 302, 303, 307, 308):
            location = response.headers.get('Location', '')
            if len(location) > 2048 or any(ord(c) < 32 or ord(c) == 127 for c in location):
                fail('REDIRECT_HEADER')
            target = urllib.parse.urlsplit(urllib.parse.urljoin(URL, location))
            hint = {'status': response.status, 'locationSHA256': sha(location.encode()), 'queryPresent': bool(target.query)}
            if target.scheme == 'https' and target.hostname and re.fullmatch('[A-Za-z0-9.-]{1,253}', target.hostname):
                hint['host'] = target.hostname
                if re.fullmatch('/[A-Za-z0-9_./+-]{0,512}', target.path):
                    hint['path'] = target.path
            observations.append(hint)
            fail('REDIRECT_METADATA_REVIEW_REQUIRED')
        if response.status != 200 or response.geturl() != URL:
            fail('HTTP_IDENTITY_OR_STATUS')
        if response.headers.get('Content-Encoding', 'identity').lower() != 'identity':
            fail('HTTP_ENCODING')
        media = response.headers.get_content_type()
        # Exact publisher endpoint was observed serving NetCDF as text/plain.
        # Permit that one observed header only after a bounded binary magic check;
        # prose, code, HTML, unknown formats and other URLs remain rejected.
        plain_cdf = response.headers.get_all('Content-Type', []) == ['text/plain']
        if media not in ('application/octet-stream', 'application/x-netcdf', 'application/netcdf') and not plain_cdf:
            fail('HTTP_CONTENT_TYPE')
        declared = response.headers.get('Content-Length')
        if declared is not None and (not re.fullmatch('[0-9]{1,10}', declared) or not 1 <= int(declared) <= BOUNDS['fileBytes']):
            fail('HTTP_DECLARED_SIZE')
        parts, size = [], 0
        if plain_cdf:
            prefix = response.read(4)
            if prefix not in (b'CDF\x01', b'CDF\x02'):
                fail('PLAINTEXT_CLASSIC_CDF_MAGIC_REQUIRED')
            parts, size = [prefix], len(prefix)
            if http_observation is not None:
                http_observation['payloadFormatGate'] = 'exact-publisher-text/plain-with-classic-CDF-1-or-2-magic'
        while True:
            part = response.read(min(65536, BOUNDS['fileBytes'] + 1 - size))
            if not part:
                break
            size += len(part)
            if size > BOUNDS['fileBytes']:
                fail('HTTP_BYTE_BOUND')
            parts.append(part)
        if not size or declared is not None and size != int(declared):
            fail('HTTP_DECLARED_SIZE')
        return b''.join(parts)


def format_of(raw):
    if raw[:4] == b'CDF\x01':
        return 'CDF-1'
    if raw[:4] == b'CDF\x02':
        return 'CDF-2'
    if raw[:4] == b'CDF\x05':
        return 'CDF-5-unsupported'
    if raw[:8] == b'\x89HDF\r\n\x1a\n':
        return 'HDF5-NetCDF4-not-established'
    return 'unknown'


class Header:
    """Bounded classic CDF-1/2 metadata grammar; never decodes variable data.

    Primary grammar: https://docs.unidata.ucar.edu/netcdf-c/current/file_format_specifications.html
    """
    def __init__(self, stream, file_bytes):
        if type(file_bytes) is not int or not 8 <= file_bytes <= BOUNDS['fileBytes']:
            fail('FILE_BOUND')
        self.stream, self.file_bytes, self.offset = stream, file_bytes, 0
        self.attributes, self.legal_bytes = 0, 0

    def take(self, count):
        if type(count) is not int or count < 0 or self.offset + count > min(self.file_bytes, BOUNDS['headerBytes']):
            fail('HEADER_BOUND')
        value = self.stream.read(count)
        if len(value) != count:
            fail('HEADER_TRUNCATED')
        self.offset += count
        return value

    def uint(self):
        return struct.unpack('>I', self.take(4))[0]

    def padded(self, size):
        raw = self.take(size)
        if any(self.take((-size) % 4)):
            fail('HEADER_PADDING')
        return raw

    def name(self):
        size = self.uint()
        if not 1 <= size <= BOUNDS['nameBytes']:
            fail('HEADER_NAME_BOUND')
        raw = self.padded(size)
        if not re.fullmatch(rb'[A-Za-z_][A-Za-z0-9_.-]{0,127}', raw):
            fail('HEADER_NAME_PROFILE')
        return raw.decode('ascii')

    def count(self, expected, maximum):
        tag, count = self.uint(), self.uint()
        if tag == 0 and count == 0:
            return 0
        if tag != expected or not 1 <= count <= maximum:
            fail('HEADER_LIST_PROFILE')
        return count

    def attrs(self):
        result, seen = [], set()
        for _ in range(self.count(12, BOUNDS['attributesPerList'])):
            self.attributes += 1
            if self.attributes > BOUNDS['totalAttributes']:
                fail('ATTRIBUTE_COUNT_BOUND')
            name, kind, count = self.name(), self.uint(), self.uint()
            if name in seen or kind not in TYPES:
                fail('ATTRIBUTE_IDENTITY_OR_TYPE')
            seen.add(name)
            size = count * TYPES[kind][1]
            if size > BOUNDS['attributeBytes']:
                fail('ATTRIBUTE_BYTE_BOUND')
            raw = self.padded(size)
            item = {'name': name, 'type': TYPES[kind][0], 'count': count, 'bytes': size, 'sha256': sha(raw)}
            if name.lower() in LEGAL_KEYS:
                if kind != 2 or not 1 <= size <= BOUNDS['legalBytes']:
                    fail('LEGAL_ATTRIBUTE_PROFILE')
                self.legal_bytes += size
                if self.legal_bytes > BOUNDS['totalLegalBytes']:
                    fail('LEGAL_ATTRIBUTE_BOUND')
                # Preserve complete notice evidence as length/hash only. A marker
                # inside arbitrary prose cannot authorize emitting that prose.
                if raw in LICENSE_IDENTIFIERS:
                    item['legalStatus'] = 'recognized-license-identifier'
                    item['licenseId'] = 'CC-BY-4.0'
                else:
                    item['legalStatus'] = 'unreviewed-notice'
            elif name.lower() == 'units':
                if (kind != 2 or not 1 <= size <= 128 or not re.fullmatch(rb'[A-Za-z0-9 _/^*().+%-]{1,128}', raw)
                        or re.search(rb'[A-Za-z_][A-Za-z0-9_]*\s*\(', raw)):
                    fail('UNIT_METADATA_PROFILE')
                item['unitText'] = raw.decode('ascii')
            # All other attribute payloads remain hashes, including numeric header values and prose.
            result.append(item)
        return result

    def parse(self):
        magic = self.take(4)
        if magic not in (b'CDF\x01', b'CDF\x02'):
            fail('FORMAT_METADATA_REVIEW_REQUIRED')
        numrecs = self.uint()
        if numrecs == 0xffffffff:
            fail('STREAMING_RECORD_COUNT_UNSUPPORTED')
        dims, names = [], set()
        for _ in range(self.count(10, BOUNDS['dimensions'])):
            name, length = self.name(), self.uint()
            if name in names or length > BOUNDS['fileBytes']:
                fail('DIMENSION_PROFILE')
            names.add(name); dims.append({'name': name, 'length': length, 'unlimited': length == 0})
        if sum(dim['unlimited'] for dim in dims) > 1:
            fail('MULTIPLE_UNLIMITED_DIMENSIONS')
        global_attrs = self.attrs()
        variables, names = [], set()
        for _ in range(self.count(11, BOUNDS['variables'])):
            name, rank = self.name(), self.uint()
            if name in names or rank > BOUNDS['rank']:
                fail('VARIABLE_PROFILE')
            names.add(name); ids = [self.uint() for _ in range(rank)]
            if any(index >= len(dims) for index in ids) or any(dims[index]['unlimited'] for index in ids[1:]):
                fail('VARIABLE_DIMENSION_REFERENCE')
            attrs, kind, vsize = self.attrs(), self.uint(), self.uint()
            begin = self.uint() if magic[-1] == 1 else struct.unpack('>Q', self.take(8))[0]
            if kind not in TYPES or begin % 4 or begin > self.file_bytes:
                fail('VARIABLE_TYPE_OR_OFFSET')
            record = bool(ids and dims[ids[0]]['unlimited'])
            elements = 1
            for index in ids[1:] if record else ids:
                elements *= dims[index]['length']
                if elements > BOUNDS['fileBytes']:
                    fail('VARIABLE_SIZE_BOUND')
            size = elements * TYPES[kind][1]
            if size > BOUNDS['fileBytes'] or vsize != size + (-size) % 4:
                fail('VARIABLE_VSIZE')
            variables.append({'name': name, 'dimensionIds': ids, 'shape': [numrecs if dims[i]['unlimited'] else dims[i]['length'] for i in ids],
                              'type': TYPES[kind][0], 'attributes': attrs, 'begin': begin, 'vsize': vsize,
                              'recordVariable': record, 'slabBytes': size})
        header_bytes = self.offset
        fixed_end, last_fixed = header_bytes, header_bytes
        records = [var for var in variables if var['recordVariable']]
        stride = sum(var['vsize'] for var in records)
        if len(records) == 1 and records[0]['type'] in ('byte', 'char', 'short'):
            stride = records[0]['slabBytes']
        record_base = records[0]['begin'] if records else None
        first_offset = record_base
        for var in variables:
            begin = var['begin']
            if begin < header_bytes:
                fail('VARIABLE_HEADER_OVERLAP')
            if not var['recordVariable']:
                if begin < last_fixed or begin + var['vsize'] > self.file_bytes:
                    fail('VARIABLE_DATA_LAYOUT')
                last_fixed = fixed_end = begin + var['vsize']
            else:
                if begin != first_offset:
                    fail('RECORD_LAYOUT')
                first_offset += var['vsize']
                end = begin + (numrecs - 1) * stride + var['slabBytes'] if numrecs else begin
                if end > self.file_bytes:
                    fail('RECORD_DATA_BOUND')
        if records and (record_base < fixed_end or not numrecs and record_base > self.file_bytes):
            fail('RECORD_FIXED_OVERLAP')
        # Every record includes its padding, including the final record. The
        # documented single byte/char/short exception is already in stride.
        if records and numrecs and record_base + numrecs * stride > self.file_bytes:
            fail('RECORD_DATA_BOUND')
        legal = [item for item in global_attrs if 'legalStatus' in item]
        legal += [item for var in variables for item in var['attributes'] if 'legalStatus' in item]
        unreviewed_legal = any(item['legalStatus'] != 'recognized-license-identifier' for item in legal)
        self.metadata = {'format': 'CDF-' + str(magic[-1]), 'headerBytes': header_bytes, 'numRecords': numrecs,
                'dimensions': dims, 'globalAttributes': global_attrs, 'variables': variables, 'recordStrideBytes': stride,
                'numericPayloadDecoded': False, 'maximumHeaderReadOffset': self.offset,
                'rights': ('file-rights-missing-review-required' if not legal else
                           'file-rights-unreviewed-notice-review-required' if unreviewed_legal else
                           'publisher-CC-BY-4.0-and-recognized-file-license-identifiers-proposal; exact-review-pending')}
        if not legal:
            fail('FILE_RIGHTS_METADATA_MISSING')
        if unreviewed_legal:
            fail('FILE_RIGHTS_REVIEW_REQUIRED')
        return self.metadata


def inspect_header(raw):
    if type(raw) is not bytes or len(raw) > BOUNDS['fileBytes']:
        fail('FILE_BOUND')
    return Header(io.BytesIO(raw), len(raw)).parse()


def main():
    report = {'schema': 1, 'task': 'LASP-AM0-metadata-only-source-proposal', 'state': 'proposed', 'complete': False,
              'mode': 'metadata-only', 'adopted': False, 'scientificInference': False, 'numericPayloadDecoded': False,
              'temporaryFilesCreated': 0, 'temporarySourceRemoved': True, 'rawPayloadPersistence': 'none-memory-only',
              'redirects': [], 'httpResponse': {}}
    stage, raw = 'hosted-policy', None
    try:
        if len(sys.argv) != 1:
            fail('ARGUMENTS_UNSUPPORTED')
        spec = importlib.util.spec_from_file_location('cd_lasp_existing_host_guard', ROOT / 'data-pipeline/pipeline.py')
        controller = importlib.util.module_from_spec(spec); spec.loader.exec_module(controller)
        pins = json.loads((ROOT / 'data-pipeline/reviewed-pins.json').read_bytes())
        controller.assert_hosted(pins); report['python'] = pins['python']
        for key, env in [('sourceRepository', 'GITHUB_REPOSITORY'), ('sourceCommit', 'GITHUB_SHA'), ('sourceRef', 'GITHUB_REF'),
                         ('workflowRunId', 'GITHUB_RUN_ID'), ('workflowRunAttempt', 'GITHUB_RUN_ATTEMPT')]:
            value = os.environ.get(env, '')
            if not re.fullmatch('[A-Za-z0-9_./-]{1,160}', value):
                fail('RUN_IDENTITY')
            report[key] = value
        stage = 'source-policy'; policy = load_policy(); report['policySHA256'] = sha((ROOT / FILES[0]).read_bytes())
        report['scope'] = policy['scope']; report['datasetVersion'] = policy['datasetVersion']
        report['assetVersion'] = policy['version']; report['licenseURL'] = policy['licenseURL']
        stage = 'official-AM0-asset'; raw = fetch(URL, report['redirects'], report['httpResponse'])
        report['source'] = {'url': URL, 'bytes': len(raw), 'sha256': sha(raw), 'magicHex': raw[:8].hex(), 'observedFormat': format_of(raw)}
        report['retrievedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        stage = 'classic-header-only'; parser = Header(io.BytesIO(raw), len(raw))
        try:
            report['header'] = parser.parse()
        except SourceError:
            if hasattr(parser, 'metadata'):
                report['header'] = parser.metadata
            raise
        report['complete'] = True
        report['adoptionState'] = 'unadopted-first-observed-byte-and-header-proposal; no-numeric-conversion'
    except Exception as error:
        # Deliberately do not serialize arbitrary parser/network/native exception text.
        report['failure'] = {'stage': stage, 'code': error.code if isinstance(error, SourceError) else 'UNCLASSIFIED_METADATA_INSPECTION_FAILURE'}
    finally:
        raw = None
    report['sourceHashes'] = {name: sha((ROOT / name).read_bytes()) for name in FILES + ['data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json']}
    text = json.dumps(report, ensure_ascii=True, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > BOUNDS['reportBytes']:
        report.pop('header', None); report['complete'] = False; report['failure'] = {'stage': 'report', 'code': 'REPORT_BOUND'}
        text = json.dumps(report, ensure_ascii=True, indent=2, allow_nan=False) + '\n'
    if len(text.encode()) > BOUNDS['reportBytes']:
        fail('REPORT_BOUND')
    destination = ROOT / 'solar-spectrum-lasp-evidence/report.json'; destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding='utf-8')
    return 0 if report['complete'] else 1


if __name__ == '__main__':
    sys.exit(main())
