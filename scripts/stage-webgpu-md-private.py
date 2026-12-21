"""Stage the fixed upstream source and locked Three archive on GitHub only."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PIN = ROOT / 'solver-pipeline/webgpu-md-runtime/source-pin.json'
PIN_SHA = '376a4a97caa40570aa5a5f14464d6341bb49bf690b1789328964cd83058722fc'
COMMIT = 'f18e180488b6b8512ae8f858100e9d57248fe944'
TREE = '01b43c08651c03bac4158dd97cf290928a705918'
REPO = 'andeplane/webgpu-md'
THREE_URL = 'https://registry.npmjs.org/three/-/three-0.181.2.tgz'
THREE_SRI = 'sha512-k/CjiZ80bYss6Qs7/ex1TBlPD11whT9oKfT8oTGiHa34W4JRd1NiH/Tr1DbHWQ2/vMUypxksLnF2CfmlmM5XFQ=='


def require(ok, code):
    if not ok:
        raise ValueError(code)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect())


def fetch(url, limit, token=None):
    headers = {'User-Agent': 'CrystalDeveloper-webgpu-md-hosted/1'}
    if token:
        require(url.startswith('https://api.github.com/repos/' + REPO + '/git/'), 'api_host')
        headers.update({'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer ' + token,
                        'X-GitHub-Api-Version': '2022-11-28'})
    else:
        require(url == THREE_URL, 'archive_url')
    with OPENER.open(urllib.request.Request(url, headers=headers), timeout=25) as response:
        require(response.status == 200, 'http_status')
        data = response.read(limit + 1)
    require(len(data) <= limit, 'response_limit')
    return data


def main():
    require(os.environ.get('GITHUB_ACTIONS') == 'true' and os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted'
            and os.environ.get('GITHUB_REPOSITORY') == 'wowo515151/crystal-developer'
            and os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch'
            and os.environ.get('GITHUB_REF') == 'refs/heads/main' and os.environ.get('GITHUB_RUN_ATTEMPT') == '1'
            and os.environ.get('HOSTED_EXECUTION_AUTHORIZED') == 'true'
            and os.environ.get('EXPECTED_SHA') == os.environ.get('GITHUB_SHA'), 'host_scope')
    token = os.environ.get('GH_API_TOKEN', '')
    require(token and hashlib.sha256(PIN.read_bytes()).hexdigest() == PIN_SHA, 'pin_identity')
    pin = json.loads(PIN.read_text(encoding='utf-8'))
    require(pin['repository'] == REPO and pin['commit'] == COMMIT and pin['tree'] == TREE
            and pin['three']['url'] == THREE_URL and pin['three']['integrity'] == THREE_SRI
            and pin['three']['version'] == '0.181.2' and len(pin['files']) == 12, 'pin_scope')
    base = 'https://api.github.com/repos/' + REPO + '/git/'
    commit = json.loads(fetch(base + 'commits/' + COMMIT, 100000, token))
    require(commit['sha'] == COMMIT and commit['tree']['sha'] == TREE, 'commit_identity')
    tree = json.loads(fetch(base + 'trees/' + TREE + '?recursive=1', 4000000, token))
    require(tree['sha'] == TREE and tree['truncated'] is False, 'tree_identity')
    paths = {e['path']: e for e in tree['tree']}
    stage = Path(os.environ['RUNNER_TEMP']) / ('webgpu-md-private-' + os.environ['GITHUB_RUN_ID'])
    stage.mkdir(mode=0o700)
    total = 0
    records = []
    for item in pin['files']:
        name, blob, size = item['name'], item['blob'], item['bytes']
        require(name in paths and paths[name]['type'] == 'blob' and paths[name]['sha'] == blob
                and paths[name]['size'] == size and 0 < size <= 500000
                and not name.startswith('/') and '..' not in name.split('/'), 'tree_member')
        raw = json.loads(fetch(base + 'blobs/' + blob, 800000, token))
        require(raw['sha'] == blob and raw['encoding'] == 'base64', 'blob_envelope')
        data = base64.b64decode(raw['content'])
        require(len(data) == size and hashlib.sha256(data).hexdigest() == item['sha256']
                and hashlib.sha1(b'blob ' + str(size).encode() + b'\0' + data).hexdigest() == blob, 'blob_identity')
        total += size
        require(total <= 500000, 'source_budget')
        target = stage / 'upstream' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        records.append({'name': name, 'blob': blob, 'sha256': item['sha256'], 'bytes': size})
    archive = fetch(THREE_URL, 16000000)
    require('sha512-' + base64.b64encode(hashlib.sha512(archive).digest()).decode() == THREE_SRI, 'archive_integrity')
    wanted = set(pin['three']['members'])
    require(wanted == {'package/build/three.core.js', 'package/LICENSE'}, 'archive_members')
    found, expanded, count = {}, 0, 0
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r|gz') as tar:
        for member in tar:
            count += 1
            expanded += member.size
            require(count <= 20000 and expanded <= 80000000, 'archive_budget')
            if member.name not in wanted:
                continue
            require(member.isfile() and member.name not in found and member.size <= 4000000, 'archive_member')
            data = tar.extractfile(member).read(4000001)
            require(len(data) == member.size, 'archive_member_size')
            found[member.name] = data
    require(set(found) == wanted and b'MIT License' in found['package/LICENSE'], 'archive_license')
    for name, data in found.items():
        target = stage / 'three' / name.removeprefix('package/')
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    report = {'schema': 1, 'sourceCommit': COMMIT, 'sourceTree': TREE, 'files': records,
              'three': {'version': '0.181.2', 'integrity': THREE_SRI,
                        'members': {n: {'bytes': len(d), 'sha256': hashlib.sha256(d).hexdigest()} for n, d in found.items()}},
              'sourceBytes': total, 'archiveBytes': len(archive), 'hooksRun': False}
    (stage / 'stage-report.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'stage': 'verified', 'files': len(records), 'sourceBytes': total, 'archiveBytes': len(archive)}))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('{"stage":"failed","code":"STAGING_GUARD_OR_FETCH"}')
        raise SystemExit(1)
