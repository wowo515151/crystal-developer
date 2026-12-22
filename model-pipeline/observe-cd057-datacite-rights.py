"""One bounded, read-only DataCite DOI metadata observation. Never fetch data."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

DOI = '10.6084/m9.figshare.6815699.v11'
URL = 'https://api.datacite.org/dois/' + DOI
LIMIT = 1048576
OUTPUT = Path('cd057-datacite-evidence/report.json')


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def bounded_text(value):
    if type(value) is not str:
        return None
    return ''.join(c if c.isprintable() else '\\u%04x' % ord(c) for c in value[:160])[:160]


def public_uri(value):
    if type(value) is not str or len(value) > 2048:
        return None
    try:
        u = urlsplit(value)
        if u.scheme not in ('http', 'https') or not u.hostname or u.username or u.password:
            return None
        return bounded_text(u.scheme + '://' + u.netloc + u.path)
    except ValueError:
        return None


def main():
    if (os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('GITHUB_RUN_ATTEMPT') != '1'
            or os.environ.get('GITHUB_REF') != 'refs/heads/main'
            or os.environ.get('HOSTED_EXECUTION_AUTHORIZED') != 'true'):
        raise ValueError('HOSTED_FIRST_ATTEMPT_REQUIRED')
    report = {'schemaVersion': 1, 'sourceCommit': os.environ.get('GITHUB_SHA'),
              'workflowRunId': os.environ.get('GITHUB_RUN_ID'), 'requestedDOI': DOI,
              'state': 'metadata-unobserved', 'dataAcquisition': False, 'targetAccess': False,
              'rightsDecision': 'not-made', 'fileBinding': 'Separate pinned Figshare v11 file 64391379; not verified by this DOI request'}
    try:
        request = Request(URL, headers={'Accept': 'application/vnd.api+json', 'User-Agent': 'CrystalDeveloper-metadata-review/1'})
        with build_opener(NoRedirect()).open(request, timeout=20) as response:
            report['httpStatus'] = response.status
            if response.status != 200 or response.headers.get_content_type() not in ('application/json', 'application/vnd.api+json'):
                raise ValueError('RESPONSE_TYPE')
            raw = response.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ValueError('RESPONSE_BOUND')
        report['metadataSHA256'] = hashlib.sha256(raw).hexdigest()
        data = json.loads(raw)['data']
        attr = data['attributes']
        if data.get('id', '').lower() != DOI or attr.get('doi', '').lower() != DOI:
            raise ValueError('DOI_MISMATCH')
        rights = attr.get('rightsList')
        if rights is not None and type(rights) is not list:
            raise ValueError('RIGHTS_SCHEMA')
        entries = []
        for item in (rights or [])[:16]:
            if type(item) is not dict:
                entries.append({'state': 'unsupported-entry'})
                continue
            entries.append({'rights': bounded_text(item.get('rights')),
                            'rightsUri': public_uri(item.get('rightsUri')),
                            'rightsIdentifier': bounded_text(item.get('rightsIdentifier')),
                            'rightsIdentifierScheme': bounded_text(item.get('rightsIdentifierScheme')),
                            'schemeUri': public_uri(item.get('schemeUri'))})
        dates = []
        for item in (attr.get('dates') or [])[:16]:
            if type(item) is dict and item.get('dateType') in ('Created', 'Updated', 'Issued', 'Available'):
                date = item.get('date')
                dates.append({'type': item['dateType'], 'date': date if type(date) is str and re.fullmatch(r'[0-9T:Z+.\-/]{1,40}', date) else None})
        report.update(state='version-doi-metadata-observed', doi=DOI,
                      version=bounded_text(attr.get('version')), rightsList=entries,
                      rightsListPresent=rights is not None, rightsListTruncated=len(rights or []) > 16,
                      dates=dates)
    except HTTPError as error:
        report['failure'] = 'HTTP_' + str(error.code)
    except (URLError, TimeoutError, OSError):
        report['failure'] = 'NETWORK_UNAVAILABLE'
    except (ValueError, KeyError, TypeError, AttributeError, IndexError):
        report['failure'] = 'RESPONSE_INVALID_OR_UNSUPPORTED'
    OUTPUT.parent.mkdir(exist_ok=True)
    with OUTPUT.open('x', encoding='utf-8') as out:
        json.dump(report, out, sort_keys=True, ensure_ascii=True, allow_nan=False)
        out.write('\n')
    return 0 if report['state'] == 'version-doi-metadata-observed' else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError):
        sys.exit(1)
