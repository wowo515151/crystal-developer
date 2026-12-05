import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';
import { assertQftRHFManifestPaths } from './publish-qft-rhf-runtime.mjs';

const BASE = process.env.PAGES_URL || '';
const EXPECTED_COMMIT = String(process.env.EXPECTED_SOURCE_COMMIT || '').toLowerCase();
const EXPECTED_CHECKER_COMMIT = String(process.env.EXPECTED_CHECKER_COMMIT || '').toLowerCase();
const BROWSER_CHANNEL = process.env.BROWSER_CHANNEL || '';
const OUTPUT = path.resolve(process.env.SOLVER_EVIDENCE_DIR || 'dataviewer-evidence');
const IMAGE_DIR = path.join(OUTPUT, 'solver-browser-images');
const REPORT = path.join(OUTPUT, 'solver-browser.json');
const SITE_ROOT = path.resolve('dist');
const MAX_JSON = 1_000_000;
const MAX_PNG = 8 * 1024 * 1024;
const IMAGE_NAMES = new Set(['openchemlib-water-mmff94.png', 'qft-rhf-sto3g-h2.png']);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = { schema: 1, kind: 'browser-molecular-solver-release-check', state: 'running', startedAt: new Date().toISOString(),
  verificationScope: BASE ? 'actual-published-origin-read-only' : 'packaged-site-before-publication',
  expectedSourceCommit: EXPECTED_COMMIT || null, baseUrl: BASE || null, browser: null, knownCase: null, checks: [], images: [], failure: null,
  limits: { jsonBytes: MAX_JSON, pngBytes: MAX_PNG, images: [...IMAGE_NAMES] },
  limitations: ['OCL has one bounded water geometry reference. QFT has one independent H2 RHF/STO-3G energy reference; the water case checks finite converged output only.',
    'A run with PAGES_URL performs read-only verification against that published origin; a run without PAGES_URL checks the exact local packaged site before deployment.'] };
let browser, server, localBase;

function save() {
  mkdirSync(OUTPUT, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(evidence, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_JSON, 'solver evidence exceeds the bounded JSON budget');
  writeFileSync(REPORT, bytes);
}
function check(name, details = {}) {
  assert.ok(!Object.hasOwn(details, 'name') && !Object.hasOwn(details, 'state'), 'check detail fields cannot replace report identity/state');
  evidence.checks.push({ name, state: 'passed', ...details }); save();
}
function finite(value, label) { assert.equal(Number.isFinite(value), true, `${label} must be finite`); return value; }
function parseXyz(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').trim().split('\n');
  const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 300 && lines.length === count + 2, 'returned XYZ atom count/rows are invalid');
  const atoms = lines.slice(2).map((line, index) => {
    const [element, xText, yText, zText, ...rest] = line.trim().split(/\s+/u);
    assert.equal(rest.length, 0, `XYZ atom ${index + 1} must have exactly four columns`);
    assert.match(element, /^[A-Z][a-z]?$/u);
    return { element, position: [xText, yText, zText].map((v, axis) => finite(Number(v), `XYZ atom ${index + 1} coordinate ${axis + 1}`)) };
  });
  return { count, atoms };
}
function distance(a, b) { return Math.hypot(...a.map((v, i) => v - b[i])); }
function waterGeometry(xyz) {
  assert.equal(xyz.count, 3, 'water must contain exactly three explicit atoms');
  assert.deepEqual(xyz.atoms.map(atom => atom.element).sort(), ['H', 'H', 'O']);
  const oxygen = xyz.atoms.find(atom => atom.element === 'O').position;
  const hydrogens = xyz.atoms.filter(atom => atom.element === 'H').map(atom => atom.position);
  const bonds = hydrogens.map(h => distance(oxygen, h));
  const vectors = hydrogens.map(h => h.map((v, i) => v - oxygen[i]));
  const cosine = vectors[0].reduce((sum, value, i) => sum + value * vectors[1][i], 0) / (bonds[0] * bonds[1]);
  const angle = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
  // Accepted gas-phase water structure is approximately 0.957 Å and 104.5°.
  // These bounded tolerances cover a MMFF94 minimum without permitting a
  // collapsed or arbitrarily positioned three-atom result.
  for (const bond of bonds) assert.ok(bond >= 0.86 && bond <= 1.06, `water O-H bond ${bond} Å is outside the reference envelope`);
  assert.ok(angle >= 94 && angle <= 114, `water H-O-H angle ${angle}° is outside the reference envelope`);
  return { ohBondLengthsAngstrom: bonds, hohAngleDegrees: angle, reference: { ohAngstrom: 0.957, angleDegrees: 104.5, tolerance: { bondAngstrom: 0.1, angleDegrees: 10 } } };
}
function capture(name, bytes) {
  assert.ok(IMAGE_NAMES.has(name), 'PNG filename outside the fixed evidence allowlist');
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_PNG, 'PNG exceeds size bound');
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG', 'screenshot must be a PNG');
  const sceneInk = sceneInkMetrics(bytes, { region: { left: 0.12, right: 0.88, top: 0.12, bottom: 0.88 } });
  mkdirSync(IMAGE_DIR, { recursive: true });
  writeFileSync(path.join(IMAGE_DIR, name), bytes);
  const item = { name, bytes: bytes.length, sha256: sha256(bytes), sceneInk };
  evidence.images.push(item); save();
  assert.ok(sceneInk.sceneInkPixels > 5_000, '3D canvas screenshot is blank, too small, or contains too little scene ink');
  return item;
}
function validateEnv() {
  assertHostedEnvironment();
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main', 'pilot is restricted to the reviewed default branch');
  assert.match(EXPECTED_COMMIT, /^[a-f0-9]{40}$/u, 'EXPECTED_SOURCE_COMMIT must be a full commit SHA');
  if (EXPECTED_CHECKER_COMMIT) {
    assert.match(EXPECTED_CHECKER_COMMIT, /^[a-f0-9]{40}$/u, 'EXPECTED_CHECKER_COMMIT must be a full commit SHA');
    if (process.env.GITHUB_SHA) assert.equal(EXPECTED_CHECKER_COMMIT, process.env.GITHUB_SHA.toLowerCase());
  }
  assert.ok(!BROWSER_CHANNEL || BROWSER_CHANNEL === 'chrome');
  if (BASE) {
    const url = new URL(BASE);
    assert.equal(url.protocol, 'https:'); assert.equal(url.origin, 'https://wowo515151.github.io');
    assert.equal(url.pathname.replace(/\/+$/u, ''), '/crystal-developer');
    assert.equal(url.search + url.hash + url.username + url.password, '');
  }
}
function servePilot() {
  assert.ok(lstatSync(SITE_ROOT).isDirectory() && !lstatSync(SITE_ROOT).isSymbolicLink());
  server = createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname); }
    catch { response.writeHead(400).end(); return; }
    const relative = pathname.replace(/^\/+/, '').replace(/^crystal-developer\//u, '') || 'index.html';
    const normalized = path.posix.normalize(relative);
    if (normalized === '..' || normalized.startsWith('../') || normalized.includes('\\') || !['GET', 'HEAD'].includes(request.method || '')) {
      response.writeHead(400).end(); return;
    }
    const indexed = normalized.endsWith('/') ? `${normalized}index.html` : normalized;
    const target = path.resolve(SITE_ROOT, ...indexed.split('/'));
    if (!target.startsWith(SITE_ROOT + path.sep)) { response.writeHead(400).end(); return; }
    try {
      const stat = lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024 * 1024) throw new Error('unbounded file');
      const mime = ({ '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain' })[path.extname(target)] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': `${mime}; charset=utf-8`, 'cache-control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : readFileSync(target));
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/crystal-developer/`)));
}
async function run() {
  validateEnv();
  const { chromium } = await import('playwright');
  if (!BASE) localBase = await servePilot();
  const base = BASE || localBase;
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const assetsUrl = new URL('assets/solvers/packages.json', normalizedBase);
  const metadataResponse = await fetch(assetsUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(metadataResponse.status, 200, 'staged pinned solver package record must exist');
  const metadataBytes = Buffer.from(await metadataResponse.arrayBuffer());
  assert.ok(metadataBytes.length > 0 && metadataBytes.length <= 256 * 1024, 'published OCL package record must fit the metadata size bound');
  const packageRecord = JSON.parse(metadataBytes.toString('utf8'));
  assert.equal(packageRecord.sourceCommit, EXPECTED_COMMIT, 'staged package assets must bind to the requested source commit');
  const openchemlib = packageRecord.packages?.find(pkg => pkg.name === 'openchemlib' && pkg.version === '9.26.0');
  assert.ok(openchemlib && openchemlib.license === 'BSD-3-Clause');
  assert.ok(openchemlib.files?.some(file => file.publishedPath === 'assets/solvers/openchemlib.js' && /^[a-f0-9]{64}$/u.test(file.sha256)));
  assert.ok(openchemlib.files?.some(file => file.publishedPath === 'assets/solvers/resources.json' && /^[a-f0-9]{64}$/u.test(file.sha256)));
  evidence.package = { name: openchemlib.name, version: openchemlib.version, license: openchemlib.license, integrity: openchemlib.integrity,
    sourceCommit: packageRecord.sourceCommit, assets: openchemlib.files.map(({ publishedPath, bytes, sha256: digest }) => ({ publishedPath, bytes, sha256: digest })) };
  check('pinned-ocl-package-metadata-and-source-commit');
  const qftRuntimeUrl = new URL('assets/solvers/qft-c82e243ed7324d488d46ab55031cff3575680d55/runtime-manifest.json', normalizedBase);
  const qftManifestResponse = await fetch(qftRuntimeUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(qftManifestResponse.status, 200, 'versioned pinned QFT runtime manifest must exist');
  const qftManifestBytes = Buffer.from(await qftManifestResponse.arrayBuffer());
  assert.ok(qftManifestBytes.length > 0 && qftManifestBytes.length <= 64 * 1024);
  const qftManifest = JSON.parse(qftManifestBytes.toString('utf8'));
  assert.equal(qftManifest.kind, 'qft-rhf-sto3g-browser-runtime');
  assert.equal(qftManifest.sourceCommit, EXPECTED_COMMIT, 'versioned QFT assets must bind to this tested site commit');
  assert.equal(qftManifest.upstream?.commit, 'c82e243ed7324d488d46ab55031cff3575680d55');
  assert.equal(qftManifest.license?.spdx, 'MIT');
  assert.equal(qftManifest.license?.sha256, '7b6d7d5ceee7d437dbbeb7fe78954f7c693b985f4ca6c176ef8eddc24cf31750');
  assert.equal(qftManifest.coreImportOrder?.length, 12);
  assert.equal(qftManifest.files?.length, 12);
  assertQftRHFManifestPaths(qftManifest);
  assert.ok(qftManifest.files.every(file => /^[a-f0-9]{40}$/u.test(file.blobSha) && /^[a-f0-9]{64}$/u.test(file.sha256)));
  evidence.qftRuntime = { upstreamCommit: qftManifest.upstream.commit, tree: qftManifest.upstream.tree,
    license: qftManifest.license.spdx, licenseSha256: qftManifest.license.sha256, coreModules: qftManifest.files.length };
  check('versioned-qft-runtime-manifest-matches-pinned-source-and-license', evidence.qftRuntime);

  browser = await chromium.launch({ headless: true, ...(BROWSER_CHANNEL ? { channel: BROWSER_CHANNEL } : {}) });
  evidence.browser = { engine: BROWSER_CHANNEL || 'Playwright Chromium', version: browser.version() };
  const page = await browser.newPage({ viewport: { width: 1365, height: 1000 }, deviceScaleFactor: 1 });
  const pageErrors = [], consoleErrors = [], externalRequests = [];
  page.on('pageerror', error => pageErrors.push(String(error.message).slice(0, 300)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300)); });
  const expectedOrigin = new URL(normalizedBase).origin;
  page.on('request', request => { try { const url = new URL(request.url()); if (['http:', 'https:'].includes(url.protocol) && url.origin !== expectedOrigin) externalRequests.push(request.url().slice(0, 300)); } catch { externalRequests.push('invalid-url'); } });
  const directoryUrl = new URL('dataviewer/solvers/', normalizedBase).href;
  await page.goto(directoryUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('#research-catalogue-list .research-candidate').length === 16, null, { timeout: 30000 });
  assert.equal(await page.locator('#directory .solver-card').count(), 2, 'only the verified OCL and QFT adapters should appear as runnable');
  assert.match(await page.locator('#research-catalogue-title').textContent(), /16 candidates · 2 runnable here/u);
  assert.equal(await page.locator('#research-catalogue-list .research-state.implemented').count(), 2);
  assert.equal(await page.locator('#research-catalogue-list .research-state.research-only').count(), 0);
  assert.equal(await page.locator('#research-catalogue-list .research-state.skipped').count(), 14);
  check('published-research-directory-separates-two-runnable-engines-from-14-skipped-candidates', {
    candidateCount: 16, implementedCount: 2, researchOnlyCount: 0, skippedCount: 14,
  });

  const pageUrl = new URL('dataviewer/solvers/?solver=openchemlib-mmff94', normalizedBase).href;
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('#input-json').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function' && window.CrystalSolvers.list().some(item => item.id === 'openchemlib-mmff94'));
  assert.equal(await page.locator('#solver-state').textContent(), 'EVIDENCE-BACKED ADAPTER');
  check('solver-directory-and-human-input-ready');

  // Known reference: gas-phase H2O equilibrium is about 0.957 Å / 104.5°.
  // The coordinate envelope is independent of the package's energy output.
  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'O', maxIterations: 1000 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  const water = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  const waterMetrics = Object.fromEntries(water.metrics.map(metric => [metric.label, metric]));
  const initialEnergy = finite(waterMetrics['Initial MMFF94 total energy']?.value, 'initial water energy');
  const finalEnergy = finite(waterMetrics['Minimized MMFF94 total energy']?.value, 'minimized water energy');
  assert.equal(waterMetrics['Initial MMFF94 total energy']?.units, 'kcal/mol');
  assert.equal(waterMetrics['Minimized MMFF94 total energy']?.units, 'kcal/mol');
  assert.equal(waterMetrics['Minimizer return code']?.value, 0);
  assert.equal(waterMetrics['Explicit atom count']?.value, 3);
  assert.ok(finalEnergy <= initialEnergy + 1e-8, 'MMFF94 optimization must not raise the starting force-field energy');
  const xyz = parseXyz(water.structure?.data);
  const referenceGeometry = waterGeometry(xyz);
  evidence.knownCase = { input: { smiles: 'O', maxIterations: 1000 }, initialMMFF94KcalMol: initialEnergy,
    minimizedMMFF94KcalMol: finalEnergy, energyDidNotIncrease: true, atomCount: xyz.count, geometry: referenceGeometry,
    referenceSource: { title: 'On equilibrium structures of the water molecule', doi: '10.1063/1.1924506',
      url: 'https://doi.org/10.1063/1.1924506', published: 2005 } };
  capture('openchemlib-water-mmff94.png', await page.locator('#viewer-host canvas').first().screenshot());
  check('water-mmff94-numeric-and-independent-geometry-reference', evidence.knownCase);

  // Changed human input followed by the equivalent safe JSON script API.
  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'CCO', maxIterations: 1000 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  const humanChanged = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  assert.equal(humanChanged.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 9);
  const scripted = await page.evaluate(async () => await window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCO', maxIterations: 1000 }));
  assert.equal(scripted.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 9);
  assert.equal(scripted.structure?.format, 'xyz');
  const metricValue = (result, label) => finite(result.metrics.find(metric => metric.label === label)?.value, label);
  const humanInitial = metricValue(humanChanged, 'Initial MMFF94 total energy');
  const humanFinal = metricValue(humanChanged, 'Minimized MMFF94 total energy');
  const scriptInitial = metricValue(scripted, 'Initial MMFF94 total energy');
  const scriptFinal = metricValue(scripted, 'Minimized MMFF94 total energy');
  assert.ok(Math.abs(humanInitial - scriptInitial) <= 1e-10, 'human and JSON paths must reproduce the initial energy for fixed-seed ethanol');
  assert.ok(Math.abs(humanFinal - scriptFinal) <= 1e-10, 'human and JSON paths must reproduce the minimized energy for fixed-seed ethanol');
  const humanXyz = parseXyz(humanChanged.structure.data), scriptXyz = parseXyz(scripted.structure.data);
  assert.equal(humanXyz.count, scriptXyz.count);
  let maxCoordinateDeltaAngstrom = 0;
  for (let atom = 0; atom < humanXyz.count; atom++) {
    assert.equal(humanXyz.atoms[atom].element, scriptXyz.atoms[atom].element);
    maxCoordinateDeltaAngstrom = Math.max(maxCoordinateDeltaAngstrom, distance(humanXyz.atoms[atom].position, scriptXyz.atoms[atom].position));
  }
  assert.ok(maxCoordinateDeltaAngstrom <= 1e-8, `fixed-seed ethanol geometry differs by ${maxCoordinateDeltaAngstrom} Å`);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(scripted, null, 2));
  check('changed-human-input-and-json-script-energy-coordinate-parity', { changedAtomCount: 9,
    initialEnergyAbsDeltaKcalMol: Math.abs(humanInitial - scriptInitial), minimizedEnergyAbsDeltaKcalMol: Math.abs(humanFinal - scriptFinal),
    maxCoordinateDeltaAngstrom, coordinateUnits: 'angstrom', sameApiResultDisplayed: true });

  const pendingClear = await page.evaluate(async () => {
    const promise = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', maxIterations: 4000 });
    document.querySelector('#clear-button').click();
    const [settled] = await Promise.allSettled([promise]);
    return { state: settled.status, name: settled.reason?.name, hasResult: window.CrystalSolvers.getState().hasResult,
      raw: document.querySelector('#raw-output').textContent.trim(), exportDisabled: document.querySelector('#export-button').disabled };
  });
  assert.equal(pendingClear.state, 'rejected'); assert.equal(pendingClear.name, 'AbortError');
  assert.equal(pendingClear.hasResult, false); assert.equal(pendingClear.raw, '{}'); assert.equal(pendingClear.exportDisabled, true);
  check('clear-aborts-pending-worker-without-late-output');

  const overlapping = await page.evaluate(async () => {
    const first = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', maxIterations: 4000 });
    const latest = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'O', maxIterations: 1000 });
    const results = await Promise.allSettled([first, latest]);
    return { first: { state: results[0].status, name: results[0].reason?.name }, latest: results[1],
      shown: window.CrystalSolvers.getState().result };
  });
  assert.equal(overlapping.first.state, 'rejected'); assert.equal(overlapping.first.name, 'AbortError');
  assert.equal(overlapping.latest.status, 'fulfilled');
  assert.equal(overlapping.latest.value.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 3);
  assert.equal(overlapping.shown.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 3);
  check('overlapping-script-runs-abort-old-and-retain-newest-result');

  await page.locator('#input-json').fill('{invalid json');
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /Run failed:/u);
  check('invalid-human-json-error-is-visible');

  const cancelResult = await page.evaluate(async () => {
    const pending = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', maxIterations: 4000 });
    document.querySelector('#cancel-button').click();
    const settled = await Promise.allSettled([pending]);
    return { state: settled[0].status, name: settled[0].reason?.name, message: settled[0].reason?.message };
  });
  assert.equal(cancelResult.state, 'rejected'); assert.equal(cancelResult.name, 'AbortError');
  await page.waitForFunction(() => document.querySelector('#cancel-button')?.disabled === true);
  check('worker-cancellation-settles-as-abort-error', { cancellationResult: cancelResult.state, rejectionName: cancelResult.name });

  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const state = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(state.hasResult, false);
  check('clear-removes-numeric-export-and-geometry-state');

  assert.deepEqual(pageErrors, []); assert.deepEqual(consoleErrors, [], 'browser console must not report application or asset failures');
  assert.deepEqual(externalRequests, [], 'solver browser pages must not send molecular input or calculation requests off-origin');
  check('no-page-or-console-errors');
  check('no-external-browser-requests', { requestCount: externalRequests.length });

  // RHF/STO-3G H2 single-point case. The linear molecule lies on X so the
  // two atoms remain separated in the saved 3D view screenshot.
  const qftUrl = new URL('dataviewer/solvers/?solver=qft-rhf-sto3g', normalizedBase).href;
  await page.goto(qftUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('#input-json').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function' && window.CrystalSolvers.list().some(item => item.id === 'qft-rhf-sto3g'));
  assert.equal(await page.locator('#solver-state').textContent(), 'EVIDENCE-BACKED ADAPTER');
  const h2Input = { xyzText: '2\nH2 at 0.735 angstrom along X\nH 0.000000 0.000000 0.000000\nH 0.735000 0.000000 0.000000', charge: 0, multiplicity: 1, basis: 'STO-3G' };
  await page.locator('#input-json').fill(JSON.stringify(h2Input));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  const h2Human = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  const metric = (result, label) => result.metrics.find(item => item.label === label);
  const total = finite(metric(h2Human, 'RHF total energy (electronic + nuclear)')?.value, 'H2 RHF total energy');
  const electronic = finite(metric(h2Human, 'Electronic energy')?.value, 'H2 electronic energy');
  const nuclear = finite(metric(h2Human, 'Nuclear repulsion energy')?.value, 'H2 nuclear repulsion');
  assert.equal(metric(h2Human, 'RHF total energy (electronic + nuclear)')?.units, 'Eh');
  assert.equal(metric(h2Human, 'RHF convergence')?.value, 1);
  assert.ok(metric(h2Human, 'SCF iterations')?.value > 0);
  assert.ok(Math.abs(total - (electronic + nuclear)) <= 1e-8, 'reported RHF energy decomposition must close within 1e-8 Eh');
  const reference = -1.116998996754004;
  assert.ok(Math.abs(total - reference) <= 2e-5, `RHF/STO-3G H2 energy ${total} Eh is outside the independently documented reference envelope`);
  const h2Xyz = parseXyz(h2Human.structure?.data);
  assert.equal(h2Xyz.count, 2); assert.deepEqual(h2Xyz.atoms.map(atom => atom.element), ['H', 'H']);
  assert.ok(Math.abs(h2Xyz.atoms[0].position[0] - h2Xyz.atoms[1].position[0]) >= 0.7, 'linear H2 atoms must be separated along X in returned geometry');
  assert.ok(Math.abs(h2Xyz.atoms[0].position[1] - h2Xyz.atoms[1].position[1]) < 1e-8);
  assert.ok(Math.abs(h2Xyz.atoms[0].position[2] - h2Xyz.atoms[1].position[2]) < 1e-8);
  assert.match(h2Human.structure.label, /not optimized/u);
  const qftImage = capture('qft-rhf-sto3g-h2.png', await page.locator('#viewer-host canvas').first().screenshot());
  evidence.qftReference = { totalEnergyHartree: total, electronicEnergyHartree: electronic, nuclearRepulsionHartree: nuclear,
    decompositionResidualHartree: total - (electronic + nuclear), converged: true, iterations: metric(h2Human, 'SCF iterations').value,
    reference: { totalEnergyHartree: reference, toleranceHartree: 2e-5, source: 'Qiskit Nature electronic-structure tutorial (PySCF RHF/STO-3G H2)' },
    geometry: { atoms: h2Xyz.count, separationAngstrom: distance(h2Xyz.atoms[0].position, h2Xyz.atoms[1].position), orientation: 'X', image: qftImage.name, imageSha256: qftImage.sha256 } };
  check('qft-h2-rhf-sto3g-matches-independent-energy-reference-and-separated-xyz', evidence.qftReference);

  const h2Script = await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), h2Input);
  assert.equal(metric(h2Script, 'RHF total energy (electronic + nuclear)')?.value, total);
  assert.equal(h2Script.structure?.data, h2Human.structure.data);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(h2Script, null, 2));
  check('qft-human-and-script-input-produce-identical-h2-result');

  const changedInput = { ...h2Input, xyzText: h2Input.xyzText.replace('0.735000', '0.800000') };
  const changed = await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), changedInput);
  const changedEnergy = finite(metric(changed, 'RHF total energy (electronic + nuclear)')?.value, 'changed H2 energy');
  assert.notEqual(changedEnergy, total, 'changing H2 bond length must change the single-point RHF energy');
  assert.equal(metric(changed, 'RHF convergence')?.value, 1);
  check('qft-changed-geometry-produces-a-different-converged-energy', { originalTotalEnergyHartree: total, changedTotalEnergyHartree: changedEnergy });

  const waterInput = { xyzText: '3\nH2O supplied geometry\nO 0.000000 0.000000 0.000000\nH 0.957200 0.000000 0.000000\nH -0.239987 0.926627 0.000000', charge: 0, multiplicity: 1, basis: 'STO-3G' };
  const qftWater = await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), waterInput);
  const qftWaterTotal = finite(metric(qftWater, 'RHF total energy (electronic + nuclear)')?.value, 'water RHF total energy');
  assert.equal(metric(qftWater, 'RHF convergence')?.value, 1);
  assert.ok(Number.isSafeInteger(metric(qftWater, 'SCF iterations')?.value) && metric(qftWater, 'SCF iterations').value > 0);
  assert.ok(Math.abs(qftWaterTotal - (finite(metric(qftWater, 'Electronic energy')?.value, 'water electronic energy') + finite(metric(qftWater, 'Nuclear repulsion energy')?.value, 'water nuclear energy'))) <= 1e-8);
  check('qft-water-finite-converged-behavior-only', { atomCount: parseXyz(qftWater.structure.data).count, totalEnergyHartree: qftWaterTotal, noIndependentEnergyClaim: true });

  await page.locator('#input-json').fill(JSON.stringify({ ...h2Input, charge: 1 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /neutral molecules only/u);
  check('qft-rejects-charge-outside-verified-scope');
  await page.locator('#input-json').fill(JSON.stringify(h2Input));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  assert.equal(await page.locator('#export-button').isDisabled(), false);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(download.suggestedFilename(), 'solver-result.json');
  check('qft-json-export-uses-common-solver-control');

  const qftPending = await page.evaluate(async () => {
    const xyz = ['8', 'cancel bounded RHF worker', ...Array.from({ length: 8 }, (_, i) => `H ${i * 0.75} 0 0`)].join('\n');
    const pending = window.CrystalSolvers.run('qft-rhf-sto3g', { xyzText: xyz, charge: 0, multiplicity: 1, basis: 'STO-3G' });
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  });
  assert.equal(qftPending.state, 'rejected'); assert.equal(qftPending.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('qft-worker-cancellation-and-clear');

  assert.deepEqual(pageErrors, []); assert.deepEqual(consoleErrors, [], 'QFT browser run must not report application or asset errors');
  assert.deepEqual(externalRequests, [], 'QFT molecular inputs and calculations must remain same-origin');
}

try {
  await run();
  evidence.state = 'passed';
} catch (error) {
  evidence.state = 'failed'; evidence.failure = { message: String(error?.message || error).slice(0, 1000), name: error?.name || 'Error' };
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
  save();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && evidence.state !== 'passed') {
  console.error(evidence.failure?.message || 'solver browser check failed');
}
