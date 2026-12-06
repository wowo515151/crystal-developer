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
const IMAGE_NAMES = new Set(['openchemlib-water-mmff94.png', 'qft-rhf-sto3g-h2.png', 'nmajs-gnm-path.png', 'openmm-lj-pair.png', 'webgpu-q-cpu-h2.png']);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = { schema: 1, kind: 'browser-molecular-solver-release-check', state: 'running', startedAt: new Date().toISOString(),
  verificationScope: BASE ? 'actual-published-origin-read-only' : 'packaged-site-before-publication',
  expectedSourceCommit: EXPECTED_COMMIT || null, baseUrl: BASE || null, browser: null, knownCase: null, checks: [], images: [], failure: null,
  limits: { jsonBytes: MAX_JSON, pngBytes: MAX_PNG, images: [...IMAGE_NAMES] },
  limitations: ['OCL has one bounded water geometry reference. QFT and webgpu-q have independent H2 RHF/STO-3G energy references. GNM and explicit LJ checks use independent analytic graph and pair-potential references.',
    'A run with PAGES_URL performs read-only verification against that published origin; a run without PAGES_URL checks the exact local packaged site before deployment.'] };
let browser, server, localBase, diagnosticPage;
let activePhase = 'preflight';
let activeSubcheck = 'startup';
let browserSignals = { pageErrors: [], consoleErrors: [], externalRequests: [], sameOriginFailures: [] };

function setDiagnosticPhase(phase, subcheck) {
  activePhase = String(phase).slice(0, 80);
  activeSubcheck = String(subcheck).slice(0, 120);
}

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

  async function getPinnedManifest(relativePath, expectedSchema) {
    const response = await fetch(new URL(relativePath, normalizedBase), { redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200, `pinned runtime manifest ${relativePath} must exist`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length > 0 && bytes.length <= 128 * 1024);
    const manifest = JSON.parse(bytes.toString('utf8'));
    assert.equal(manifest.schema, expectedSchema);
    assert.equal(manifest.source?.commit, EXPECTED_COMMIT, 'public runtime manifest must bind to the tested site source commit');
    return manifest;
  }
  async function verifyPublishedFile(record) {
    assert.ok(record && typeof record.path === 'string' && record.path.startsWith('assets/solvers/'));
    assert.ok(Number.isSafeInteger(record.bytes) && record.bytes > 0 && record.bytes <= 4 * 1024 * 1024);
    assert.match(record.sha256 || '', /^[a-f0-9]{64}$/u);
    const response = await fetch(new URL(record.path, normalizedBase), { redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200, `published pinned solver file ${record.path} must exist`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.length, record.bytes, `published byte count differs for ${record.path}`);
    assert.equal(sha256(bytes), record.sha256, `published SHA-256 differs for ${record.path}`);
  }
  const nmaManifest = await getPinnedManifest('assets/solvers/nmajs-cb63218e4b611aec61b421d31e6eb1828567b382/runtime-manifest.json', 'crystaldeveloper.nmajs-public-runtime.v1');
  assert.equal(nmaManifest.upstream?.commit, 'cb63218e4b611aec61b421d31e6eb1828567b382');
  assert.equal(nmaManifest.upstream?.applicationLicense, 'MIT');
  assert.ok(nmaManifest.files?.length >= 7);
  assert.ok(nmaManifest.files.some(file => file.path.endsWith('/notices/LAPACKE-Intel-LICENSE.txt')));
  for (const record of nmaManifest.files) await verifyPublishedFile(record);
  evidence.nmaRuntime = { upstreamCommit: nmaManifest.upstream.commit, tree: nmaManifest.upstream.tree,
    license: nmaManifest.upstream.applicationLicense, publishedFilesVerified: nmaManifest.files.length };
  check('published-nmajs-manifest-and-exact-runtime-files-match-source-pins', evidence.nmaRuntime);

  const openmmManifest = await getPinnedManifest('assets/solvers/openmm-molarium-v1.0.0/runtime-manifest.json', 'crystaldeveloper.openmm-public-runtime.v1');
  assert.equal(openmmManifest.upstream?.version, '1.0.0');
  assert.match(openmmManifest.runtime?.openmmVersion || '', /^8\.2(?:\.0)?$/u);
  assert.equal(openmmManifest.runtime?.platform, 'Reference');
  assert.equal(openmmManifest.upstream?.bridgeSourceMatchesAssetHashes, false);
  assert.ok(openmmManifest.files?.some(file => file.path.endsWith('/runtime/molarium-openmm.wasm')));
  assert.ok(openmmManifest.files?.some(file => file.path.endsWith('/notices/NOTICE.txt')));
  for (const record of openmmManifest.files) await verifyPublishedFile(record);
  evidence.openmmRuntime = { upstreamVersion: openmmManifest.upstream.version, openmmVersion: openmmManifest.runtime.openmmVersion,
    bridgeSourceMatchesAssetHashes: false, publishedFilesVerified: openmmManifest.files.length };
  check('published-openmm-manifest-and-exact-runtime-files-match-versioned-pins', evidence.openmmRuntime);

  const webgpuManifest = await getPinnedManifest('assets/solvers/webgpu-q-v0.12.0/aad6fc7525488242b0665a7e0c5df019a1810b02/runtime-manifest.json', 'crystaldeveloper.webgpu-q-public-runtime.v1');
  assert.equal(webgpuManifest.upstream?.commit, 'aad6fc7525488242b0665a7e0c5df019a1810b02');
  assert.equal(webgpuManifest.upstream?.release, 'v0.12.0');
  assert.equal(webgpuManifest.build?.executionProfile, 'CPU-only RHF/STO-3G entry point; WebGPU device path not invoked');
  assert.equal(webgpuManifest.build?.optionalGpuHelpersScanned, false);
  const webgpuFiles = [webgpuManifest.build?.output, ...(webgpuManifest.notices || [])];
  assert.ok(webgpuFiles.length >= 5);
  for (const record of webgpuFiles) await verifyPublishedFile(record);
  evidence.webgpuQRuntime = { upstreamCommit: webgpuManifest.upstream.commit, release: webgpuManifest.upstream.release,
    selectedExecution: webgpuManifest.build.executionProfile, optionalGpuHelpersScanned: false, publishedFilesVerified: webgpuFiles.length };
  check('published-webgpu-q-manifest-binds-cpu-bundle-and-original-notices', evidence.webgpuQRuntime);

  browser = await chromium.launch({ headless: true, ...(BROWSER_CHANNEL ? { channel: BROWSER_CHANNEL } : {}) });
  evidence.browser = { engine: BROWSER_CHANNEL || 'Playwright Chromium', version: browser.version() };
  const page = await browser.newPage({ viewport: { width: 1365, height: 1000 }, deviceScaleFactor: 1 });
  diagnosticPage = page;
  const pageErrors = browserSignals.pageErrors, consoleErrors = browserSignals.consoleErrors, externalRequests = browserSignals.externalRequests;
  page.on('pageerror', error => pageErrors.push(String(error.message).slice(0, 300)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300)); });
  const expectedOrigin = new URL(normalizedBase).origin;
  page.on('request', request => { try { const url = new URL(request.url()); if (['http:', 'https:'].includes(url.protocol) && url.origin !== expectedOrigin) externalRequests.push(request.url().slice(0, 300)); } catch { externalRequests.push('invalid-url'); } });
  page.on('response', response => {
    try {
      const url = new URL(response.url());
      if (url.origin === expectedOrigin && response.status() >= 400 && browserSignals.sameOriginFailures.length < 8) {
        browserSignals.sameOriginFailures.push({ path: url.pathname.slice(0, 240), status: response.status() });
      }
    } catch {}
  });
  page.on('requestfailed', request => {
    try {
      const url = new URL(request.url());
      if (url.origin === expectedOrigin && browserSignals.sameOriginFailures.length < 8) {
        const failure = request.failure()?.errorText || '';
        const code = failure.match(/ERR_[A-Z0-9_]+/u)?.[0] || 'request-failed';
        browserSignals.sameOriginFailures.push({ path: url.pathname.slice(0, 240), failureCode: code });
      }
    } catch {}
  });
  const directoryUrl = new URL('dataviewer/solvers/', normalizedBase).href;
  await page.goto(directoryUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('#research-catalogue-list .research-candidate').length === 19, null, { timeout: 30000 });
  assert.equal(await page.locator('#directory .solver-card').count(), 5, 'only the five evidence-backed adapters should appear as runnable');
  assert.match(await page.locator('#research-catalogue-title').textContent(), /19 candidates · 5 runnable here/u);
  assert.equal(await page.locator('#research-catalogue-list .research-state.implemented').count(), 5);
  assert.equal(await page.locator('#research-catalogue-list .research-state.research-only').count(), 0);
  assert.equal(await page.locator('#research-catalogue-list .research-state.skipped').count(), 14);
  check('published-research-directory-separates-five-runnable-engines-from-14-skipped-candidates', {
    candidateCount: 19, implementedCount: 5, researchOnlyCount: 0, skippedCount: 14,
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

  const metricSecondPass = (result, label) => finite(result.metrics.find(item => item.label === label)?.value, label);
  const openSolver = async id => {
    setDiagnosticPhase('solver-route', `${id}:navigate`);
    await page.goto(new URL(`dataviewer/solvers/?solver=${encodeURIComponent(id)}`, normalizedBase).href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    setDiagnosticPhase('solver-route', `${id}:input-visible`);
    await page.locator('#input-json').waitFor({ state: 'visible', timeout: 20000 });
    await page.evaluate(() => {
      if (window.__solverCheckCspListener) return;
      window.__solverCheckCspListener = true;
      window.__solverCheckCspViolations = [];
      document.addEventListener('securitypolicyviolation', event => {
        const blocked = String(event.blockedURI || '');
        const category = blocked === 'inline' ? 'inline' : blocked === 'eval' ? 'eval'
          : blocked.startsWith('data:') ? 'data' : blocked.startsWith('blob:') ? 'blob'
            : blocked.startsWith(location.origin) ? 'same-origin' : blocked ? 'other' : 'none';
        const rows = window.__solverCheckCspViolations;
        if (rows.length < 8) rows.push({ directive: String(event.violatedDirective || '').slice(0, 80), blockedCategory: category });
      }, { passive: true });
    });
    setDiagnosticPhase('solver-route', `${id}:registry-ready`);
    await page.waitForFunction(value => typeof window.CrystalSolvers?.run === 'function' && window.CrystalSolvers.list().some(item => item.id === value), id);
  };
  const runHuman = async value => {
    const solverId = await page.evaluate(() => new URL(location.href).searchParams.get('solver') || 'unknown');
    setDiagnosticPhase('solver-human-input', `${solverId}:fill`);
    await page.locator('#input-json').fill(JSON.stringify(value));
    setDiagnosticPhase('solver-human-input', `${solverId}:click-run`);
    await page.locator('#run-button').click();
    setDiagnosticPhase('solver-human-input', `${solverId}:terminal-status`);
    await page.waitForFunction(() => ['success', 'error'].includes(document.querySelector('#run-status')?.dataset.kind), null, { timeout: 45000 });
    const status = await page.locator('#run-status').evaluate(node => ({ kind: node.dataset.kind || 'unknown', text: (node.textContent || '').trim().slice(0, 320) }));
    if (status.kind !== 'success') {
      evidence.solverFailure = { solverId, statusKind: status.kind, statusText: status.text };
      save();
      throw new Error(`${solverId} run reached error status: ${status.text || 'no status text'}`);
    }
    setDiagnosticPhase('solver-human-input', `${solverId}:read-result`);
    return page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  };

  const pathInput = { name: 'three-node-path', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [7.6, 0, 0]], cutoffAngstrom: 4.1, modeCount: 2 };
  setDiagnosticPhase('nmajs-first-case', 'open-solver');
  await openSolver('nmajs-gnm');
  setDiagnosticPhase('nmajs-first-case', 'human-path-run');
  const pathHuman = await runHuman(pathInput);
  assert.equal(pathHuman.network?.edges.length, 2);
  assert.match(pathHuman.network?.edgeMeaning || '', /not a chemical bond/u);
  const pathEigenvalues = [metricSecondPass(pathHuman, 'GNM nonzero eigenvalue 1'), metricSecondPass(pathHuman, 'GNM nonzero eigenvalue 2')];
  assert.ok(Math.abs(pathEigenvalues[0] - 1) < 2e-4 && Math.abs(pathEigenvalues[1] - 3) < 2e-4,
    `GNM path spectrum ${pathEigenvalues} differs from the independent graph Laplacian`);
  const pathFluctuations = [1, 2, 3].map(index => metricSecondPass(pathHuman, `GNM relative fluctuation node ${index}`));
  for (const [actual, expected] of pathFluctuations.map((value, index) => [value, [5 / 9, 2 / 9, 5 / 9][index]])) assert.ok(Math.abs(actual - expected) < 2e-4);
  const nmaImage = capture('nmajs-gnm-path.png', await page.locator('#viewer-host canvas').first().screenshot());
  setDiagnosticPhase('nmajs-first-case', 'script-path-result');
  const pathScript = await page.evaluate(async input => await window.CrystalSolvers.run('nmajs-gnm', input), pathInput);
  assert.deepEqual(pathScript.metrics, pathHuman.metrics);
  assert.deepEqual(pathScript.network.edges, [[0, 1], [1, 2]]);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(pathScript, null, 2));
  const triangleInput = { name: 'three-node-triangle', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [1.9, 3.2908965343808667, 0]], cutoffAngstrom: 4.1, modeCount: 2 };
  setDiagnosticPhase('nmajs-fixture-checks', 'script-triangle-result');
  const triangle = await page.evaluate(async input => await window.CrystalSolvers.run('nmajs-gnm', input), triangleInput);
  const triangleEigenvalues = [metricSecondPass(triangle, 'GNM nonzero eigenvalue 1'), metricSecondPass(triangle, 'GNM nonzero eigenvalue 2')];
  assert.ok(triangleEigenvalues.every(value => Math.abs(value - 3) < 2e-4));
  assert.equal(triangle.network.edges.length, 3);
  check('nmajs-path-and-triangle-match-independent-graph-spectrum-fluctuation-and-contact-references', {
    pathEigenvalues, pathFluctuations, triangleEigenvalues, triangleContacts: triangle.network.edges.length, image: nmaImage.name, imageSha256: nmaImage.sha256,
  });
  const disconnected = await page.evaluate(async input => {
    try { await window.CrystalSolvers.run('nmajs-gnm', input); return { rejected: false }; }
    catch (error) { return { rejected: true, message: String(error.message).slice(0, 200) }; }
  }, { ...pathInput, cutoffAngstrom: 2 });
  assert.equal(disconnected.rejected, true); assert.match(disconnected.message, /connected/u);
  check('nmajs-rejects-disconnected-contact-graph');
  const pendingNma = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('nmajs-gnm', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, { name: 'bounded-64-node-network', coordinatesAngstrom: Array.from({ length: 64 }, (_, index) => [index * 3, 0, 0]), cutoffAngstrom: 3.1, modeCount: 4 });
  assert.equal(pendingNma.state, 'rejected'); assert.equal(pendingNma.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('nmajs-worker-cancellation-and-clear');

  const ljInput = { separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 };
  await openSolver('openmm-lj-pair');
  const ljHuman = await runHuman(ljInput);
  const ljEnergy = metricSecondPass(ljHuman, 'OpenMM potential energy');
  assert.equal(ljHuman.metrics.find(item => item.label === 'OpenMM potential energy')?.units, 'kJ/mol');
  assert.match(ljHuman.provenance.version, /^8\.2(?:\.0)?$/u);
  assert.match(ljHuman.provenance.openmmVersion, /^8\.2(?:\.0)?$/u);
  assert.equal(ljHuman.provenance.version, ljHuman.provenance.openmmVersion, 'result provenance must preserve the raw runtime version consistently');
  assert.ok(Math.abs(ljEnergy - (-0.3203365942785745)) < 1e-7, `OpenMM LJ energy ${ljEnergy} misses analytic reference`);
  assert.ok(Math.abs(metricSecondPass(ljHuman, 'Force on left site, X') - 3.860096103487184) < 1e-6);
  assert.ok(Math.abs(metricSecondPass(ljHuman, 'Force on right site, X') + 3.860096103487184) < 1e-6);
  assert.ok(Math.abs(metricSecondPass(ljHuman, 'Equal-and-opposite force residual')) < 1e-10);
  assert.match(ljHuman.network?.edgeMeaning || '', /not a chemical bond/u);
  const ljImage = capture('openmm-lj-pair.png', await page.locator('#viewer-host canvas').first().screenshot());
  const ljScript = await page.evaluate(async input => await window.CrystalSolvers.run('openmm-lj-pair', input), ljInput);
  assert.deepEqual(ljScript.metrics, ljHuman.metrics);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(ljScript, null, 2));
  const changedLJ = await page.evaluate(async input => await window.CrystalSolvers.run('openmm-lj-pair', input), { ...ljInput, separationAngstrom: 6 });
  assert.ok(Math.abs(metricSecondPass(changedLJ, 'OpenMM potential energy') - (-0.0615234375)) < 1e-9);
  assert.notEqual(metricSecondPass(changedLJ, 'OpenMM potential energy'), ljEnergy);
  check('openmm-lj-energy-force-units-script-parity-and-changed-separation', {
    openmmVersion: ljHuman.provenance.openmmVersion, energyKjMol: ljEnergy, rightForceKjMolNm: metricSecondPass(ljHuman, 'Force on right site, X'),
    changedSeparationEnergyKjMol: metricSecondPass(changedLJ, 'OpenMM potential energy'), image: ljImage.name, imageSha256: ljImage.sha256,
  });
  await page.locator('#input-json').fill(JSON.stringify({ ...ljInput, extra: true }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /exactly/u);
  check('openmm-rejects-extra-fields-with-visible-error');
  const pendingLJ = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('openmm-lj-pair', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]); return { state: settled.status, name: settled.reason?.name };
  }, ljInput);
  assert.equal(pendingLJ.state, 'rejected'); assert.equal(pendingLJ.name, 'AbortError');
  await page.locator('#clear-button').click(); check('openmm-worker-cancellation-and-clear');

  const cpuH2Input = { xyzText: '2\nH2 at 0.735 angstrom along X\nH -0.367500 0.000000 0.000000\nH 0.367500 0.000000 0.000000',
    charge: 0, multiplicity: 1, method: 'RHF', basis: 'STO-3G' };
  await openSolver('webgpu-q-cpu-h2');
  const cpuH2Human = await runHuman(cpuH2Input);
  const cpuH2Total = metricSecondPass(cpuH2Human, 'RHF/STO-3G total energy (electronic + nuclear)');
  const cpuH2Electronic = metricSecondPass(cpuH2Human, 'Electronic energy (derived from total − Vnn)');
  const cpuH2Nuclear = metricSecondPass(cpuH2Human, 'Nuclear repulsion energy');
  assert.equal(cpuH2Human.provenance.execution, 'CPU-only same-origin worker; WebGPU/GPU not used');
  assert.equal(cpuH2Human.provenance.convergence, true);
  assert.ok(Math.abs(cpuH2Total - (-1.116998996754004)) <= 2e-5);
  assert.ok(Math.abs(cpuH2Nuclear - 0.71996899442585027) <= 1e-9);
  assert.ok(Math.abs(cpuH2Total - (cpuH2Electronic + cpuH2Nuclear)) < 1e-8);
  assert.equal(metricSecondPass(cpuH2Human, 'Independent RHF/STO-3G H2 total reference at 0.735 angstrom'), -1.116998996754004);
  assert.ok(metricSecondPass(cpuH2Human, 'Absolute reference residual at matching 0.735 angstrom geometry') <= 2e-5);
  const cpuH2Xyz = parseXyz(cpuH2Human.structure?.data);
  assert.equal(cpuH2Xyz.count, 2); assert.ok(distance(cpuH2Xyz.atoms[0].position, cpuH2Xyz.atoms[1].position) > 0.7);
  assert.match(cpuH2Human.structure.label, /not optimized/u);
  const webgpuImage = capture('webgpu-q-cpu-h2.png', await page.locator('#viewer-host canvas').first().screenshot());
  const cpuH2Script = await page.evaluate(async input => await window.CrystalSolvers.run('webgpu-q-cpu-h2', input), cpuH2Input);
  assert.equal(metricSecondPass(cpuH2Script, 'RHF/STO-3G total energy (electronic + nuclear)'), cpuH2Total);
  assert.equal(cpuH2Script.structure.data, cpuH2Human.structure.data);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(cpuH2Script, null, 2));
  const changedCpuH2Input = { ...cpuH2Input, xyzText: '2\nH2 at 0.8 angstrom along X\nH -0.400000 0.000000 0.000000\nH 0.400000 0.000000 0.000000' };
  const changedGeometry = parseXyz(changedCpuH2Input.xyzText);
  assert.ok(Math.abs(distance(changedGeometry.atoms[0].position, changedGeometry.atoms[1].position) - 0.8) < 1e-12,
    'changed-geometry fixture must actually use 0.8 angstrom separation');
  const changedCpuH2 = await page.evaluate(async input => await window.CrystalSolvers.run('webgpu-q-cpu-h2', input), changedCpuH2Input);
  const changedCpuH2Total = metricSecondPass(changedCpuH2, 'RHF/STO-3G total energy (electronic + nuclear)');
  assert.notEqual(changedCpuH2Total, cpuH2Total);
  assert.ok(Math.abs(changedCpuH2Total - (-1.1108503977151405)) <= 2e-5);
  assert.equal(changedCpuH2.metrics.some(item => item.label.includes('reference residual') || item.label.includes('total reference')), false,
    'the 0.735 angstrom reference must not be presented as matching the changed geometry');
  await page.locator('#input-json').fill(JSON.stringify({ ...cpuH2Input, charge: 1 }));
  await page.locator('#run-button').click(); await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /neutral singlet/u);
  check('webgpu-q-cpu-h2-reference-decomposition-script-parity-changed-geometry-and-scope-error', {
    totalEnergyEh: cpuH2Total, electronicEnergyEh: cpuH2Electronic, nuclearRepulsionEh: cpuH2Nuclear,
    changedGeometryEnergyEh: changedCpuH2Total, image: webgpuImage.name, imageSha256: webgpuImage.sha256,
  });
  const pendingCpuH2 = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('webgpu-q-cpu-h2', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]); return { state: settled.status, name: settled.reason?.name };
  }, cpuH2Input);
  assert.equal(pendingCpuH2.state, 'rejected'); assert.equal(pendingCpuH2.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('webgpu-q-worker-cancellation-and-clear');

  assert.deepEqual(pageErrors, []); assert.deepEqual(consoleErrors, [], 'QFT browser run must not report application or asset errors');
  assert.deepEqual(externalRequests, [], 'QFT molecular inputs and calculations must remain same-origin');
}

try {
  await run();
  evidence.state = 'passed';
} catch (error) {
  evidence.state = 'failed'; evidence.failure = { message: String(error?.message || error).slice(0, 1000), name: error?.name || 'Error' };
  evidence.failurePhase = activePhase;
  evidence.failureSubcheck = activeSubcheck;
  if (diagnosticPage && !diagnosticPage.isClosed()) {
    try {
      evidence.pageState = await diagnosticPage.evaluate(() => {
        const status = document.querySelector('#run-status');
        const frame = document.querySelector('#viewer-frame');
        const canvas = document.querySelector('#viewer-host canvas');
        const state = status ? { kind: String(status.dataset.kind || 'unknown').slice(0, 24), text: String(status.textContent || '').trim().slice(0, 320) } : null;
        const rect = element => {
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) };
        };
        return {
          path: location.pathname.slice(0, 240),
          solverId: new URL(location.href).searchParams.get('solver')?.slice(0, 80) || null,
          status: state,
          runDisabled: Boolean(document.querySelector('#run-button')?.disabled),
          cancelDisabled: Boolean(document.querySelector('#cancel-button')?.disabled),
          rawOutputChars: Math.min(document.querySelector('#raw-output')?.textContent?.length || 0, 100000),
          viewer: { frame: rect(frame), canvas: rect(canvas) },
          cspViolations: (window.__solverCheckCspViolations || []).slice(0, 8),
        };
      });
    } catch { evidence.pageState = { unavailable: true }; }
  }
  evidence.browserDiagnostics = {
    pageErrors: browserSignals.pageErrors.slice(0, 8),
    consoleErrors: browserSignals.consoleErrors.slice(0, 8),
    externalRequestCount: browserSignals.externalRequests.length,
    sameOriginFailures: browserSignals.sameOriginFailures.slice(0, 8),
    cspViolations: Array.isArray(evidence.pageState?.cspViolations) ? evidence.pageState.cspViolations.slice(0, 8) : [],
  };
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
  save();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && evidence.state !== 'passed') {
  console.error(evidence.failure?.message || 'solver browser check failed');
}
