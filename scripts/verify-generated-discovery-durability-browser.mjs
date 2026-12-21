import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench, rewriteOwnedModule } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-generated-discovery-durability/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
function verifyHost() {
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
const reviewedInputs = [...profile.files, ...profile.assets];
for (const item of reviewedInputs) check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const pins = new Set(reviewedInputs.map(item => item.path));
check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
  .every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
return { manifest, pins };
}
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'discovery-durability-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, result, phase = 'PREFLIGHT', code = 'UNCLASSIFIED';
const chrome = '/opt/google/chrome/google-chrome';
const hostCodes = new Set(['IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_INPUT_CLOSURE','BUILD_MANIFEST',
  'OUTPUT_PATH','OUTPUT_PIN','TEST_SOURCE_PIN','FIXTURE_PIN','BROWSER_SPAWN','BROWSER_TIMEOUT','BROWSER_SANDBOX_UNAVAILABLE']);
const fixturePhases = new Set(['BOOTSTRAP','BIND','BIND_PV','BIND_TE','BIND_CERAMIC','BIND_DENSITY','BIND_HOST','CHOICES',
  'RUN','RESUME','OPEN','SAVE_FIRST','SAVE_GUARDS','SAVE_SECOND','REOPEN','INSPECT','PORTABLE']);
const fixtureCodes = new Set(['MODULE_IMPORT','BOOTSTRAP_RUNTIME','UNHANDLED_REJECTION','UNCLASSIFIED','ACCOUNTING','CONTEXT','SYNTHETIC','FIRST_SAVE','FORGED','STALE','SELECTION',
  'SECOND_SAVE','DURABLE_REOPEN','RECORDS','PARENT','IDENTITY','RETAINED_CONTEXT','EXPORT_SELECTION','PORTABLE','TAMPER','INERT',
  'AbortError','ConstraintError','DataCloneError','DataError','InvalidStateError','NotFoundError','QuotaExceededError',
  'SecurityError','TransactionInactiveError','UnknownError','VersionError']);
try {
  const { manifest, pins } = verifyHost();
  phase = 'BUILD';
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const bytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(bytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const routes = new Map(), output = JSON.parse(bytes.toString('utf8'));
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const body = readFileSync(join(built.output, item.path));
    check(body.length === item.bytes && sha(body) === item.sha256, 'OUTPUT_PIN');
    routes.set('/' + item.path, body);
  }
  phase = 'TEST_MODULES';
  const testSources = ['tests/models/fixtures.ts', 'apps/web/src/tutorial.ts'];
  const allowed = new Set([...manifest.modules.map(item => item.path), 'apps/web/owned-workbench/assets.mjs', ...testSources]);
  for (const path of testSources) {
    check(pins.has(path), 'TEST_SOURCE_PIN');
    const source = stripTypeScriptTypes(readFileSync(path, 'utf8'), { mode: 'strip' });
    routes.set('/' + path.slice(0, -3) + '.js', Buffer.from(rewriteOwnedModule(source, path, allowed)));
  }
  const fixture = 'apps/web/owned-workbench/hosted-generated-discovery-durability-fixture.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN');
  routes.set('/' + fixture, readFileSync(fixture));
  phase = 'HOST';
  const nonce = randomBytes(24).toString('hex');
  // No imports: this observer runs before fixture dependency linking/evaluation.
  const bootstrap = `const nonce = new URL(location.href).searchParams.get('nonce');
let sent = false;
const fail = code => { if (sent) return; sent = true; fetch('/__discovery_durability_result', {
method:'POST', headers:{'Content-Type':'application/json','X-Fixture-Nonce':nonce},
body:JSON.stringify({ok:false,phase:'BOOTSTRAP',code})}); };
addEventListener('error', () => fail('BOOTSTRAP_RUNTIME'));
addEventListener('unhandledrejection', () => fail('UNHANDLED_REJECTION'));
try { await import('/${fixture}'); } catch { fail('MODULE_IMPORT'); }`;
  routes.set('/__discovery_bootstrap.mjs', Buffer.from(bootstrap));
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__discovery_durability_result') {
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
    const url = new URL(request.url, origin);
    if (request.method === 'GET' && url.pathname === '/index.html' && url.search === '?nonce=' + nonce) {
      sendLocalText(response, '<!doctype html><html><body><script type="module" src="/__discovery_bootstrap.mjs"></script></body></html>', 'text/html; charset=utf-8'); return;
    }
    const body = routes.get(url.pathname);
    if (request.method !== 'GET' || !body || url.search) { response.writeHead(404); response.end(); return; }
    const type = /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript; charset=utf-8' :
      url.pathname.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream';
    sendLocalText(response, body, type);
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
  if (!report.ok) {
    phase = fixturePhases.has(report.phase) ? report.phase : 'FIXTURE';
    code = fixtureCodes.has(report.code) ? report.code : 'UNCLASSIFIED';
  }
  const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  check(report.ok && report.durable && report.reopened && report.bindings === 3 && report.parent && report.inert &&
    report.scientificAdmission === false && digest(report.recordSHA256) && digest(report.packageSHA256),
    'FIXTURE_' + String(report.phase ?? '') + '_' + String(report.code ?? 'INVALID').slice(0,64));
  result = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report,
    scope: 'Synthetic three-family native handles in one browser realm; IndexedDB close/new backend/reopen and inert package inspection only.' };
} catch (error) {
  // Only fixed, independently allowlisted classifications reach Actions metadata.
  if (hostCodes.has(error?.message)) code = error.message;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + phase + '\ncode=' + code + '\n');
  throw Error('DISCOVERY_DURABILITY_FAILED');
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
    catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolve => { const limit = setTimeout(resolve, 2000); browser.once('exit', () => { clearTimeout(limit); resolve(); }); });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => { const limit = setTimeout(resolve, 2000);
      server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); resolve(); }); });
  }
  try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'discovery-durability-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* reported by cleanup check */ }
  check((!browser || cleanup.browserExitObserved && cleanup.groupSignal !== 'failed') &&
    (!server || cleanup.serverClosed) && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
}
console.log('DISCOVERY_DURABILITY_RESULT=' + JSON.stringify({ ...result, cleanup }));
