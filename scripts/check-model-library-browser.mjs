import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const distPath = 'dist-model-library-browser';
const port = 43271;
const packages = [
  ['ml-random-forest', '2.1.0'],
  ['ml-regression-multivariate-linear', '2.0.4']
];
const sourceFiles = [
  'scripts/check-model-library-browser.mjs',
  '.github/workflows/model-library-browser.yml',
  'library-pipeline/probe-model-libraries.mjs', candidatePath,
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
  const root = path.resolve(process.cwd());
  const target = path.resolve(distPath);
  assert.ok(target.startsWith(root + path.sep), 'UNSAFE_DIST_PATH');
  if (!existsSync(target)) return;
  const stat = lstatSync(target);
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'UNSAFE_DIST_PATH');
}

function browserTargetsMet(browser) {
  return Number.isFinite(browser.coldWorkerReadyMs) && browser.coldWorkerReadyMs <= targets.coldWorkerReadyMsMax &&
    Number.isFinite(browser.coldFirstResultMs) &&
    browser.coldFirstResultMs <= targets.coldFirstResultMsMax &&
    Number.isFinite(browser.warmPredictMs) &&
    browser.warmPredictMs <= targets.warmPredictMsMax &&
    browser.uiHeartbeatTicks >= targets.minimumUiHeartbeatTicks &&
    browser.linear?.persistenceObserved === true && browser.linear?.jsonRoundTripPredictionsEqual === true &&
    browser.worker.state === 'passed';
}

async function executeBrowserChecks({ dependencyDirectory, lockSHA256, inventory }, report) {
  assert.ok(path.isAbsolute(dependencyDirectory), 'INSTALL_HELPER_UNAVAILABLE');
  const runnerTemp = path.resolve(process.env.RUNNER_TEMP ?? '');
  const dependencyRoot = path.resolve(dependencyDirectory);
  assert.ok(process.env.RUNNER_TEMP && dependencyRoot.startsWith(runnerTemp + path.sep), 'RUNNER_TEMP_REQUIRED');
  process.env.MODEL_LIBRARY_DEPENDENCY_DIRECTORY = dependencyRoot;
  checkDist();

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

  setStage(report, 'three-browser-provision-and-fixture-bootstrap');
  await withHostedBrowser({
    dist: distPath, port, report, save: () => save(report), existingArtifact: true, secureFixture: true, metadataOnlyErrors: true,
    browserEngines: [...targets.browsersRequired], browserProvisionTimeoutMs: 900_000,
    installOSDependencies: false, browserLaunchFailureHints: true
  }, async ({ browser: chromiumBrowser, context: chromiumContext, url }) => {
    const { chromium, firefox, webkit } = await import('@playwright/test');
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
      gzipBytes: report.assets.reduce((sum, item) => sum + item.gzipBytes, 0)
    };
    report.bundle.targetsMet = report.bundle.rawBytes <= targets.bundleRawBytesMax && report.bundle.gzipBytes <= targets.bundleGzipBytesMax;
    report.browsers = [];
    save(report);
    assert.equal(report.bundle.targetsMet, true, 'BROWSER_CHECK_FAILED');

    for (const engine of engines) {
      setStage(report, `${engine.name}-compatibility-check`);
      let browser;
      try { browser = engine.browser ?? await engine.type.launch({ headless: true }); }
      catch (error) {
        report.browserLaunchFailure = { browser: engine.name, code: 'BROWSER_LAUNCH_FAILED', libraryHints: browserLibraryHints(error) };
        save(report);
        const safeError = new Error('BROWSER_LAUNCH_FAILED'); safeError.code = 'BROWSER_LAUNCH_FAILED'; throw safeError;
      }
      const context = engine.context ?? await browser.newContext({ viewport: { width: 1280, height: 900 }, ...fixtureContextOptions(true) });
      let externalRequests = 0, failedRequests = 0, pageErrors = 0, consoleErrors = 0, responseErrors = 0;
      if (engine.owned) {
        await context.route('**/*', route => {
          const requestUrl = route.request().url();
          if (!requestUrl.startsWith(url)) { externalRequests++; return route.abort('blockedbyclient'); }
          return route.continue();
        });
        context.on('page', page => {
          page.on('pageerror', () => { pageErrors++; });
          page.on('console', message => { if (message.type() === 'error') consoleErrors++; });
          page.on('requestfailed', () => { failedRequests++; });
          page.on('response', response => { if (response.status() >= 400) responseErrors++; });
        });
      }
      try {
        const page = await context.newPage();
        const response = await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
        assert.ok(response && response.status() < 400, 'BROWSER_CHECK_FAILED');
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
        const browserResult = {
          name: engine.name,
          version: browser.version(),
          state: measured.state,
          worker: measured.worker,
          coldWorkerReadyMs: measured.coldWorkerReadyMs,
          coldFirstResultMs: measured.coldFirstResultMs,
          coldWorkMs: measured.coldWorkMs,
          warmPredictMs: measured.warmPredictMs,
          uiHeartbeatTicks: measured.uiHeartbeatTicks,
          failureStage: measured.failureStage ?? null,
          workerDiagnostic: measured.workerDiagnostic ?? null,
          apiTypes: measured.apiTypes ?? null,
          partialObservations: measured.partialObservations ?? null,
          postWorkerPageMemoryBytes: measured.postWorkerPageMemoryBytes ?? null,
          memoryObservation: measured.postWorkerPageMemoryBytes === null ? 'unavailable' : 'after-worker-termination-page-only',
          randomForest: measured.randomForest,
          linear: measured.linear,
          externalRequests, failedRequests, pageErrors, consoleErrors, responseErrors
        };
        browserResult.targetsMet = browserTargetsMet(browserResult) && externalRequests === 0 && failedRequests === 0 &&
          pageErrors === 0 && consoleErrors === 0 && responseErrors === 0;
        report.browsers.push(browserResult);
        save(report);
        assert.equal(browserResult.state, 'passed', 'BROWSER_CHECK_FAILED');
        assert.equal(browserResult.targetsMet, true, 'BROWSER_CHECK_FAILED');
      } finally {
        if (engine.owned) { await context.close(); await browser.close(); }
      }
    }
    assert.equal(report.browsers.length, 3, 'BROWSER_CHECK_FAILED');
  });
}

async function main(mode) {
  const report = {
    schema: 1, kind: 'synthetic-model-library-three-browser-compatibility', state: 'running',
    ...identity(), targets, progressStage: 'hosted-bootstrap-guards', sourceHashes: {}, dependencyHashes: {}, policy: {
      mode, packageAcquisition: 'only the adopted exact lock through withReviewedModelLibraries',
      candidateExecutionRequiresAdoption: true, lifecycleScripts: 'disabled', browserTransport: 'HTTPS loopback TLS fixture',
      scope: 'synthetic software compatibility and measured bundle/resource evidence only'
    },
    sourceHashes: fileHashes(sourceFiles), dependencyHashes: fileHashes(dependencyFiles), limitations: [
      'Synthetic API and browser compatibility only; no real model, scientific accuracy, physical applicability, R2, or public activation claim.',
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
  save(report);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(() => { process.exitCode = 1; });
}
