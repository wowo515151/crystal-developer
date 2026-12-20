import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-synthetic-thermal-browser/profile.json';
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
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'synthetic-thermal-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, resultReport, failure;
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
  const fixture = 'apps/web/owned-workbench/hosted-synthetic-thermal-fixture.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN');
  routes.set('/' + fixture, readFileSync(fixture));
  const inject = bytes => {
    const html = bytes.toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    return html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>');
  };
  routes.set('/index.html', inject(routes.get('/index.html')));
  const standalone = 'apps/web/chain-thermal/index.html';
  check(pins.has(standalone), 'STANDALONE_PIN');
  routes.set('/' + standalone, inject(readFileSync(standalone)));
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__synthetic_thermal_result') {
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
      !(['/index.html','/' + standalone].includes(path) && url.search === '?nonce=' + nonce))) {
      response.writeHead(404); response.end(); return;
    }
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' :
      /\.(mjs|js)$/.test(path) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    sendLocalText(response, bytes, type);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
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
  check(report.ok === true && report.isolated === true && report.disposalObservationMs === 250 &&
    report.inertNetworkRequests === 0 && report.resealedTamperRejected === true && report.importedNativeAuthorityDenied === true &&
    Array.isArray(report.embedded) && Array.isArray(report.standalone) && report.embedded.length === 5 && report.standalone.length === 5,
    'FIXTURE_' + String(report.phase ?? '') + '_' + String(report.code ?? 'INVALID').slice(0, 64));
  const names = ['reference','strength-required','elastic-not-thermal','wrong-form','bounds-required','missing-thermal'];
  const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  check(report.ok === true && report.isolated === true && report.disposalObservationMs === 250 &&
    report.inertFetchRequests === 0 && report.resealedTamperRejected === true && report.importedNativeAuthorityDenied === true &&
    Array.isArray(report.embedded) && Array.isArray(report.standalone) &&
    report.embedded.length === names.length && report.standalone.length === names.length,
    'FIXTURE_' + String(report.phase ?? '') + '_' + String(report.code ?? 'INVALID').slice(0, 64));
  for (const rows of [report.embedded, report.standalone]) for (const [index, row] of rows.entries()) {
    check(row.fixture === names[index] && [row.sourceSHA256,row.inputsSHA256,row.definitionSHA256,row.outputSHA256,row.projectSHA256].every(digest) &&
      row.status === (index === 0 ? 'pass' : 'unknown') &&
      row.thermal === ([0,1].includes(index) ? 'pass' : 'unknown') &&
      row.resistance === ([0,1,4].includes(index) ? 'known' : 'unknown'), 'THERMAL_BINDING');
  }
  resultReport = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report,
    scope: 'Fixed synthetic conditional thermal screens in two mounts, bound export and inert inspection. No material, model, strength, device, SDK, full CD065 or HS qualification.' };

} catch (error) {
  failure = error;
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'synthetic-thermal-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* recorded below */ }
  console.log('SYNTHETIC_THERMAL_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
console.log('SYNTHETIC_THERMAL_RESULT=' + JSON.stringify({ ...resultReport, cleanup }));
