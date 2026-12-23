import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { getDeclaredMgoRecoveryRoute, projectDeclaredMgoRecovery } from '../packages/sdk/src/mgo-recovery-projection-native.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
const expected = process.env.EXPECTED_SHA ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected && process.env.GITHUB_RUN_ATTEMPT === '1'
  && process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'CHROME_VERSION');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const route = await getDeclaredMgoRecoveryRoute();
const native = await projectDeclaredMgoRecovery({ routeReference: { id: route.id, bindingSHA256: route.bindingSHA256 },
  feed: { status: 'user-assumption', material: 'Teioualt dolomite ore', basis: 'MgO-mass-in-dolomite-ore',
    value: '100', unit: 'kg', rationale: 'Illustrative constituent mass only' },
  productBasis: 'MgO-mass-in-synthesized-powder' });
check(native.modeledRecoveredMgO.value === '97.2' && native.acceptedProductMass === null, 'NATIVE_SCOPE');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'mgo-recovery-workbench-'));
const nonce = randomBytes(24).toString('hex'), prefix = '/crystal-developer/';
let browser, server, timer, origin, diagnostic = '', result, browserExitObserved = false, serverClosed = false, tempRemoved = false;
let accept, reject;
const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_IDENTITY');
  const manifest = JSON.parse(manifestBytes), routes = new Map();
  for (const item of manifest.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    if (!item.path.startsWith('orbital-source-assets/')) routes.set(prefix + item.path, bytes);
  }
  routes.set(prefix + 'workbench-build.json', manifestBytes);
  const fixturePath = 'apps/web/owned-workbench/hosted-mgo-recovery-fixture.mjs';
  const fixture = readFileSync(fixturePath);
  routes.set(prefix + fixturePath, fixture);
  const html = routes.get(prefix + 'index.html').toString('utf8');
  check(html.split('</body>').length === 2 && html.includes('id="mgo-recovery-form"'), 'HTML_BINDING');
  routes.set(prefix + 'index.html', Buffer.from(html.replace('</body>',
    '<script type="module" src="./' + fixturePath + '"></script>\n</body>')));
  server = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host) { res.writeHead(400); res.end(); return; }
    if (req.method === 'POST' && req.url === '/__mgo_recovery_result') {
      if (req.headers.origin !== origin || req.headers['x-fixture-nonce'] !== nonce) { res.writeHead(403); res.end(); return; }
      try {
        let body = ''; for await (const chunk of req) { body += chunk; check(body.length < 32768, 'BODY_LIMIT'); }
        const report = JSON.parse(body); res.writeHead(200); res.end(); accept(report);
      } catch { res.writeHead(400); res.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(req.url, origin), bytes = routes.get(url.pathname);
    if (req.method !== 'GET' || !bytes || url.search && !(url.pathname === prefix + 'index.html' && url.search === '?nonce=' + nonce)
      && !(url.pathname === prefix + 'dataviewer/orbitals/library.mjs' && url.search === '?cafes-fixed-native-v1')) {
      res.writeHead(404); res.end(); return;
    }
    const type = url.pathname.endsWith('.html') ? 'text/html' : /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript' :
      url.pathname.endsWith('.css') ? 'text/css' : url.pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(bytes);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + prefix + 'index.html?nonce=' + nonce], { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic) ? 'BROWSER_SANDBOX' : 'BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  const report = await outcome;
  if (report.ok !== true) {
    const phases = ['BOOT', 'CREATE', 'ROUTE', 'CALCULATE', 'STALE', 'WRONG_ROUTE', 'INVALID', 'PROJECT'];
    const codes = ['TIMEOUT', 'RESULT', 'STALE', 'ROUTE', 'INVALID', 'PROJECT_CLEAR'];
    throw Error('FIXTURE_' + (phases.includes(report.phase) ? report.phase : 'UNKNOWN') + '_' +
      (codes.includes(report.code) ? report.code : 'UNCLASSIFIED'));
  }
  check(report.staleSuppressed && report.wrongRouteRejected && report.invalidRejected &&
    report.projectCleared && isDeepStrictEqual(report.result, native), 'BROWSER_NATIVE_PARITY');
  result = { commit: expected, runId: process.env.GITHUB_RUN_ID, chrome: '158.0.8127.88',
    buildManifestSHA256: built.manifestSHA256, fixtureSHA256: sha(fixture), resultSHA256: sha(JSON.stringify(native)),
    modeledKg: native.modeledRecoveredMgO.value, staleSuppressed: true, wrongRouteRejected: true,
    invalidRejected: true, projectCleared: true, scope: 'Owned workbench only; conditional constituent mass' };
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
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'mgo-recovery-workbench-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); tempRemoved = true;
}
check(browserExitObserved && serverClosed && tempRemoved, 'CLEANUP');
console.log('MGO_RECOVERY_WORKBENCH_RESULT=' + JSON.stringify({ ...result, cleanup: { browserExitObserved, serverClosed, tempRemoved } }));
