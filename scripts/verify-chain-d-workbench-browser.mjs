import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-d-workbench-browser/profile.json';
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
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'chain-d-workbench-'));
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
  for (const path of ['apps/web/chain-d/index.html','apps/web/chain-d/entry.mjs','apps/web/chain-d/style.css',
    'apps/web/chain-d/hosted-workbench-fixture.mjs']) routes.set('/' + path, readFileSync(path));
  const inject = bytes => {
    const html = bytes.toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    return html.replace('</body>', '<script type="module" src="/apps/web/chain-d/hosted-workbench-fixture.mjs"></script>\n</body>');
  };
  routes.set('/index.html', inject(routes.get('/index.html')));
  routes.set('/apps/web/chain-d/index.html', inject(routes.get('/apps/web/chain-d/index.html')));
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__chain_d_workbench_result') {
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
      !(['/index.html','/apps/web/chain-d/index.html'].includes(path) && url.search === '?nonce=' + nonce))) {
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
  check(report.ok === true && report.isolated === true && Array.isArray(report.embedded) && report.embedded.length === 3 &&
    Array.isArray(report.standalone) && report.standalone.length === 3, 'FIXTURE_' + String(report.code ?? 'INVALID').replace(/[^A-Z_0-9]/g, '').slice(0, 64));
  for (const [index, row] of report.embedded.entries()) {
    const close = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 1e-10;
    const expectedSteps = index === 2 ? ['contacts · failed','gnm · skipped'] : ['contacts · succeeded','gnm · succeeded'];
    check(row.kind === ['full','reduced','coincident'][index] && row.sourceId === 'synthetic:' + (index === 2 ? 'coincident' : 'line') &&
      JSON.stringify(row.mapping.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex])) === JSON.stringify(
        index === 1 ? [['C',2,0],['B',1,1]] : index === 0 ? [['C',2,0],['B',1,1],['A',0,2]] : []) &&
      JSON.stringify(row.mapping.edges) === JSON.stringify(index === 0 ? [[0,1],[1,2]] : index === 1 ? [[0,1]] : []) &&
      row.steps.length === 2 && row.steps.every((step, i) => index === 2 ? step.startsWith(expectedSteps[i]) : step === expectedSteps[i]) &&
      [row.sourceSHA256,row.inputsSHA256,row.definitionSHA256,row.projectSHA256].every(hash => /^[0-9a-f]{64}$/.test(hash)) &&
      row.artifacts.length === 2 && row.artifacts.every(hash => index === 2 ? hash === null : /^[0-9a-f]{64}$/.test(hash)) &&
      (index === 0 ? row.eigen.length === 2 && row.eigen.every((v,i) => close(v,[1,3][i])) &&
        row.values.length === 3 && row.values.every((v,i) => close(v,[5/9,2/9,5/9][i])) :
       index === 1 ? row.eigen.length === 1 && close(row.eigen[0],2) && row.values.length === 2 && row.values.every(v => close(v,1/4)) :
        row.eigen.length === 0 && row.values.length === 0), 'CASE_BINDING');
  }
  resultReport = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report,
    scope: 'Built native workbench and standalone Chain D synthetic relative GNM DOM cohort on stock headless Chrome. No physical dynamics, pixels, full accessibility, worker termination, GPU, deployment or full HS11 qualification.' };
  console.log('CHAIN_D_WORKBENCH_BUILD=' + JSON.stringify(output));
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'chain-d-workbench-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* recorded below */ }
  console.log('CHAIN_D_WORKBENCH_CLEANUP=' + JSON.stringify(cleanup));
  check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
}
console.log('CHAIN_D_WORKBENCH_RESULT=' + JSON.stringify({ ...resultReport, cleanup }));
