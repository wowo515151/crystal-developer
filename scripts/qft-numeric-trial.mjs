import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const ROOT = path.resolve('.');
const STAGE = path.join(ROOT, '.runtime', 'qft-numeric-trial');
const EVIDENCE = path.join(STAGE, 'evidence');
const REPORT = path.join(EVIDENCE, 'qft-numeric-trial.json');
const IMAGE = path.join(EVIDENCE, 'qft-h2-sto3g.png');
const MAX_JSON = 48 * 1024;
const MAX_PNG = 8 * 1024 * 1024;
const MAX_WAIT_MS = 60_000;
const EXPECTED_LICENSE_SHA256 = '7b6d7d5ceee7d437dbbeb7fe78954f7c693b985f4ca6c176ef8eddc24cf31750';
const EXPECTED_COMMIT = 'c82e243ed7324d488d46ab55031cff3575680d55';
const EXPECTED_TREE = '6e673ed4b3204d12731e4eccae024f35da58df7a';
const EXPECTED_VIEWER_INTEGRITY = 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==';
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const report = { schema: 'crystaldeveloper.qft-browser-numeric-trial.v1', status: 'running', sourceCommit: null,
  upstream: { repository: 'W1neSkin/quantum-field-molecules', commit: EXPECTED_COMMIT, tree: EXPECTED_TREE },
  browser: null, stagedCoreFiles: [], license: null, csp: { exactExistingSolverPagePolicy: true, scriptUnsafeEval: false, scriptUnsafeInline: false, violations: [] },
  externalRequestCount: 0, pageErrorCount: 0, pageErrorNames: [], consoleErrorCount: 0, consoleErrors: [], cases: [], image: null, failureCode: null,
  oracle: { method: 'RHF/STO-3G H2 single point, r=0.735 angstrom', totalEnergyHartree: -1.116998996754004, toleranceHartree: 2e-5,
    source: 'Qiskit Nature electronic-structure tutorial, PySCF RHF/STO-3G reference; used only to identify a matching field and check this fixed case',
    url: 'https://qiskit-community.github.io/qiskit-nature/tutorials/01_electronic_structure.html' },
  limitations: ['Private, fixed H2 trial only; this is not a production solver page or broad method validation.',
    'Only the pinned core scripts selected from the upstream worker import order are staged; the original UI, i18n, language, finder and unrelated worker paths are not staged.',
    'The display shows supplied coordinates for a single-point computation, not optimized geometry.'] };
let browser, server, trialPage;
let phase = 'hosted-guards';
let authorized = false;

function writeReport() {
  mkdirSync(EVIDENCE, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_JSON, 'QFT result report exceeds the 48 KB limit');
  writeFileSync(REPORT, bytes);
}
function safeFile(relative) {
  assert.ok(relative && !relative.includes('\\') && !relative.split('/').some(part => !part || part === '.' || part === '..'));
  const file = path.resolve(STAGE, ...relative.split('/'));
  assert.ok(file.startsWith(STAGE + path.sep));
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 16 * 1024 * 1024);
  const bytes = readFileSync(file);
  const type = ({ '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain' })[path.extname(file)] || 'application/octet-stream';
  return { bytes, type };
}
function stageRenderer() {
  phase = 'renderer-package-lock';
  const lockPath = path.join(ROOT, 'package-lock.json');
  const lockStat = lstatSync(lockPath);
  assert.ok(lockStat.isFile() && !lockStat.isSymbolicLink() && lockStat.size <= 4 * 1024 * 1024);
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const locked = lock.packages?.['node_modules/3dmol'];
  assert.equal(locked?.version, '3.0.0');
  assert.equal(locked?.integrity, EXPECTED_VIEWER_INTEGRITY);
  assert.equal(locked?.license, 'BSD-3-Clause');
  const packageRoot = path.join(ROOT, 'node_modules', '3dmol');
  const manifestPath = path.join(packageRoot, 'package.json');
  const manifestStat = lstatSync(manifestPath);
  assert.ok(manifestStat.isFile() && !manifestStat.isSymbolicLink() && manifestStat.size <= 1024 * 1024);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.name, '3dmol'); assert.equal(manifest.version, '3.0.0'); assert.equal(manifest.license, 'BSD-3-Clause');
  const viewerPath = path.join(packageRoot, 'build', '3Dmol-min.js');
  const viewerStat = lstatSync(viewerPath);
  assert.ok(viewerStat.isFile() && !viewerStat.isSymbolicLink() && viewerStat.nlink === 1 && viewerStat.size > 0 && viewerStat.size <= 8 * 1024 * 1024);
  const viewerBytes = readFileSync(viewerPath);
  const licensePath = path.join(packageRoot, 'LICENSE');
  const licenseStat = lstatSync(licensePath);
  assert.ok(licenseStat.isFile() && !licenseStat.isSymbolicLink() && licenseStat.nlink === 1 && licenseStat.size > 0 && licenseStat.size <= 1024 * 1024);
  const licenseBytes = readFileSync(licensePath);
  const assets = path.join(STAGE, 'assets');
  mkdirSync(assets, { recursive: false });
  writeFileSync(path.join(assets, 'dataviewer-3dmol.js'), viewerBytes, { flag: 'wx', mode: 0o600 });
  writeFileSync(path.join(assets, '3dmol-LICENSE.txt'), licenseBytes, { flag: 'wx', mode: 0o600 });
  report.renderer = { name: '3dmol', version: manifest.version, license: manifest.license, lockedIntegrity: locked.integrity,
    bundle: { path: 'assets/dataviewer-3dmol.js', bytes: viewerBytes.length, sha256: sha256(viewerBytes) },
    originalLicense: { path: 'assets/3dmol-LICENSE.txt', bytes: licenseBytes.length, sha256: sha256(licenseBytes) } };
}
function serverFile(relative) {
  if (relative === 'assets/dataviewer-3dmol.js') return safeFile(relative);
  if (relative.startsWith('qft/')) return safeFile(relative);
  if (['index.html', 'trial.mjs', 'qft-worker.js', 'csp-observer.js'].includes(relative)) return safeFile(relative);
  throw new Error('route-not-allowlisted');
}
async function startServer() {
  const root = lstatSync(STAGE);
  assert.ok(root.isDirectory() && !root.isSymbolicLink());
  server = createServer((request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method || '')) { response.writeHead(405).end(); return; }
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const prefix = '/qft-trial/';
      if (!url.pathname.startsWith(prefix)) { response.writeHead(404).end(); return; }
      let relative = decodeURIComponent(url.pathname.slice(prefix.length));
      if (!relative || relative.endsWith('/')) relative += 'index.html';
      const file = serverFile(relative);
      response.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP });
      response.end(request.method === 'HEAD' ? undefined : file.bytes);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/qft-trial/`)));
}
function finiteScalars(result) {
  assert.ok(Array.isArray(result?.scfScalars) && result.scfScalars.length > 0, 'engine returned no typed SCF scalar fields');
  for (const item of result.scfScalars) {
    assert.match(item.path, /^scf\.[A-Za-z_$][\w$.-]{0,63}$/u);
    assert.ok(['number', 'boolean', 'string'].includes(item.valueType));
    if (item.valueType === 'number') assert.ok(Number.isFinite(item.value));
  }
  return result.scfScalars.filter(item => item.valueType === 'number');
}
function classifyReferenceEnergy(result) {
  const reference = report.oracle;
  if (!result.referenceCase?.applicable) return { identified: null, matches: [] };
  const matches = finiteScalars(result).filter(item => Math.abs(item.value - reference.totalEnergyHartree) <= reference.toleranceHartree);
  assert.equal(result.referenceCase.matchedFieldCount, matches.length, 'worker and harness reference field counts must agree');
  if (matches.length !== 1) return { identified: null, matches };
  return { identified: { path: matches[0].path, value: matches[0].value, units: 'Eh', quantity: 'RHF total energy including nuclear repulsion; distinct from an FCI energy', method: 'unique match to the independent RHF/STO-3G total-energy reference', absDeltaHartree: Math.abs(matches[0].value - reference.totalEnergyHartree) }, matches };
}
function makeRequest(distance) {
  return { xyzText: `2\nH2 at ${distance.toFixed(3)} angstrom\nH 0.000000 0.000000 0.000000\nH 0.000000 0.000000 ${distance.toFixed(6)}`,
    charge: 0, multiplicity: 1, basis: 'STO-3G' };
}
function caseRecord(input, result, identifiedTotalEnergy) {
  return { input: { charge: 0, multiplicity: 1, basis: 'STO-3G', distanceAngstrom: result.inputDistanceAngstrom },
    method: result.method, model: result.model, resultKeys: result.resultKeys, scfKeys: result.scfKeys, scfScalars: result.scfScalars,
    resultScalars: result.resultScalars, atomData: result.atomData, propsKeys: result.propsKeys,
    progressCallbacks: result.progressCallbacks, identifiedTotalEnergy: identifiedTotalEnergy ?? null,
    energyInterpretation: result.energyInterpretation, inputXYZColumnsRetained: String(input.xyzText).split(/\r?\n/u).slice(2) };
}

async function main() {
  phase = 'hosted-guards';
  assertHostedEnvironment();
  assertNoRootExtensions(ROOT);
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.EXPECTED_SOURCE_COMMIT, process.env.GITHUB_SHA);
  assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  authorized = true;
  mkdirSync(EVIDENCE, { recursive: true });
  report.sourceCommit = process.env.GITHUB_SHA;
  phase = 'stage-manifest';
  const manifestPath = path.join(STAGE, 'stage-manifest.json');
  const manifestStat = lstatSync(manifestPath);
  assert.ok(manifestStat.isFile() && !manifestStat.isSymbolicLink() && manifestStat.size <= MAX_JSON);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.upstream.commit, EXPECTED_COMMIT);
  assert.equal(manifest.upstream.tree, EXPECTED_TREE);
  assert.equal(manifest.license.sha256, EXPECTED_LICENSE_SHA256);
  assert.equal(sha256(readFileSync(path.join(STAGE, 'LICENSE'))), EXPECTED_LICENSE_SHA256);
  assert.ok(manifest.stagedCoreFiles.length > 0 && manifest.stagedCoreFiles.length <= 15);
  const names = new Set(manifest.stagedCoreFiles.map(item => item.path));
  assert.ok(names.has('js/engine.js') && names.has('js/scf.js') && names.has('js/basis.js'));
  assert.ok(manifest.stagedCoreFiles.every(item => /^js\/[A-Za-z0-9_.-]+\.js$/u.test(item.path)));
  report.stagedCoreFiles = manifest.stagedCoreFiles;
  report.license = { sha256: manifest.license.sha256, path: manifest.license.path, bytes: manifest.license.bytes };
  stageRenderer();
  const html = readFileSync(path.join(STAGE, 'index.html'), 'utf8');
  assert.equal(html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/u)?.[1], CSP);
  assert.doesNotMatch(CSP, /script-src[^;]*'unsafe-eval'/u);
  assert.doesNotMatch(CSP, /script-src[^;]*'unsafe-inline'/u);

  phase = 'playwright-load';
  const { chromium } = await import('playwright');
  assert.equal(process.env.BROWSER_CHANNEL, 'chrome');
  phase = 'server-setup';
  const base = await startServer();
  phase = 'chrome-launch';
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  report.browser = { name: 'Chrome', version: browser.version(), channel: 'chrome' };
  const page = trialPage = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => { report.pageErrorCount++; if (!report.pageErrorNames) report.pageErrorNames = []; if (report.pageErrorNames.length < 8) report.pageErrorNames.push(['Error','TypeError','RangeError','SyntaxError'].includes(error.name) ? error.name : 'UnclassifiedError'); });
  page.on('console', message => {
    if (message.type() === 'error') {
      report.consoleErrorCount++;
      if (report.consoleErrors.length < 8) report.consoleErrors.push(message.text().replace(/\s+/gu, ' ').slice(0, 240));
    }
  });
  await page.context().route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith(base) || url.startsWith('data:') || url.startsWith('blob:')) await route.continue();
    else { report.externalRequestCount++; await route.abort('blockedbyclient'); }
  });
  phase = 'browser-load';
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#status')?.textContent.includes('Ready.'), null, { timeout: 15000 });
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  assert.equal(policy, CSP);

  phase = 'human-reference-run';
  const firstInput = makeRequest(0.735);
  await page.locator('#input').fill(JSON.stringify(firstInput, null, 2));
  await page.locator('#run').click();
  await page.waitForFunction(() => document.querySelector('#status')?.dataset.kind === 'success', null, { timeout: MAX_WAIT_MS });
  const first = JSON.parse(await page.locator('#output').textContent());
  const firstNumbers = finiteScalars(first);
  const energy = classifyReferenceEnergy(first);
  report.cases.push(caseRecord(firstInput, first, energy.identified));

  phase = 'script-changed-distance-run';
  const secondInput = makeRequest(0.8);
  const second = await page.evaluate(async request => await window.QFTTrial.run(request), secondInput);
  const secondNumbers = finiteScalars(second);
  const commonChanges = firstNumbers.flatMap(left => {
    const right = secondNumbers.find(item => item.path === left.path && item.valueType === 'number');
    return right && Math.abs(left.value - right.value) > 1e-10 ? [{ path: left.path, first: left.value, second: right.value, units: 'unclassified' }] : [];
  });
  report.cases.push(caseRecord(secondInput, second, null));
  assert.ok(commonChanges.length > 0, 'changing the H-H distance must change at least one finite SCF numeric field');
  report.changedDistanceBehavior = { firstAngstrom: 0.735, secondAngstrom: 0.8, changedNumericFields: commonChanges.slice(0, 12), interpretation: 'behavioral numeric change only; fields remain unclassified unless matched to the fixed independent energy reference' };

  const csp = await page.evaluate(() => window.__qftTrialCspViolations ?? []);
  report.csp.violations = Array.isArray(csp) ? csp.slice(0, 24) : [];
  assert.equal(report.csp.violations.length, 0, 'existing solver CSP must report no violations');
  assert.equal(report.externalRequestCount, 0, 'trial must make no external requests');
  assert.equal(report.pageErrorCount, 0, 'browser must report no uncaught page errors');
  assert.equal(report.consoleErrorCount, 0, 'browser console must report no errors');
  const canvas = page.locator('#viewer canvas').first();
  assert.equal(await canvas.count() > 0, true, '3Dmol should produce a canvas for the supplied H2 geometry');
  phase = 'screenshot-capture';
  const png = await canvas.screenshot({ type: 'png', timeout: 15000 });
  assert.ok(png.length > 0 && png.length <= MAX_PNG && png.toString('ascii', 1, 4) === 'PNG');
  writeFileSync(IMAGE, png);
  report.image = { file: 'qft-h2-sto3g.png', bytes: png.length, sha256: sha256(png), geometry: 'supplied H2 XYZ, single point only' };
  report.scientificOutcome = energy.identified
    ? { status: 'reference-matched', normalizedEnergy: energy.identified }
    : { status: 'needs-result-field-review', matchingFieldCount: energy.matches.length, note: 'SCF scalar fields and paths are retained as typed metadata; none was uniquely identified by the fixed reference tolerance.' };
  report.status = energy.identified ? 'passed' : 'completed-needs-result-field-review';
  phase = 'complete';
  await page.close();
}

try {
  await main();
} catch (error) {
  report.status = 'failed';
  report.failureCode = ['AssertionError', 'TypeError', 'RangeError', 'SyntaxError', 'TimeoutError'].includes(error?.name) ? error.name.toUpperCase() : 'TRIAL_ERROR';
  report.failurePhase = phase;
  if (trialPage) {
    report.failureStatus = String(await trialPage.locator('#status').textContent().catch(() => '')).slice(0, 300) || null;
    report.csp.violations = await trialPage.evaluate(() => window.__qftTrialCspViolations ?? []).catch(() => report.csp.violations);
    report.csp.violations = Array.isArray(report.csp.violations) ? report.csp.violations.slice(0, 24) : [];
  }
} finally {
  try { await browser?.close(); } catch {}
  try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
  if (authorized) {
    report.csp.violations = (report.csp.violations || []).slice(0, 24);
    writeReport();
  }
}
console.log(JSON.stringify({ status: report.status, failureCode: report.failureCode, scfNumericFieldCounts: report.cases.map(item => item.scfScalars.length), image: report.image?.file || null }));
if (!authorized || report.status === 'failed') process.exitCode = 1;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && report.status === 'running') process.exitCode = 1;
