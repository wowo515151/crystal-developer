import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const SITE = path.resolve('dist/jsmol-trial');
const OUT = path.resolve('dataviewer-evidence');
const REPORT = path.join(OUT, 'jsmol-runtime-trial.json');
const IMAGE = path.join(OUT, 'jsmol-runtime-trial.png');
const EXPECTED_HASH = 'a561bda7751c82e1a4e1979e107bfa72ceb3fc744658cd729b270ba30c8be982';
const EXPECTED_ARCHIVE_BYTES = 82_995_324;
const MAX_JSON_BYTES = 48_000;
const MAX_PNG_BYTES = 8 * 1024 * 1024;
const MAX_TRIAL_WAIT_MS = 60_000;
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
let trialPhase = 'module-initialization';

function relativeErrorPath(error) {
  if (typeof error?.path !== 'string' || !error.path) return null;
  const resolved = path.resolve(error.path);
  const relative = path.relative(process.cwd(), resolved).replaceAll(path.sep, '/');
  if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) return null;
  return relative.slice(0, 260);
}

function failureCode(error) {
  if (typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.code)) return error.code;
  if (error?.name === 'TimeoutError') return 'TRIAL_TIMEOUT_60S';
  const name = error?.name;
  return ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'TimeoutError', 'AssertionError'].includes(name) ? name.toUpperCase() : 'TRIAL_CHECK_FAILED';
}

function failureMessage(code, evidence) {
  if (evidence.csp.violations.length) return 'The existing strict CSP blocked a JSmol script or required operation.';
  if (evidence.missingPath) return `A bounded phase failed at checkout-relative path ${evidence.missingPath} during ${evidence.failurePhase || 'trial setup'}.`;
  if (evidence.missingAssets.length) return `JSmol requested ${evidence.missingAssets.length} missing same-origin runtime asset path(s).`;
  const messages = {
    JSMOL_BOOTSTRAP_MISSING: 'The local JSmol bootstrap did not load.',
    REQUIRED_API_MISSING: 'The expected JSmol browser API was unavailable.',
    TYPED_NUMERIC_RESULT_MISSING: 'The engine did not return finite energy and all three water coordinates.',
    INITIAL_TYPED_COORDINATES_MISSING: 'The engine did not return the initial typed water coordinates.',
    ENERGY_VALUE_MISSING: 'The engine did not return finite initial and minimized MMFF94 energies.',
    ENERGY_UNITS_INVALID: 'The engine result did not report kcal/mol energy units.',
    ENERGY_INCREASED: 'The bounded minimization increased the MMFF94 energy.',
    WATER_REFERENCE_GEOMETRY_INVALID: 'The returned water geometry missed the bounded reference envelope.',
    EXTERNAL_REQUEST_BLOCKED: 'JSmol attempted a network request outside the local trial origin.',
    BROWSER_PAGE_ERROR: 'The browser reported an uncaught page error during the JSmol trial.',
    BROWSER_CONSOLE_ERROR: 'The browser reported a console error during the JSmol trial.',
    TRIAL_TIMEOUT_45S: 'JSmol did not finish initialization and minimization within 45 seconds.',
    STRICT_CSP_VIOLATION: 'The existing strict CSP blocked a JSmol script or required operation.',
    TRIAL_TIMEOUT_60S: 'The browser trial did not complete within 60 seconds.',
  };
  return messages[code] || 'The hosted JSmol compatibility trial failed a bounded check.';
}

function requireTrial(condition, code, message) {
  if (condition) return;
  const error = new Error(message);
  error.code = code;
  throw error;
}

function writeReport(report) {
  mkdirSync(OUT, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_JSON_BYTES, 'bounded JSmol trial JSON limit');
  writeFileSync(REPORT, bytes);
}

function fileResponse(relative) {
  assert.ok(relative && !relative.includes('\\') && !relative.split('/').some(part => !part || part === '.' || part === '..'));
  const file = path.resolve(SITE, ...relative.split('/'));
  assert.ok(file.startsWith(SITE + path.sep));
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 16 * 1024 * 1024);
  const mime = ({ '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream';
  return { bytes: readFileSync(file), mime };
}

function startServer() {
  assert.ok(lstatSync(SITE).isDirectory() && !lstatSync(SITE).isSymbolicLink());
  const server = createServer((request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method || '')) { response.writeHead(405).end(); return; }
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const prefix = '/crystal-developer/jsmol-trial/';
      if (!url.pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
      let relative = decodeURIComponent(url.pathname.slice(prefix.length));
      if (!relative || relative.endsWith('/')) relative += 'jsmol-trial.html';
      const { bytes, mime } = fileResponse(relative);
      response.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : bytes);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/crystal-developer/jsmol-trial/` })));
}

function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
function distance(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }
function initializationSummary(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const phases = ['pending', 'validate-bootstrap', 'set-document', 'create-applet', 'get-applet-html', 'inspect-markup', 'insert-markup', 'inserted'];
  const safeCodes = ['ERROR', 'TYPEERROR', 'RANGEERROR', 'SYNTAXERROR', 'TRIAL_ERROR', 'JSMOL_BOOTSTRAP_MISSING', 'REQUIRED_API_MISSING',
    'TYPED_NUMERIC_RESULT_MISSING', 'INITIAL_TYPED_COORDINATES_MISSING', 'ENERGY_VALUE_MISSING', 'ENERGY_UNITS_INVALID', 'ENERGY_INCREASED',
    'WATER_REFERENCE_GEOMETRY_INVALID', 'WATER_ATOM_COUNT_INVALID', 'WATER_ELEMENT_SET_INVALID', 'WATER_COORDINATE_INVALID', 'TRIAL_TIMEOUT_45S'];
  const safeType = type => ['object', 'function', 'undefined', 'string', 'number', 'boolean', 'symbol'].includes(type) ? type : null;
  const markup = value.markup && typeof value.markup === 'object' && !Array.isArray(value.markup) ? value.markup : null;
  const eventAttributeNames = Array.isArray(markup?.eventAttributeNames)
    ? markup.eventAttributeNames.slice(0, 16).flatMap(item => {
      if (!item || typeof item.name !== 'string' || !/^(?:on[a-z]{1,16}|other)$/u.test(item.name) || !Number.isSafeInteger(item.count)) return [];
      return [{ name: item.name, count: Math.max(0, Math.min(512, item.count)) }];
    }) : [];
  const numberOrNull = (number, max) => Number.isSafeInteger(number) ? Math.max(0, Math.min(max, number)) : null;
  return {
    mode: value.mode === 'deferred-create-then-insert' ? value.mode : 'unknown',
    initializationPhase: phases.includes(value.initializationPhase) ? value.initializationPhase : 'unknown',
    errorCode: safeCodes.includes(value.errorCode) ? value.errorCode : null,
    typeofApplet: safeType(value.typeofApplet),
    typeofMarkup: safeType(value.typeofMarkup),
    markupLength: numberOrNull(value.markupLength, 128_001),
    markup: markup ? {
      markupLength: numberOrNull(markup.markupLength, 128_000),
      elementsInspected: numberOrNull(markup.elementsInspected, 512),
      elementListTruncated: markup.elementListTruncated === true,
      eventAttributeCount: numberOrNull(markup.eventAttributeCount, 512),
      eventAttributeNames,
      scriptElementCount: numberOrNull(markup.scriptElementCount, 512),
      inlineScriptElementCount: numberOrNull(markup.inlineScriptElementCount, 512),
    } : null,
    readyFunctionCalls: numberOrNull(value.readyFunctionCalls, 8) ?? 0,
    readyFunctionElapsedMs: numberOrNull(value.readyFunctionElapsedMs, 60_000),
    fixedCaseStarted: value.fixedCaseStarted === true,
    fixedCaseElapsedMs: numberOrNull(value.fixedCaseElapsedMs, 60_000),
    fixedCaseScriptStarted: value.fixedCaseScriptStarted === true,
    fixedCaseScriptElapsedMs: numberOrNull(value.fixedCaseScriptElapsedMs, 60_000),
  };
}
function checkWater(atoms) {
  requireTrial(Array.isArray(atoms) && atoms.length === 3, 'WATER_ATOM_COUNT_INVALID', 'water atom count');
  requireTrial(JSON.stringify(atoms.map(atom => atom.element).sort()) === JSON.stringify(['H', 'H', 'O']), 'WATER_ELEMENT_SET_INVALID', 'water element set');
  requireTrial(atoms.every(atom => Array.isArray(atom.xyzAngstrom) && atom.xyzAngstrom.length === 3 && atom.xyzAngstrom.every(finite)), 'WATER_COORDINATE_INVALID', 'water coordinates');
  const oxygen = atoms.find(atom => atom.element === 'O').xyzAngstrom;
  const hydrogens = atoms.filter(atom => atom.element === 'H').map(atom => atom.xyzAngstrom);
  const lengths = hydrogens.map(atom => distance(oxygen, atom));
  const vectors = hydrogens.map(atom => atom.map((value, i) => value - oxygen[i]));
  const cosine = vectors[0].reduce((sum, value, i) => sum + value * vectors[1][i], 0) / (lengths[0] * lengths[1]);
  const angle = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
  return { bondLengthsAngstrom: lengths, angleDegrees: angle, validReferenceEnvelope: lengths.every(value => value >= 0.86 && value <= 1.06) && angle >= 94 && angle <= 114 };
}

async function main() {
  trialPhase = 'hosted-guards';
  mkdirSync(OUT, { recursive: true });
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.EXPECTED_SOURCE_COMMIT, process.env.GITHUB_SHA);
  assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  trialPhase = 'stage-manifest';
  const manifestPath = path.join(SITE, 'runtime-stage.json');
  assert.ok(existsSync(manifestPath) && lstatSync(manifestPath).isFile() && !lstatSync(manifestPath).isSymbolicLink());
  const manifestBytes = readFileSync(manifestPath);
  assert.ok(manifestBytes.length > 0 && manifestBytes.length <= 1_000_000);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.schema, 'crystaldeveloper.jsmol-runtime-stage.v1');
  assert.equal(manifest.sourceCommit, process.env.GITHUB_SHA);
  assert.equal(manifest.archiveSHA256, EXPECTED_HASH);
  assert.equal(manifest.archiveBytes, EXPECTED_ARCHIVE_BYTES);
  assert.equal(manifest.publishedChecksumValidated, false);
  assert.ok(manifest.runtimeFiles.length > 0 && manifest.runtimeFiles.length <= 3_000);
  assert.ok(manifest.runtimeBytes > 0 && manifest.runtimeBytes <= 100 * 1024 * 1024);
  trialPhase = 'copied-page-policy';
  const policy = readFileSync(path.join(SITE, 'jsmol-trial.html'), 'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/u)?.[1];
  assert.equal(policy, CSP);
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-eval'/u);
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/u);

  const evidence = {
    schema: 'crystaldeveloper.jsmol-runtime-trial-evidence.v1',
    status: 'running',
    sourceCommit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID,
    archive: { release: manifest.release, bytes: manifest.archiveBytes, sha256: manifest.archiveSHA256, publishedChecksumValidated: false },
    stagedRuntime: { fileCount: manifest.runtimeFileCount, bytes: manifest.runtimeBytes, selection: manifest.runtimeSelection,
      forceFieldResourceCount: manifest.forceFieldResourceCount, forceFieldResourcePaths: manifest.forceFieldResourcePaths,
      licenseFiles: manifest.licenseFiles.slice(0, 24), licenseFilesOmitted: manifest.licenseFilesOmitted },
    csp: { content: policy, sameAsExistingSolverPage: true, scriptUnsafeEval: false, scriptUnsafeInline: false, violations: [] },
    browser: null,
    network: { externalRequestCount: 0 },
    missingAssets: [],
    pageErrors: [],
    consoleErrorCount: 0,
    trialResult: null,
    initializationDiagnostics: null,
    assertions: {},
    failureCode: null,
    limitations: [
      'Private hosted runtime trial only; no runtime files are returned as artifacts.',
      'SourceForge archive SHA-256 is pinned from the first hosted inventory; no independent official ZIP checksum was validated.',
      'A passed fixed water case proves only this JSmol 16.5.7 path, not general MMFF94 method accuracy or universal CSP compatibility.',
    ],
  };
  let server, browser;
  try {
    trialPhase = 'server-setup';
    const hosted = await startServer(); server = hosted.server;
    trialPhase = 'playwright-load';
    const { chromium } = await import('playwright');
    const channel = process.env.BROWSER_CHANNEL;
    assert.equal(channel, 'chrome', 'the hosted trial must use the lock-provisioned Chrome channel');
    trialPhase = 'chrome-launch';
    browser = await chromium.launch({ headless: true, channel });
    evidence.browser = { name: 'Chrome', version: browser.version(), channel };
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('pageerror', error => {
      if (evidence.pageErrors.length < 12) evidence.pageErrors.push({ name: ['Error', 'TypeError', 'RangeError', 'SyntaxError'].includes(error.name) ? error.name : 'UnclassifiedError' });
    });
    page.on('console', message => { if (message.type() === 'error') evidence.consoleErrorCount++; });
    page.on('response', response => {
      if (response.status() < 400 || evidence.missingAssets.length >= 32) return;
      try {
        const url = new URL(response.url());
        const base = new URL(hosted.base);
        if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
        const relativePath = decodeURIComponent(url.pathname.slice(base.pathname.length)).slice(0, 260);
        evidence.missingAssets.push({ path: relativePath, status: response.status() });
      } catch { /* malformed response URLs are omitted */ }
    });
    await page.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(hosted.base)) await route.continue();
      else { evidence.network.externalRequestCount++; await route.abort('blockedbyclient'); }
    });
    trialPhase = 'browser-trial';
    await page.goto(hosted.base, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForFunction(() => Boolean(window.__jsmolTrialResult), null, { timeout: MAX_TRIAL_WAIT_MS });
    evidence.trialResult = await page.evaluate(() => window.__jsmolTrialResult);
    evidence.initializationDiagnostics = initializationSummary(evidence.trialResult?.initializationDiagnostics);
    evidence.csp.violations = evidence.trialResult?.cspViolations ?? evidence.csp.violations;
    requireTrial(evidence.trialResult?.schema === 'crystaldeveloper.jsmol-runtime-trial.v1', 'TRIAL_SCHEMA_INVALID', 'trial result schema');
    if (evidence.trialResult?.status !== 'passed') {
      evidence.failureCode = evidence.trialResult?.errorCode || 'JSMOL_TRIAL_FAILED';
      requireTrial(false, evidence.failureCode, 'JSmol fixed water calculation did not return typed output');
    }
    requireTrial(evidence.network.externalRequestCount === 0, 'EXTERNAL_REQUEST_BLOCKED', 'external network request');
    requireTrial(evidence.csp.violations.length === 0, 'STRICT_CSP_VIOLATION', 'strict CSP violation');
    requireTrial(evidence.pageErrors.length === 0, 'BROWSER_PAGE_ERROR', 'browser page error');
    requireTrial(evidence.consoleErrorCount === 0, 'BROWSER_CONSOLE_ERROR', 'browser console error');
    trialPhase = 'result-validation';
    const numeric = evidence.trialResult.numeric;
    requireTrial(finite(numeric.initialMMFF94Energy) && finite(numeric.minimizedMMFF94Energy), 'ENERGY_VALUE_MISSING', 'energy result');
    requireTrial(numeric.energyUnits === 'kcal/mol', 'ENERGY_UNITS_INVALID', 'energy units');
    requireTrial(numeric.minimizedMMFF94Energy <= numeric.initialMMFF94Energy + 1e-6, 'ENERGY_INCREASED', 'energy monotonicity');
    const geometry = checkWater(evidence.trialResult.geometry.minimizedCoordinates);
    requireTrial(geometry.validReferenceEnvelope, 'WATER_REFERENCE_GEOMETRY_INVALID', 'water reference geometry');
    evidence.assertions = { fixedWaterTypedEnergy: true, energyNonIncreasing: true, typedCoordinates: true, waterReferenceGeometry: geometry,
      strictCSPNoViolations: true, noExternalNetwork: true, pageErrors: 0 };
    evidence.status = 'passed';
    const canvas = page.locator('#viewer canvas').first();
    if (await canvas.count()) {
      trialPhase = 'screenshot-capture';
      const png = await canvas.screenshot({ type: 'png', timeout: 15_000 });
      assert.ok(png.length > 0 && png.length <= MAX_PNG_BYTES && png.toString('ascii', 1, 4) === 'PNG');
      writeFileSync(IMAGE, png);
      evidence.image = { name: path.basename(IMAGE), bytes: png.length, sha256: sha256(png) };
    }
    await context.close();
  } catch (error) {
    evidence.status = 'failed';
    evidence.failureCode ??= failureCode(error);
    evidence.failurePhase = trialPhase;
    evidence.missingPath = relativeErrorPath(error);
    const pages = browser?.contexts().flatMap(context => context.pages()) ?? [];
    const page = pages[0];
    if (page) {
      const result = await page.evaluate(() => window.__jsmolTrialResult ?? null).catch(() => null);
      evidence.trialResult = result;
      evidence.initializationDiagnostics = initializationSummary(result?.initializationDiagnostics);
      if (result?.cspViolations) evidence.csp.violations = result.cspViolations.slice(0, 24);
      if (!evidence.csp.violations.length) {
        const captured = await page.evaluate(() => window.__jsmolTrialCspViolations ?? []).catch(() => []);
        if (Array.isArray(captured)) evidence.csp.violations = captured.slice(0, 24);
      }
      if (!existsSync(IMAGE)) {
        const png = await page.screenshot({ type: 'png', timeout: 10_000 }).catch(() => null);
        if (png && png.length > 0 && png.length <= MAX_PNG_BYTES) {
          mkdirSync(OUT, { recursive: true });
          writeFileSync(IMAGE, png); evidence.image = { name: path.basename(IMAGE), bytes: png.length, sha256: sha256(png) };
        }
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) await new Promise(resolve => server.close(resolve));
  }
  evidence.csp.violations = evidence.csp.violations.slice(0, 24);
  if (evidence.pageErrors.length > 12) evidence.pageErrors.length = 12;
  if (evidence.status !== 'passed') evidence.failureMessage = failureMessage(evidence.failureCode, evidence);
  writeReport(evidence);
  console.log(JSON.stringify({ status: evidence.status, failureCode: evidence.failureCode, cspViolationCount: evidence.csp.violations.length,
    externalRequestCount: evidence.network.externalRequestCount, evidenceFile: 'jsmol-runtime-trial.json' }));
  return evidence.status;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { if (await main() !== 'passed') process.exitCode = 1; }
  catch (error) {
    const browserPhases = new Set(['browser-trial', 'result-validation', 'screenshot-capture']);
    const missingPath = relativeErrorPath(error);
    const report = { schema: 'crystaldeveloper.jsmol-runtime-trial-evidence.v1', status: browserPhases.has(trialPhase) ? 'failed' : 'failed-before-browser',
      failureCode: failureCode(error), failurePhase: trialPhase, ...(missingPath ? { missingPath } : {}),
      archive: { sha256: EXPECTED_HASH, publishedChecksumValidated: false }, csp: { scriptUnsafeEval: false, scriptUnsafeInline: false },
      failureMessage: missingPath ? `A bounded phase failed at checkout-relative path ${missingPath}.` : `A bounded phase failed during ${trialPhase}.`, missingAssets: [],
      note: 'No unbounded exception details or downloaded runtime bytes were retained.' };
    writeReport(report);
    console.log(JSON.stringify({ status: report.status, failureCode: report.failureCode }));
    process.exitCode = 1;
  }
}
