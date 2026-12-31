// Exercise only release identity and byte verification with inert responses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { versionDataViewerText } from '../scripts/version-dataviewer-assets.mjs';
import { inspectOrbitalLaunch } from '../scripts/check-cafes-pages-launch.mjs';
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

function hostedFixture() {
  const profile = JSON.parse(readFileSync(new URL('../solver-pipeline/hosted-cafes-qh9-gpujs-pages/profile.json', import.meta.url)));
  const pins = { source: commit, releaseSHA256: 'b'.repeat(64), inventorySHA256: 'c'.repeat(64) };
  const geometry = profile.selection.samples.map(sample => ({
    cafesSource: { sampleId: sample.sampleId }, fields: [[sample.sourceIndex, 2, 0], 'density'],
    fieldDefaults: { file: 'data/cafes-qm9/' + sample.payloadPath.split('/').at(-1), bytes: sample.payloadBytes,
      sha256: sample.payloadSHA256, geometryFrameSHA256: sample.geometryFrameSHA256 }
  }));
  const runtime = { bundleBlob: profile.runtimeInputs[0].gitBlob,
    noticeBlobs: profile.runtimeInputs.slice(1).map(pin => pin.gitBlob),
    files: profile.runtimeInputs.map(({path, bytes}, i) => ({
      path, bytes: i === 3 ? 1165 : bytes, sha256: String(i).repeat(64)
    })) };
  const payloads = geometry.map(({fieldDefaults:row}) => ({
    path: 'dataviewer/orbitals/' + row.file, bytes: row.bytes, sha256: row.sha256
  }));
  const site = { release: { browserSolverPackages: { selectedSolverAssets: { gpuJs: runtime } } },
    inventory: { files: [...structuredClone(runtime.files), ...payloads] }, manifest: { datasets: geometry } };
  const inputs = profile.selection.samples.map(({sampleId, sourceIndex}) => ({sampleId, sourceIndex, indices: [0, 1]}));
  const clicks = [];
  const page = {
    url: () => root + profile.entryPath + profile.selection.exactQuery,
    goto: async href => assert.equal(href, page.url()),
    locator: selector => ({
      click: async () => clicks.push(selector),
      isVisible: async () => selector === '#run-button',
      isEnabled: async () => selector === '#run-button',
      isChecked: async () => selector !== '#cafes-capture-trace',
      inputValue: async () => JSON.stringify({ samples: inputs })
    }),
    evaluate: async (_check, args) => {
      assert.equal(args.commit, commit);
      assert.deepEqual(args.input.samples, inputs);
      return { ...pins, samples: 2, artifacts: 7 };
    }
  };
  return { page, site, inputs, clicks, run: () => inspectOrbitalLaunch(page, root, profile, pins, site) };
}

test('the hosted launch observer selects the pair without running a solver or collecting a trace', async () => {
  const { run, clicks } = hostedFixture();
  assert.deepEqual(await run(), { status: 'launch-checked', samples: 2, artifacts: 7,
    runtimeFiles: 5, executionVerified: false });
  assert.deepEqual(clicks, ['#cafes-gpu-two-sample']);
});

test('the hosted observer catches absent runtime notices, ambiguous frames and wrong printed orbitals', async () => {
  for (const change of [
    site => site.inventory.files.splice(3, 1),
    site => { site.inventory.files[4].bytes++; },
    site => { site.inventory.files.at(-1).sha256 = 'd'.repeat(64); },
    site => { site.manifest.datasets[0].fields = ['density']; },
    site => { site.manifest.datasets[1].fieldDefaults.geometryFrameSHA256 = 'f'.repeat(64); },
    site => site.manifest.datasets.push(site.manifest.datasets[0]),
    site => { site.release.browserSolverPackages.selectedSolverAssets.gpuJs.noticeBlobs.reverse(); }
  ]) {
    const { site, run, clicks } = hostedFixture();
    change(site);
    assert.deepEqual(await run(), { status: 'unverified', stage: 'retained-inputs', executionVerified: false });
    assert.deepEqual(clicks, []);
  }
});

test('hosted diagnostics distinguish control, data and build errors without disclosing page text', async () => {
  for (const [stage, edit] of [
    ['route', ({page}) => { page.url = () => root + 'older/'; }],
    ['controls', ({inputs}) => { inputs[1].sourceIndex = 2; }],
    ['asset-check', ({page}) => { page.evaluate = async () => { throw Error('private error details'); }; }],
    ['build-identity', ({page}) => {
      const observe = page.evaluate;
      page.evaluate = async (...args) => ({ ...await observe(...args), source: 'f'.repeat(40) });
    }]
  ]) {
    const f = hostedFixture();
    edit(f);
    assert.deepEqual(await f.run(), { status: 'unverified', stage, executionVerified: false });
    assert.ok(f.clicks.every(s => s === '#cafes-gpu-two-sample'));
  }
});

test('the hosted observer uses the actual two-sample controls and leaves Run alone', () => {
  const observer = readFileSync(new URL('../scripts/check-cafes-pages-launch.mjs', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../dataviewer/solvers/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');
  for (const id of ['cafes-gpu-two-sample', 'run-button', 'cafes-capture-trace', 'input-json']) {
    assert.ok(observer.includes("page.locator('#" + id + "')"), id);
    assert.equal(html.split('id="' + id + '"').length, 2, id);
    assert.ok(app.includes("$('" + id + "')"), id);
  }
  assert.equal(observer.match(/\.click\(/gu)?.length, 1);
  assert.match(observer, /locator\('#cafes-gpu-two-sample'\)\.click\(/u);
  assert.doesNotMatch(observer, /new Worker|\.run\(|requestDevice|requestAdapter|\.check\(/u);
  const browser = readFileSync(new URL('../scripts/check-public-full-profile-browser.mjs', import.meta.url), 'utf8');
  const probe = browser.indexOf('await inspectOrbitalLaunch(');
  assert.ok(probe > 0 && browser.indexOf('assert.deepEqual(external, [])') > probe);
  assert.ok(browser.indexOf('assert.deepEqual(fields, [])') > probe);
  assert.match(browser, /inventorySHA256, orbitalLaunch, scope:/u);
});
