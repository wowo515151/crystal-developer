// Hosted stock-Chrome startup followed by a separately restricted selection fixture.
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { verifyHostedWorkbenchBuild, verifyOwnedWorkbenchBuild } from './verify-owned-workbench-build.mjs';
import { ownedWorkbenchPort } from './serve-owned-workbench.mjs';
import { captureOwnedWorkbenchDOM, classifyOwnedProcessExit } from './capture-owned-workbench-dom.mjs';
import { createOwnedWorkbenchRunReceipt } from './owned-workbench-run-receipt.mjs';

const check = (condition, message) => { if (!condition) throw new Error(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
const expectedProfileSHA256 = process.env.EXPECTED_PROFILE_SHA256 ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'Hosted identity mismatch');
const profilePath = 'solver-pipeline/hosted-owned-boot/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const profileSHA256 = hash(readFileSync(profilePath));
check(profileSHA256 === expectedProfileSHA256, 'Hosted profile receipt pin mismatch');
const shapeMarkers = {
  'stock-boot': ['id="workbench-chain-f-status"', 'Source studies loaded.', 'id="project-state"',
    'No project open.', 'id="status"', '>Ready.</p>'],
  'selection-save': ['id="qualification-result"', 'data-selection-result="passed"',
    '"phase":"saved-selection"'],
  'selection-reopen': ['id="qualification-result"', 'data-selection-result="passed"',
    '"phase":"fresh-inert-reopen"']
};
for (const item of [...profile.files, ...profile.assets]) check(hash(readFileSync(item.path)) === item.sha256, 'Source pin mismatch');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'Chrome identity mismatch');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'owned-boot-'));
const cleanup = { chromeExitObserved: true, chromeGroupSignals: [], chromeExitStatusValid: true, serverExitObserved: true,
  selectionServerExitObserved: true, tempRemoved: false };
let server, selectionServer, report;
const browserRuns = [];
const waitExit = child => new Promise(resolve => {
  if (!child) { resolve({ observed: true, exitCode: null, signalCode: null }); return; }
  if (child.exitCode !== null || child.signalCode !== null) {
    resolve({ observed: true, exitCode: child.exitCode, signalCode: child.signalCode }); return;
  }
  const onExit = (exitCode, signalCode) => {
    clearTimeout(timer);
    resolve({ observed: true, exitCode, signalCode });
  };
  const timer = setTimeout(() => {
    child.removeListener('exit', onExit);
    resolve({ observed: child.exitCode !== null || child.signalCode !== null,
      exitCode: child.exitCode, signalCode: child.signalCode });
  }, 3000);
  child.once('exit', onExit);
});
async function stopVerifiedChromeRun(browserRun) {
  check(browserRun.domValidated && browserRun.child, 'Chrome DOM not validated before cleanup');
  let exit = await waitExit(browserRun.child);
  if (!exit.observed && browserRun.child.pid) {
    try {
      process.kill(-browserRun.child.pid, 'SIGKILL');
      browserRun.cleanupSignal = 'SIGKILL-after-validated-dom';
    } catch (error) {
      if (error.code !== 'ESRCH') browserRun.cleanupSignal = 'signal-error';
    }
    exit = await waitExit(browserRun.child);
  }
  browserRun.finalExit = classifyOwnedProcessExit(exit,
    browserRun.cleanupSignal === 'SIGKILL-after-validated-dom' ? 'SIGKILL' : null);
  check(browserRun.finalExit.acceptable, 'Chrome exit status after validated DOM');
}
async function chromeDOM(url, dataDirectory, { downloadDirectory, virtualTime = 2000, phase = 'stock-boot' } = {}) {
  check(Object.hasOwn(shapeMarkers, phase), 'Chrome phase identity');
  const profileDirectory = join(dataDirectory, 'Default');
  const savedDirectory = resolve(downloadDirectory ?? join(dataDirectory, 'Downloads'));
  mkdirSync(profileDirectory, { recursive: true });
  mkdirSync(savedDirectory, { recursive: true });
  writeFileSync(join(profileDirectory, 'Preferences'), JSON.stringify({ download: {
    default_directory: savedDirectory, prompt_for_download: false, directory_upgrade: true
  } }));
  const args = ['--headless', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-gpu',
    '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + dataDirectory, '--timeout=15000', '--virtual-time-budget=' + virtualTime,
    '--dump-dom', url];
  const browserRun = { phase, child: null, domValidated: false, cleanupSignal: null, lifecycle: null };
  const stages = [];
  const { dom, child, lifecycle } = await captureOwnedWorkbenchDOM({ spawnProcess: spawn, chrome, args,
    requiredMarkers: shapeMarkers[phase],
    onSpawn: browser => { browserRun.child = browser; browserRuns.push(browserRun); },
    onStage: stage => {
      const receipt = { phase, virtualTimeBudgetMs: virtualTime, ...stage };
      stages.push(receipt);
      console.log('OWNED_BOOT_CHROME_STAGE=' + JSON.stringify(receipt));
    },
    timeoutMs: 60000, postDOMExitGraceMs: 1500, maxBytes: 8 * 1024 * 1024 });
  browserRun.domValidated = true;
  browserRun.lifecycle = lifecycle;
  return { dom, stages, lifecycle, browserRun, child };
}
async function waitForFile(path, directory) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    const names = readdirSync(directory);
    check(names.every(name => name === 'band-selection.json' || name === 'band-selection.json.crdownload'),
      'Unexpected selection download filename');
    if (names.length === 1 && names[0] === 'band-selection.json' && existsSync(path)) {
      const file = lstatSync(path);
      check(file.isFile() && !file.isSymbolicLink() && dirname(realpathSync(path)) === realpathSync(directory),
        'Selection download containment or type');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('Selection download did not settle as one exact file');
}
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const { variant, files, bytes } = verifyHostedWorkbenchBuild(built, profile.buildManifestSHA256, profile.activeBuildVariants);
  server = spawn(process.execPath, ['scripts/serve-owned-workbench.mjs', built.output, built.manifestSHA256],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  const ready = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(Error('Server startup timeout')), 5000);
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', () => { clearTimeout(timer); reject(Error('Server exited before readiness')); });
    server.stdout.on('data', chunk => {
      text += chunk;
      if (text.includes('\n')) {
        clearTimeout(timer);
        try { resolve(JSON.parse(text.trim())); } catch (error) { reject(error); }
      }
    });
  });
  const url = 'http://127.0.0.1:' + ownedWorkbenchPort + '/crystal-developer/';
  check(ready.url === url && ready.files === files && ready.bytes === bytes &&
    ready.manifestSHA256 === built.manifestSHA256, 'Server identity');

  // First launch is the original unmodified application and original startup checks.
  const stockCapture = await chromeDOM(url, join(temp, 'chrome-boot'));
  const dom = stockCapture.dom;
  const prefixes = ['workbench-chain-a-', 'workbench-chain-d-', 'workbench-chain-e-', 'workbench-chain-f-',
    'workbench-chain-thermal-', 'workbench-chain-ceramic-', 'workbench-chain-zt-', 'workbench-chain-slme-',
    'workbench-campaign-', 'workbench-chain-a-graph-'];
  const mounts = prefixes.map(prefix => ({ prefix, run: dom.includes('id="' + prefix + 'run"'),
    status: dom.includes('id="' + prefix + 'status"') }));
  check(mounts.every(item => item.run && item.status), 'Initial view mount missing');
  check(/id="workbench-chain-f-status"[^>]*>Source studies loaded\./.test(dom) &&
    /id="workbench-chain-a-status"[^>]*>No retained capture\./.test(dom) &&
    dom.includes('name="a.label"') && dom.includes('name="b.label"') &&
    /id="project-state"[^>]*>No project open\./.test(dom) &&
    /id="status"[^>]*>Ready\./.test(dom), 'Initial control state missing');
  const stockBoot = { domSHA256: hash(dom), domBytes: Buffer.byteLength(dom), initialControls: true,
    sourceStudiesLoaded: true, mountedSections: mounts.length, allRequiredMountsPresent: true,
    chromeStages: stockCapture.stages, chromeLifecycle: stockCapture.lifecycle };
  await stopVerifiedChromeRun(stockCapture.browserRun);

  // The next origin exposes only this exact page, its same-origin stylesheet and
  // the inspected emitted selection-module closure. It has no provider or write API.
  const verified = verifyOwnedWorkbenchBuild(built.output, built.manifestSHA256);
  const selectionRoutes = new Map();
  const emittedPaths = [
    '/crystal-developer/', '/crystal-developer/apps/web/owned-workbench/workbench.css',
    '/crystal-developer/apps/web/owned-workbench/band-slice-view.mjs',
    '/crystal-developer/packages/sdk/src/materials-project-bands.mjs',
    '/crystal-developer/packages/sdk/src/materials-project-energy-only-band-velocity.mjs',
    '/crystal-developer/packages/sdk/src/refined-band-velocity.mjs',
    '/crystal-developer/packages/core/src/structures.js',
    '/crystal-developer/packages/projects/src/owned-project-contracts.js',
    '/crystal-developer/packages/projects/src/store.js',
    '/crystal-developer/packages/sdk/src/materials-project-projection-order.mjs',
    '/crystal-developer/packages/sdk/src/materials-project-band-pair.mjs',
    '/crystal-developer/packages/sdk/src/materials-project-band-custody.mjs',
    '/crystal-developer/packages/imports/src/json.js', '/crystal-developer/packages/contracts/src/json.js',
    '/crystal-developer/packages/chains/src/sha256.js'
  ];
  for (const path of emittedPaths) {
    const route = verified.routes.get(path);
    check(route, 'Selection closure missing: ' + path);
    selectionRoutes.set(path, route);
  }
  const fixtureHTML = readFileSync('apps/web/owned-workbench/selection-qualification.html');
  const fixtureScript = readFileSync('apps/web/owned-workbench/selection-qualification-fixture.mjs');
  const fixtureData = readFileSync('apps/web/owned-workbench/selection-qualification-data.mjs');
  selectionRoutes.set('/selection-qualification/', { type: 'text/html; charset=utf-8', body: fixtureHTML });
  selectionRoutes.set('/selection-qualification/?reopen=1', { type: 'text/html; charset=utf-8', body: fixtureHTML });
  selectionRoutes.set('/selection-qualification/selection-qualification-fixture.mjs',
    { type: 'text/javascript; charset=utf-8', body: fixtureScript });
  selectionRoutes.set('/selection-qualification/selection-qualification-data.mjs',
    { type: 'text/javascript; charset=utf-8', body: fixtureData });
  selectionRoutes.set('/favicon.ico', { type: 'image/x-icon', body: Buffer.alloc(0) });
  const requests = [];
  const csp = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
  selectionServer = createServer((request, response) => {
    const host = selectionServer.address()?.port === 4174 ? '127.0.0.1:4174' : '';
    const route = request.headers.host === host && ['GET', 'HEAD'].includes(request.method) ? selectionRoutes.get(request.url) : undefined;
    requests.push({ method: request.method, url: request.url, status: route ? 200 : 404 });
    response.writeHead(route ? 200 : 404, { 'Content-Type': route?.type ?? 'text/plain; charset=utf-8',
      'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    response.end(route && request.method === 'GET' ? route.body : undefined);
  });
  await new Promise((resolve, reject) => {
    selectionServer.once('error', reject);
    selectionServer.listen(4174, '127.0.0.1', resolve);
  });
  const downloadDirectory = join(temp, 'selection-download');
  mkdirSync(downloadDirectory);
  const selectionURL = 'http://127.0.0.1:4174/selection-qualification/';
  const firstCapture = await chromeDOM(selectionURL, join(temp, 'chrome-selection-first'),
    { downloadDirectory, virtualTime: 5000, phase: 'selection-save' });
  const firstSelectionDOM = firstCapture.dom;
  const resultMatch = firstSelectionDOM.match(/id="qualification-result"[^>]*data-selection-result="([^"]+)"[^>]*>([^<]*)/);
  check(resultMatch?.[1] === 'passed', 'Initial selection fixture failed');
  const firstSelection = JSON.parse(resultMatch[2]);
  check(firstSelection.phase === 'saved-selection' && firstSelection.downloadRequested === true &&
    firstSelection.energyEV === 9 && firstSelection.rawValue === 0.45 && firstSelection.sourcePosition.kIndex === 95,
    'Initial exact selection evidence');
  const savedPath = join(downloadDirectory, 'band-selection.json');
  await waitForFile(savedPath, downloadDirectory);
  const savedBytes = readFileSync(savedPath);
  check(savedBytes.length > 0 && savedBytes.length <= 65536, 'Saved selection size');
  const saved = JSON.parse(savedBytes.toString('utf8'));
  check(saved.selection.spin === 'down' && saved.selection.bandIndex === 1 && saved.selection.kIndex === 2 &&
    saved.selection.siteId === 'second' && saved.selection.orbital === 'px' &&
    /^[a-f0-9]{64}$/.test(saved.expected.inspectionSHA256), 'Downloaded selection identity');
  await stopVerifiedChromeRun(firstCapture.browserRun);
  selectionRoutes.set('/selection-qualification/saved-selection.json',
    { type: 'application/json', body: savedBytes });
  const reopenCapture = await chromeDOM(selectionURL + '?reopen=1', join(temp, 'chrome-selection-reopen'),
    { virtualTime: 5000, phase: 'selection-reopen' });
  const reopenDOM = reopenCapture.dom;
  const reopenMatch = reopenDOM.match(/id="qualification-result"[^>]*data-selection-result="([^"]+)"[^>]*>([^<]*)/);
  check(reopenMatch?.[1] === 'passed', 'Fresh selection reopen fixture failed');
  const reopened = JSON.parse(reopenMatch[2]);
  check(reopened.phase === 'fresh-inert-reopen' && reopened.savedSelectionMatches === true &&
    reopened.changedSelectionWithheld === true && reopened.rawValue === 0.45 && reopened.sourcePosition.kIndex === 95,
    'Fresh saved selection and stale withholding');
  const visibleSelection = result => result.controls?.spin === 'down' && result.controls?.band === '1' &&
    result.controls?.point === '2' && result.controls?.site === 'second' && result.controls?.orbital === 'px' &&
    result.visibleReadouts?.energyText.includes('9 eV relative to fixture-zero') &&
    result.visibleReadouts?.projectionText.includes('second · px · raw projection 0.45') &&
    result.visibleReadouts?.projectionText.includes('Projector definition unavailable.') &&
    result.visibleReadouts?.rightsText.includes('Source authenticity and reuse rights are unverified.');
  check(visibleSelection(firstSelection) && visibleSelection(reopened), 'User-visible selected value or limits');
  const energyOnlyPassed = result => result.energyOnlyReview?.arithmeticPassed === true &&
    result.energyOnlyReview?.panelOpened === true && result.energyOnlyReview?.hiddenAncestorWithheld === true &&
    result.energyOnlyReview?.visibleControlsPassed === true && result.energyOnlyReview?.bindingPassed === true &&
    result.energyOnlyReview?.signedComponentsPassed === true && result.energyOnlyReview?.energyZeroVisible === true &&
    result.energyOnlyReview?.uncertaintyAndScientificLimitsVisible === true &&
    result.energyOnlyReview?.staleRepeatedOccurrenceWithheld === true &&
    result.energyOnlyReview?.recordPayloadOmitted === true;
  check(energyOnlyPassed(firstSelection) && energyOnlyPassed(reopened), 'Energy-only velocity fixture summary');
  check(requests.every(item => item.status === 200 && item.method === 'GET') &&
    requests.every(item => selectionRoutes.has(item.url)), 'Selection server request escaped its fixed GET allowlist');
  await stopVerifiedChromeRun(reopenCapture.browserRun);
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256,
    buildManifestSHA256: built.manifestSHA256, variant, buildFiles: built.files, stockBoot,
    selectionPhase: { source: 'emitted band-slice component and SDK closure', requestsObserved: requests.length,
      allRequestsAllowedGET: requests.every(item => item.status === 200 && item.method === 'GET'),
      allRequestsMatchedFixedAllowlist: requests.every(item => selectionRoutes.has(item.url)),
      savedReceiptSHA256: hash(savedBytes), savedReceiptBytes: savedBytes.length,
      firstQualificationPassed: true, firstChromeStages: firstCapture.stages, firstChromeLifecycle: firstCapture.lifecycle,
      savedSelectionMatches: reopened.savedSelectionMatches, changedSelectionWithheld: reopened.changedSelectionWithheld,
      freshReopenPassed: true, reopenChromeStages: reopenCapture.stages, reopenChromeLifecycle: reopenCapture.lifecycle,
      visibleStateAndLimitChecksPassed: true,
      energyOnlyReviewPassed: true, energyOnlyPanelOpened: true, hiddenAncestorWithheld: true,
      visibleControlsPassed: true, exactSelectionBindingPassed: true, signedComponentsPassed: true,
      energyZeroVisible: true, uncertaintyAndScientificLimitsVisible: true,
      staleRepeatedOccurrenceWithheld: true, recordPayloadOmitted: true,
      structureAuthenticationWithheld: true,
      providerRequests: 0, solverRequests: 0, projectOperations: 0,
      scientificQualification: 'not-assessed' },
    scope: 'Unmodified documented stock workbench boot followed by a separately served fixed selection fixture using the emitted first-party band inspector. No provider access, solver execution, project operations, scientific qualification or external dispatch.' };
} finally {
  for (const browserRun of browserRuns) {
    const browser = browserRun.child;
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      try {
        process.kill(-browser.pid, 'SIGKILL');
        if (!browserRun.cleanupSignal) browserRun.cleanupSignal = browserRun.domValidated ?
          'SIGKILL-after-validated-dom' : 'SIGKILL-after-incomplete-run';
      } catch (error) {
        if (error.code !== 'ESRCH') browserRun.cleanupSignal = 'signal-error';
      }
    }
    const exit = await waitExit(browser);
    browserRun.finalExit = classifyOwnedProcessExit(exit,
      browserRun.domValidated && browserRun.cleanupSignal === 'SIGKILL-after-validated-dom' ? 'SIGKILL' : null);
    if (browserRun.cleanupSignal?.startsWith('SIGKILL-')) cleanup.chromeGroupSignals.push({ phase: browserRun.phase,
      signal: 'SIGKILL', reason: browserRun.domValidated ? 'validated-dom-cleanup' : 'incomplete-run-cleanup' });
    cleanup.chromeExitObserved = cleanup.chromeExitObserved && exit.observed;
    cleanup.chromeExitStatusValid = cleanup.chromeExitStatusValid && browserRun.finalExit.acceptable;
  }
  cleanup.chromeProcesses = browserRuns.map(({ phase, domValidated, cleanupSignal, lifecycle, finalExit }) => ({
    phase, domValidated, cleanupSignal,
    lifecycle: lifecycle && { closeObserved: lifecycle.closeObserved, closeCode: lifecycle.closeCode,
      closeSignal: lifecycle.closeSignal, graceExpired: lifecycle.graceExpired },
    finalExit
  }));
  if (selectionServer) {
    selectionServer.close();
    cleanup.selectionServerExitObserved = await new Promise(resolve => selectionServer.once('close', () => resolve(true)));
  }
  if (server) {
    let requestedSignal = null;
    if (server.exitCode === null && server.signalCode === null && server.kill('SIGTERM')) requestedSignal = 'SIGTERM';
    let serverExit = await waitExit(server);
    if (!serverExit.observed && server.exitCode === null && server.signalCode === null && server.kill('SIGKILL')) {
      requestedSignal = 'SIGKILL';
      serverExit = await waitExit(server);
    }
    const serverStatus = classifyOwnedProcessExit(serverExit, requestedSignal);
    cleanup.serverExitObserved = serverStatus.observed;
    cleanup.serverExitStatus = { ...serverStatus, requestedSignal };
    cleanup.serverExitStatusValid = serverStatus.acceptable;
  }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'owned-boot-')), 'Temporary containment');
  rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  console.log('OWNED_BOOT_CLEANUP=' + JSON.stringify(cleanup));
}
check(cleanup.chromeExitObserved && cleanup.chromeExitStatusValid && cleanup.serverExitObserved &&
  cleanup.serverExitStatusValid &&
  cleanup.selectionServerExitObserved && cleanup.tempRemoved, 'Cleanup unconfirmed');
const receipt = createOwnedWorkbenchRunReceipt({ sourceCommit: report.sourceCommit, expectedSHA: expected,
  profileSHA256: report.profileSHA256, expectedProfileSHA256, probe: report.probe, runId: report.runId,
  buildManifestSHA256: report.buildManifestSHA256, phaseScope: ['stock-boot', 'selection-save', 'selection-reopen'],
  resultStatus: 'passed' });
console.log('OWNED_BOOT_RESULT=' + JSON.stringify({ ...report, cleanup, receipt }));
