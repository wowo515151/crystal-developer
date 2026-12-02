import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata, browserLibraryHints, withHostedBrowser } from './hosted-browser.mjs';
import { fixtureContextOptions } from './hosted-tls.mjs';

const candidatePath = 'library-pipeline/model-library-candidates.json';
const reviewedLockPath = 'library-pipeline/reviewed-package-lock.json';
const evidenceDirectory = 'model-library-browser-evidence';
const evidencePath = path.join(evidenceDirectory, 'report.json');
const distPath = () => path.resolve(process.env.MODEL_LIBRARY_BROWSER_OUTPUT_DIRECTORY ?? path.join(process.env.RUNNER_TEMP ?? '', 'dist-model-library-browser'));
const port = 43271;
const packages = [
  ['ml-random-forest', '2.1.0'],
  ['ml-regression-multivariate-linear', '2.0.4']
];
const sourceFiles = [
  'scripts/check-model-library-browser.mjs',
  '.github/workflows/model-library-browser.yml',
  'library-pipeline/probe-model-libraries.mjs', candidatePath,
  'tests/library-models/probe.mjs', 'tests/library-models/freeze-inference.mjs',
  'tests/library-models/browser-three/index.html',
  'tests/library-models/browser-three/controller.mjs',
  'tests/library-models/browser-three/worker.mjs',
  'tests/library-models/browser-three/vite.config.mjs'
];
const dependencyFiles = [
  'package.json', 'package-lock.json', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs',
  'scripts/workflow-readiness.mjs', 'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs'
];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
let observedPrivateWorkspace = null;
const targets = Object.freeze({
  browsersRequired: ['chromium', 'firefox', 'webkit'],
  bundleRawBytesMax: 1_000_000,
  bundleGzipBytesMax: 300_000,
  coldWorkerReadyMsMax: 5_000,
  coldFirstResultMsMax: 10_000,
  warmPredictMsMax: 2_000,
  minimumUiHeartbeatTicks: 1,
  syntheticLinear: {
    trainingX: [0, 1, 2, 3], trainingY: [1, 3, 5, 7],
    probeX: [0.5, 1.5], expected: [2, 4], absoluteTolerance: 1e-12
  }
});

function identity() {
  return {
    sourceRepository: process.env.GITHUB_REPOSITORY ?? null,
    sourceCommit: process.env.GITHUB_SHA ?? null,
    sourceRef: process.env.GITHUB_REF ?? null,
    workflowRunId: process.env.GITHUB_RUN_ID ?? null,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null
  };
}
function fileHashes(files) {
  return Object.fromEntries(files.map(file => [file, sha256(readFileSync(file))]));
}
function save(report) {
  mkdirSync(evidenceDirectory, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8');
  assert.ok(bytes.length <= 512 * 1024, 'REPORT_LIMIT');
  writeFileSync(evidencePath, bytes);
}
function safeCode(error) {
  const codes = new Set(['EXECUTION_DISABLED_PENDING_REVIEW', 'REVIEWED_LOCK_REQUIRED', 'REVIEWED_LOCK_HASH_MISMATCH',
    'REVIEWED_CLOSURE_REQUIRED', 'INSTALL_HELPER_UNAVAILABLE', 'BROWSER_PROVISION_FAILED', 'BROWSER_CHECK_FAILED',
    'UNSAFE_DIST_PATH', 'DIST_MISSING', 'RUNNER_TEMP_REQUIRED', 'REPORT_LIMIT', 'MODE_INVALID', 'HOSTED_GUARD_FAILED',
    'NODE_VERSION_REQUIRED', 'BUILD_FAILED', 'BROWSER_LAUNCH_FAILED']);
  return codes.has(error?.message) ? error.message : 'BROWSER_CHECK_FAILED';
}
function setStage(report, stage) { report.progressStage = stage; save(report); }
function safeOwnedPath(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  if (!path.isAbsolute(value) && !value.includes('/') && !value.includes('\\')) return null;
  if (value.startsWith('/crystal-developer/')) {
    const normalized = path.posix.normalize(value);
    return normalized === value && !value.split('/').includes('..') ? normalized : null;
  }
  try {
    const resolved = path.resolve(process.cwd(), value);
    const relative = path.relative(process.cwd(), resolved);
    return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
      ? relative.split(path.sep).join('/') : null;
  } catch { return null; }
}
function safeBuildMetadata(error) {
  const allowedCodes = new Set(['UNRESOLVED_IMPORT', 'PLUGIN_ERROR', 'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ENOENT', 'EINVAL']);
  const result = { code: allowedCodes.has(error?.code) ? error.code : 'BUILD_FAILED' };
  for (const key of ['id', 'importer']) {
    const value = safeOwnedPath(error?.[key]);
    if (value) result[key] = value;
  }
  if (Number.isInteger(error?.loc?.line) && error.loc.line > 0) result.line = error.loc.line;
  if (Number.isInteger(error?.loc?.column) && error.loc.column >= 0) result.column = error.loc.column;
  return result;
}

function validateAdoptedGate() {
  const bytes = readFileSync(candidatePath);
  assert.ok(bytes.length <= 32 * 1024, 'REVIEWED_LOCK_REQUIRED');
  const candidates = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(candidates.packages?.map(item => [item.name, item.version]), packages, 'REVIEWED_LOCK_REQUIRED');
  const execution = candidates.execution;
  assert.equal(execution?.enabled, true, 'EXECUTION_DISABLED_PENDING_REVIEW');
  assert.equal(execution.reviewedLockFile, reviewedLockPath, 'REVIEWED_LOCK_REQUIRED');
  assert.ok(typeof execution.reviewedBy === 'string' && execution.reviewedBy.length > 0, 'REVIEWED_LOCK_REQUIRED');
  assert.ok(typeof execution.reviewedAt === 'string' && execution.reviewedAt.length > 0, 'REVIEWED_LOCK_REQUIRED');
  assert.ok(Array.isArray(execution.reviewedClosurePins) && execution.reviewedClosurePins.length > 0, 'REVIEWED_CLOSURE_REQUIRED');
  const lockStat = lstatSync(reviewedLockPath);
  assert.ok(lockStat.isFile() && !lockStat.isSymbolicLink() && lockStat.nlink === 1, 'REVIEWED_LOCK_REQUIRED');
  const lockBytes = readFileSync(reviewedLockPath);
  assert.ok(typeof execution.reviewedLockSHA256 === 'string' && /^[a-f0-9]{64}$/.test(execution.reviewedLockSHA256), 'REVIEWED_LOCK_REQUIRED');
  assert.equal(sha256(lockBytes), execution.reviewedLockSHA256, 'REVIEWED_LOCK_HASH_MISMATCH');
  return { candidates, lockSHA256: execution.reviewedLockSHA256, lockBytes: lockBytes.length };
}

function checkDist() {
  const root = path.resolve(process.env.RUNNER_TEMP ?? '');
  const target = path.resolve(distPath());
  assert.ok(process.env.RUNNER_TEMP && target.startsWith(root + path.sep), 'UNSAFE_DIST_PATH');
  if (!existsSync(target)) return;
  const stat = lstatSync(target);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'UNSAFE_DIST_PATH');
}

function safeFitResult(value) {
  if (!value || typeof value !== 'object') return { state: 'failed', code: 'OFFLINE_FIT_FAILED' };
  if (value.state === 'fitted') return {
    state: 'fitted', jsonBytes: Number.isInteger(value.jsonBytes) ? value.jsonBytes : null,
    jsonSHA256: /^[a-f0-9]{64}$/.test(value.jsonSHA256 ?? '') ? value.jsonSHA256 : null,
    gzipBytes: Number.isInteger(value.gzipBytes) ? value.gzipBytes : null,
    predictionCount: Number.isInteger(value.predictionCount) ? value.predictionCount : null,
    predictionsSHA256: /^[a-f0-9]{64}$/.test(value.predictionsSHA256 ?? '') ? value.predictionsSHA256 : null,
    finitePredictions: value.finitePredictions === true,
    roundTripEqual: value.roundTripEqual === true, seededRepeatEqual: value.seededRepeatEqual === true,
    expectedOutputsMatch: value.expectedOutputsMatch === true
  };
  const errorName = ['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError'].includes(value.errorName) ? value.errorName : null;
  return { state: 'failed', code: 'FIT_FAILED', ...(errorName ? { errorName } : {}) };
}
function safeFreezeSummary(value) {
  if (!value || value.schema !== 1 || value.kind !== 'synthetic-offline-model-freeze') return null;
  const transfer = value.transfer;
  if (!transfer || !Number.isInteger(transfer.bytes) || !Number.isInteger(transfer.gzipBytes) || !/^[a-f0-9]{64}$/.test(transfer.sha256 ?? '')) return null;
  return { state: ['both-models-frozen', 'partial-model-freeze'].includes(value.state) ? value.state : 'failed',
    randomForest: safeFitResult(value.randomForest?.result), linear: safeFitResult(value.linear?.result),
    transfer: { bytes: transfer.bytes, gzipBytes: transfer.gzipBytes, sha256: transfer.sha256, maximumBytes: transfer.maximumBytes } };
}

function fitOfflineModels(tempRoot, report) {
  const requestedOutput = path.join(tempRoot, 'inference-fixtures.json');
  const fitScript = path.join(tempRoot, 'freeze-inference.mjs');
  copyFileSync(path.resolve('tests/library-models/freeze-inference.mjs'), fitScript, 1);
  const child = spawnSync(process.execPath, [fitScript], {
    cwd: tempRoot,
    env: { ...process.env, MODEL_LIBRARY_FREEZE_OUTPUT: requestedOutput, NPM_CONFIG_IGNORE_SCRIPTS: 'true' },
    encoding: 'buffer', timeout: 60_000, maxBuffer: 64 * 1024, windowsHide: true
  });
  let summary = null;
  if (!child.error && child.status === 0) {
    try { summary = safeFreezeSummary(JSON.parse(Buffer.from(child.stdout ?? []).toString('utf8'))); } catch { summary = null; }
  }
  let stat, bytes, outputFile = requestedOutput;
  try {
    stat = lstatSync(requestedOutput);
    if (stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 2 * 1024 * 1024) bytes = readFileSync(requestedOutput);
  } catch { /* A fixed empty transfer will preserve separate browser failure observations. */ }
  if (!summary || !bytes || bytes.length !== summary.transfer.bytes || sha256(bytes) !== summary.transfer.sha256 || bytes.length > 2 * 1024 * 1024) {
    summary = { state: 'failed', randomForest: { state: 'failed', code: 'OFFLINE_FIT_FAILED' },
      linear: { state: 'failed', code: 'OFFLINE_FIT_FAILED' }, transfer: null };
    outputFile = path.join(tempRoot, 'inference-fixtures-fallback.json');
    writeFileSync(outputFile, JSON.stringify({ schema: 1, models: {
      randomForest: { state: 'failed' }, linear: { state: 'failed' }
    } }), { flag: 'wx' });
    bytes = readFileSync(outputFile);
  }
  report.offlineFit = { state: summary.state, randomForest: summary.randomForest, linear: summary.linear };
  report.modelTransfer = { bytes: bytes.length, sha256: sha256(bytes), gzipBytes: gzipSync(bytes, { level: 9 }).length,
    includedInBundleBudgets: true, bodyRetainedUnderRunnerTemp: true };
  return outputFile;
}

function browserTargetsMet(browser) {
  return Number.isFinite(browser.coldWorkerReadyMs) && browser.coldWorkerReadyMs <= targets.coldWorkerReadyMsMax &&
    Number.isFinite(browser.coldFirstResultMs) &&
    browser.coldFirstResultMs <= targets.coldFirstResultMsMax &&
    Number.isFinite(browser.warmPredictMs) &&
    browser.warmPredictMs <= targets.warmPredictMsMax &&
    browser.uiHeartbeatTicks >= targets.minimumUiHeartbeatTicks &&
    browser.randomForest?.state === 'passed' && browser.randomForest?.offlineParity === true &&
    browser.randomForest?.jsonRoundTripEqual === true && browser.linear?.state === 'passed' &&
    browser.linear?.directLoadReturned === true && browser.linear?.directPredictionReturned === true && browser.linear?.valid === true &&
    browser.linear?.expectedProbeOutputsMatch === true && browser.linear?.offlineParity === true &&
    browser.linear?.secondaryToJSONReturned === true && browser.linear?.secondaryStringifyReturned === true &&
    browser.linear?.secondaryParseReturned === true && browser.linear?.secondaryLoadReturned === true &&
    browser.linear?.secondaryPredictionReturned === true && browser.linear?.persistenceObserved === true &&
    browser.linear?.jsonRoundTripPredictionsEqual === true &&
    browser.randomForestWarm === true && browser.linearWarm === true &&
    browser.worker.state === 'passed';
}

function safeModelOutcome(value, model) {
  const states = new Set(['passed', 'failed', 'offline-fit-failed']);
  const phases = new Set(['offline-fit', 'module-load', 'fixture-fetch', 'random-forest-load', 'random-forest-predict',
    'random-forest-json-roundtrip', 'linear-load', 'linear-predict', 'linear-direct-shape-check', 'linear-direct-expected-comparison',
    'linear-direct-offline-parity', 'linear-loaded-to-json', 'linear-json-stringify', 'linear-json-parse', 'linear-reload-load',
    'linear-reload-predict', 'linear-reload-parity']);
  const names = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'OtherError']);
  if (!value || typeof value !== 'object' || !states.has(value.state)) return { state: 'failed', projectionValid: false };
  const keys = model === 'randomForest' ? ['valid', 'inTrainingRange', 'nonconstant', 'jsonRoundTripEqual', 'offlineParity']
    : ['valid', 'directLoadReturned', 'directPredictionReturned', 'expectedProbeOutputsMatch', 'offlineParity',
      'secondaryToJSONReturned', 'secondaryStringifyReturned', 'secondaryParseReturned', 'secondaryLoadReturned',
      'secondaryPredictionReturned', 'jsonRoundTripPredictionsEqual', 'persistenceObserved'];
  if (!keys.every(key => typeof value[key] === 'boolean')) return { state: value.state, projectionValid: false,
    failureStage: phases.has(value.failureStage) ? value.failureStage : null,
    errorName: names.has(value.errorName) ? value.errorName : null };
  const safePhase = phase => phases.has(phase) ? phase : null;
  const safeName = name => names.has(name) ? name : null;
  return { state: value.state, projectionValid: true,
    ...Object.fromEntries(keys.map(key => [key, value[key]])),
    predictionCount: Number.isInteger(value.predictionCount) && value.predictionCount >= 0 && value.predictionCount <= 8 ? value.predictionCount : null,
    failureStage: safePhase(value.failureStage), errorName: safeName(value.errorName),
    ...(model === 'linear' ? {
      directFailureStage: safePhase(value.directFailureStage), directErrorName: safeName(value.directErrorName),
      secondaryFailureStage: safePhase(value.secondaryFailureStage), secondaryErrorName: safeName(value.secondaryErrorName)
    } : {}) };
}
function safeApiTypes(value) {
  const keys = ['randomForestConstructor', 'randomForestStaticLoad', 'randomForestTrain', 'randomForestPredict', 'randomForestToJSON',
    'linearConstructor', 'linearStaticLoad', 'linearPredict', 'linearToJSON', 'restoredForestPredict', 'restoredLinearPredict'];
  const choices = new Set(['function', 'undefined', 'object', 'string', 'number', 'boolean', 'unavailable']);
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length
    && keys.every(key => choices.has(value[key])) ? Object.fromEntries(keys.map(key => [key, value[key]])) : null;
}
function safeObservations(value) {
  const keys = ['randomForestModelLoaded', 'randomForestPredicted', 'randomForestJSONReloaded', 'randomForestReloadPredicted',
    'linearModelLoaded', 'linearPredicted', 'linearJSONReloaded', 'linearReloadPredicted'];
  return value && typeof value === 'object' && !Array.isArray(value) && keys.every(key => typeof value[key] === 'boolean')
    ? Object.fromEntries(keys.map(key => [key, value[key]])) : null;
}

async function executeBrowserChecks({ dependencyDirectory, lockSHA256, inventory }, report) {
  assert.ok(path.isAbsolute(dependencyDirectory), 'INSTALL_HELPER_UNAVAILABLE');
  const runnerTemp = path.resolve(process.env.RUNNER_TEMP ?? '');
  const dependencyRoot = path.resolve(dependencyDirectory);
  assert.ok(process.env.RUNNER_TEMP && dependencyRoot.startsWith(runnerTemp + path.sep), 'RUNNER_TEMP_REQUIRED');
  const privateWorkspace = path.dirname(dependencyRoot);
  assert.ok(path.basename(privateWorkspace).startsWith('model-library-probe-'), 'RUNNER_TEMP_REQUIRED');
  observedPrivateWorkspace = privateWorkspace;
  process.env.MODEL_LIBRARY_DEPENDENCY_DIRECTORY = dependencyRoot;
  process.env.MODEL_LIBRARY_BROWSER_OUTPUT_DIRECTORY = path.join(privateWorkspace, 'dist-model-library-browser');
  checkDist();
  const frozenModelFile = fitOfflineModels(privateWorkspace, report);

  setStage(report, 'fixture-build');
  try {
    const { build } = await import('vite');
    await build({ configFile: path.resolve('tests/library-models/browser-three/vite.config.mjs') });
  } catch (error) {
    report.failureStage = 'fixture-build';
    report.failure = safeBuildMetadata(error);
    report.progressStage = 'failed';
    save(report);
    const safeError = new Error('BUILD_FAILED');
    safeError.code = 'BUILD_FAILED';
    throw safeError;
  }
  checkDist();
  copyFileSync(frozenModelFile, path.join(distPath(), 'models.json'), 1);
  const stagedStat = lstatSync(path.join(distPath(), 'models.json'));
  assert.ok(stagedStat.isFile() && !stagedStat.isSymbolicLink() && stagedStat.nlink === 1, 'DIST_MISSING');

  setStage(report, 'three-browser-provision-and-fixture-bootstrap');
  await withHostedBrowser({
    dist: distPath(), port, report, save: () => save(report), existingArtifact: true, secureFixture: true, metadataOnlyErrors: true,
    browserEngines: [...targets.browsersRequired], browserProvisionTimeoutMs: 900_000,
    installOSDependencies: true, browserLaunchFailureHints: true
  }, async ({ browser: chromiumBrowser, context: chromiumContext, url }) => {
    let playwright;
    try { playwright = await import('@playwright/test'); }
    catch (error) {
      const names = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError']);
      const errorName = names.has(error?.name) ? error.name : 'OtherError';
      report.browsers = targets.browsersRequired.map(name => ({ name, version: null, state: 'failed', targetsMet: false,
        failureStage: 'browser-library-load', errorName, worker: { state: 'failed', imported: false },
        randomForest: { state: 'failed', failureStage: 'browser-library-load' },
        linear: { state: 'failed', failureStage: 'browser-library-load' }, randomForestWarm: false, linearWarm: false }));
      report.browserResultsComplete = true; report.allEngineModelOutcomesPresent = true; report.allBrowserTargetsMet = false;
      save(report);
      const safeError = new Error('BROWSER_CHECK_FAILED'); safeError.code = 'BROWSER_CHECK_FAILED'; throw safeError;
    }
    const { chromium, firefox, webkit } = playwright;
    const engines = [
      { name: 'chromium', type: chromium, browser: chromiumBrowser, context: chromiumContext, owned: false },
      { name: 'firefox', type: firefox, owned: true },
      { name: 'webkit', type: webkit, owned: true }
    ];
    report.candidateLockSHA256 = lockSHA256;
    report.reviewedClosurePackageCount = Array.isArray(inventory?.packages) ? inventory.packages.length : null;
    report.candidates = packages.map(([name, version]) => ({ name, version }));
    report.bundle = {
      assets: report.assets,
      rawBytes: report.assets.reduce((sum, item) => sum + item.bytes, 0),
      gzipBytes: report.assets.reduce((sum, item) => sum + item.gzipBytes, 0),
      modelTransfer: report.modelTransfer
    };
    report.bundle.targetsMet = report.bundle.rawBytes <= targets.bundleRawBytesMax && report.bundle.gzipBytes <= targets.bundleGzipBytesMax;
    report.browsers = [];
    save(report);

    for (const engine of engines) {
      setStage(report, `${engine.name}-compatibility-check`);
      let browser, browserContext, engineStage = 'browser-launch';
      let externalRequests = 0, failedRequests = 0, pageErrors = 0, consoleErrors = 0, responseErrors = 0;
      const browserResult = { name: engine.name, version: null, state: 'failed', targetsMet: false,
        worker: { state: 'failed', imported: false }, randomForest: { state: 'failed', failureStage: 'browser-launch' },
        linear: { state: 'failed', failureStage: 'browser-launch' }, randomForestWarm: false, linearWarm: false };
      try {
        browser = engine.browser ?? await engine.type.launch({ headless: true });
        browserResult.version = /^[0-9A-Za-z.+_-]{1,48}$/.test(browser.version()) ? browser.version() : null;
        engineStage = 'browser-context';
        browserContext = engine.context ?? await browser.newContext({ viewport: { width: 1280, height: 900 }, ...fixtureContextOptions(true) });
        if (engine.owned) {
          await browserContext.route('**/*', route => {
            const requestUrl = route.request().url();
            if (!requestUrl.startsWith(url)) { externalRequests++; return route.abort('blockedbyclient'); }
            return route.continue();
          });
          browserContext.on('page', page => {
            page.on('pageerror', () => { pageErrors++; });
            page.on('console', message => { if (message.type() === 'error') consoleErrors++; });
            page.on('requestfailed', () => { failedRequests++; });
            page.on('response', response => { if (response.status() >= 400) responseErrors++; });
          });
        }
        engineStage = 'page-navigation';
        const page = await browserContext.newPage();
        const response = await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
        assert.ok(response && response.status() < 400, 'BROWSER_CHECK_FAILED');
        engineStage = 'model-inference';
        await page.waitForFunction(() => ['passed', 'failed'].includes(window.__modelLibraryBrowserResult?.state), null, { timeout: 30_000 });
        const measured = await page.evaluate(async () => {
          const value = window.__modelLibraryBrowserResult;
          let postWorkerPageMemoryBytes = null;
          if (typeof performance.measureUserAgentSpecificMemory === 'function') {
            let memoryTimeout;
            try {
              const measurement = await Promise.race([
                performance.measureUserAgentSpecificMemory(),
                new Promise(resolve => { memoryTimeout = setTimeout(() => resolve(null), 2_000); })
              ]);
              if (Number.isFinite(measurement?.bytes) && measurement.bytes >= 0) postWorkerPageMemoryBytes = measurement.bytes;
            } catch { /* memory measurement is optional and browser-dependent */ }
            finally { if (memoryTimeout !== undefined) clearTimeout(memoryTimeout); }
          }
          return { ...value, postWorkerPageMemoryBytes };
        });
        const randomForest = safeModelOutcome(measured.randomForest, 'randomForest');
        const linear = safeModelOutcome(measured.linear, 'linear');
        const finiteMs = value => Number.isFinite(value) && value >= 0 && value <= 60_000 ? value : null;
        const chromiumCounts = engine.name === 'chromium';
        Object.assign(browserResult, {
          state: measured.state === 'passed' && randomForest?.state === 'passed' && linear?.state === 'passed' ? 'passed' : 'failed',
          worker: { state: measured.worker?.state === 'passed' ? 'passed' : 'failed', imported: measured.worker?.imported === true },
          coldWorkerReadyMs: finiteMs(measured.coldWorkerReadyMs), coldFirstResultMs: finiteMs(measured.coldFirstResultMs),
          coldWorkMs: finiteMs(measured.coldWorkMs), warmPredictMs: finiteMs(measured.warmPredictMs),
          uiHeartbeatTicks: Number.isInteger(measured.uiHeartbeatTicks) && measured.uiHeartbeatTicks >= 0 && measured.uiHeartbeatTicks <= 100000 ? measured.uiHeartbeatTicks : 0,
          failureStage: typeof measured.failureStage === 'string' && /^[a-z-]{1,48}$/.test(measured.failureStage) ? measured.failureStage : null,
          apiTypes: safeApiTypes(measured.apiTypes), partialObservations: safeObservations(measured.partialObservations),
          randomForest, linear, randomForestWarm: measured.randomForestWarm === true, linearWarm: measured.linearWarm === true,
          warmPredictionsEqual: measured.warmPredictionsEqual === true,
          postWorkerPageMemoryBytes: Number.isFinite(measured.postWorkerPageMemoryBytes) && measured.postWorkerPageMemoryBytes >= 0 ? measured.postWorkerPageMemoryBytes : null,
          memoryObservation: Number.isFinite(measured.postWorkerPageMemoryBytes) ? 'after-worker-termination-page-only' : 'unavailable',
          externalRequests: chromiumCounts ? report.externalRequests.length : externalRequests,
          failedRequests: chromiumCounts ? report.requestFailures.length : failedRequests,
          pageErrors: chromiumCounts ? report.pageErrors.length : pageErrors,
          consoleErrors: chromiumCounts ? report.consoleErrors.length : consoleErrors,
          responseErrors: chromiumCounts ? report.responses.filter(item => item.status >= 400).length : responseErrors
        });
        browserResult.targetsMet = browserTargetsMet(browserResult) && browserResult.externalRequests === 0 && browserResult.failedRequests === 0 &&
          browserResult.pageErrors === 0 && browserResult.consoleErrors === 0 && browserResult.responseErrors === 0;
      } catch (error) {
        const allowed = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TimeoutError']);
        browserResult.failureStage = engineStage;
        browserResult.errorName = allowed.has(error?.name) ? error.name : 'OtherError';
        browserResult.externalRequests = externalRequests; browserResult.failedRequests = failedRequests;
        browserResult.pageErrors = pageErrors; browserResult.consoleErrors = consoleErrors; browserResult.responseErrors = responseErrors;
        browserResult.randomForest = { state: 'failed', failureStage: engineStage };
        browserResult.linear = { state: 'failed', failureStage: engineStage };
      } finally {
        if (engine.owned) { try { await browserContext?.close(); } catch { browserResult.cleanupFailed = true; }
          try { await browser?.close(); } catch { browserResult.cleanupFailed = true; } }
      }
      report.browsers.push(browserResult);
      save(report);
    }
    report.browserResultsComplete = report.browsers.length === targets.browsersRequired.length;
    report.allEngineModelOutcomesPresent = report.browserResultsComplete && report.browsers.every(item => item.randomForest && item.linear);
    report.allBrowserTargetsMet = report.browserResultsComplete && report.browsers.every(item => item.targetsMet === true && item.cleanupFailed !== true) && report.bundle.targetsMet;
    save(report);
    assert.ok(report.allEngineModelOutcomesPresent && report.allBrowserTargetsMet, 'BROWSER_CHECK_FAILED');
  });
}

async function main(mode) {
  const report = {
    schema: 1, kind: 'synthetic-model-library-three-browser-compatibility', state: 'running',
    ...identity(), targets, progressStage: 'hosted-bootstrap-guards', sourceHashes: {}, dependencyHashes: {}, policy: {
      mode, packageAcquisition: 'only the adopted exact lock through withReviewedModelLibraries',
      candidateExecutionRequiresAdoption: true, lifecycleScripts: 'disabled', browserTransport: 'HTTPS loopback TLS fixture',
      syntheticTraining: 'hosted Node fixture fit and serialization only',
      browserInference: 'frozen model JSON load, predict and JSON round-trip only; no browser training',
      scope: 'synthetic software compatibility and measured bundle/resource evidence only'
    },
    sourceHashes: fileHashes(sourceFiles), dependencyHashes: fileHashes(dependencyFiles), limitations: [
      'Synthetic API and browser compatibility only; no real model, scientific accuracy, physical applicability, R2, or public activation claim.',
    'The earlier browser RF training RangeError remains preserved history; this gate does not infer its cause or replace that record.',
    'Existing native Solar/model behavior and failed scientific campaigns are unaffected.',
      'Package APIs are invoked only through host-owned fixed callbacks; no expression evaluation is used.'
    ]
  };
  try {
    assertHostedEnvironment();
    assertNoRootExtensions(process.cwd());
    assert.equal(process.version, 'v24.22.3', 'NODE_VERSION_REQUIRED');
    assert.ok(process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP), 'RUNNER_TEMP_REQUIRED');
    report.sourceHashes = fileHashes(sourceFiles);
    report.dependencyHashes = fileHashes(dependencyFiles);
    setStage(report, 'candidate-review-gate');
    const gate = validateAdoptedGate();
    report.adoption = { state: 'reviewed-lock-present', lockSHA256: gate.lockSHA256, lockBytes: gate.lockBytes };
    if (mode === 'preflight') { report.state = 'ready-pending-hosted-tool-install'; save(report); return; }
    assert.equal(mode, 'run', 'MODE_INVALID');
    setStage(report, 'candidate-resolution-install');
    const helper = await import('../library-pipeline/probe-model-libraries.mjs');
    assert.equal(typeof helper.withReviewedModelLibraries, 'function', 'INSTALL_HELPER_UNAVAILABLE');
    report.state = 'running-browser-checks'; save(report);
    await helper.withReviewedModelLibraries(async context => {
      setStage(report, 'candidate-install-complete');
      await executeBrowserChecks(context, report);
    });
    report.state = 'succeeded-software-compatibility-only';
    setStage(report, 'complete');
  } catch (error) {
    report.state = 'blocked-or-failed';
    report.failureStage ??= report.progressStage;
    report.progressStage = 'failed';
    report.failure ??= { ...browserErrorMetadata(error), code: safeCode(error) };
    process.exitCode = 1;
  }
  try {
    if (!observedPrivateWorkspace) report.privateWorkspaceCleanup = { state: 'not-observed' };
    else {
      try {
        lstatSync(observedPrivateWorkspace);
        report.privateWorkspaceCleanup = { state: 'workspace-remains', removed: false };
        report.allBrowserTargetsMet = false; report.state = 'blocked-or-failed';
        report.failure ??= { code: 'PRIVATE_WORKSPACE_REMAINS' }; process.exitCode = 1;
      } catch (error) {
        if (error?.code === 'ENOENT') report.privateWorkspaceCleanup = { state: 'removed-confirmed', removed: true };
        else {
          report.privateWorkspaceCleanup = { state: 'removal-unverified', removed: false };
          report.allBrowserTargetsMet = false; report.state = 'blocked-or-failed';
          report.failure ??= { code: 'PRIVATE_WORKSPACE_CLEANUP_UNVERIFIED' }; process.exitCode = 1;
        }
      }
    }
  } finally { save(report); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(() => { process.exitCode = 1; });
}
