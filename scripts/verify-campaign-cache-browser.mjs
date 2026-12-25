import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Object.assign(new Error(), { safeCode: code }); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const allowedStages = new Set(['STARTUP','PROFILE','IDENTITY','BROWSER_VERSION','SOURCE_PINS','BUILD','SERVER','BROWSER_START','FIXTURE_REPORT',
  'ACQUIRED_CACHE_SETUP','ACQUIRED_CACHE_INITIAL','ACQUIRED_CACHE_PARTIAL','ACQUIRED_CACHE_RESUME','ACQUIRED_CACHE_REUSE','ACQUIRED_CACHE_IMPORT',
  'ASSERTIONS','CLEANUP','COMPLETE']);
const allowedCodes = new Set(['SCOPE','IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_INPUT_CLOSURE','BUILD_MANIFEST',
  'OUTPUT_PATH','OUTPUT_PIN','FIXTURE_PIN','STANDALONE_ENTRY_PIN','HTML_BINDING','BODY_SIZE','REPORT_PARSE','SERVER_BIND',
  'BROWSER_SPAWN','BROWSER_SANDBOX_UNAVAILABLE','BROWSER_EXIT','BROWSER_TIMEOUT','FIXTURE_REPORTED_FAILURE',
  'FIXTURE_ACQUIRED_CACHE','REPORT_ASSERTIONS','TEMP_CONTAINMENT','CLEANUP_UNCONFIRMED','STAGE']);
const fixtureStages = new Set(['IMPORT', 'DEFAULT', 'REUSE', 'CANCEL', 'FRESH_AFTER_RESUME', 'IMPORT_INERT', 'INDEPENDENT',
  'ACQUIRED_CACHE_SETUP','ACQUIRED_CACHE_INITIAL','ACQUIRED_CACHE_PARTIAL',
  'ACQUIRED_CACHE_RESUME','ACQUIRED_CACHE_REUSE','ACQUIRED_CACHE_IMPORT',
  'ACQUIRED_REPEAT_EXPORT','ACQUIRED_REPEAT_COUNTS','ACQUIRED_REPEAT_CLEAR','ACQUIRED_REPEAT_REEXPORT',
  'ACQUIRED_CACHE_TIMING']);
for (const value of fixtureStages) allowedStages.add(value);
const fixtureChecks = new Set(['WAIT', 'RUN', 'EXPORT', 'DEFAULT_OFF', 'DEFAULT_EVIDENCE', 'REUSE',
  'FIRST', 'CANCEL_WINDOW', 'PARTIAL', 'CLEAR', 'RESUME', 'OWNER_RESUME', 'FRESH_CACHE_RUN',
  'IMPORT_DENIED', 'IMPORT_NO_SEED', 'INDEPENDENT', 'CLEAR_INDEPENDENT', 'RETAINED_STATUS',
  'ACQUIRED_STUDY', 'ACQUIRED_CANCEL', 'ACQUIRED_PARTIAL_CACHE', 'ACQUIRED_CLEAR', 'ACQUIRED_RESUME_CACHE',
  'ACQUIRED_REUSE', 'ACQUIRED_CLEAR_RETAINS', 'ACQUIRED_IMPORT_INERT', 'ACQUIRED_IMPORT_NO_SEED',
  'CACHE_CONTROL', 'CACHE_SELECTION', 'DENOMINATOR', 'ACQUIRED_DENOMINATOR', 'CACHE_COUNTER',
  'REPEAT_IDENTITY', 'REPEAT_ENTRIES', 'REPEAT_HITS', 'REPEAT_COMPUTATIONS', 'REPEAT_CLEAR']);
for (const key of ['MEASURE_ACTION','MEASURE_CONTROL','MEASURE_EMPTY','MEASURE_BOUNDS','MEASURE_IDENTITY']) fixtureChecks.add(key);
for (const value of fixtureChecks) allowedCodes.add(value);
let stage = 'STARTUP';
let failureStage = null;
let cleanup = { stage: 'NOT_STARTED', browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
const mark = value => { if (!allowedStages.has(value)) throw Object.assign(new Error(), { safeCode: 'STAGE' }); stage = value; };
async function run() {
mark('PROFILE');
const currentOwned = process.env.PROBE_SCOPE === 'owned-cache';
check(!process.env.PROBE_SCOPE || currentOwned, 'SCOPE');
const profilePath = currentOwned ? 'solver-pipeline/hosted-owned-campaign-cache/profile.json'
  : 'solver-pipeline/hosted-campaign-cache-browser/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
mark('IDENTITY');
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1 &&
  profile.scope === (currentOwned ? 'actual-owned-campaign-cache-controls' : 'actual-shared-campaign-cache-controls') &&
  profile.files.length === (currentOwned ? 385 : 138) && profile.assets.length === 23, 'IDENTITY');
mark('BROWSER_VERSION');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
mark('SOURCE_PINS');
for (const file of [...profile.files, ...profile.assets]) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const pins = new Set([...profile.files, ...profile.assets].map(file => file.path));
check([...manifest.modules, ...manifest.assets, ...(manifest.browserWorkers ?? []), ...manifest.notices, manifest.entry, manifest.html, manifest.style]
  .every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
mark('BUILD');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'campaign-cache-browser-'));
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
  mark('SERVER');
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
      } catch (error) {
        response.writeHead(error?.safeCode === 'BODY_SIZE' ? 413 : 400);
        response.end();
        reject(Object.assign(new Error(), { safeCode: error?.safeCode === 'BODY_SIZE' ? 'BODY_SIZE' : 'REPORT_PARSE' }));
      }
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
  await new Promise((resolve, fail) => { server.once('error', () => fail(Object.assign(new Error(), { safeCode: 'SERVER_BIND' }))); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
    { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Object.assign(new Error(), { safeCode: 'BROWSER_SPAWN' })));
  browser.once('exit', () => reject(Object.assign(new Error(), { safeCode: /No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT' })));
  mark('BROWSER_START');
  timer = setTimeout(() => reject(Object.assign(new Error(), { safeCode: 'BROWSER_TIMEOUT' })), 90000);
  mark('FIXTURE_REPORT');
  const report = await outcome;
  const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  const counters = value => value && ['entries','bytes','hits','misses','evictions','computations']
    .every(key => Number.isSafeInteger(value[key]) && value[key] >= 0);
  if (report?.ok !== true && report?.code === 'FIXTURE_FAILURE' && fixtureStages.has(report?.phase)) {
    mark(report.phase);
    if (fixtureChecks.has(report.failedCheck)) check(false, report.failedCheck);
    check(false, report.phase.startsWith('ACQUIRED_') ? 'FIXTURE_ACQUIRED_CACHE' : 'FIXTURE_REPORTED_FAILURE');
  }
  check(report?.ok === true, 'FIXTURE_REPORTED_FAILURE');
  mark('ASSERTIONS');
  check(report.defaultOff === true && report.explicitEnable === true &&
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
    report.independentMounts === true && report.externalRequests === 0, 'REPORT_ASSERTIONS');
  const acquired = report.acquiredCache;
  // Fixed synthetic cohort. Never forward arbitrary DOM strings into annotations.
  const timing = acquired?.timing;
  check(hash(timing?.digest) && Array.isArray(timing.samples) && timing.samples.length === 6 &&
    timing.samples.every((row, index) => row.pair === Math.floor(index / 2) &&
      row.mode === (index % 2 ? 'reuse' : 'empty') && row.evidenceSHA256 === timing.digest &&
      row.requested === 4 && row.executable === 2 && row.completed === 2 &&
      row.hits === (index % 2 ? 4 : 0) && row.computations === (index % 2 ? 0 : 4) &&
      Number.isSafeInteger(row.cacheBytes) && row.cacheBytes > 0 && row.cacheBytes <= 1048576 &&
      Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes <= 1048576 &&
      Number.isSafeInteger(row.retainedUs) && row.retainedUs > 0 &&
      Number.isSafeInteger(row.totalUs) && row.totalUs >= row.retainedUs && row.totalUs <= 20000000),
    'ACQUIRED_CACHE_ASSERTIONS');
  check(acquired?.denominator?.requested === 4 && acquired.denominator.executable === 2 &&
    JSON.stringify(acquired.partialStatuses) === JSON.stringify(['succeeded','ineligible','unavailable','skipped']) &&
    JSON.stringify(acquired.finalStatuses) === JSON.stringify(['succeeded','ineligible','unavailable','succeeded']) &&
    acquired.partial?.entries === 2 && acquired.partial.computations === 2 &&
    acquired.cleared?.entries === 0 && acquired.cleared.bytes === 0 &&
    acquired.resumed?.entries === 2 && acquired.resumed.computations === 4 &&
    acquired.repeated?.entries === 4 && acquired.repeated.hits === 2 && acquired.repeated.computations === 6 &&
    acquired.finalClear?.entries === 0 && acquired.finalClear.bytes === 0 &&
    acquired.imported?.entries === 0 && acquired.imported.hits === 0 && acquired.imported.computations === 0 &&
    acquired.imported.resumeDisabled === true && acquired.retainedRow === true &&
    acquired.cancelObserved === true && acquired.unavailableAndIneligibleNotCached === true,
    'ACQUIRED_CACHE_ASSERTIONS');
  const denominatorSummary = Object.fromEntries(['baseline','first','repeated','partial','resumed','fresh','independent']
    .map(key => [key, { requested: 5, executable: 5 }]));
  resultReport = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files,
    cacheSummary: { baselineSHA256: report.baselineSHA256, repeatedSHA256: report.repeatedSHA256,
      freshSHA256: report.freshSHA256, denominators: denominatorSummary,
      cache: { before: report.before, after: report.after, cleared: report.cleared,
        resumed: report.resumedCache, fresh: report.freshCache, independent: report.otherCache },
      partial: report.partial, resumedRows: report.resumed, acquired: report.acquiredCache },
    profileScope: profile.scope,
    scope: 'Owned-workbench and standalone synthetic campaign controls. Three empty/reused pairs at serial width one include replay from the existing study, retained status and portable JSON export, encoding and readback. Cache bytes count serialized entries, not peak process memory. No provider access, durable resume or scientific admission.' };
} catch (error) {
  failureStage = stage;
  throw error;
} finally {
  mark('CLEANUP');
  cleanup.stage = 'CLEANUP';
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
  if (!(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved)) {
    failureStage = 'CLEANUP';
    check(false, 'CLEANUP_UNCONFIRMED');
  }
  cleanup.stage = 'COMPLETE';
}
mark('COMPLETE');
return { ok: true, result: resultReport, cleanup };
}
try {
  const result = await run();
  console.log('CAMPAIGN_CACHE_BROWSER_RESULT=' + JSON.stringify({ stage: 'COMPLETE', code: 'OK', ...result }));
} catch (error) {
  const code = allowedCodes.has(error?.safeCode) ? error.safeCode : 'UNCLASSIFIED';
  console.log('CAMPAIGN_CACHE_BROWSER_RESULT=' + JSON.stringify({ ok: false, stage: failureStage ?? stage, code, cleanup }));
  process.exitCode = 1;
}
