import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { chainDStaticFiles, chainDContentSecurityPolicy } from './serve-chain-d.mjs';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-identical-capture-d/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1 &&
  profile.scope === 'first-party-identical-capture-d' &&
  profile.test === 'tests/native-identical-capture-d-sdk.test.mjs', 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
const pins = new Map();
for (const file of [...profile.files, ...profile.assets]) {
  check(typeof file.path === 'string' && /^[A-Za-z0-9_./-]+$/.test(file.path) && !file.path.startsWith('/') &&
    !file.path.split('/').includes('..') && !pins.has(file.path) && /^[0-9a-f]{64}$/.test(file.sha256) &&
    /^[0-9a-f]{40}$/.test(file.gitBlob) && sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
  pins.set(file.path, file.sha256);
}
const fixture = 'apps/web/chain-d/hosted-identical-capture-fixture.mjs';
const extras = ['apps/web/chain-a/view.mjs','packages/chains/src/chain-a-controller.ts',fixture];
check([...chainDStaticFiles, ...extras, 'scripts/serve-chain-d.mjs','scripts/local-static-host.mjs',
  'scripts/verify-identical-capture-d.mjs'].every(file => pins.has(file)), 'SOURCE_CLOSURE');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'identical-d-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, resultReport, handoff;
try {
  const serve = createStaticModuleHandler([...chainDStaticFiles, ...extras], 'apps/web/chain-d/index.html', chainDContentSecurityPolicy);
  const html = readFileSync('apps/web/chain-d/index.html', 'utf8');
  check(html.split('</body>').length === 2, 'HTML_BINDING');
  const injected = html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>');
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__identical_d_result') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 262144, 'BODY_SIZE'); }
        const report = JSON.parse(body); response.writeHead(200); response.end(); accept(report);
      } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    if (request.method === 'GET' && request.url === '/index.html?nonce=' + nonce) {
      sendLocalText(response, injected, 'text/html; charset=utf-8', 200, chainDContentSecurityPolicy); return;
    }
    await serve(request, response);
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
  check(report.capture && report.browserResult, 'CAPTURE_HANDOFF');
  handoff = { capture: report.capture, browserResult: report.browserResult };
  delete report.capture; delete report.browserResult;
  check(report.ok && report.authored && report.sameSnapshot && report.parity && report.clearPreserved &&
    report.lateSuppressed && report.unavailablePreserved && report.inert && report.tolerance === 1e-10,
    'FIXTURE_' + String(report.code ?? 'INVALID').replace(/[^A-Z_0-9]/g, '').slice(0, 64));
  const digest = h => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h);
  const close = (a,b) => Array.isArray(a) && a.length === b.length && a.every((v,i) => Math.abs(v-b[i]) <= 1e-10);
  check([report.source,report.captureTextSHA256,report.geometrySHA256,...report.definitions,...report.artifacts].every(digest) &&
    new Set([report.source,report.captureTextSHA256,report.geometrySHA256]).size === 3, 'SOURCE_IDENTITIES');
  check(close(report.eigen[0],[1,3]) && close(report.eigen[1],[3,3]) &&
    close(report.fluctuations[0],[5/9,2/9,5/9]) && close(report.fluctuations[1],[2/9,2/9,2/9]), 'REFERENCE_MODES');
  check(report.calls.length > 0 && report.calls.every(c => /^(11|12|13|14|15):(3d|2d)$/.test(c)), 'AUTHORED_REQUESTS');
  resultReport = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), report,
    scope: 'Actual standalone source acquisition and shared workbench-style mounts with one identical authored capture snapshot. Explicit preparation, relative GNM references, export, inert reopen and publication guards. No live provider, full workbench or physical qualification.' };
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'identical-d-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* recorded below */ }
  console.log('IDENTICAL_D_CLEANUP=' + JSON.stringify(cleanup));
  if (resultReport) check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
}
// Pass only the actual authored browser capture and result to the isolated native harness.
import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const sdkTemp = mkdtempSync(join(process.env.RUNNER_TEMP, 'identical-d-sdk-'));
let sdkEvidence;
try {
  const capturePath = join(sdkTemp, 'capture.json'), evidencePath = join(sdkTemp, 'evidence.json');
  writeFileSync(capturePath, JSON.stringify(handoff), { flag: 'wx' });
  const run = spawnSync(process.execPath, ['--experimental-strip-types','--test','--test-concurrency=1','--test-reporter=tap',
    'tests/native-identical-capture-d-sdk.test.mjs'], { encoding: 'utf8', timeout: 60000, maxBuffer: 1048576,
    env: { PATH: process.env.PATH ?? '', CRYSTAL_IDENTICAL_CAPTURE_PATH: capturePath,
      CRYSTAL_COMPARISON_SDK_EVIDENCE_PATH: evidencePath } });
  if (run.status !== 0) {
    const lines = (run.stdout ?? '').split('\n').flatMap(line => {
      if (/COMPARISON_SDK_PHASE|^not ok |^  (code|name|failureType):/.test(line)) return [line.slice(0, 160)];
      const error = line.match(/^# (?:\s*)([A-Za-z]*Error)(?: \[([A-Z_0-9]+)\])?:/);
      const file = line.match(/(?:packages|apps|scripts|tests)\/[A-Za-z0-9_./-]+:[0-9]+:[0-9]+/);
      return error ? [error[1] + (error[2] ? ':' + error[2] : '')] : file ? [file[0]] : [];
    });
    console.error('SDK_PROCESS ' + JSON.stringify({ status: run.status, signal: run.signal, error: run.error?.code ?? null, diagnostics: lines.slice(0, 12) }));
    throw Error('SDK_TEST_FAILED');
  }
  sdkEvidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  check(sdkEvidence.d.browserBindingEqual && sdkEvidence.networkCalls === 0, 'SDK_BINDING');
  for (const [file, hash] of Object.entries(sdkEvidence.graph))
    check(pins.has(file) && hash === pins.get(file) && sha(readFileSync(file)) === pins.get(file), 'SDK_GRAPH');
} finally {
  const actual = realpathSync(sdkTemp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'identical-d-sdk-')), 'SDK_TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true });
}
console.log('IDENTICAL_D_RESULT=' + JSON.stringify({ ...resultReport, cleanup, sdkEvidence }));
