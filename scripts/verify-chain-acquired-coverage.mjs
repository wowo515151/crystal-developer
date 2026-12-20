import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-acquired-coverage/profile.json';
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
for (const file of [...profile.files, ...profile.assets]) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const pins = new Set([...profile.files, ...profile.assets].map(file => file.path));
check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
  .every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
const inventory = paths => paths.map(path => ({ path,
  sha256LF: sha(Buffer.from(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'))) }));
const engineInventory = inventory([
  'dataviewer/solvers/adapter-contract.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
  'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'packages/chains/src/chain-a.ts', 'packages/chains/src/chain-a-result-cache.ts',
  'packages/chains/src/chain-executor.ts', 'packages/chains/src/sha256.ts', 'packages/contracts/src/json.ts',
  'packages/imports/src/json.ts', 'packages/runner/src/scheduler.ts'
]);
const projectionInventory = inventory([
  'packages/chains/src/chain-a-study.ts', 'packages/chains/src/chain-a-data.ts',
  'apps/web/owned-workbench/pubchem-lookup.mjs', 'dataviewer/clients/pubchem.mjs', 'dataviewer/clients/http.mjs'
]);
const engineBundle = sha(Buffer.from(JSON.stringify(engineInventory)));
const projectionBundle = sha(Buffer.from(JSON.stringify(projectionInventory)));
check(engineBundle === '71871f6c6f25d825e7c9fd0a877305f0893db7db292080a39bdf5f95beb4c56e' &&
  projectionBundle === 'e35dd0f13ffca23094a190a41b53abd125b3f0d306c8f9f02f6f6b3cefeb5f26', 'METHOD_INVENTORY');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'chain-acquired-campaign-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, resultReport, phase = "BUILD";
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
  phase = 'FIXTURE_ROUTE';
  const fixture = 'apps/web/owned-workbench/hosted-acquired-coverage-fixture.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN');
  routes.set('/' + fixture, readFileSync(fixture));
  const inject = bytes => {
    const html = bytes.toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    return html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>');
  };
  routes.set('/index.html', inject(routes.get('/index.html')));
  phase = 'SERVER';
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__acquired_campaign_result') {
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
    if (request.method !== 'GET' || !bytes || (url.search &&
      !(path === '/index.html' && url.search === '?nonce=' + nonce))) {
      response.writeHead(404); response.end(); return;
    }
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' :
      /\.(mjs|js)$/.test(path) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    if (path === '/index.html') {
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff' }); response.end(bytes);
    } else sendLocalText(response, bytes, type);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  phase = 'BROWSER';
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
  const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const expectedCalls = ['11:3d','12:3d','12:2d','13:3d','13:2d','14:3d','11:3d','11:3d','15:3d','13:3d','13:2d','11:3d','16:3d','13:3d','13:2d'];
  check(report.coverageVerified === true && report.duplicateVerified === true && report.ok === true && report.syntheticProvider === true && report.importedDenied === true &&
    report.selectedSourceBound === true && report.retainedPrior === true &&
    JSON.stringify(report.mixed) === JSON.stringify(['succeeded','ineligible','unavailable']) &&
    JSON.stringify(report.limit) === JSON.stringify(['ineligible','succeeded']) &&
    JSON.stringify(report.partial) === JSON.stringify(['succeeded','skipped','unavailable']) &&
    JSON.stringify(report.resumed) === JSON.stringify(['succeeded','succeeded','unavailable']) &&
    JSON.stringify(report.calls) === JSON.stringify(expectedCalls) &&
    hash(report.manifestSHA256) && hash(report.evidenceSHA256) && hash(report.resumedSHA256),
    'FIXTURE_' + String(report.phase ?? 'UNKNOWN').slice(0, 24) + '_' + String(report.code ?? 'INVALID').slice(0, 120));
  resultReport = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), engineBundle, projectionBundle, buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report,
    scope: 'Stock Chrome with authored provider responses. Actual workbench acquisition, retained study and campaign handoff, cooperative cancellation and local resume. No live provider or scientific qualification.' };

} catch (error) {
  console.error('CHAIN_ACQUIRED_COVERAGE_ERROR=' + JSON.stringify({ phase,
    code: String(error.code ?? error.message ?? 'UNKNOWN').slice(0, 160) }));
  throw error;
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'chain-acquired-campaign-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* recorded below */ }
  console.log('CHAIN_ACQUIRED_CAMPAIGN_CLEANUP=' + JSON.stringify(cleanup));
}
check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
console.log('CHAIN_ACQUIRED_COVERAGE_RESULT=' + JSON.stringify({ ...resultReport, cleanup }));
