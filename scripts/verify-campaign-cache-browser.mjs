import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const currentOwned = process.env.PROBE_SCOPE === 'owned-cache';
check(!process.env.PROBE_SCOPE || currentOwned, 'SCOPE');
const profilePath = currentOwned ? 'solver-pipeline/hosted-owned-campaign-cache/profile.json'
  : 'solver-pipeline/hosted-campaign-cache-browser/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1 &&
  profile.scope === (currentOwned ? 'actual-owned-campaign-cache-controls' : 'actual-shared-campaign-cache-controls') &&
  profile.files.length === (currentOwned ? 378 : 138) && profile.assets.length === 23, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
for (const file of [...profile.files, ...profile.assets]) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const pins = new Set([...profile.files, ...profile.assets].map(file => file.path));
check([...manifest.modules, ...manifest.assets, ...(manifest.browserWorkers ?? []), ...manifest.notices, manifest.entry, manifest.html, manifest.style]
  .every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'campaign-cache-browser-'));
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
  const fixture = 'apps/web/owned-workbench/hosted-campaign-cache-fixture.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN');
  routes.set('/' + fixture, readFileSync(fixture));
  const standaloneEntry = 'apps/web/chain-campaign/entry.mjs';
  check(pins.has(standaloneEntry), 'STANDALONE_ENTRY_PIN');
  routes.set('/' + standaloneEntry, readFileSync(standaloneEntry));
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
    if (request.method === 'POST' && request.url === '/__campaign_cache_result') {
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
    const queryAllowed = (path === '/index.html' && url.search === '?nonce=' + nonce) ||
      (path === '/dataviewer/orbitals/library.mjs' && url.search === '?cafes-fixed-native-v1');
    if (request.method !== 'GET' || !bytes || (url.search && !queryAllowed)) {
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
  const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const counters = value => value && ['entries','bytes','hits','misses','evictions','computations']
    .every(key => Number.isSafeInteger(value[key]) && value[key] >= 0);
  check(report.ok === true && report.defaultOff === true && report.explicitEnable === true &&
    hash(report.baselineSHA256) && report.repeatedSHA256 === report.baselineSHA256 &&
    report.freshSHA256 === report.baselineSHA256 &&
    [report.before, report.after, report.cleared, report.resumedCache, report.freshCache, report.otherCache].every(counters) &&
    ['baseline','first','repeated','partial','resumed','fresh','independent'].every(key =>
      report.denominators?.[key]?.requested === 5 && report.denominators[key].executable === 5) &&
    report.before.entries === 4 && report.before.hits === 0 && report.after.hits === 4 &&
    report.cleared.entries === 0 && report.resumedCache.entries === 2 && report.otherCache.entries === 4 &&
    report.freshCache.entries === 4 && report.freshCache.hits === report.resumedCache.hits + 2 &&
    report.freshCache.computations > report.resumedCache.computations &&
    JSON.stringify(report.partial) === JSON.stringify(['succeeded','duplicate','skipped','validation-failed','skipped']) &&
    JSON.stringify(report.resumed) === JSON.stringify(['succeeded','duplicate','succeeded','validation-failed','operator-failed']) &&
    report.retainedPrior === true && report.importedResume === false && report.importSeed === false &&
    report.independentMounts === true && report.externalRequests === 0,
    'FIXTURE_' + String(report.phase ?? '') + '_' + String(report.code ?? 'INVALID').slice(0,64));
  resultReport = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report,
    profileScope: profile.scope,
    scope: 'Actual owned-workbench and standalone campaign cache controls with declared synthetic points. Cache reuse, denominator preservation across cancel/resume, cleared-cache owner resume, and one later fresh run only; no CPU preemption, durable resume, live provider or scientific admission.' };
  console.log('CAMPAIGN_CACHE_BROWSER_BUILD=' + JSON.stringify(output));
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'campaign-cache-browser-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* recorded below */ }
  console.log('CAMPAIGN_CACHE_BROWSER_CLEANUP=' + JSON.stringify(cleanup));
  check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
}
console.log('CAMPAIGN_CACHE_BROWSER_RESULT=' + JSON.stringify({ ...resultReport, cleanup }));
