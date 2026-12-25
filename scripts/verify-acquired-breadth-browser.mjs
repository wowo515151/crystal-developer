import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-acquired-breadth-browser/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
const pins = new Map();
for (const file of [...profile.files, ...profile.assets]) {
  check(!pins.has(file.path), 'DUPLICATE_SOURCE_PIN');
  const bytes = readFileSync(file.path);
  check(bytes.length === file.bytes && sha(bytes) === file.sha256, 'SOURCE_PIN');
  pins.set(file.path, file);
}
const fixedBuilderInputs = [
  { path: 'electronic-pipeline/fixtures/baseline-728871/library.json', bytes: 114778,
    sha256: '6bf935d3aa5736a17918667e472ee3e35fef5da9ce94075640115f25459810dd' },
  { path: 'electronic-pipeline/fixtures/baseline-728871/data/materials-cloud-al-neutral/neutral-density.cube.gz', bytes: 184509,
    sha256: 'c4f4607b232ea1e03cd3124e03a733aafddbeb3f96143b5a0f42f53dc244e0a8' }
];
for (const file of fixedBuilderInputs) {
  const pin = profile.files.find(item => item.path === file.path);
  const bytes = readFileSync(file.path);
  check(pin && pin.bytes === file.bytes && pin.sha256 === file.sha256 && bytes.length === file.bytes &&
    sha(bytes) === file.sha256, 'FIXED_BUILDER_INPUT_PIN');
}
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
// Mirror every default manifest class before creating output or invoking the builder.
function verifyWorkbenchInputs(graph, files, assets, read) {
  check(graph.entry.path === 'apps/web/owned-workbench/entry.mjs' &&
    graph.html.path === 'apps/web/owned-workbench/index.html' &&
    graph.style.path === 'apps/web/owned-workbench/workbench.css', 'SHELL_SET');
  check(graph.notices.length === 2 && ['LICENSE', 'THIRD_PARTY_NOTICES']
    .every(path => graph.notices.some(item => item.path === path)), 'NOTICE_SET');
  const expectedWorkers = ['dataviewer/solvers/adapters/gpujs-matmul-worker.js',
    'dataviewer/solvers/adapters/openchemlib-worker.mjs'];
  check(graph.version === 1 && graph.browserWorkers.length === expectedWorkers.length &&
    expectedWorkers.every(path => graph.browserWorkers.some(item => item.path === path)), 'WORKER_SET');
  check(graph.standalone.html.path === 'apps/web/chain-a/index.html' &&
    graph.standalone.style.path === 'apps/web/chain-a/style.css' &&
    graph.standaloneChainB.html.path === 'apps/web/chain-b/index.html', 'STANDALONE_SET');
  const sources = [graph.entry, graph.html, graph.style, ...graph.modules, ...graph.browserWorkers,
    graph.standalone.html, graph.standalone.style, graph.standaloneChainB.html, ...graph.notices];
  const visited = new Set();
  function inspect(item, pin, exact) {
    check(pin && !visited.has(item.path), 'BUILD_INPUT_CLOSURE');
    visited.add(item.path);
    const raw = read(item.path);
    check(raw.length === pin.bytes && sha(raw) === pin.sha256, 'BUILD_INPUT_RAW');
    const body = exact ? raw : Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'));
    check(sha(body) === item.sha256, 'BUILD_INPUT_DIGEST');
  }
  for (const item of sources) inspect(item, files.get(item.path), false);
  for (const item of graph.assets) {
    check(item.path.startsWith('apps/web/public/data-packs/'), 'PACK_PATH');
    inspect(item, assets.get(item.path), true);
  }
  check(graph.assets.length === assets.size && visited.size === 398, 'BUILD_INPUT_CARDINALITY');
}
const byPath = rows => new Map(rows.map(row => [row.path, row]));
const sourcePins = byPath(profile.files), assetPins = byPath(profile.assets);
verifyWorkbenchInputs(manifest, sourcePins, assetPins, readFileSync);

// Negative controls use copies of metadata only. No worker is imported.
function expectRejection(graph, files, assets, code) {
  try { verifyWorkbenchInputs(graph, files, assets, readFileSync); }
  catch (error) { if (error.message === code) return; throw error; }
  throw Error('BUILD_INPUT_NEGATIVE_CONTROL');
}
for (const worker of manifest.browserWorkers) {
  const missing = new Map(sourcePins);
  missing.delete(worker.path);
  expectRejection(manifest, missing, assetPins, 'BUILD_INPUT_CLOSURE');
  const altered = structuredClone(manifest);
  altered.browserWorkers.find(item => item.path === worker.path).sha256 = '0'.repeat(64);
  expectRejection(altered, sourcePins, assetPins, 'BUILD_INPUT_DIGEST');
}
const missingWorker = structuredClone(manifest);
missingWorker.browserWorkers.pop();
expectRejection(missingWorker, sourcePins, assetPins, 'WORKER_SET');
const missingPack = new Map(assetPins);
missingPack.delete(manifest.assets[0].path);
expectRejection(manifest, sourcePins, missingPack, 'BUILD_INPUT_CLOSURE');
const changedPack = structuredClone(manifest);
changedPack.assets[0].sha256 = '0'.repeat(64);
expectRejection(changedPack, sourcePins, assetPins, 'BUILD_INPUT_DIGEST');
const missingStandalone = new Map(sourcePins);
missingStandalone.delete(manifest.standaloneChainB.html.path);
expectRejection(manifest, missingStandalone, assetPins, 'BUILD_INPUT_CLOSURE');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'acquired-breadth-browser-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, resultReport;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const buildBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(buildBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const output = JSON.parse(buildBytes.toString('utf8'));
  const routes = new Map();
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    routes.set('/' + item.path, bytes);
  }
  const fixture = 'apps/web/owned-workbench/hosted-acquired-campaign-breadth-fixture.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN');
  routes.set('/' + fixture, readFileSync(fixture));
  const historicalFixture = 'docs/verification/campaign-controller-project.json';
  check(pins.has(historicalFixture), 'HISTORICAL_V1_PIN');
  routes.set('/__acquired_breadth_historical', readFileSync(historicalFixture));
  const inject = bytes => {
    const html = bytes.toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    return html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>');
  };
  routes.set('/index.html', inject(routes.get('/index.html')));
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__acquired_breadth_result') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 32768, 'BODY_SIZE'); }
        const report = JSON.parse(body); response.writeHead(200); response.end(); accept(report);
      } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(request.url, origin), path = url.pathname;
    const bytes = routes.get(path);
    const approvedModuleQuery = url.pathname === '/dataviewer/orbitals/library.mjs' &&
      url.search === '?cafes-fixed-native-v1';
    if (request.method !== 'GET' || !bytes || (url.search &&
      !(path === '/index.html' && url.search === '?nonce=' + nonce) && !approvedModuleQuery)) {
      response.writeHead(404); response.end(); return;
    }
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' :
      /\.(mjs|js)$/.test(path) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    if (approvedModuleQuery) {
      const pinned = profile.files.find(item => item.path === 'dataviewer/orbitals/library.mjs');
      check(type === 'text/javascript; charset=utf-8' && pinned && bytes.length === pinned.bytes &&
        sha(bytes) === pinned.sha256, 'ORBITAL_ROUTE_PIN');
    }
    sendLocalText(response, bytes, type);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  const modulePin = profile.files.find(item => item.path === 'dataviewer/orbitals/library.mjs');
  check(modulePin, 'ORBITAL_ROUTE_PROFILE');
  const goodModule = await fetch(origin + '/dataviewer/orbitals/library.mjs?cafes-fixed-native-v1');
  const goodBytes = Buffer.from(await goodModule.arrayBuffer());
  check(goodModule.status === 200 && goodModule.headers.get('content-type') === 'text/javascript; charset=utf-8' &&
    goodBytes.length === modulePin.bytes && sha(goodBytes) === modulePin.sha256, 'ORBITAL_ROUTE_RESPONSE');
  for (const url of [
    '/dataviewer/orbitals/library.mjs?cafes-fixed-native-v2',
    '/dataviewer/orbitals/library.mjs?cafes-fixed-native-v1&extra=1',
    '/crystal-developer/dataviewer/orbitals/library.mjs?cafes-fixed-native-v1',
    '/apps/web/owned-workbench/entry.mjs?cafes-fixed-native-v1'
  ]) {
    const rejected = await fetch(origin + url);
    check(rejected.status === 404, 'ORBITAL_ROUTE_QUERY_REJECTED');
  }
  const wrongMethod = await fetch(origin + '/dataviewer/orbitals/library.mjs?cafes-fixed-native-v1', {method:'POST'});
  check(wrongMethod.status === 404, 'ORBITAL_ROUTE_METHOD_REJECTED');
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
    { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', code => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT_' + code)));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  const report = await outcome;
  // GitHub's checks API can disclose a bounded assertion name without any raw
  // browser text, retained study data or log downloads. Keep the hard failure.
  if (report?.ok !== true) {
    const codes = new Set(['REVIEW_INVENTORY_NOT_PROJECT','REVIEW_INVENTORY_BINDING','REVIEW_INVENTORY_LIMITS','REVIEW_INVENTORY_CASES',
      'REVIEW_INVENTORY_FIELDS','REVIEW_HISTORICAL_BLANK','REVIEW_DEFAULT','REVIEW_BINDINGS','REVIEW_CASES','REVIEW_PRIVATE_FIELDS',
      'REVIEW_DRAFT_AND_DUPLICATES','REVIEW_EDIT_CLEARS','REVIEW_NOT_PROJECT','REVIEW_PENDING_BLANK',
      'REVIEW_CANCELLED_REOPEN','REVIEW_RESUME_INVALIDATION','REVIEW_CANCELLED','HISTORICAL_REVIEW_CLEARED',
      'REVIEW_TEXT_EMPTY','REVIEW_JSON_INVALID','REVIEW_ROWS','REVIEW_PINS','REVIEW_FIELD_TRUST',
      'REVIEW_EXPORT_STABILITY','REVIEW_COUNTS','REVIEW_IMPORT_CUSTODY','REVIEW_DUPLICATE_BINDING',
      'WAIT','EXPORT','FRESH_V2_INERT','HISTORICAL_V1_INERT']);
    const code = codes.has(report?.code) || /^COMPARE_[A-Z_]{1,31}$/.test(report?.code) ? report.code : 'OTHER';
    console.log('::error title=Campaign review check::' + code);
  }
  const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const ids = Array.from({length:16}, (_, i) => String(101 + i));
  const calls = ['101:3d','109:3d','109:2d','113:3d','113:2d',
    ...ids.slice(0,8).map(cid=>cid+':3d'), ...ids.slice(8).flatMap(cid=>[cid+':3d',cid+':2d']),
    '101:3d','102:3d','103:3d'];
  const statuses = ['succeeded','duplicate','succeeded','duplicate','succeeded','succeeded','succeeded','succeeded',
    'ineligible','ineligible','ineligible','ineligible','unavailable','unavailable','unavailable','unavailable'];
  check(report.ok === true && report.inventoryBound === true && report.localComparison === true && report.reviewOnly === true && report.authoredProvider === true && report.requested === 16 &&
    JSON.stringify(report.statuses) === JSON.stringify(statuses) && report.selected === '106' &&
    report.sourceBound === true && report.boundary17Rejected === true && report.priorPreserved === true &&
    report.freshV2Inert === true && report.historicalV1Inert === true && report.partialCompleted === 2 &&
    report.partialDenominator === 16 && hash(report.freshV2SHA256) && hash(report.historicalV1SHA256) &&
    hash(report.currentMethodBundleSHA256) && hash(report.currentProjectionBundleSHA256) &&
    hash(report.fullSHA256) && hash(report.partialSHA256) &&
    JSON.stringify(report.calls) === JSON.stringify(calls) && report.externalRequests === 0 &&
    report.scientificAdmission === false,
    'FIXTURE_' + String(report.phase ?? '') + '_' + String(report.code ?? 'INVALID').slice(0,64));
  resultReport = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report,
    scope: 'Actual workbench acquisition and campaign handoff with 16 authored provider responses, boundary rejection, partial cancellation, fresh schema v2 identity, inert v2 reopen and separately inert historical schema v1 reopen. No live provider or scientific admission.' };
  console.log('ACQUIRED_BREADTH_BROWSER_BUILD=' + JSON.stringify(output));
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
    catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolve => { const limit = setTimeout(resolve, 2000);
        browser.once('exit', () => { clearTimeout(limit); resolve(); }); });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => { const limit = setTimeout(resolve, 2000);
      server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); resolve(); }); });
  }
  try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'acquired-breadth-browser-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* recorded below */ }
  console.log('ACQUIRED_BREADTH_BROWSER_CLEANUP=' + JSON.stringify(cleanup));
  check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
}
console.log('ACQUIRED_BREADTH_BROWSER_RESULT=' + JSON.stringify({ ...resultReport, cleanup }));
