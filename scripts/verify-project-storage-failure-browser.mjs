import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// Only fixed stage and error codes leave the hosted runner. No report or raw error is printed.
const emit = (stage, code) => console.log('PROJECT_STORAGE_STATUS=' + JSON.stringify({ stage, code }));
let stage = 'IDENTITY';
const enter = value => { stage = value; emit(stage, 'START'); };
const known = new Set(['IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_INPUT_CLOSURE','BUILD_MANIFEST',
  'OUTPUT_PATH','OUTPUT_PIN','FIXTURE_PIN','HTML_BINDING','BODY_SIZE','REPORT_PARSE','BROWSER_SPAWN',
  'BROWSER_SANDBOX_UNAVAILABLE','BROWSER_TIMEOUT','CLEANUP_UNCONFIRMED','TEMP_CONTAINMENT']);
const safeCode = error => known.has(error?.message) ? error.message :
  typeof error?.message === 'string' && error.message.startsWith('FIXTURE_') ? 'FIXTURE_ASSERTION' :
  typeof error?.message === 'string' && error.message.startsWith('BROWSER_EXIT_') ? 'BROWSER_EXIT' : 'UNCLASSIFIED';
async function main() {
enter('IDENTITY');
const profilePath = 'solver-pipeline/hosted-project-storage-failure-browser/profile.json';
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
emit('IDENTITY', 'PASSED');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'project-storage-failure-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer;
try {
  enter('OWNED_BUILD');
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
  const fixture = 'apps/web/owned-workbench/hosted-project-storage-failure-fixture.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN');
  routes.set('/' + fixture, readFileSync(fixture));
  const inject = bytes => {
    const html = bytes.toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    return html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>');
  };
  routes.set('/index.html', inject(routes.get('/index.html')));
  enter('HOST_START');
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__project_storage_failure_result') {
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
    if (path === '/' + fixture) emit('BROWSER_FIXTURE', 'REQUESTED');
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' :
      /\.(mjs|js)$/.test(path) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    sendLocalText(response, bytes, type);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  enter('BROWSER_START');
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
  enter('BROWSER_FIXTURE');
  const report = await outcome;
  if (report?.ok === false) {
    const phases = new Set(['IMPORT','CREATE_UI','UI_READ_ABORT','NATIVE_READ_ABORT','CREATE_IMPORT_ABORT',
      'WRITE_ABORT','RECOVER','REOPEN','UI_REOPEN']);
    const codes = new Set(['DISTINCT','UI_PRESERVED','UI_EXPORT_PRESERVED','READ_CODE','NO_CREATE_ON_READ_FAILURE',
      'READ_PRESERVED','CREATE_ABORT_CODE','IMPORT_ABORT_CODE','NEW_ABORT_CODE','CREATE_IMPORT_PRESERVED',
      'ABORT_PRESERVED','PORTABLE_UNSAVED','RECOVERED','RECOVERED_BINDING','REOPEN_REVISIONS',
      'REOPEN_HASHES','UI_REOPEN_BINDING','TEST_DB_BLOCKED','ORIGINAL']);
    emit('FIXTURE_FAILURE', (phases.has(report.phase) ? report.phase : 'UNKNOWN_PHASE') + '_' +
      (codes.has(report.code) ? report.code : 'UNKNOWN_CODE'));
  }
  enter('ASSERTIONS');
  const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  check(report.ok === true && report.readAborts === 1 && report.nativeReadAborts === 1 &&
    report.writeAborts === 1 && report.attempts === 0 && report.createImportAborts === 3 && report.createImportPreserved === true && report.originalRevision === 1 &&
    report.recoveredRevision === 2 && report.freshPage && report.uiPreserved && report.testDatabaseRemoved &&
    [report.bHash, report.originalHash, report.recoveredHash, report.portableHash].every(hash),
    'FIXTURE_' + String(report.phase ?? '') + '_' + String(report.code ?? 'INVALID').slice(0, 64));
  emit('ASSERTIONS', 'PASSED');
} finally {
  const primaryStage = stage;
  enter('CLEANUP');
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'project-storage-failure-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* recorded below */ }
  emit('CLEANUP', cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved ? 'PASSED' : 'UNCONFIRMED');
  check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
  stage = primaryStage;
}
emit('COMPLETE', 'PASSED');
}
main().catch(error => { emit(stage, safeCode(error)); process.exitCode = 1; });
