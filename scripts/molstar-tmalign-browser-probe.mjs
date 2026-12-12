import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { lstatSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAGE = path.join(ROOT, '.runtime', 'molstar-tmalign-probe');
const REPORT_PATH = path.join(STAGE, 'report.json');
const FIXTURE_PATH = path.join(ROOT, 'tests', 'fixtures', 'molstar-tmalign-runtime-fixtures.json');
const PINS_PATH = path.join(ROOT, 'scripts', 'molstar-tmalign-module-pins.json');
const LOCK_PATH = path.join(ROOT, 'package-lock.json');
const EXPECTED_FIXTURE_BYTES = 24056;
const EXPECTED_FIXTURE_SHA256 = '0a80e86647c2cfe927d7904713d9cd769e9f3bebde3f1cba20b3b46e801da9bf';
const EXPECTED_PINS_BYTES = 3221;
const EXPECTED_PINS_SHA256 = 'a4cd52737e923a5ab7a8a50cb05ed7432b1fd284ce4ab1d73955e9240aadba08';
const EXPECTED_LOCK_BYTES = 65322;
const EXPECTED_LOCK_SHA256 = 'ed9d520ec934ea12bd618313ef6609f727e1e19aeed5ff0ea9620109851af121';
const EXPECTED_INSPECTOR_SHA256 = '7e3c4dda972ebc425c5e7443b31a1e088e5ea391e515a151ba5c7d3d7ea77c3b';
const PLAYWRIGHT_VERSION = '1.65.1';
const EXPECTED_PLAYWRIGHT_SRI = 'sha512-vJ1FuoOrNwOKHUIVEvSt3jT1L+wjjDpwhwIstKtfvTh8XIG4FG4bIFuvNdMxi81LGfAhUgUZleVFaOLY4RIUUw==';
const EXPECTED_PLAYWRIGHT_CORE_SRI = 'sha512-hqPpz7blSMPxWVdoeE1yiBSzXsKiVOd2k+kjCvmUywD2GPO2Dd9HfcWnq9NN0GHbNZDFgZ9JfBFr+X5/BLo0qw==';
const PACKAGE_URL = 'https://registry.npmjs.org/molstar/-/molstar-5.13.0.tgz';
const PACKAGE_SRI = 'sha512-pMXXhPGkbjYeZwPbHSTvQmUJ+wXpLVphDF0n90piy1OtYrUCCr6Z3MFqWjV6Kjcd44hU0U2myQMnPulb4MC1FQ==';
const WORKFLOW_PATH = '.github/workflows/molstar-tmalign-runtime-probe.yml';
const CSP = "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_REPORT_BYTES = 256 * 1024;
const PAGE_TIMEOUT_MS = 75_000;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'crystaldeveloper.molstar-tmalign-browser-probe.v1', state: 'starting', sourceCommit: null,
  package: { name: 'molstar', version: '5.13.0', tarballURL: PACKAGE_URL, expectedSRI: PACKAGE_SRI },
  stagedModules: [], license: null, fixture: null, browser: null,
  csp: { policy: CSP, scriptUnsafeEval: false, scriptUnsafeInline: false, violationCount: 0, violations: [] },
  route: { externalRequestCount: 0, rejectedLocalRequestCount: 0, localRequestCount: 0, extensionlessModuleResolutions: [] },
  cases: [], lowLevelReturnSchemaDocumented: false, runtimeObserved: false, solverQualified: false, routeAdmitted: false,
  failureCode: null, rawSourceIncluded: false, rawArchiveIncluded: false };
let server;
let browser;
let page;
let authorized = false;
const serverStats = { rejected: 0, requests: 0, extensionless: [] };

function gate() {
  const env = process.env;
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.RUNNER_OS, 'Linux');
  assert.equal(env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(env.CONFIRM_RUNTIME_PROBE, 'true');
  assert.equal(env.BROWSER_CHANNEL, 'chrome');
  assert.equal(env.EXPECTED_SOURCE_COMMIT, env.GITHUB_SHA);
  assert.match(env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  assert.equal(env.GITHUB_WORKFLOW_REF, `wowo515151/crystal-developer/${WORKFLOW_PATH}@refs/heads/main`);
  const lockBytes = readFixed(LOCK_PATH, 8 * 1024 * 1024);
  assert.equal(lockBytes.length, EXPECTED_LOCK_BYTES);
  assert.equal(sha256(lockBytes), EXPECTED_LOCK_SHA256);
  const lock = JSON.parse(lockBytes.toString('utf8'));
  assert.equal(lock.packages?.['node_modules/molstar'], undefined);
  assert.equal(lock.packages?.['node_modules/playwright']?.version, PLAYWRIGHT_VERSION);
  assert.equal(lock.packages?.['node_modules/playwright']?.integrity, EXPECTED_PLAYWRIGHT_SRI);
  assert.equal(lock.packages?.['node_modules/playwright-core']?.version, PLAYWRIGHT_VERSION);
  assert.equal(lock.packages?.['node_modules/playwright-core']?.integrity, EXPECTED_PLAYWRIGHT_CORE_SRI);
  assert.equal(process.versions.node, '24.22.3');
  report.sourceCommit = env.GITHUB_SHA;
  authorized = true;
}

function readFixed(file, cap) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size > 0 && stat.size <= cap);
  const bytes = readFileSync(file);
  assert.equal(bytes.length, stat.size);
  return bytes;
}

function validateStage() {
  const pinsBytes = readFixed(PINS_PATH, 64 * 1024);
  assert.equal(pinsBytes.length, EXPECTED_PINS_BYTES);
  assert.equal(sha256(pinsBytes), EXPECTED_PINS_SHA256);
  const pins = JSON.parse(pinsBytes.toString('utf8'));
  assert.equal(pins.schema, 'molstar-tmalign-hosted-probe-pins/v1');
  assert.equal(pins.package.name, 'molstar');
  assert.equal(pins.package.version, '5.13.0');
  assert.equal(pins.package.tarballURL, PACKAGE_URL);
  assert.equal(pins.package.expectedSRI, PACKAGE_SRI);
  assert.equal(pins.modules.length, 12);
  assert.equal(pins.requiredModuleCount, 12);
  assert.equal(pins.license.path, 'LICENSE');
  assert.equal(pins.license.sha256, 'aa42900c6ea7bfcf22d25a4c369025e01a526c66501fd9193f9a8aecee7a0753');
  const fixtureBytes = readFixed(FIXTURE_PATH, MAX_FILE_BYTES);
  assert.equal(fixtureBytes.length, EXPECTED_FIXTURE_BYTES);
  assert.equal(sha256(fixtureBytes), EXPECTED_FIXTURE_SHA256);
  const fixture = JSON.parse(fixtureBytes.toString('utf8'));
  assert.equal(fixture.schema, 'molstar-tmalign-runtime-probe-fixtures/v1');
  assert.equal(fixture.cases.length, 2);
  const stageReport = JSON.parse(readFixed(REPORT_PATH, MAX_REPORT_BYTES).toString('utf8'));
  assert.equal(stageReport.state, 'exact-modules-staged-browser-probe-pending');
  assert.equal(stageReport.sourceCommit, process.env.GITHUB_SHA);
  assert.equal(stageReport.package.name, 'molstar');
  assert.equal(stageReport.package.version, '5.13.0');
  assert.equal(stageReport.package.sriVerifiedBeforeDecompression, true);
  assert.equal(stageReport.package.rawArchivePersisted, false);
  assert.equal(stageReport.package.packageInstalled, false);
  assert.equal(stageReport.stagedModuleCount, 12);
  assert.equal(stageReport.stagedModules.length, 12);
  assert.equal(stageReport.fixture.sha256, EXPECTED_FIXTURE_SHA256);
  assert.equal(stageReport.license.applicability, 'unresolved');
  const expectedPaths = new Set(pins.modules.map(row => `vendor/molstar/${row.path}`));
  expectedPaths.add('vendor/molstar/LICENSE');
  const actualPaths = [];
  const walk = relative => {
    for (const name of readdirSync(path.join(STAGE, relative), { withFileTypes: true })) {
      const child = path.posix.join(relative, name.name);
      const full = path.join(STAGE, ...child.split('/'));
      const info = lstatSync(full);
      assert.ok(!info.isSymbolicLink());
      if (info.isDirectory()) walk(child);
      else {
        assert.ok(info.isFile() && info.nlink === 1 && info.size <= MAX_FILE_BYTES);
        actualPaths.push(child);
      }
    }
  };
  walk('vendor');
  assert.equal(actualPaths.length, 13);
  assert.deepEqual(new Set(actualPaths), expectedPaths);
  for (const row of pins.modules) {
    const file = path.join(STAGE, 'vendor', 'molstar', ...row.path.split('/'));
    const bytes = readFixed(file, MAX_FILE_BYTES);
    assert.equal(bytes.length, row.bytes);
    assert.equal(sha256(bytes), row.sha256);
    report.stagedModules.push({ path: row.path, bytes: bytes.length, sha256: row.sha256 });
  }
  const licenseBytes = readFixed(path.join(STAGE, 'vendor', 'molstar', 'LICENSE'), 1024 * 1024);
  assert.equal(licenseBytes.length, pins.license.bytes);
  assert.equal(sha256(licenseBytes), pins.license.sha256);
  const inspectorBytes = readFixed(path.join(ROOT, 'scripts', 'molstar-static-inspection.py'), 2 * 1024 * 1024);
  assert.equal(sha256(inspectorBytes), EXPECTED_INSPECTOR_SHA256);
  report.package.archiveSRIWasVerifiedBeforeExpansion = stageReport.package.sriVerifiedBeforeDecompression;
  report.package.archiveSha256 = stageReport.package.archiveSha256;
  report.package.archiveBytes = stageReport.package.archiveBytes;
  report.license = { path: 'LICENSE', bytes: licenseBytes.length, sha256: sha256(licenseBytes), applicability: 'unresolved' };
  report.fixture = { caseIds: fixture.cases.map(item => item.id), pointsPerSide: 46,
    fileBytes: fixtureBytes.length, fileSha256: sha256(fixtureBytes), inputCoordinatesIncludedInReport: false,
    oracleStatus: 'analytical-only-not-runtime-observed', inputUnitAssumption: 'coordinatesAngstrom field; low-level API unit contract remains unverified' };
  return pins;
}

function safeStaticFile(file, type, cap = MAX_FILE_BYTES) {
  const bytes = readFixed(file, cap);
  return { bytes, type };
}

function createAllowlist(pins) {
  const web = path.join(ROOT, 'web', 'molstar-tmalign');
  const routes = new Map([
    ['/index.html', safeStaticFile(path.join(web, 'index.html'), 'text/html; charset=utf-8')],
    ['/probe.css', safeStaticFile(path.join(web, 'probe.css'), 'text/css; charset=utf-8')],
    ['/probe-driver.mjs', safeStaticFile(path.join(web, 'probe-driver.mjs'), 'text/javascript; charset=utf-8')],
    ['/tmalign-worker.mjs', safeStaticFile(path.join(web, 'tmalign-worker.mjs'), 'text/javascript; charset=utf-8')],
    ['/fixture.json', safeStaticFile(FIXTURE_PATH, 'application/json; charset=utf-8', MAX_FILE_BYTES)],
  ]);
  for (const row of pins.modules) {
    const route = `/vendor/molstar/${row.path}`;
    routes.set(route, safeStaticFile(path.join(STAGE, 'vendor', 'molstar', ...row.path.split('/')), 'text/javascript; charset=utf-8', MAX_FILE_BYTES));
  }
  return routes;
}

function startLoopbackServer(routes) {
  server = createServer((request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method || '') || !request.url || request.url.includes('?') || request.url.includes('#') || request.url.includes('%')) {
        serverStats.rejected += 1;
        response.writeHead(404).end();
        return;
      }
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.origin !== 'http://127.0.0.1' || url.pathname.includes('\\') || url.pathname.split('/').some(part => part === '.' || part === '..')) {
        serverStats.rejected += 1;
        response.writeHead(404).end();
        return;
      }
      let relative = url.pathname === '/' ? '/index.html' : url.pathname;
      if (relative === '/favicon.ico') {
        serverStats.requests += 1;
        response.writeHead(204, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP }).end();
        return;
      }
      let file = routes.get(relative);
      if (!file && relative.startsWith('/vendor/molstar/') && !relative.endsWith('.js')) {
        const candidate = `${relative}.js`;
        file = routes.get(candidate);
        if (file && serverStats.extensionless.length < 64) serverStats.extensionless.push({ requestPath: relative, stagedPath: candidate.slice('/vendor/molstar/'.length) });
      }
      if (!file) {
        serverStats.rejected += 1;
        response.writeHead(404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end();
        return;
      }
      serverStats.requests += 1;
      response.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': CSP });
      response.end(request.method === 'HEAD' ? undefined : file.bytes);
    } catch {
      serverStats.rejected += 1;
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', () => reject(new Error('loopback-server-error')));
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/`));
  });
}

async function main() {
  gate();
  const pins = validateStage();
  const origin = await startLoopbackServer(createAllowlist(pins));
  const baseOrigin = new URL(origin).origin;
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', async route => {
    try {
      if (new URL(route.request().url()).origin === baseOrigin) await route.continue();
      else {
        report.route.externalRequestCount += 1;
        await route.abort('blockedbyclient');
      }
    } catch {
      report.route.externalRequestCount += 1;
      await route.abort('blockedbyclient');
    }
  });
  page = await context.newPage();
  const errorNames = [];
  page.on('pageerror', error => {
    report.pageErrorCount = (report.pageErrorCount || 0) + 1;
    if (errorNames.length < 8) errorNames.push(['Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(error.name) ? error.name : 'UnclassifiedError');
  });
  page.on('console', message => { if (message.type() === 'error') report.consoleErrorCount = (report.consoleErrorCount || 0) + 1; });
  await page.goto(origin, { waitUntil: 'load', timeout: 30000 });
  await page.waitForSelector('#status[data-done="true"]', { timeout: PAGE_TIMEOUT_MS });
  const raw = await page.locator('#report').textContent();
  assert.ok(typeof raw === 'string' && Buffer.byteLength(raw, 'utf8') <= MAX_REPORT_BYTES);
  const browserReport = JSON.parse(raw);
  assert.equal(browserReport.schema, 'crystaldeveloper.molstar-tmalign-browser-probe.v1');
  report.browser = { name: 'Chrome', channel: 'chrome', version: /^[0-9.]{1,32}$/.test(browser.version()) ? browser.version() : 'unclassified' };
  report.cases = browserReport.cases;
  report.state = browserReport.state;
  report.failureCode = browserReport.failureCode;
  report.csp.violationCount = browserReport.csp.violationCount;
  report.csp.violations = browserReport.csp.violations;
  report.route.externalRequestCount += browserReport.route.externalRequestCount;
  report.route.rejectedLocalRequestCount = serverStats.rejected;
  report.route.localRequestCount = serverStats.requests;
  report.route.extensionlessModuleResolutions = serverStats.extensionless;
  report.pageErrorNames = errorNames;
  report.runtimeObserved = report.cases.length === 2 && report.cases.every(item => item.state !== 'probe-case-failed');
  report.package.packageInstalled = false;
  report.package.codeExecutedInWorker = report.runtimeObserved;
  report.package.executionScope = "isolated-hosted-browser-worker";
  report.solverQualified = false;
  report.routeAdmitted = false;
  if (report.csp.violationCount || report.route.externalRequestCount || serverStats.rejected || (report.consoleErrorCount || 0) || (report.pageErrorCount || 0)) {
    report.state = 'probe-failed-security-or-page-boundary';
    report.failureCode = 'csp_network_or_page_error_observed';
  }
}

function saveReport() {
  if (!authorized) return;
  report.solverQualified = false;
  report.routeAdmitted = false;
  report.rawSourceIncluded = false;
  report.rawArchiveIncluded = false;
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_REPORT_BYTES);
  const temp = `${REPORT_PATH}.tmp`;
  writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
  renameSync(temp, REPORT_PATH);
}

try {
  await main();
} catch {
  if (authorized) {
    report.state = 'probe-failed';
    report.failureCode = 'owned_browser_driver_boundary_error';
  }
} finally {
  report.route.rejectedLocalRequestCount = serverStats.rejected;
  report.route.localRequestCount = serverStats.requests;
  report.route.extensionlessModuleResolutions = serverStats.extensionless;
  try { await page?.close(); } catch {}
  try { await browser?.close(); } catch {}
  try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
  try { saveReport(); } catch {}
}
if (!authorized || report.state !== 'controls-passed-but-unqualified') process.exitCode = 1;
console.log(JSON.stringify({ state: report.state, failureCode: report.failureCode, caseCount: report.cases.length,
  externalRequestCount: report.route.externalRequestCount, solverQualified: false, routeAdmitted: false }));
