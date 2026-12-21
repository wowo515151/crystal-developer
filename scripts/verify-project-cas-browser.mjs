import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';

const check = (v, code) => { if (!v) throw Error(code); };
const sha = b => createHash('sha256').update(b).digest('hex');
const profilePath = 'solver-pipeline/hosted-project-cas-browser/profile.json';
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/project-cas-browser-native.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' &&
  !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'HOST');
check(execFileSync('git', ['rev-parse','HEAD'], { encoding: 'utf8' }).trim() === expected, 'HEAD');
const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
const modules = [
  "apps/web/owned-workbench/hosted-project-cas-fixture.mjs",
  "packages/projects/src/native-indexeddb.ts",
  "packages/projects/src/store.ts",
  "packages/projects/src/owned-project-contracts.ts",
  "packages/contracts/src/json.ts",
  "packages/chains/src/sha256.ts"
];
check(profile.version === 1 && Object.keys(profile.files).length === modules.length + 1 &&
  [...modules, 'scripts/local-static-host.mjs'].every(p => Object.hasOwn(profile.files, p)), 'CLOSURE');
for (const [p, h] of Object.entries(profile.files)) check(sha(readFileSync(p)) === h, 'SOURCE_PIN');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
const handler = createStaticModuleHandler(modules);
const prefix = 'project-cas-browser-', temp = mkdtempSync(join(process.env.RUNNER_TEMP, prefix));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
const nonce = randomBytes(24).toString('hex');
let browser, server, timer, origin, result, primary, rejectOutcome;
try {
  let accept;
  const outcome = new Promise((resolve, reject) => { accept = resolve; rejectOutcome = reject; });
  void outcome.catch(() => {});
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__project_cas_result') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = ''; for await (const chunk of request) { body += chunk; check(body.length <= 16384, 'BODY'); }
        const parsed = JSON.parse(body); response.writeHead(200); response.end(); accept(parsed);
      } catch { response.writeHead(400); response.end(); rejectOutcome(Error('REPORT_PARSE')); }
      return;
    }
    if (request.method === 'GET' && request.url === '/index.html?nonce=' + nonce) {
      sendLocalText(response, '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' +
        '<script type="module" src="/' + modules[0] + '"></script>', 'text/html; charset=utf-8'); return;
    }
    await handler(request, response);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
  { detached: true, stdio: ['ignore','ignore','pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => rejectOutcome(Error('BROWSER_SPAWN')));
  browser.once('exit', code => rejectOutcome(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT_' + code)));
  timer = setTimeout(() => rejectOutcome(Error('BROWSER_TIMEOUT')), 90000);
  result = await outcome;
  check(result.ok === true, 'FIXTURE_' + (['create','race','finalize','reopen'].includes(result.phase) ? result.phase : 'unknown'));
  check(result.independentConnections === 2 && result.commits === 1 && result.conflicts === 1 &&
    result.revision === 3 && result.immutableRun && result.idempotent && result.stalePreserved &&
    result.failurePreserved && result.reopened && result.testDatabaseRemoved &&
    [result.projectSHA256, result.runSHA256, result.sourceSHA256, result.inputSHA256]
      .every(x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)), 'RESULT');
} catch (e) {
  primary = /^(HOST|HEAD|CLOSURE|SOURCE_PIN|BROWSER_[A-Z_0-9]+|FIXTURE_[a-zA-Z_]+|RESULT|REPORT_PARSE)$/.test(e?.message)
    ? e.message : 'HOST_FAILURE';
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
    catch (e) { cleanup.groupSignal = e.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null) await new Promise(resolve => {
      const limit = setTimeout(resolve, 2000); browser.once('exit', () => { clearTimeout(limit); resolve(); });
    });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => { const limit = setTimeout(resolve, 2000);
      server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); resolve(); }); });
  }
  try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, prefix)), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { primary ??= 'TEMP_CLEANUP'; }
}
console.log('PROJECT_CAS_BROWSER_CLEANUP=' + JSON.stringify(cleanup));
if (primary || !cleanup.browserExitObserved || cleanup.groupSignal === 'failed' || !cleanup.serverClosed || !cleanup.tempRemoved) {
  console.log('PROJECT_CAS_BROWSER_FAILURE=' + JSON.stringify({ primary: primary ?? 'CLEANUP_UNCONFIRMED', cleanup }));
  process.exitCode = 1;
} else console.log('PROJECT_CAS_BROWSER_RESULT=' + JSON.stringify({
  sourceCommit: expected, runId: process.env.GITHUB_RUN_ID, probe, profileSHA256: sha(profileBytes),
  node: process.version, chrome: '158.0.8127.88', result, cleanup,
  limits: 'Two independent native IndexedDB project stores, competing revisions and immutable run recovery with authored data. No OS durability, browser UI or guest qualification.',
}));
