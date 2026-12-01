"""Bounded JSON-only extraction of a trusted release evidence artifact on a hosted runner."""
import hashlib, io, json, sys, zipfile
allowed = {'release-evidence/report.json', 'vertical-evidence/report.json', 'contracts-evidence/report.json',
           'compiler-policy-evidence/report.json', 'runtime-evidence/core.json', 'bridge-evidence/core.json',
           'scheduler-evidence/report.json', 'artifact-evidence/report.json', 'workflow-negative-evidence/report.json',
           'runtime-boundary-evidence/report.json', 'dist/release.json', 'dist/release-inputs.json', 'dist/sbom.json',
           'dist/asset-inventory.json', 'dist/third-party/notices.json'}
def parse(data):
    def pairs(items):
        result = {}
        for key, value in items:
            assert key not in result
            result[key] = value
        return result
    return json.loads(data, object_pairs_hook=pairs, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('nonfinite JSON')))
archive = sys.stdin.buffer.read(8 * 2**20 + 1); assert len(archive) <= 8 * 2**20
with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
    members = bundle.infolist(); names = set(bundle.namelist())
    assert len(members) == len(names) and names in (allowed, allowed | {'headless-evidence/report.json'})
    assert sum(member.file_size for member in members) <= 8 * 2**20
    for member in members:
        assert member.file_size <= 4 * 2**20 and not member.flag_bits & 1
        assert (member.external_attr >> 16) & 0o170000 != 0o120000
    report = parse(bundle.read('release-evidence/report.json'))
    release_bytes = bundle.read('dist/release.json'); release = parse(release_bytes)
    inventory_bytes = bundle.read('dist/asset-inventory.json'); inventory = parse(inventory_bytes)
    headless = parse(bundle.read('headless-evidence/report.json')) if 'headless-evidence/report.json' in names else None
assert report['state'] == 'verified-existing-artifact'
sha = lambda data: hashlib.sha256(data).hexdigest()
assert sha(release_bytes) == report['releaseSHA256'] and sha(inventory_bytes) == report['inventorySHA256']
assert release['releaseId'] == inventory['releaseId']
source = release['source']
assert report['sourceCommit'] == source['commit'] and report['sourceRepository'] == source['repository']
assert report['sourceRef'] == source['ref'] and report['workflowRunId'] == source['workflowRunId'] and report['workflowRunAttempt'] == source['workflowRunAttempt']
r1 = release.get('capabilityScope', {}).get('nativeBuild', {}).get('r1Enabled', False)
assert isinstance(r1, bool) and (headless is not None) == r1
if r1:
    assert headless['state'] == 'succeeded' and headless['mode'] == 'existing-artifact' and headless['artifactMode'] == 'existing-dist-without-rebuild'
    binding = headless['productionBinding']
    assert binding == {'releaseId': release['releaseId'], 'releaseSHA256': sha(release_bytes), 'inventorySHA256': sha(inventory_bytes),
                       'moduleInventorySHA256': release['moduleInventory']['sha256'], 'builds': 1, 'r1Enabled': True, 'allowLoopbackTestOrigin': False}
    for field, key in [('sourceRepository','repository'),('sourceCommit','commit'),('sourceRef','ref'),('workflowRunId','workflowRunId'),('workflowRunAttempt','workflowRunAttempt')]: assert headless[field] == source[key]
    assert report['r1ProductionEvidence']['moduleInventorySHA256'] == binding['moduleInventorySHA256']
    assert report['r1ProductionEvidence']['releaseSHA256'] == sha(release_bytes)
    assert report['r1ProductionEvidence']['inventorySHA256'] == sha(inventory_bytes)
print(json.dumps({'source': source, 'releaseId': release['releaseId'], 'releaseSHA256': sha(release_bytes),
                  'inventorySHA256': sha(inventory_bytes), 'lockSHA256': release['inputs']['lockSHA256'],
                  'r1Enabled': r1, 'inventoryFiles': len(inventory['files']), 'archiveEntries': len(members), 'python': sys.version.split()[0]}))
