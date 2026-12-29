// Fixed, hosted-only settlement observation through the owned workbench.
// The owned app and first-party campaign fixture are built from one exact profile.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
const probeScope = process.env.PROBE_SCOPE ?? '', standaloneMode = probeScope === 'owned-standalone';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  ['owned-settlement','owned-standalone'].includes(probeScope) &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const profilePath = standaloneMode ? 'solver-pipeline/hosted-owned-campaign-standalone/profile.json'
  : 'solver-pipeline/hosted-owned-campaign-settlement/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
check(profile.version === 1 && profile.scope === (standaloneMode
  ? 'first-party-owned-campaign-standalone' : 'first-party-owned-campaign-settlement') &&
  /^[0-9a-f]{40}$/.test(profile.sourceBase) && profile.files.length === (standaloneMode ? 485 : 481) && profile.assets.length === 23,
  'PROFILE');
const pinned = new Map();
for (const item of [...profile.files, ...profile.assets]) {
  check(typeof item.path === 'string' && /^[A-Za-z0-9_./-]+$/.test(item.path) &&
    item.path.split('/').every(part => part && part !== '.' && part !== '..') && !pinned.has(item.path) &&
    (item.gitBlob === undefined || /^[0-9a-f]{40}$/.test(item.gitBlob)) && /^[0-9a-f]{64}$/.test(item.sha256) &&
    sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
  pinned.set(item.path, item.sha256);
}
const manifestPath = 'scripts/owned-workbench-manifest.json';
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const buildInputs = [...manifest.modules, ...manifest.assets, ...(manifest.browserWorkers ?? []), ...manifest.notices,
  manifest.entry, manifest.html, manifest.style];
check(manifest.version === 1 && buildInputs.length === 494 &&
  buildInputs.every(item => pinned.get(item.path) === item.sha256) &&
  ['scripts/owned-workbench-manifest.json','scripts/build-owned-workbench.mjs','scripts/local-static-host.mjs',
    'apps/web/chain-campaign/hosted-workbench-fixture.mjs','scripts/verify-owned-chain-campaign-browser.mjs']
    .every(path => pinned.has(path)), 'BUILD_CLOSURE');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');

const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'owned-campaign-settlement-'));
const cleanup = { browserExitObserved: false, browserGroupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, resultReport;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const buildBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(buildBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const output = JSON.parse(buildBytes.toString('utf8')), routes = new Map();
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(part => part && part !== '.' && part !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    routes.set('/' + item.path, bytes);
  }
  routes.set('/apps/web/chain-campaign/hosted-workbench-fixture.mjs',
    readFileSync('apps/web/chain-campaign/hosted-workbench-fixture.mjs'));
  let legacy;
  if (standaloneMode) {
    for (const path of ['apps/web/chain-campaign/index.html','apps/web/chain-campaign/entry.mjs',
      'apps/web/chain-campaign/style.css']) routes.set('/' + path, readFileSync(path));
    legacy = readFileSync('docs/verification/campaign-controller-project.json');
  }
  const requiredModuleRoutes = new Map([
    ['/apps/web/owned-workbench/entry.mjs','ENTRY'], ['/apps/web/owned-workbench/assets.mjs','PACK_ASSETS'],
    ['/apps/web/chain-campaign/hosted-workbench-fixture.mjs','FIXTURE'], ['/apps/web/chain-campaign/view.mjs','CAMPAIGN_VIEW'],
    ['/dataviewer/orbitals/library.mjs','CAFES_ORBITAL_LIBRARY'],
    ['/packages/chains/src/chain-a.js','CHAIN_A'], ['/packages/chains/src/chain-a-controller.js','CHAIN_A_CONTROLLER'],
    ['/packages/chains/src/chain-campaign-controller.js','CAMPAIGN_CONTROLLER'],
    ['/packages/chains/src/chain-campaign.js','CAMPAIGN_METHOD'], ['/packages/chains/src/chain-campaign-coverage.js','CAMPAIGN_COVERAGE'],
    ['/packages/chains/src/chain-campaign-project.js','CAMPAIGN_PROJECT'], ['/packages/chains/src/chain-executor.js','CHAIN_EXECUTOR']
  ]);
  if (standaloneMode) for (const [path,id] of [
    ['/apps/web/chain-campaign/index.html','STANDALONE_PAGE'], ['/apps/web/chain-campaign/entry.mjs','STANDALONE_ENTRY'],
    ['/apps/web/chain-campaign/style.css','STANDALONE_STYLE'], ['/__chain_campaign_legacy','LEGACY_PROJECT']
  ]) requiredModuleRoutes.set(path,id);
  const servedRequiredModuleRoutes = new Set();
  let missingRequiredModuleRoute = null;
  const page = routes.get('/index.html');
  check(page, 'OWNED_ENTRY');
  const html = page.toString('utf8');
  check(html.split('</body>').length === 2, 'HTML_BINDING');
  routes.set('/index.html', Buffer.from(html.replace('</body>',
    '<script type="module" src="/apps/web/chain-campaign/hosted-workbench-fixture.mjs"></script>\n</body>')));
  if (standaloneMode) {
    const pagePath = '/apps/web/chain-campaign/index.html', standaloneHtml = routes.get(pagePath);
    check(standaloneHtml, 'STANDALONE_ENTRY');
    const source = standaloneHtml.toString('utf8');
    check(source.split('</body>').length === 2, 'STANDALONE_HTML');
    routes.set(pagePath, Buffer.from(source.replace('</body>',
      '<script type="module" src="/apps/web/chain-campaign/hosted-workbench-fixture.mjs"></script>\n</body>')));
    routes.set('/__chain_campaign_legacy', legacy);
  }
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__chain_campaign_result') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 32768, 'REPORT_SIZE'); }
        const report = JSON.parse(body); response.writeHead(200); response.end(); accept(report);
      } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(request.url, origin), path = url.pathname, bytes = routes.get(path);
    const queryAllowed = (path === '/index.html' && url.searchParams.size === 2 &&
      url.searchParams.get('nonce') === nonce && url.searchParams.get('scope') === probeScope) ||
      (standaloneMode && path === '/apps/web/chain-campaign/index.html' && url.search === '?nonce=' + nonce) ||
      (path === '/dataviewer/orbitals/library.mjs' && url.search === '?cafes-fixed-native-v1');
    if (request.method !== 'GET' || !bytes || (url.search && !queryAllowed)) {
      const routeId = requiredModuleRoutes.get(path);
      if (request.method === 'GET' && routeId && !missingRequiredModuleRoute) missingRequiredModuleRoute = routeId;
      response.writeHead(404); response.end(); return;
    }
    const routeId = requiredModuleRoutes.get(path);
    if (routeId) servedRequiredModuleRoutes.add(routeId);
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' : /\.(mjs|js)$/.test(path) ? 'text/javascript; charset=utf-8' :
      'application/octet-stream';
    sendLocalText(response, bytes, type);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-gpu',
    '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + join(temp, 'chrome'),
    origin + '/index.html?nonce=' + nonce + '&scope=' + probeScope], { detached: true, stdio: ['ignore','ignore','pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', code => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT_' + code)));
  timer = setTimeout(() => reject(Error(missingRequiredModuleRoute
    ? 'MISSING_REQUIRED_MODULE_' + missingRequiredModuleRoute : 'BROWSER_TIMEOUT')), 90000);
  const report = await outcome, row = report?.workbench;
  if (missingRequiredModuleRoute) throw Error('MISSING_REQUIRED_MODULE_' + missingRequiredModuleRoute);
  const unservedRequiredModuleRoutes = [...requiredModuleRoutes.values()].filter(id => !servedRequiredModuleRoutes.has(id));
  if (unservedRequiredModuleRoutes.length)
    throw Error('REQUIRED_MODULES_NOT_SERVED_' + unservedRequiredModuleRoutes.join('_'));
  const fixturePhases = new Set(['INIT','WORKBENCH_MOUNT','WORKBENCH_ISOLATION','WORKBENCH_INITIAL_RUN',
    'CANCEL','RESUME','EXPORT','REOPEN','ACQUIRED_STUDY','ACQUIRED_INITIAL','ACQUIRED_RESUME','STANDALONE','LEGACY','METHOD_GUARDS']);
  const fixtureCodes = new Set(['DOM_TIMEOUT','EXPORT','REOPEN','DENOMINATOR','MOUNT','PREFIX','DISPOSE',
    'CANCEL_WINDOW','LOCAL_HANDLE','PARTIAL','RUN','STEPS','RESUMED_ENTRIES','SELECTION','BINDING',
    'RETAINED_ROWS','REEXPORT','CROSS_VIEW','LEGACY_BINDING','LEGACY_AUTHORITY','UNKNOWN_BUNDLE','TAMPERED',
    'ACQUIRED_STUDY_ISSUED','ACQUIRED_CANCEL_WINDOW','ACQUIRED_PARTIAL_COVERAGE','ACQUIRED_RESUME_ELIGIBLE',
    'ACQUIRED_RESUME','ACQUIRED_FINAL_COVERAGE','ACQUIRED_INITIAL_SETTLEMENTS','ACQUIRED_RESUMED_SETTLEMENTS',
    'UNCLASSIFIED_ASSERTION']);
  check(report?.ok === true, report?.ok === false && fixturePhases.has(report.phase)
    && fixtureCodes.has(report.code) ? 'FIXTURE_' + report.phase + '_' + report.code : 'FIXTURE_REPORT_INVALID');
  check(report.isolated === true, 'FIXTURE_ISOLATION');
  const assertCampaign = (candidate, prefix) => {
    check(candidate?.retained === true, prefix + '_RETAINED');
    check(JSON.stringify(candidate.rows) === JSON.stringify(['succeeded','duplicate','succeeded','validation-failed','operator-failed']),
      prefix + '_ROW_STATUSES');
    check(JSON.stringify(candidate.initialProgress?.map(item => [item.id,item.status,item.disposition,item.settled,item.executable,item.requested])) ===
      JSON.stringify([['triangle','succeeded','executed',1,5,5],['repeat','duplicate','duplicate',2,5,5],
        ['equal','skipped','skipped',3,5,5],['invalid','validation-failed','preflight-rejected',4,5,5],['outside','skipped','skipped',5,5,5]]),
      prefix + '_INITIAL_SETTLEMENTS');
    check(JSON.stringify(candidate.progress?.map(item => [item.id,item.status,item.disposition,item.settled,item.executable,item.requested])) ===
      JSON.stringify([['triangle','succeeded','retained',1,5,5],['repeat','duplicate','retained',2,5,5],
        ['equal','succeeded','executed',3,5,5],['invalid','validation-failed','retained',4,5,5],
        ['outside','operator-failed','executed',5,5,5]]), prefix + '_RESUMED_SETTLEMENTS');
    check([candidate.manifest,candidate.bundle,candidate.evidence,candidate.project,...candidate.artifacts]
      .every(hash => /^[0-9a-f]{64}$/.test(hash)), prefix + '_IDENTITIES');
    check(candidate.artifacts.length === 2, prefix + '_ARTIFACT_COUNT');
  };
  assertCampaign(row, 'FIXTURE_WORKBENCH');
  let acquired;
  if (standaloneMode) {
    assertCampaign(report.standalone, 'FIXTURE_STANDALONE');
    check(report.legacyBundle === '3581c2dd1777f6fbea47658a2f434aabe316a041f957df0021a8910a79b73d8c' &&
      report.legacyUntrusted === true && report.legacyNoResume === true && report.unknownRejected === true &&
      report.tamperedRejected === true, 'FIXTURE_STANDALONE_LEGACY_TRUST');
  } else {
    acquired = report.acquired;
    check(acquired?.requested === 4 && acquired.executable === 2 && acquired.acquired === 3 &&
      acquired.unavailable === 1 && acquired.ineligible === 1 && acquired.partialResume === true,
      'FIXTURE_ACQUIRED_COUNTS');
    check(JSON.stringify(acquired.partialStatuses) === JSON.stringify(['succeeded','ineligible','unavailable','skipped']) &&
      JSON.stringify(acquired.finalStatuses) === JSON.stringify(['succeeded','ineligible','unavailable','succeeded']),
      'FIXTURE_ACQUIRED_STATUSES');
    check(acquired.partialStages?.requested === 4 && acquired.partialStages.acquired === 3 &&
      acquired.partialStages.normalized === 2 && acquired.partialStages.eligible === 2 && acquired.partialStages.attempted === 1 &&
      acquired.partialStages.completed === 1 && acquired.finalStages?.attempted === 2 && acquired.finalStages.completed === 2,
      'FIXTURE_ACQUIRED_STAGES');
    check(JSON.stringify(acquired.initial?.map(item => [item.id,item.disposition,item.status,item.settled,item.executable,item.requested])) ===
      JSON.stringify([['cid11','executed','succeeded',1,2,2],['cid14','skipped','skipped',2,2,2]]) &&
      JSON.stringify(acquired.resumed?.map(item => [item.id,item.disposition,item.status,item.settled,item.executable,item.requested])) ===
      JSON.stringify([['cid11','retained','succeeded',1,2,2],['cid14','executed','succeeded',2,2,2]]),
      'FIXTURE_ACQUIRED_SETTLEMENTS');
  }
  resultReport = { scope: profile.scope, sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT, node: process.versions.node, imageVersion: process.env.ImageVersion,
    chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)), manifestRows: buildInputs.length,
    profileFiles: profile.files.length, profileAssets: profile.assets.length,
    requiredModuleRoutes: servedRequiredModuleRoutes.size, buildManifestSHA256: built.manifestSHA256,
    buildFiles: built.files, workbench: row, standalone: standaloneMode ? report.standalone : null, acquired,
    legacy: standaloneMode ? { bundle: report.legacyBundle, untrusted: report.legacyUntrusted,
      noResume: report.legacyNoResume, unknownRejected: report.unknownRejected, tamperedRejected: report.tamperedRejected } : null,
    limits: standaloneMode
      ? 'One authored synthetic campaign through the existing standalone Chain Campaign route in the private hosted fixture. Cooperative cancel, process-local resume, export and inert reopen/trust checks only. No external provider requests, deployment, scientific qualification or visual/accessibility qualification.'
      : 'One authored synthetic campaign on the actual owned-workbench DOM. Cooperative cancel and process-local resume only. No external provider requests, standalone route, scientific qualification, visual/accessibility qualification or deployment.' };
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.browserGroupSignal = 'sent'; }
    catch (error) { cleanup.browserGroupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolve => { const limit = setTimeout(resolve, 2000); browser.once('exit', () => { clearTimeout(limit); resolve(); }); });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => { const limit = setTimeout(resolve, 2000); server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); resolve(); }); });
  }
  try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'owned-campaign-settlement-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch { /* Recorded in the bounded result below. */ }
}
check(cleanup.browserExitObserved && cleanup.browserGroupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved,
  'CLEANUP_UNCONFIRMED');
console.log('OWNED_CAMPAIGN_SETTLEMENT_RESULT=' + JSON.stringify({ ...resultReport, cleanup }));
