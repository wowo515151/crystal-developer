import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';

// This focused verifier exercises one retained ioChem-BD record through the
// published DataViewer controls. It never calls the ioChem provider.
assertHostedEnvironment();
const pagesUrl = process.env.PAGES_URL || null;
const moOnlyCandidate = process.env.IOCHEM_MO_ONLY_STAGED === 'true';
assert.ok(!moOnlyCandidate || pagesUrl === null,
  'staged MO-only mode is limited to a local packaged candidate and cannot be used as deployed acceptance');
const expectedCommit = process.env.EXPECTED_SOURCE_COMMIT;
assert.match(expectedCommit || '', /^[a-f0-9]{40}$/iu, 'PAGES verification requires EXPECTED_SOURCE_COMMIT');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
if (process.env.GITHUB_SHA) assert.equal(expectedCommit, process.env.GITHUB_SHA.toLowerCase(), 'expected source commit must match the Actions checkout');
if (pagesUrl) {
  const pagesBase = new URL(pagesUrl);
  assert.equal(pagesBase.protocol, 'https:');
  assert.equal(pagesBase.origin, 'https://wowo515151.github.io');
  assert.equal(pagesBase.pathname.replace(/\/+$/u, ''), '/crystal-developer');
  assert.equal(pagesBase.username + pagesBase.password + pagesBase.search + pagesBase.hash, '');
}
const browserChannel = process.env.BROWSER_CHANNEL || null;
assert.ok(browserChannel === null || browserChannel === 'chrome', 'BROWSER_CHANNEL only permits the preinstalled Chrome channel');

const { chromium } = await import('playwright');
const DATASET_MO = 'iochem-pubchem-000010270-stored-mos';
const DATASET_DENSITY = 'iochem-pubchem-000010270-density';
const FIELD_MO57 = 'source-mo-57';
const FIELD_MO58 = 'source-mo-58';
const FIELD_DENSITY = 'source-total-density';
const SOURCE_ITEM_ID = '000010270';
const MAX_EVIDENCE_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_EXPORT_BYTES = 32 * 1024 * 1024;
const BOHR_ANGSTROM = 0.529177210903;
const evidenceDir = path.resolve('dataviewer-evidence');
const imageDir = path.join(evidenceDir, 'spatial-molecular-images');
const evidencePath = path.join(evidenceDir, 'iochem-spatial-prototype.json');
const distRoot = path.resolve('dist');
const allowedImages = new Set([
  'iochem-mo57-visible.png',
  'iochem-mo57-atoms-on.png',
  'iochem-structure-cancel-baseline.png',
  'iochem-structure-after-cancel.png',
  'iochem-mo58-visible.png',
  'iochem-density-visible.png',
  'iochem-mo58-mobile.png',
  'iochem-mo58-mobile-canvas.png',
]);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const evidence = {
  schema: 1, state: 'running', startedAt: new Date().toISOString(), baseUrl: null,
  originMode: pagesUrl ? 'deployed-pages' : moOnlyCandidate ? 'packaged-local-staged-mo-only-candidate' : 'packaged-local-dist',
  expectedSourceCommit: expectedCommit, repository: process.env.GITHUB_REPOSITORY,
  ref: process.env.GITHUB_REF || null, runId: process.env.GITHUB_RUN_ID || null,
  attempt: process.env.GITHUB_RUN_ATTEMPT || null, libraryManifest: null, stages: [], diagnostics: [], images: [], exports: [],
  limits: { recordIds: [SOURCE_ITEM_ID], moleculeLoads: moOnlyCandidate ? ['MO 57', 'MO 58'] : ['MO 57', 'MO 58', 'source density'], maxImages: allowedImages.size,
    maxImageBytes: MAX_EVIDENCE_IMAGE_BYTES, maxExportBytes: MAX_EXPORT_BYTES },
  limitations: ['One source record and its listed fields only; this is a focused prototype check, not a broad dataset matrix.',
    'Source coefficients are printed to five decimal places; this check verifies their stored-coefficient evaluation and source geometry binding, not the electronic-structure calculation.',
    'The generated MO CUBE is derived from stored coefficients and is not claimed to be an original provider CUBE.',
    ...(moOnlyCandidate ? ['This packaged candidate includes only stored molecular orbitals. The source density field is omitted after the current exact canonical request returned HTTP 403; no density UI success is claimed.'] : [])],
  densityAvailability: moOnlyCandidate ? {
    state: 'deferred-not-included',
    observation: { runId: '47363223037', httpStatus: 403, bytesRead: 0,
      requestPath: '/browse/bitstreams/870788fa-6055-4ecc-b24d-bee1b36e7b0e/download',
      requestedRange: { start: 0, end: 8_388_607, total: 10_314_028 } },
    sourceDensityClaim: false,
  } : null,
};
let browser;
let server;
let rootUrl;

function save() {
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
function serveLocalDist() {
  assert.ok(existsSync(path.join(distRoot, 'index.html')), 'packaged mode requires the already-built dist/index.html');
  const rootStat = lstatSync(distRoot);
  assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink(), 'packaged dist root must be an ordinary directory');
  server = createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname); }
    catch { response.writeHead(400).end(); return; }
    const relativeUrl = pathname.replace(/^\/+/, '').replace(/^crystal-developer\//u, '');
    const normalized = path.posix.normalize(relativeUrl || 'index.html');
    const relative = normalized.endsWith('/') ? `${normalized}index.html` : normalized;
    const target = path.resolve(distRoot, ...relative.split('/'));
    if (!['GET', 'HEAD'].includes(request.method || '') || normalized === '..' || normalized.startsWith('../')
      || relative.includes('\\') || !target.startsWith(distRoot + path.sep)) { response.writeHead(400).end(); return; }
    try {
      const stat = lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_EXPORT_BYTES) throw new Error('not a bounded ordinary file');
      const bytes = readFileSync(target), ext = path.extname(target).toLowerCase();
      const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.cube': 'text/plain', '.cub': 'text/plain', '.dx': 'text/plain', '.xyz': 'text/plain', '.gz': 'application/gzip', '.wasm': 'application/wasm', '.txt': 'text/plain' };
      response.writeHead(200, { 'content-type': `${types[ext] || 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store', 'content-length': bytes.length });
      if (request.method === 'HEAD') response.end(); else response.end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/crystal-developer/`)));
}
function recordStage(name, details = {}) {
  evidence.stages.push({ name, state: 'passed', at: new Date().toISOString(), ...details });
  save();
}
function saveImage(name, bytes) {
  assert.ok(allowedImages.has(name), `image name is outside this focused evidence budget: ${name}`);
  assert.ok(bytes.length > 0 && bytes.length <= MAX_EVIDENCE_IMAGE_BYTES, `${name} exceeds the PNG evidence size bound`);
  const metric = sceneInkMetrics(bytes, { region: { left: 0.12, right: 0.88, top: 0.12, bottom: 0.88 } });
  mkdirSync(imageDir, { recursive: true });
  writeFileSync(path.join(imageDir, name), bytes);
  const item = { name, bytes: bytes.length, sha256: sha256(bytes), sceneInk: metric };
  evidence.images.push(item); save();
  assert.ok(metric.sceneInkPixels > 80, `${name} viewer canvas is blank or has too little rendered scene ink`);
  return item;
}

function parseXyz(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').trim().split('\n');
  const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 512 && lines.length >= count + 2, 'exported source XYZ is malformed');
  const atoms = lines.slice(2, count + 2).map((line, index) => {
    const fields = line.trim().split(/\s+/u); const xyz = fields.slice(1, 4).map(Number);
    assert.ok(fields.length >= 4 && /^[A-Z][a-z]?$/u.test(fields[0]) && xyz.every(Number.isFinite), `XYZ atom ${index + 1} is invalid`);
    return { element: fields[0], positionAngstrom: xyz };
  });
  return { count, atoms };
}

function parseCube(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').trim().split('\n');
  assert.ok(lines.length >= 8, 'exported CUBE is truncated');
  const header = lines[2].trim().split(/\s+/u).map(Number);
  const atomCount = Math.abs(header[0]);
  assert.ok(Number.isSafeInteger(atomCount) && atomCount > 0 && atomCount <= 512 && header.slice(1, 4).every(Number.isFinite), 'CUBE atom/origin header is invalid');
  const dimensions = [], axes = []; let spatialUnits = null;
  for (let axis = 0; axis < 3; axis++) {
    const row = lines[3 + axis].trim().split(/\s+/u).map(Number);
    assert.ok(Number.isSafeInteger(row[0]) && row[0] !== 0 && row.slice(1, 4).every(Number.isFinite), `CUBE axis ${axis + 1} is invalid`);
    const axisUnits = row[0] < 0 ? 'angstrom' : 'bohr';
    if (spatialUnits !== null) assert.equal(axisUnits, spatialUnits, 'CUBE grid mixes coordinate units');
    spatialUnits = axisUnits;
    dimensions.push(Math.abs(row[0])); axes.push(row.slice(1, 4));
  }
  const atomScaleToAngstrom = spatialUnits === 'bohr' ? BOHR_ANGSTROM : 1;
  const atoms = lines.slice(6, 6 + atomCount).map((line, index) => {
    const row = line.trim().split(/\s+/u).map(Number);
    assert.ok(row.length >= 5 && Number.isSafeInteger(row[0]) && row[0] >= 1 && row[0] <= 118 && row.slice(2, 5).every(Number.isFinite), `CUBE atom ${index + 1} is invalid`);
    return { atomicNumber: row[0], positionAngstrom: row.slice(2, 5).map(value => value * atomScaleToAngstrom) };
  });
  const valueStart = 6 + atomCount;
  const values = lines.slice(valueStart).join(' ').trim().split(/\s+/u).filter(Boolean).map(Number);
  const voxelCount = dimensions.reduce((a, b) => a * b, 1);
  assert.ok(Number.isSafeInteger(voxelCount) && voxelCount > 0 && voxelCount <= 300_000, 'CUBE grid exceeds the interactive voxel cap');
  assert.equal(values.length, voxelCount, 'single-field CUBE value count does not match grid dimensions');
  assert.ok(values.every(Number.isFinite), 'CUBE contains nonfinite field values');
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  return { atomCount, origin: header.slice(1, 4), dimensions, axes, spatialUnits, atoms, voxelCount,
    min, max, values };
}

function assertFrameMatchesXyz(cube, xyz, label) {
  const symbols = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  assert.equal(cube.atomCount, xyz.count, `${label} CUBE/XYZ atom counts differ`);
  const deltas = cube.atoms.map((atom, index) => {
    assert.equal(symbols[atom.atomicNumber], xyz.atoms[index].element, `${label} atom ${index + 1} element/order differs`);
    const delta = atom.positionAngstrom.map((value, axis) => value - xyz.atoms[index].positionAngstrom[axis]);
    assert.ok(delta.every(Number.isFinite) && Math.max(...delta.map(Math.abs)) <= 2e-5, `${label} CUBE atom ${index + 1} does not match its own paired source geometry`);
    return Math.hypot(...delta);
  });
  return { atomCount: cube.atomCount, maxCoordinateDeltaAngstrom: Math.max(...deltas), frameSHA256: sha256(JSON.stringify(xyz.atoms)) };
}

function compareXyzFrames(left, right) {
  assert.equal(left.count, right.count, 'MO and density geometries have different atom counts');
  let maximumDeltaAngstrom = 0, sumSquared = 0;
  for (let atom = 0; atom < left.count; atom++) {
    assert.equal(left.atoms[atom].element, right.atoms[atom].element, `MO/density atom ${atom + 1} order differs`);
    for (let axis = 0; axis < 3; axis++) {
      const delta = Math.abs(left.atoms[atom].positionAngstrom[axis] - right.atoms[atom].positionAngstrom[axis]);
      maximumDeltaAngstrom = Math.max(maximumDeltaAngstrom, delta); sumSquared += delta * delta;
    }
  }
  const rmsCoordinateDeltaAngstrom = Math.sqrt(sumSquared / (left.count * 3));
  assert.ok(maximumDeltaAngstrom > 1e-3, 'the archived MO and deposited density source frames unexpectedly collapse to the same coordinates');
  return { maximumDeltaAngstrom, rmsCoordinateDeltaAngstrom };
}

async function exportBundle(page, label) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.locator('#orbital-export').click(),
  ]);
  const filePath = await download.path();
  assert.ok(filePath, `${label} export download did not produce a file`);
  const bytes = readFileSync(filePath);
  assert.ok(bytes.length > 0 && bytes.length <= MAX_EXPORT_BYTES, `${label} export exceeds its bounded inspection size`);
  let bundle;
  try { bundle = JSON.parse(bytes.toString('utf8')); }
  catch { assert.fail(`${label} export is not valid JSON`); }
  assert.equal(bundle.schema, 'crystal-developer.volume-field.v1');
  assert.ok(bundle.dataset?.geometry?.format === 'xyz' && bundle.dataset.geometry.units === 'angstrom', `${label} export omitted its paired XYZ geometry`);
  assert.ok(typeof bundle.originalText === 'string' && bundle.originalText.length > 0, `${label} export omitted the original source-bound CUBE text`);
  const cube = parseCube(bundle.originalText); const xyz = parseXyz(bundle.dataset.geometry.data);
  const frame = assertFrameMatchesXyz(cube, xyz, label);
  const entry = { label, bytes: bytes.length, sha256: sha256(bytes), datasetId: bundle.dataset.id,
    providerId: bundle.dataset.providerId, quantity: bundle.field.quantity, fieldId: bundle.field.id,
    sourceIndex: bundle.field.evaluator?.sourceIndex ?? bundle.field.orbitalIndex ?? null,
    occupancyMarker: bundle.field.occupancyMarker || null, mode: bundle.display.mode,
    units: bundle.grid.valueUnits, cubeDimensions: cube.dimensions, voxelCount: cube.voxelCount,
    min: cube.min, max: cube.max, spatialUnits: cube.spatialUnits, frame, cubeTextSHA256: sha256(bundle.originalText), geometryTextSHA256: sha256(bundle.dataset.geometry.data) };
  entry.sourceItemId = bundle.field.evaluator?.sourceItemId || bundle.dataset.source?.id || bundle.dataset.source?.recordId || null;
  entry.sourceOutputSHA256 = bundle.field.evaluator?.sourceOutputSHA256 || null;
  entry.cubeHeader = bundle.originalText.split(/\r?\n/u).slice(0, 2);
  if (label.startsWith('MO ')) assert.match(entry.cubeHeader[1], /source coefficient evaluation, no solver/iu,
    'stored MO export must clearly identify the generated coefficient-evaluation CUBE');
  evidence.exports.push(entry); save();
  return { bundle, cube, xyz, entry };
}

async function captureCanvas(page, name) {
  const canvas = page.locator('#viewer-host canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 10_000 });
  return saveImage(name, await canvas.screenshot());
}

async function selectField(page, datasetId, fieldId) {
  const dataset = page.locator('#orbital-dataset'); const field = page.locator('#orbital-field');
  await dataset.selectOption(datasetId);
  await field.waitFor({ state: 'visible' });
  await field.selectOption(fieldId);
  assert.equal(await dataset.inputValue(), datasetId, 'visible dataset control did not retain the selected source item');
  assert.equal(await field.inputValue(), fieldId, 'visible field control did not retain the selected source MO/field');
  assert.match(await dataset.locator('option:checked').innerText(), /C15H24.*ioChem/iu, 'visible dataset option must identify the ioChem molecule and formula');
  const fieldText = await field.locator('option:checked').innerText();
  if (fieldId === FIELD_MO57) assert.match(fieldText, /Source MO 57.*source occupancy marker O/iu, 'visible MO 57 control must retain its source index and occupied marker');
  if (fieldId === FIELD_MO58) assert.match(fieldText, /Source MO 58.*source occupancy marker V/iu, 'visible MO 58 control must retain its source index and virtual marker');
}

async function loadField(page, fieldId) {
  await page.locator('#orbital-load').click();
  await page.waitForFunction(({ id }) => {
    const message = document.querySelector('#orbital-message')?.textContent || '';
    const state = window.__dataViewer?.getState?.();
    return message.includes('loaded with its matching') && state?.orbital?.fieldId === id && state?.status === 'rendered';
  }, { id: fieldId }, { timeout: 90_000 });
  await page.waitForTimeout(120);
  const state = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(state.status, 'rendered');
  assert.equal(state.orbital.fieldId, fieldId);
  assert.equal(state.orbital.atomCount, 39);
  assert.equal(await page.locator('#viewer-host').getAttribute('data-status'), 'rendered');
  return state;
}

async function run() {
  rootUrl = pagesUrl
    ? new URL('/crystal-developer/', new URL(pagesUrl).origin).href
    : await serveLocalDist();
  evidence.baseUrl = rootUrl; save();
  browser = await chromium.launch({ headless: true, ...(browserChannel ? { channel: browserChannel } : {}), args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  evidence.browser = { channel: browserChannel || 'playwright-chromium', version: browser.version() }; save();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  page.setDefaultTimeout(15_000);
  const projectUrl = new URL('/crystal-developer/', new URL(rootUrl).origin);
  const pageUrl = new URL('dataviewer/', projectUrl).href;
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('#orbital-panel > summary').click();
  await page.waitForFunction(id => {
    const select = document.querySelector('#orbital-dataset');
    return select && Array.from(select.options).some(option => option.value === id);
  }, DATASET_MO, { timeout: 45_000 });

  // This bounded same-origin manifest read binds the normal visible controls
  // and their source assets; it does not query ioChem or another provider.
  const manifestUrl = new URL('orbitals/library.json', pageUrl).href;
  const manifestResponse = await page.request.get(manifestUrl, { timeout: 20_000, maxRedirects: 0 });
  assert.equal(manifestResponse.status(), 200, 'published source library manifest must load from the same-origin app');
  const manifestBytes = await manifestResponse.body();
  assert.ok(manifestBytes.length > 0 && manifestBytes.length <= 1_000_000, 'source library manifest exceeds its evidence bound');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const moDataset = manifest.datasets.find(item => item.id === DATASET_MO);
  const densityDataset = manifest.datasets.find(item => item.id === DATASET_DENSITY);
  assert.ok(moDataset, 'manifest lacks the exact reviewed ioChem MO dataset ID');
  if (moOnlyCandidate) {
    assert.equal(manifest.datasets.length, 1, 'MO-only candidate must omit the unacquired source density dataset');
    assert.equal(densityDataset, undefined, 'MO-only candidate must not fabricate or reuse density data');
  } else {
    assert.ok(densityDataset, 'full sample manifest lacks the source density dataset');
    assert.equal(densityDataset.formula, 'C15H24');
    assert.equal(densityDataset.geometry.units, 'angstrom');
  }
  assert.equal(moDataset.formula, 'C15H24');
  assert.match(String(moDataset.source?.id || moDataset.source?.recordId || ''), /000010270/u, 'MO dataset source item identity must match the reviewed ioChem record');
  if (densityDataset) assert.match(String(densityDataset.source?.id || densityDataset.source?.recordId || ''), /000010270/u, 'density dataset source item identity must match the reviewed ioChem record');
  assert.equal(moDataset.geometry.units, 'angstrom');
  const mo57 = moDataset.fields.find(field => field.id === FIELD_MO57);
  const mo58 = moDataset.fields.find(field => field.id === FIELD_MO58);
  const densityField = densityDataset?.fields.find(field => field.id === FIELD_DENSITY);
  assert.equal(mo57?.evaluator?.sourceIndex, 57); assert.equal(mo57?.occupancyMarker, 'O');
  assert.equal(mo58?.evaluator?.sourceIndex, 58); assert.equal(mo58?.occupancyMarker, 'V');
  if (!moOnlyCandidate) assert.ok(['electron-density', 'valence-electron-density'].includes(densityField?.quantity), 'deposited field quantity must remain a density quantity');
  evidence.libraryManifest = { url: manifestUrl, bytes: manifestBytes.length, sha256: sha256(manifestBytes), datasetCount: manifest.datasets.length,
    moDatasetId: moDataset.id, densityDatasetId: densityDataset?.id ?? null, formula: moDataset.formula,
    sourceItemId: String(moDataset.source?.id || moDataset.source?.recordId),
    moFields: [mo57, mo58].map(field => ({ id: field.id, sourceIndex: field.evaluator.sourceIndex, occupancyMarker: field.occupancyMarker,
      sourceItemId: field.evaluator.sourceItemId, sourceOutputSHA256: field.evaluator.sourceOutputSHA256 })),
    densityField: densityField ? { id: densityField.id, quantity: densityField.quantity, units: densityField.units } : null };
  save();

  await selectField(page, DATASET_MO, FIELD_MO57);
  const state57 = await loadField(page, FIELD_MO57);
  assert.equal(state57.orbital.datasetId, DATASET_MO); assert.equal(state57.orbital.providerId, moDataset.providerId);
  assert.ok(state57.orbital.min < 0 && state57.orbital.max > 0, 'MO 57 must retain signed values');
  assert.equal(state57.orbital.surfaceCount, 2, 'signed MO 57 must render both phase surfaces');
  evidence.diagnostics.push({ name: 'mo57-before-atoms-hidden', status: await page.locator('#viewer-host').getAttribute('data-status'),
    message: await page.locator('#orbital-message').innerText(), atomsVisible: await page.locator('#orbital-show-atoms').isChecked(),
    orbital: state57.orbital }); save();
  if (moOnlyCandidate) await captureCanvas(page, 'iochem-mo57-atoms-on.png');
  await page.locator('#orbital-show-atoms').uncheck();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const afterMo57Hide = await page.evaluate(() => ({ state: window.__dataViewer.getState(),
    status: document.querySelector('#viewer-host')?.getAttribute('data-status'), message: document.querySelector('#orbital-message')?.textContent || '',
    atomsVisible: document.querySelector('#orbital-show-atoms')?.checked ?? null }));
  evidence.diagnostics.push({ name: 'mo57-after-atoms-hidden', ...afterMo57Hide }); save();
  assert.match(await page.locator('#orbital-provenance').innerText(), /Source MO 57/iu);
  const image57 = await captureCanvas(page, 'iochem-mo57-visible.png');
  recordStage('visible-source-mo57-loaded', { fieldId: FIELD_MO57, sourceIndex: 57, occupancyMarker: 'O',
    datasetId: state57.orbital.datasetId, providerId: state57.orbital.providerId, sourceRecordId: state57.orbital.sourceRecordId,
    atomCount: state57.atomCount, signedRange: { min: state57.orbital.min, max: state57.orbital.max },
    phaseSurfaceCount: state57.orbital.surfaceCount, visibleProvenance: await page.locator('#orbital-provenance').innerText(), image: image57 });
  const export57 = await exportBundle(page, 'MO 57');
  assert.equal(export57.entry.sourceIndex, 57); assert.equal(export57.entry.occupancyMarker, 'O');
  assert.equal(export57.entry.sourceItemId, mo57.evaluator.sourceItemId); assert.equal(export57.entry.sourceOutputSHA256, mo57.evaluator.sourceOutputSHA256);
  assert.ok(export57.entry.min < 0 && export57.entry.max > 0, 'MO 57 exported CUBE must contain both signs');
  recordStage('mo57-export-binds-source-grid-and-input-geometry', { export: export57.entry });

  // Switching fields clears the current field by design. Start an MO 58 load,
  // supersede it back to MO 57, and prove no late MO 58 field commits over the
  // visible structure-only scene.
  await page.locator('#orbital-field').selectOption(FIELD_MO58);
  await page.locator('#orbital-show-atoms').check();
  const cancelBaseline = await captureCanvas(page, 'iochem-structure-cancel-baseline.png');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(() => document.querySelector('#orbital-message')?.textContent === 'Verifying and loading the source volume…', null, { timeout: 5_000 });
  await page.locator('#orbital-field').selectOption(FIELD_MO57);
  await page.waitForTimeout(250);
  const afterCancel = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(afterCancel.orbital.datasetId, null);
  assert.equal(afterCancel.orbital.fieldId, null, 'superseded MO 58 must not commit after selection changed');
  assert.equal(afterCancel.status, 'rendered');
  const cancelImage = await captureCanvas(page, 'iochem-structure-after-cancel.png');
  assert.equal(cancelImage.sha256, cancelBaseline.sha256, 'superseded evaluation must not add a late field to the cleared structure scene');
  recordStage('superseded-mo58-load-aborted-with-no-stale-volume-commit', { selectedFieldAfterCancel: await page.locator('#orbital-field').inputValue(),
    activeFieldAfterCancel: afterCancel.orbital.fieldId, state: afterCancel.status, cancellationBaseline: cancelBaseline, noLateCommitImage: cancelImage,
    visibleMessageAfterCancel: await page.locator('#orbital-message').innerText() });

  await page.locator('#orbital-field').selectOption(FIELD_MO58);
  const state58 = await loadField(page, FIELD_MO58);
  assert.equal(state58.orbital.datasetId, DATASET_MO); assert.equal(state58.orbital.fieldId, FIELD_MO58);
  assert.ok(state58.orbital.min < 0 && state58.orbital.max > 0, 'MO 58 must retain signed values');
  assert.equal(state58.orbital.surfaceCount, 2, 'signed MO 58 must render both phase surfaces');
  await page.locator('#orbital-show-atoms').uncheck();
  assert.match(await page.locator('#orbital-provenance').innerText(), /Source MO 58/iu);
  const image58 = await captureCanvas(page, 'iochem-mo58-visible.png');
  assert.notEqual(image58.sha256, image57.sha256, 'MO 58 must visibly replace MO 57');
  recordStage('visible-source-mo58-replaces-mo57', { fieldId: FIELD_MO58, sourceIndex: 58, occupancyMarker: 'V',
    datasetId: state58.orbital.datasetId, providerId: state58.orbital.providerId, sourceRecordId: state58.orbital.sourceRecordId,
    atomCount: state58.atomCount, signedRange: { min: state58.orbital.min, max: state58.orbital.max },
    phaseSurfaceCount: state58.orbital.surfaceCount, visibleProvenance: await page.locator('#orbital-provenance').innerText(), image: image58 });
  const export58 = await exportBundle(page, 'MO 58');
  assert.equal(export58.entry.sourceIndex, 58); assert.equal(export58.entry.occupancyMarker, 'V');
  assert.equal(export58.entry.sourceItemId, mo58.evaluator.sourceItemId); assert.equal(export58.entry.sourceOutputSHA256, mo58.evaluator.sourceOutputSHA256);
  assert.ok(export58.entry.min < 0 && export58.entry.max > 0, 'MO 58 exported CUBE must contain both signs');
  recordStage('mo58-export-binds-source-grid-and-input-geometry', { export: export58.entry });

  if (!moOnlyCandidate) {
  await selectField(page, DATASET_DENSITY, FIELD_DENSITY);
  const densityState = await loadField(page, FIELD_DENSITY);
  assert.equal(densityState.orbital.datasetId, DATASET_DENSITY);
  assert.equal(densityState.orbital.fieldId, FIELD_DENSITY);
  assert.ok(densityState.orbital.min >= 0, 'deposited total density field must remain nonnegative');
  await page.locator('#orbital-show-atoms').uncheck();
  await page.locator('#orbital-mode').selectOption('cloud');
  await page.waitForFunction(() => /volumetric cloud/iu.test(document.querySelector('#orbital-message')?.textContent || ''), null, { timeout: 20_000 });
  const densityImage = await captureCanvas(page, 'iochem-density-visible.png');
  recordStage('deposited-source-density-rendered-with-own-dataset', { fieldId: FIELD_DENSITY, quantity: densityField.quantity,
    datasetId: densityState.orbital.datasetId, providerId: densityState.orbital.providerId,
    sourceRecordId: densityState.orbital.sourceRecordId, atomCount: densityState.atomCount,
    range: { min: densityState.orbital.min, max: densityState.orbital.max }, displayMode: 'cloud', atomsVisible: false, image: densityImage,
    visibleProvenance: await page.locator('#orbital-provenance').innerText() });
  const densityExport = await exportBundle(page, 'source density');
  assert.equal(densityExport.entry.fieldId, FIELD_DENSITY);
  const frameDelta = compareXyzFrames(export58.xyz, densityExport.xyz);
  const frameComparison = { mo57: export57.entry.frame, mo58: export58.entry.frame,
    density: densityExport.entry.frame, coordinateDeltaAngstrom: frameDelta, independentlyDifferentFrame: true };
  evidence.frameComparison = frameComparison; save();
  recordStage('density-export-retains-independent-source-frame', { export: densityExport.entry, frameComparison });
  } else {
    recordStage('density-source-explicitly-not-included-in-mo-only-candidate', {
      status: evidence.densityAvailability, imageNotCaptured: true,
    });
  }

  await selectField(page, DATASET_MO, FIELD_MO58);
  const mobileState = await loadField(page, FIELD_MO58);
  await page.locator('#orbital-show-atoms').check();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(150);
  const mobileLayout = await page.evaluate(() => ({ width: innerWidth,
    documentWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    viewer: document.querySelector('#viewer-host')?.getBoundingClientRect().toJSON(),
    dataset: document.querySelector('#orbital-dataset')?.getBoundingClientRect().toJSON(),
    field: document.querySelector('#orbital-field')?.getBoundingClientRect().toJSON() }));
  assert.ok(mobileLayout.documentWidth <= mobileLayout.width + 1, 'mobile electronic UI must not overflow horizontally');
  assert.ok(mobileLayout.viewer?.width > 0 && mobileLayout.dataset?.width > 0 && mobileLayout.field?.width > 0, 'mobile viewer and source controls must remain visible');
  const mobileScreenshot = await page.screenshot({ fullPage: true });
  assert.ok(mobileScreenshot.length > 0 && mobileScreenshot.length <= MAX_EVIDENCE_IMAGE_BYTES, 'mobile screenshot is empty or exceeds its byte bound');
  mkdirSync(imageDir, { recursive: true }); writeFileSync(path.join(imageDir, 'iochem-mo58-mobile.png'), mobileScreenshot);
  const mobileImage = { name: 'iochem-mo58-mobile.png', bytes: mobileScreenshot.length, sha256: sha256(mobileScreenshot) };
  evidence.images.push(mobileImage); save();
  const mobileCanvasImage = await captureCanvas(page, 'iochem-mo58-mobile-canvas.png');
  recordStage('mobile-mo58-controls-and-viewer-visible', { sourceIndex: 58, fieldId: FIELD_MO58,
    datasetId: mobileState.orbital.datasetId, layout: mobileLayout, image: mobileImage, canvas: mobileCanvasImage });

  evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString(); save();
}

try {
  await run();
} catch (error) {
  evidence.state = 'failed'; evidence.finishedAt = new Date().toISOString();
  evidence.error = { name: error?.name || 'Error', message: error?.message || String(error), stack: String(error?.stack || '').split('\n').slice(0, 8) };
  save();
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
