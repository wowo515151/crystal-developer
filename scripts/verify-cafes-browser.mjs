import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { inspectNativeCafesCatalogueField } from '../apps/headless/src/native-cafes-catalogue-derived.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
const expected = process.env.EXPECTED_SHA ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
  && /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected && process.env.GITHUB_RUN_ATTEMPT === '1'
  && process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'CHROME_VERSION');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const selections = [{ sampleId: 'qm9_000001:frame-000217', field: 'rhf-mo', index: 1, indices: [0, 1] },
  { sampleId: 'qm9_000002:frame-000226', field: 'ccsd-density', indices: [0, 1] }];
const native = [];
for (const selection of selections) native.push(await inspectNativeCafesCatalogueField(selection));
const modules = ['tests/cafes-browser-fixture.mjs', 'apps/web/cafes-field/view.mjs',
  'packages/data/src/cafes-browser-catalogue.mjs', 'packages/data/src/cafes-derived-field.mjs',
  'packages/data/src/cafes-catalogue-selection.mjs', 'dataviewer/clients/cafes-spatial-catalogue.mjs',
  'dataviewer/clients/iochem-spatial.mjs', 'dataviewer/orbitals/library.mjs', 'dataviewer/orbitals/volume.mjs',
  'dataviewer/orbitals/stored-gaussian.mjs', 'dataviewer/orbitals/stored-qh9.mjs'];
const routes = new Map(modules.map(path => ['/' + path, readFileSync(path)]));
const assets = ['catalogue.json', 'stage-report.json', 'payloads/qm9_000001__frame-000217.json.gz', 'payloads/qm9_000002__frame-000226.json.gz'];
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
  check(report.ok && report.cancelled && report.unavailable && isDeepStrictEqual(report.results, native), 'BROWSER_NATIVE_PARITY');
  result = { commit: expected, runId: process.env.GITHUB_RUN_ID, chrome: '158.0.8127.88',
    sources: Object.fromEntries([...routes].map(([path, bytes]) => [path, sha(bytes)])),
    results: native.map(r => ({ sampleId: r.sampleId, field: r.field, derivedCubeSHA256: r.derivedCubeSHA256, voxelCount: r.voxelCount })),
    cancelled: true, unavailable: true, scope: 'standalone browser/native parity for two provisioned fields' };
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
