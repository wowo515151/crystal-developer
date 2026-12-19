import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chainDStaticFiles } from './serve-chain-d.mjs';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-d-browser/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 5000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
for (const file of profile.files) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
const fixture = 'apps/web/chain-d/hosted-fixture.mjs';
const routes = [...chainDStaticFiles, fixture];
check(routes.every(path => profile.files.some(file => file.path === path)), 'ROUTE_PIN');
const handler = createStaticModuleHandler(routes, 'apps/web/chain-d/index.html');
const html = readFileSync('apps/web/chain-d/index.html', 'utf8');
const original = 'src="/apps/web/chain-d/entry.mjs"';
check(html.split(original).length === 2, 'ENTRY_BINDING');
const injected = html.replace(original, 'src="/' + fixture + '"');
const nonce = randomBytes(24).toString('hex');
let accept, reject, origin;
const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
const server = createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/?nonce=' + nonce) {
    sendLocalText(response, injected, 'text/html; charset=utf-8'); return;
  }
  if (request.method === 'POST' && request.url === '/__chain_d_fixture_result') {
    if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
      response.writeHead(403); response.end(); return;
    }
    let body = '';
    try {
      for await (const chunk of request) { body += chunk; check(body.length <= 16384, 'BODY_SIZE'); }
      const report = JSON.parse(body);
      response.writeHead(200); response.end();
      accept(report);
    } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
    return;
  }
  await handler(request, response);
});
await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
origin = 'http://127.0.0.1:' + server.address().port;
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'chain-d-chrome-'));
let browser, timer, resultReport;
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
try {
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + temp, origin + '/?nonce=' + nonce],
    { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', code => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT_' + code)));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 45000);
  const report = await outcome;
  check(report.ok === true && report.coincident?.modelWithheld === true && Array.isArray(report.cases) && report.cases.length === 2 &&
    report.coincident.steps?.[0]?.startsWith('contacts · failed') && report.coincident.steps?.[1]?.startsWith('gnm · skipped'),
    'FIXTURE_' + String(report.code ?? 'INVALID').replace(/[^A-Z_0-9]/g, '').slice(0, 64));
  for (const [index, row] of report.cases.entries()) {
    const mapping = index === 0 ? [['C',2,0],['B',1,1],['A',0,2]] : [['C',2,0],['B',1,1]];
    const edges = index === 0 ? [[0,1],[1,2]] : [[0,1]];
    check(JSON.stringify(row.selection) === JSON.stringify(mapping) && JSON.stringify(row.edges) === JSON.stringify(edges) &&
      /^[0-9a-f]{64}$/.test(row.sourceSHA256) && /^[0-9a-f]{64}$/.test(row.projectSHA256) &&
      JSON.stringify(row.steps) === JSON.stringify(['contacts · succeeded','gnm · succeeded']) &&
      (index !== 0 || (row.eigen.length === 2 && row.eigen.every((v,i) => Math.abs(v - [1,3][i]) <= 1e-10) &&
        row.relativeNodeValues.length === 3 && row.relativeNodeValues.every((v,i) => Math.abs(v - [5/9,2/9,5/9][i]) <= 1e-10))),
      'CASE_BINDING');
  }
  resultReport = { sourceCommit: expected, probeId: probe,
    runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, node: process.versions.node,
    imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    fixtureSHA256: sha(readFileSync(fixture)), report, scope: 'Injected DOM fixture on stock headless Chrome; no physical dynamics, pixels, accessibility, GPU, deployment or full HS11 qualification' };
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
  server.closeAllConnections();
  await new Promise(resolve => {
    const limit = setTimeout(resolve, 2000);
    server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); resolve(); });
  });
  try { rmSync(temp, { recursive: true, force: true }); cleanup.tempRemoved = true; }
  catch { /* recorded below */ }
  console.log('CHAIN_D_BROWSER_CLEANUP=' + JSON.stringify(cleanup));
  check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved,
    'CLEANUP_UNCONFIRMED');
}
console.log('CHAIN_D_BROWSER_RESULT=' + JSON.stringify({ ...resultReport, cleanup }));
