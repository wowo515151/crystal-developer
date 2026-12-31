// Exercise only release identity and byte verification with inert responses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { versionDataViewerText } from '../scripts/version-dataviewer-assets.mjs';
import { loadCafesQh9DeploymentEvidence } from '../dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs';

const root = 'https://example.invalid/review/';
const commit = 'a'.repeat(40);
const paths = [
  'dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',
  'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js',
  'dataviewer/solvers/app.mjs', 'dataviewer/solvers/index.html', 'dataviewer/orbitals/library.json',
  'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs'
];
function packaged(path) {
  const input = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  return versionDataViewerText(input, path, commit);
}

function fixture() {
  const files = new Map(), requests = [];
  function record(path, body) {
    const bytes = Buffer.from(body);
    files.set(root + path, bytes);
    return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  const source = { commit };
  const artifacts = paths.map(path => record(path, 'inert ' + path));
  const release = record('site-release.json', JSON.stringify({ schema: 1, source, payloadBeforeSiteMetadata: artifacts }));
  record('site-inventory.json', JSON.stringify({ schema: 1, source, release: release.path, files: [release, ...artifacts] }));
  const fetchImpl = async url => {
    requests.push(url.href);
    const bytes = files.get(url.href);
    assert.ok(bytes, 'unexpected request ' + url.href);
    return new Response(bytes);
  };
  const check = (moduleUrl, workerUrl) => loadCafesQh9DeploymentEvidence({
    fetchImpl, moduleUrl, workerUrl, baseUrl: '../../',
    locationRef: new URL('dataviewer/solvers/index.html?solver=cafes-qh9-rhf-mo-gpujs&optIn=cafes-qh9-gpujs', root)
  });
  return { check, files, requests };
}

test('Pages orbital checks follow the emitted import and worker URLs and hash their actual responses', async () => {
  const registry = 'dataviewer/solvers/registry.mjs';
  const modulePath = packaged(registry).match(/import\('([^']+cafes-qh9-orbital-gpujs-adapter\.mjs[^']*)'\)/u)[1];
  const moduleUrl = new URL(modulePath, root + registry).href;
  const workerPath = packaged(paths[0]).match(/new URL\('([^']+gpujs-qh9-orbital-worker\.js[^']*)',\s*import\.meta\.url\)/u)[1];
  const workerUrl = new URL(workerPath, moduleUrl).href;
  const host = 'dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs';
  const worker = packaged(host).match(/new Worker\(new URL\('([^']+gpujs-qh9-orbital-worker\.js[^']*)',\s*import\.meta\.url\)/u)[1];
  assert.equal(new URL(worker, root + host).href, workerUrl);
  const { check, files, requests } = fixture();
  for (const [index, url] of [moduleUrl, workerUrl].entries()) {
    assert.equal(url, root + paths[index] + '?v=' + commit);
    files.set(url, files.get(root + paths[index]));
  }
  const result = await check(moduleUrl, workerUrl);
  assert.equal(result.sourceCommit, commit);
  assert.deepEqual(result.artifacts.map(asset => asset.path), paths);
  assert.ok(requests.includes(moduleUrl) && requests.includes(workerUrl));
  for (const url of [moduleUrl, workerUrl, ...paths.map(path => root + path)]) {
    const original = files.get(url);
    const changed = Buffer.from(original);
    changed[0] ^= 1;
    files.set(url, changed);
    await assert.rejects(check(moduleUrl, workerUrl), { code: 'DEPLOYMENT_ASSET_MISMATCH' });
    files.set(url, original);
  }
});

test('Pages refuses stale, mixed, malformed and foreign asset identities before requesting assets', async () => {
  const { check, requests } = fixture();
  const version = '?v=' + commit;
  const moduleUrl = root + paths[0], workerUrl = root + paths[1];
  assert.equal((await check(moduleUrl, workerUrl)).inventoryBindsRelease, true);
  for (const suffix of ['', '?v=' + 'b'.repeat(40), version + '&v=' + commit, version + '&extra=1',
    version + '#fragment', '?v=', '?v=%61' + commit.slice(1), '?v=' + commit.toUpperCase()]) {
    for (const pair of [[moduleUrl + suffix, workerUrl + version], [moduleUrl + version, workerUrl + suffix]]) {
      requests.length = 0;
      await assert.rejects(check(...pair), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
      assert.deepEqual(requests, [root + 'site-release.json', root + 'site-inventory.json']);
    }
  }
  for (const [a,b] of [[moduleUrl.replace('example.invalid','other.invalid'), workerUrl],
    [workerUrl, moduleUrl], [moduleUrl, workerUrl + '#hidden'], [moduleUrl + '?v=wrong', workerUrl + '?v=wrong'],
    [moduleUrl + '?v=' + 'b'.repeat(40), workerUrl + '?v=' + 'b'.repeat(40)]])
    await assert.rejects(check(a, b), { code: 'DEPLOYMENT_EVIDENCE_INVALID' });
});
