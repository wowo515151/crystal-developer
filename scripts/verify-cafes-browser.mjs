import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inspectNativeCafesCatalogueField, inspectNativeCafesCatalogueFieldParity }
  from '../apps/headless/src/native-cafes-catalogue-derived.mjs';
import { inspectNativeCafesCatalogueField as inspectSdkField } from '../packages/sdk/src/cafes-catalogue-derived.mjs';
import { inspectNativeCafesCatalogueFieldParity as inspectSdkFieldParity } from '../packages/sdk/src/cafes-catalogue-derived.mjs';
import { dispatchCafesCatalogueDerivedAgent } from '../packages/sdk/src/cafes-catalogue-derived-agent.mjs';
import { gunzipSync } from 'node:zlib';
import { CAFES_PAIR_SELECTIONS, checkCafesPairObservation, projectCafesPairParity,
  CAFES_PAIR_SCIENCE_STATUS } from './cafes-pair-parity-contract.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
const expected = process.env.EXPECTED_SHA ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected && process.env.GITHUB_RUN_ATTEMPT === '1'
  && process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'CHROME_VERSION');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const selections = [
  { sampleId: 'qm9_000001:frame-000217', field: 'rhf-mo', index: 1, indices: [0, 1] },
  { sampleId: 'qm9_000002:frame-000226', field: 'ccsd-density', indices: [0, 1] },
  ...CAFES_PAIR_SELECTIONS
];
const native = [];
for (const selection of selections) native.push(await inspectNativeCafesCatalogueField(selection));
const nativePairParity = [];
for (const selection of CAFES_PAIR_SELECTIONS) nativePairParity.push(await inspectNativeCafesCatalogueFieldParity(selection));
const expectedPairParity = nativePairParity.map((value, index) => projectCafesPairParity(CAFES_PAIR_SELECTIONS[index], value));
const sdkPairParity = [];
const agentPairParity = [];
for (const selection of CAFES_PAIR_SELECTIONS) {
  sdkPairParity.push(await inspectSdkFieldParity(selection));
  const reply = JSON.parse(await dispatchCafesCatalogueDerivedAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'cafes-cd089-pair-parity', method: 'cafes.catalogue.derived.parity.inspect', arguments: [selection] })));
  check(reply.ok, 'AGENT_PARITY_UNAVAILABLE'); agentPairParity.push(reply.value);
}
const sdkPairSummary = sdkPairParity.map((value, index) => projectCafesPairParity(CAFES_PAIR_SELECTIONS[index], value));
const agentPairSummary = agentPairParity.map((value, index) => projectCafesPairParity(CAFES_PAIR_SELECTIONS[index], value));
check(isDeepStrictEqual(expectedPairParity, sdkPairSummary) && isDeepStrictEqual(expectedPairParity, agentPairSummary),
  'NATIVE_SDK_AGENT_GRID_PARITY');
const sdk = [];
const agent = [];
for (const selection of selections) {
  sdk.push(await inspectSdkField(selection));
  const reply = JSON.parse(await dispatchCafesCatalogueDerivedAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'cafes-cd089-pair', method: 'cafes.catalogue.derived.inspect', arguments: [selection] })));
  check(reply.ok, 'AGENT_FIELD_UNAVAILABLE'); agent.push(reply.value);
}
check(isDeepStrictEqual(native, sdk) && isDeepStrictEqual(native, agent), 'SDK_AGENT_PARITY');
for (const selection of selections.filter(row => row.sampleId.startsWith('qm9_000014:') || row.sampleId.startsWith('qm9_000015:'))) {
  const value = native[selections.indexOf(selection)];
  const pairSummary = checkCafesPairObservation(selection, value);
  if (selection.field === 'rhf-mo') {
    const compressed = readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/' +
      selection.sampleId.replace(':', '__') + '.json.gz');
    const payload = JSON.parse(gunzipSync(compressed));
    const orbital = payload.molecularOrbitals?.[selection.index - 1];
    check(payload.formula === 'C2H6O' && payload.source.sampleId === selection.sampleId
      && payload.source.geometryFrameSHA256 === pairSummary.geometryFrameSHA256
      && orbital?.sourceIndex === selection.index
      && orbital.sourceOccupation === (selection.index === 1 ? 2 : 0), 'PAIR_OCCUPATION');
  }
}
const modules = ['tests/cafes-browser-fixture.mjs', 'apps/web/cafes-field/view.mjs',
  'packages/data/src/cafes-browser-catalogue.mjs', 'packages/data/src/cafes-derived-field.mjs',
  'packages/data/src/cafes-grid-evidence.mjs',
  'packages/data/src/cafes-catalogue-selection.mjs', 'dataviewer/clients/cafes-spatial-catalogue.mjs',
  'dataviewer/clients/iochem-spatial.mjs', 'dataviewer/orbitals/library.mjs', 'dataviewer/orbitals/volume.mjs',
  'dataviewer/orbitals/stored-gaussian.mjs', 'dataviewer/orbitals/stored-qh9.mjs'];
const routes = new Map(modules.map(path => ['/' + path, readFileSync(path)]));
const assets = ['catalogue.json', 'stage-report.json', ...selections.map(selection => 'payloads/' +
  selection.sampleId.replace(':', '__') + '.json.gz')];
for (const path of assets) routes.set('/cafes-catalogue-assets/' + path, readFileSync('electronic-pipeline/fixtures/cafes-qm9/catalogue/' + path));
routes.set('/', Buffer.from('<!doctype html><html><head><meta charset="utf-8"></head><body><main id="cafes-field"></main><script type="module" src="/tests/cafes-browser-fixture.mjs"></script></body></html>'));
const nonce = randomBytes(24).toString('hex'), temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'cafes-browser-'));
let browser, server, timer, origin, diagnostic = '', result, browserExitObserved = false, serverClosed = false, tempRemoved = false;
let accept, reject;
const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
try {
  server = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host) { res.writeHead(400); res.end(); return; }
    if (req.method === 'POST' && req.url === '/__cafes-result') {
      if (req.headers.origin !== origin || req.headers['x-fixture-nonce'] !== nonce) { res.writeHead(403); res.end(); return; }
      try {
        let body = ''; for await (const part of req) { body += part; check(body.length < 32768, 'BODY_LIMIT'); }
        const report = JSON.parse(body); res.writeHead(200); res.end(); accept(report);
      } catch { res.writeHead(400); res.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(req.url, origin), bytes = routes.get(url.pathname);
    if (req.method !== 'GET' || !bytes || url.search && !(url.pathname === '/' && url.search === '?nonce=' + nonce)
      && !(url.pathname === '/dataviewer/orbitals/library.mjs' && url.search === '?cafes-fixed-native-v1')) {
      res.writeHead(404); res.end(); return;
    }
    const type = url.pathname === '/' ? 'text/html' : url.pathname.endsWith('.mjs') ? 'text/javascript' :
      url.pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'" });
    res.end(bytes);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/?nonce=' + nonce], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic) ? 'BROWSER_SANDBOX' : 'BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  const report = await outcome;
  check(report.ok && report.cancelled && report.unavailable && isDeepStrictEqual(report.results, native)
    && isDeepStrictEqual(report.parityResults, expectedPairParity), 'BROWSER_NATIVE_PARITY');
  const pairParity = expectedPairParity;
  result = { commit: expected, runId: process.env.GITHUB_RUN_ID, chrome: '158.0.8127.88',
    sources: Object.fromEntries([...routes].map(([path, bytes]) => [path, sha(bytes)])),
    results: native.map(r => ({ sampleId: r.sampleId, field: r.field, sourceOrbitalIndex: r.sourceOrbitalIndex,
      derivedCubeSHA256: r.derivedCubeSHA256, voxelCount: r.voxelCount })), pairParity,
    cancelled: true, unavailable: true, scope: 'standalone UI and native/SDK/serialized-agent exact parity; legacy examples plus two same-formula C2H6O records, each with source RHF MO 1 (occupied), MO 14 (virtual), and separate stored CCSD density. UI interaction parity is reported separately from compact whole-grid parity fingerprints.',
    science: CAFES_PAIR_SCIENCE_STATUS };
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolve => { const t = setTimeout(resolve, 2000); browser.once('exit', () => { clearTimeout(t); resolve(); }); });
    browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) { server.closeAllConnections(); await new Promise(resolve => server.close(() => { serverClosed = true; resolve(); })); }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'cafes-browser-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); tempRemoved = true;
}
check(browserExitObserved && serverClosed && tempRemoved, 'CLEANUP');
console.log('CAFES_BROWSER_RESULT=' + JSON.stringify({ ...result, cleanup: { browserExitObserved, serverClosed, tempRemoved } }));
