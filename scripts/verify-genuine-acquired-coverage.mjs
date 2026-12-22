import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-genuine-acquired-coverage/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
for (const item of [...profile.files, ...profile.assets]) check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const pins = new Set([...profile.files, ...profile.assets].map(item => item.path));
check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
  .every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'genuine-coverage-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, result;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const output = JSON.parse(manifestBytes.toString('utf8')), routes = new Map();
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    routes.set('/' + item.path, bytes);
  }
  const fixture = 'apps/web/owned-workbench/hosted-genuine-acquired-coverage.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN'); routes.set('/' + fixture, readFileSync(fixture));
  const html = routes.get('/index.html').toString('utf8');
  check(html.split('</body>').length === 2, 'HTML_BINDING');
  routes.set('/index.html', Buffer.from(html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>')));
  const nonce = randomBytes(24).toString('hex');
  const policy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__genuine_acquired_coverage') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 2048, 'REPORT_SIZE'); }
        const report = JSON.parse(body);
        const fields = report.ok === true ? ['ok','phase','stages','terminal'] : ['ok','phase'];
        check(report && Object.keys(report).length === fields.length && fields.every(k => Object.hasOwn(report, k)) &&
          typeof report.ok === 'boolean' && typeof report.phase === 'string' && /^[A-Z_]{1,40}$/.test(report.phase), 'REPORT_SHAPE');
        if (report.ok) {
          const stageKeys = ['requested','acquired','normalized','eligible','attempted','completed','converged','scientificallyQualified'];
          const terminalKeys = ['succeeded','unavailable','ineligible','validation-failed','operator-failed','cancelled','skipped','duplicate'];
          const exactCounts = (obj, keys) => obj && Object.keys(obj).length === keys.length &&
            keys.every(k => Number.isSafeInteger(obj[k]) && obj[k] >= 0 && obj[k] <= 3);
          const s = report.stages, t = report.terminal;
          check(report.phase === 'COMPLETE' && s && Object.keys(s).length === stageKeys.length &&
            stageKeys.every(k => Object.hasOwn(s, k)) &&
            exactCounts(Object.fromEntries(stageKeys.filter(k => k !== 'converged').map(k => [k, s[k]])), stageKeys.filter(k => k !== 'converged')) &&
            exactCounts(t, terminalKeys) && s.requested === 3 && s.acquired <= s.requested &&
            s.normalized <= s.acquired && s.eligible <= s.normalized && s.attempted <= s.eligible &&
            s.completed <= s.attempted && s.completed > 0 && s.converged === null && s.scientificallyQualified === 0 &&
            terminalKeys.reduce((sum, k) => sum + t[k], 0) === s.normalized && t.succeeded === s.completed, 'REPORT_VALUES');
        }
        response.writeHead(200); response.end(); accept(report);
      } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(request.url, origin), path = url.pathname, bytes = routes.get(path);
    if (request.method !== 'GET' || !bytes || (url.search && !(path === '/index.html' && url.search === '?nonce=' + nonce))) {
      response.writeHead(404); response.end(); return;
    }
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' : /\.(mjs|js)$/.test(path) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    sendLocalText(response, bytes, type, 200, policy);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE pubchem.ncbi.nlm.nih.gov',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
    { detached: true, stdio: 'ignore' });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error('BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 120000);
  const report = await outcome;
  check(report.ok === true, 'FIXTURE_' + report.phase);
  result = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report };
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
    await new Promise(resolve => { const limit = setTimeout(resolve, 2000); server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); resolve(); }); });
  }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'genuine-coverage-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP');
}
check(process.env.GITHUB_OUTPUT && result?.report?.ok, 'OUTPUT');
const { stages, terminal } = result.report;
const outputs = { requested: stages.requested, acquired: stages.acquired, normalized: stages.normalized,
  eligible: stages.eligible, attempted: stages.attempted, completed: stages.completed, ...terminal };
appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([key, value]) =>
  key.replaceAll('-', '_') + '=' + value + '\n').join(''));
console.log('GENUINE_ACQUIRED_COVERAGE=' + JSON.stringify({ ...result, cleanup }));
