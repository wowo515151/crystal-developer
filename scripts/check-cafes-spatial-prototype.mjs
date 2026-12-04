import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';

// One-case local orbital-library UI proof for the retained CAFES-QM9 CH4
// sample. This is a library-control trial, not a provider-search/client proof.
const config = Object.freeze({
  sourceId: process.env.CAFES_SOURCE_ID || 'cafes-qm9-spatial',
  moleculeId: process.env.CAFES_MOLECULE_ID || 'qm9_000001',
  sampleId: process.env.CAFES_SAMPLE_ID || 'qm9_000001:frame-000217',
  datasetId: process.env.CAFES_DATASET_ID || 'cafes-qm9-000001-frame-000217',
  occupiedFieldId: process.env.CAFES_OCCUPIED_FIELD_ID || 'rhf-mo-5',
  virtualFieldId: process.env.CAFES_VIRTUAL_FIELD_ID || 'rhf-mo-6',
  densityFieldId: process.env.CAFES_DENSITY_FIELD_ID || 'ccsd-density',
  expectedCommit: process.env.EXPECTED_SOURCE_COMMIT || '',
  pagesUrl: process.env.PAGES_URL || null,
  browserChannel: process.env.BROWSER_CHANNEL || null,
  outputDir: path.resolve(process.env.CAFES_SPATIAL_EVIDENCE_DIR || 'dataviewer-evidence'),
});

const SOURCE_RECORD_ID = process.env.CAFES_SOURCE_RECORD_ID || '23068308';
const GRID_VALUE_UNITS = Object.freeze({ orbital: 'bohr^-3/2', density: 'electron/bohr^3' });
const MO_EVALUATOR = 'stored-qh9-rhf-mo';
const DENSITY_EVALUATOR = 'stored-qh9-ccsd-density';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_EXPORT_BYTES = 32 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1_000_000;
const BOHR_ANGSTROM = 0.529177210903;
const imageDir = path.join(config.outputDir, 'cafes-spatial-images');
const evidencePath = path.join(config.outputDir, 'cafes-spatial-prototype.json');
const distRoot = path.resolve('dist');
const allowedImages = new Set([
  'cafes-rhf-mo5-atoms-on.png',
  'cafes-rhf-mo5-phase.png',
  'cafes-rhf-mo6-phase.png',
  'cafes-ccsd-density-surface.png',
  'cafes-structure-cancel-baseline.png',
  'cafes-structure-after-cancel.png',
  'cafes-mo6-mobile.png',
  'cafes-mo6-mobile-canvas.png',
]);
const sha256 = value => createHash('sha256').update(value).digest('hex');

const evidence = {
  schema: 1,
  kind: 'cafes-qm9-one-sample-spatial-ui-proof',
  state: 'running',
  startedAt: new Date().toISOString(),
  sourceIdentity: { sourceId: config.sourceId, sourceRecordId: SOURCE_RECORD_ID,
    moleculeId: config.moleculeId, sampleId: config.sampleId, datasetId: config.datasetId },
  fieldIds: { occupied: config.occupiedFieldId, virtual: config.virtualFieldId, density: config.densityFieldId },
  originMode: config.pagesUrl ? 'deployed-pages-library-controls' : 'packaged-local-dist-library-controls',
  expectedSourceCommit: config.expectedCommit || null,
  repository: process.env.GITHUB_REPOSITORY || null,
  ref: process.env.GITHUB_REF || null,
  runId: process.env.GITHUB_RUN_ID || null,
  attempt: process.env.GITHUB_RUN_ATTEMPT || null,
  browser: null,
  libraryManifest: null,
  stages: [],
  diagnostics: [],
  images: [],
  exports: [],
  limits: { sampleIds: [config.sampleId], fieldIds: [config.occupiedFieldId, config.virtualFieldId, config.densityFieldId],
    maxImages: allowedImages.size, maxImageBytes: MAX_IMAGE_BYTES, maxExportBytes: MAX_EXPORT_BYTES,
    maxManifestBytes: MAX_MANIFEST_BYTES },
  limitations: [
    'One retained CH4 sample and its two named RHF MOs plus one source CCSD density field; this is not a broad CAFES dataset matrix.',
    'This exercises the local source-attributed library controls. It does not claim a CAFES live-provider search/card or API integration.',
    'MO grids are evaluated from stored source coefficients; the CCSD density is evaluated from the retained source 1-RDM. No solver, SCF, optimization, or new source download is run.',
    'The run checks rendering, attribution, geometry binding, and export structure. It does not independently validate the source electronic-structure calculation.',
  ],
};

let browser;
let server;
let currentStage = 'initialize';

function save() {
  mkdirSync(config.outputDir, { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}

function stage(name, details = {}) {
  currentStage = name;
  evidence.stages.push({ name, state: 'passed', at: new Date().toISOString(), ...details });
  save();
}

function recordDiagnostic(name, details = {}) {
  evidence.diagnostics.push({ name, at: new Date().toISOString(), ...details });
  save();
}

function captureImage(name, bytes) {
  assert.ok(allowedImages.has(name), `image name is outside this one-case evidence budget: ${name}`);
  assert.ok(bytes.length > 0 && bytes.length <= MAX_IMAGE_BYTES, `${name} exceeds the bounded PNG size`);
  const metric = sceneInkMetrics(bytes, { region: { left: 0.12, right: 0.88, top: 0.12, bottom: 0.88 } });
  mkdirSync(imageDir, { recursive: true });
  writeFileSync(path.join(imageDir, name), bytes);
  const item = { name, bytes: bytes.length, sha256: sha256(bytes), sceneInk: metric };
  evidence.images.push(item);
  save(); // Keep the image and its metrics even if the rendered-scene assertion fails.
  assert.ok(metric.sceneInkPixels > 80, `${name} is blank or has too little rendered scene ink`);
  return item;
}

function parseXyz(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').trim().split('\n');
  const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 512 && lines.length >= count + 2,
    'exported paired source XYZ is malformed');
  const atoms = lines.slice(2, count + 2).map((line, index) => {
    const fields = line.trim().split(/\s+/u);
    const xyz = fields.slice(1, 4).map(Number);
    assert.ok(fields.length >= 4 && /^[A-Z][a-z]?$/u.test(fields[0]) && xyz.every(Number.isFinite),
      `exported source XYZ atom ${index + 1} is invalid`);
    return { element: fields[0], positionAngstrom: xyz };
  });
  return { count, atoms };
}

function parseCube(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').trim().split('\n');
  assert.ok(lines.length >= 8, 'exported CUBE is truncated');
  const atomHeader = lines[2].trim().split(/\s+/u).map(Number);
  const atomCount = Math.abs(atomHeader[0]);
  assert.ok(Number.isSafeInteger(atomCount) && atomCount > 0 && atomCount <= 512
    && atomHeader.slice(1, 4).every(Number.isFinite), 'CUBE atom/origin header is invalid');
  const dimensions = [], axes = [];
  let spatialUnits = null;
  for (let axis = 0; axis < 3; axis++) {
    const row = lines[3 + axis].trim().split(/\s+/u).map(Number);
    assert.ok(Number.isSafeInteger(row[0]) && row[0] !== 0 && row.slice(1, 4).every(Number.isFinite),
      `CUBE axis ${axis + 1} is invalid`);
    const currentUnits = row[0] < 0 ? 'angstrom' : 'bohr';
    if (spatialUnits !== null) assert.equal(currentUnits, spatialUnits, 'CUBE grid mixes coordinate units');
    spatialUnits = currentUnits;
    dimensions.push(Math.abs(row[0]));
    axes.push(row.slice(1, 4));
  }
  const spatialScale = spatialUnits === 'bohr' ? BOHR_ANGSTROM : 1;
  const atoms = lines.slice(6, 6 + atomCount).map((line, index) => {
    const row = line.trim().split(/\s+/u).map(Number);
    assert.ok(row.length >= 5 && Number.isSafeInteger(row[0]) && row[0] >= 1 && row[0] <= 118
      && row.slice(2, 5).every(Number.isFinite), `CUBE atom ${index + 1} is invalid`);
    return { atomicNumber: row[0], positionAngstrom: row.slice(2, 5).map(value => value * spatialScale) };
  });
  const valueStart = 6 + atomCount;
  const values = lines.slice(valueStart).join(' ').trim().split(/\s+/u).filter(Boolean).map(Number);
  const voxelCount = dimensions.reduce((a, b) => a * b, 1);
  assert.ok(Number.isSafeInteger(voxelCount) && voxelCount > 0 && voxelCount <= 300_000,
    'CUBE exceeds the interactive voxel limit');
  assert.equal(values.length, voxelCount, 'CUBE scalar count does not match grid dimensions');
  assert.ok(values.every(Number.isFinite), 'CUBE contains nonfinite scalar values');
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  return { atomCount, origin: atomHeader.slice(1, 4), dimensions, axes, spatialUnits, atoms,
    voxelCount, min, max, values, header: lines.slice(0, 2) };
}

function assertFrameMatchesGeometry(cube, xyz, label) {
  const symbols = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  assert.equal(cube.atomCount, xyz.count, `${label} CUBE/XYZ atom counts differ`);
  const deltas = cube.atoms.map((atom, index) => {
    assert.equal(symbols[atom.atomicNumber], xyz.atoms[index].element, `${label} CUBE atom ${index + 1} element/order differs`);
    const delta = atom.positionAngstrom.map((value, axis) => value - xyz.atoms[index].positionAngstrom[axis]);
    assert.ok(delta.every(Number.isFinite) && Math.max(...delta.map(Math.abs)) <= 2e-5,
      `${label} CUBE atom ${index + 1} does not match the paired CAFES frame`);
    return Math.hypot(...delta);
  });
  return { atomCount: cube.atomCount, maxCoordinateDeltaAngstrom: Math.max(...deltas),
    frameSHA256: sha256(JSON.stringify(xyz.atoms)) };
}

function identityOf(dataset) {
  return {
    moleculeId: dataset?.source?.moleculeId || dataset?.source?.id || dataset?.provenance?.moleculeId || null,
    sampleId: dataset?.source?.sampleId || dataset?.provenance?.sampleId || dataset?.geometry?.sampleId || null,
    sourceRecordId: dataset?.source?.recordId || dataset?.source?.id || null,
    providerId: dataset?.providerId || dataset?.source?.providerId || null,
  };
}

function validateEnvironment() {
  assertHostedEnvironment();
  assert.match(config.expectedCommit, /^[a-f0-9]{40}$/iu, 'EXPECTED_SOURCE_COMMIT must identify the reviewed source commit');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  if (process.env.GITHUB_SHA) assert.equal(config.expectedCommit, process.env.GITHUB_SHA.toLowerCase());
  assert.ok(config.browserChannel === null || config.browserChannel === 'chrome', 'BROWSER_CHANNEL only permits preinstalled Chrome');
  if (config.pagesUrl) {
    const pagesBase = new URL(config.pagesUrl);
    assert.equal(pagesBase.protocol, 'https:');
    assert.equal(pagesBase.origin, 'https://wowo515151.github.io');
    assert.equal(pagesBase.pathname.replace(/\/+$/u, ''), '/crystal-developer');
    assert.equal(pagesBase.username + pagesBase.password + pagesBase.search + pagesBase.hash, '');
  }
}

function serveLocalDist() {
  assert.ok(existsSync(path.join(distRoot, 'index.html')), 'packaged mode requires the already-built dist/index.html');
  const rootStat = lstatSync(distRoot);
  assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink(), 'dist root must be an ordinary directory');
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
      const bytes = readFileSync(target);
      const ext = path.extname(target).toLowerCase();
      const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css',
        '.json': 'application/json', '.cube': 'text/plain', '.cub': 'text/plain', '.dx': 'text/plain',
        '.xyz': 'text/plain', '.gz': 'application/gzip' };
      response.writeHead(200, { 'content-type': `${types[ext] || 'application/octet-stream'}; charset=utf-8`,
        'cache-control': 'no-store', 'content-length': bytes.length });
      if (request.method === 'HEAD') response.end(); else response.end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () =>
    resolve(`http://127.0.0.1:${server.address().port}/crystal-developer/`)));
}

async function captureCanvas(page, name) {
  const canvas = page.locator('#viewer-host canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 10_000 });
  return captureImage(name, await canvas.screenshot());
}

async function loadField(page, fieldId) {
  currentStage = `load-${fieldId}`;
  await page.locator('#orbital-load').click();
  await page.waitForFunction(({ id }) => {
    const message = document.querySelector('#orbital-message')?.textContent || '';
    const state = window.__dataViewer?.getState?.();
    return message.includes('loaded with its matching') && state?.orbital?.fieldId === id && state?.status === 'rendered';
  }, { id: fieldId }, { timeout: 90_000 });
  const state = await page.evaluate(() => window.__dataViewer.getState());
  assert.equal(state.status, 'rendered', `${fieldId} should finish in rendered state`);
  assert.equal(state.orbital.fieldId, fieldId);
  assert.equal(state.orbital.datasetId, config.datasetId);
  assert.equal(state.orbital.providerId, config.sourceId);
  assert.equal(state.orbital.atomCount, 5, `${fieldId} must retain the five-atom CH4 frame`);
  assert.equal(await page.locator('#viewer-host').getAttribute('data-status'), 'rendered');
  recordDiagnostic(`loaded-${fieldId}`, { state });
  return state;
}

async function selectField(page, manifestDataset, fieldId) {
  const dataset = page.locator('#orbital-dataset');
  const field = page.locator('#orbital-field');
  if (await dataset.inputValue() !== config.datasetId) await dataset.selectOption(config.datasetId);
  await field.waitFor({ state: 'visible' });
  await field.selectOption(fieldId);
  assert.equal(await dataset.inputValue(), config.datasetId, 'visible dataset control must retain the CAFES sample');
  assert.equal(await field.inputValue(), fieldId, 'visible field control must retain the selected field ID');
  const datasetText = await dataset.locator('option:checked').innerText();
  assert.match(datasetText, /qm9_000001|CH4/u, 'visible dataset option must identify the CAFES sample');
  const fieldText = await field.locator('option:checked').innerText();
  const fieldMetadata = manifestDataset.fields.find(item => item.id === fieldId);
  if (fieldId === config.occupiedFieldId) {
    assert.match(fieldText, /RHF MO 5.*source occupation 2.*Hartree/iu);
    assert.equal(fieldMetadata.evaluator.type, MO_EVALUATOR);
    assert.equal(fieldMetadata.evaluator.sourceIndex, 5);
    assert.equal(fieldMetadata.sourceOccupation, 2);
    assert.equal(fieldMetadata.units, GRID_VALUE_UNITS.orbital);
  } else if (fieldId === config.virtualFieldId) {
    assert.match(fieldText, /RHF MO 6.*source occupation 0.*Hartree/iu);
    assert.equal(fieldMetadata.evaluator.type, MO_EVALUATOR);
    assert.equal(fieldMetadata.evaluator.sourceIndex, 6);
    assert.equal(fieldMetadata.sourceOccupation, 0);
    assert.equal(fieldMetadata.units, GRID_VALUE_UNITS.orbital);
  } else if (fieldId === config.densityFieldId) {
    assert.match(fieldText, /electron-density.*electron\/bohr\^3/iu);
    assert.equal(fieldMetadata.evaluator.type, DENSITY_EVALUATOR);
    assert.equal(fieldMetadata.quantity, 'electron-density');
    assert.equal(fieldMetadata.units, GRID_VALUE_UNITS.density);
  }
  recordDiagnostic(`selected-${fieldId}`, { datasetId: await dataset.inputValue(), datasetText, fieldId,
    fieldText, selectedMode: await page.locator('#orbital-mode').inputValue() });
}

async function exportCurrentField(page, fieldId, manifestDataset) {
  currentStage = `export-${fieldId}`;
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15_000 }),
    page.locator('#orbital-export').click(),
  ]);
  const filePath = await download.path();
  assert.ok(filePath, `${fieldId} export did not produce a file`);
  const bytes = readFileSync(filePath);
  assert.ok(bytes.length > 0 && bytes.length <= MAX_EXPORT_BYTES, `${fieldId} export exceeds its size limit`);
  const entry = { fieldId, bytes: bytes.length, sha256: sha256(bytes), fileName: download.suggestedFilename() };
  evidence.exports.push(entry);
  save(); // Persist even if subsequent parsing/binding assertions fail.
  const bundle = JSON.parse(bytes.toString('utf8'));
  assert.equal(bundle.schema, 'crystal-developer.volume-field.v1');
  assert.equal(bundle.dataset?.id, config.datasetId);
  assert.equal(bundle.dataset?.providerId, config.sourceId);
  const identity = identityOf(bundle.dataset);
  assert.equal(identity.moleculeId, config.moleculeId);
  assert.equal(identity.sampleId, config.sampleId);
  assert.equal(identity.sourceRecordId, SOURCE_RECORD_ID);
  assert.equal(bundle.dataset?.geometry?.format, 'xyz');
  assert.equal(bundle.dataset?.geometry?.units, 'angstrom');
  assert.equal(bundle.dataset?.geometry?.sampleId, config.sampleId);
  assert.equal(bundle.dataset?.geometry?.frameSHA256, manifestDataset.geometry.frameSHA256);
  assert.equal(typeof bundle.originalText, 'string');
  assert.ok(bundle.originalText.length > 0);
  const cube = parseCube(bundle.originalText);
  const xyz = parseXyz(bundle.dataset.geometry.data);
  const frame = assertFrameMatchesGeometry(cube, xyz, fieldId);
  assert.equal(xyz.count, 5);
  assert.equal(cube.spatialUnits, 'bohr');
  assert.ok(cube.dimensions.every(dimension => dimension >= 2));
  assert.ok(cube.values.length === cube.voxelCount);
  const field = bundle.field;
  const evaluator = field?.evaluator;
  assert.equal(field?.id, fieldId);
  assert.equal(field?.evaluator?.sourceSampleId, config.sampleId);
  assert.equal(field?.evaluator?.sourceShardSHA256?.toLowerCase(), manifestDataset.fields.find(item => item.id === fieldId).evaluator.sourceShardSHA256.toLowerCase());
  assert.equal(field?.evaluator?.geometryFrameSHA256?.toLowerCase(), manifestDataset.geometry.frameSHA256.toLowerCase());
  if (fieldId === config.occupiedFieldId || fieldId === config.virtualFieldId) {
    const sourceIndex = fieldId === config.occupiedFieldId ? 5 : 6;
    const sourceOccupation = sourceIndex === 5 ? 2 : 0;
    assert.equal(field.quantity, 'orbital');
    assert.equal(bundle.grid?.valueUnits, GRID_VALUE_UNITS.orbital);
    assert.equal(evaluator?.type, MO_EVALUATOR);
    assert.equal(evaluator?.sourceIndex, sourceIndex);
    assert.equal(field.sourceOccupation, sourceOccupation);
    assert.ok(Number.isFinite(field.sourceEigenvalue));
    assert.equal(field.sourceEnergyUnits, 'Hartree');
    assert.equal(field.sourceSpinInfo, manifestDataset.fields.find(item => item.id === fieldId).sourceSpinInfo);
    assert.equal(field.sourceSpinInfo, manifestDataset.source.spinSemantics);
    assert.ok(cube.min < 0 && cube.max > 0, `${fieldId} must preserve signed phase values`);
    assert.match(cube.header[1], new RegExp(`RHF MO ${sourceIndex}.*occupation ${sourceOccupation}.*Hartree.*no solver`, 'iu'));
    entry.sourceIndex = sourceIndex;
    entry.sourceOccupation = sourceOccupation;
    entry.sourceEigenvalueHartree = field.sourceEigenvalue;
  } else {
    assert.equal(fieldId, config.densityFieldId);
    assert.equal(field.quantity, 'electron-density');
    assert.equal(bundle.grid?.valueUnits, GRID_VALUE_UNITS.density);
    assert.equal(evaluator?.type, DENSITY_EVALUATOR);
    assert.ok(cube.min >= 0, 'source CCSD density should remain nonnegative');
    assert.ok(cube.max > 0, 'source CCSD density grid should contain positive values');
    assert.match(cube.header[1], /source spin-summed unrelaxed CCSD 1-RDM.*electron\/bohr\^3.*no solver/iu);
    assert.match(cube.header[1], /no extra spin factor/iu);
    const convention = field.unitsBasis || field.densityConvention || bundle.dataset?.provenance?.description || bundle.dataset?.provenance || '';
    assert.match(String(convention), /spin-summed unrelaxed CCSD 1-RDM/i);
    entry.densityConvention = String(convention);
  }
  Object.assign(entry, { datasetId: bundle.dataset.id, providerId: bundle.dataset.providerId,
    quantity: field.quantity, units: bundle.grid.valueUnits, mode: bundle.display?.mode,
    cubeDimensions: cube.dimensions, voxelCount: cube.voxelCount, min: cube.min, max: cube.max,
    frame, cubeTextSHA256: sha256(bundle.originalText), geometryTextSHA256: sha256(bundle.dataset.geometry.data),
    sourceSampleId: evaluator.sourceSampleId, sourceMoleculeId: evaluator.sourceItemId,
    sourceShardSHA256: evaluator.sourceShardSHA256, geometryFrameSHA256: evaluator.geometryFrameSHA256,
    cubeHeader: cube.header });
  save();
  return { bundle, cube, xyz, entry };
}

function validateManifest(manifest) {
  assert.ok(manifest && Array.isArray(manifest.datasets), 'CAFES source library manifest is malformed');
  const dataset = manifest.datasets.find(item => item.id === config.datasetId);
  assert.ok(dataset, `library manifest is missing ${config.datasetId}`);
  assert.equal(dataset.providerId, config.sourceId);
  assert.equal(dataset.formula, 'CH4');
  const identity = identityOf(dataset);
  assert.equal(identity.moleculeId, config.moleculeId);
  assert.equal(identity.sampleId, config.sampleId);
  assert.equal(identity.sourceRecordId, SOURCE_RECORD_ID);
  assert.equal(dataset.geometry?.format, 'xyz');
  assert.equal(dataset.geometry?.units, 'angstrom');
  assert.equal(dataset.geometry?.sampleId, config.sampleId);
  assert.match(String(dataset.geometry?.frameSHA256 || ''), /^[a-f0-9]{64}$/iu);
  assert.equal(typeof dataset.geometry.data, 'string');
  const geometry = parseXyz(dataset.geometry.data);
  assert.equal(geometry.count, 5, 'qm9_000001 must retain one carbon and four hydrogen atoms');
  assert.equal(geometry.atoms.filter(atom => atom.element === 'C').length, 1);
  assert.equal(geometry.atoms.filter(atom => atom.element === 'H').length, 4);
  const fields = [config.occupiedFieldId, config.virtualFieldId, config.densityFieldId]
    .map(id => dataset.fields.find(field => field.id === id));
  assert.ok(fields.every(Boolean), 'manifest must contain both RHF MOs and the source CCSD density field');
  const [occupied, virtual, density] = fields;
  for (const [field, type] of [[occupied, MO_EVALUATOR], [virtual, MO_EVALUATOR], [density, DENSITY_EVALUATOR]]) {
    assert.equal(field.evaluator?.type, type);
    assert.equal(field.evaluator?.sourceItemId, config.moleculeId);
    assert.equal(field.evaluator?.sourceSampleId, config.sampleId);
    assert.equal(field.evaluator?.sourceShardSHA256?.toLowerCase(), String(dataset.source?.shardSHA256 || '').toLowerCase());
    assert.equal(field.evaluator?.geometryFrameSHA256?.toLowerCase(), dataset.geometry.frameSHA256.toLowerCase());
    assert.equal(field.evaluator?.aoConvention, 'qh9');
  }
  assert.equal(occupied.evaluator.sourceIndex, 5);
  assert.equal(occupied.sourceOccupation, 2);
  assert.equal(occupied.sourceSpinInfo, dataset.source?.spinSemantics);
  assert.equal(occupied.units, GRID_VALUE_UNITS.orbital);
  assert.ok(Number.isFinite(occupied.sourceEigenvalue));
  assert.equal(virtual.evaluator.sourceIndex, 6);
  assert.equal(virtual.sourceOccupation, 0);
  assert.equal(virtual.sourceSpinInfo, dataset.source?.spinSemantics);
  assert.equal(virtual.units, GRID_VALUE_UNITS.orbital);
  assert.ok(Number.isFinite(virtual.sourceEigenvalue));
  assert.equal(density.quantity, 'electron-density');
  assert.equal(density.units, GRID_VALUE_UNITS.density);
  assert.equal(density.defaultIsovalue, 0.03, 'density default is a viewer display threshold in its declared units');
  assert.match(String(density.unitsBasis || density.densityConvention || dataset.provenance?.description || ''), /CCSD 1-RDM/i);
  assert.match(String(density.unitsBasis || ''), /Viewer-chosen initial contour is 0\.03 electron\/bohr\^3 .*stored values and exports remain unchanged/iu);
  return { dataset, fields: { occupied, virtual, density }, geometry };
}

async function run() {
  validateEnvironment();
  let rootUrl;
  if (config.pagesUrl) rootUrl = new URL('/crystal-developer/', new URL(config.pagesUrl).origin).href;
  else rootUrl = await serveLocalDist();
  evidence.baseUrl = rootUrl;
  save();
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true, ...(config.browserChannel ? { channel: config.browserChannel } : {}) });
  evidence.browser = { channel: config.browserChannel || 'playwright-chromium', version: browser.version() };
  save();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  page.setDefaultTimeout(15_000);
  const pageUrl = new URL('dataviewer/', rootUrl).href;
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('#viewer-host canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => window.__dataViewer?.getState()?.status === 'rendered', null, { timeout: 30_000 });
  if (!(await page.locator('#orbital-panel').getAttribute('open'))) await page.locator('#orbital-panel > summary').click();
  await page.waitForFunction(id => {
    const select = document.querySelector('#orbital-dataset');
    return select && Array.from(select.options).some(option => option.value === id);
  }, config.datasetId, { timeout: 45_000 });

  // Same-origin static manifest inspection binds the normal visible library
  // options to one exact staged sample; no CAFES provider request is made.
  const manifestUrl = new URL('orbitals/library.json', pageUrl).href;
  assert.equal(new URL(manifestUrl).origin, new URL(pageUrl).origin);
  const response = await page.request.get(manifestUrl, { timeout: 20_000, maxRedirects: 0 });
  assert.equal(response.status(), 200, 'same-origin CAFES library manifest must load');
  const manifestBytes = await response.body();
  assert.ok(manifestBytes.length > 0 && manifestBytes.length <= MAX_MANIFEST_BYTES, 'library manifest exceeds its evidence bound');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const validated = validateManifest(manifest);
  evidence.libraryManifest = { url: manifestUrl, bytes: manifestBytes.length, sha256: sha256(manifestBytes),
    datasetCount: manifest.datasets.length, datasetId: validated.dataset.id, providerId: validated.dataset.providerId,
    formula: validated.dataset.formula, source: validated.dataset.source,
    geometry: { format: validated.dataset.geometry.format, units: validated.dataset.geometry.units,
      atomCount: validated.geometry.count, frameSHA256: validated.dataset.geometry.frameSHA256 },
    fields: Object.fromEntries(Object.entries(validated.fields).map(([key, field]) => [key, {
      id: field.id, quantity: field.quantity, units: field.units, evaluator: field.evaluator,
      sourceOccupation: field.sourceOccupation ?? null, sourceEigenvalue: field.sourceEigenvalue ?? null,
      sourceEnergyUnits: field.sourceEnergyUnits ?? null,
    }])) };
  save();
  stage('same-origin-library-manifest-binds-one-cafes-sample', { datasetId: validated.dataset.id,
    sourceId: validated.dataset.providerId, sampleId: config.sampleId, frameSHA256: validated.dataset.geometry.frameSHA256,
    fieldIds: [config.occupiedFieldId, config.virtualFieldId, config.densityFieldId] });

  currentStage = 'select-visible-dataset';
  await page.locator('#orbital-dataset').selectOption(config.datasetId);
  assert.equal(await page.locator('#orbital-dataset').inputValue(), config.datasetId);
  assert.match(await page.locator('#orbital-dataset option:checked').innerText(), /qm9_000001|CH4/u);
  recordDiagnostic('visible-cafes-library-dataset-selected', { datasetId: await page.locator('#orbital-dataset').inputValue(),
    optionText: await page.locator('#orbital-dataset option:checked').innerText(),
    pathClaim: 'visible local source-attributed orbital library; no search card/client claim' });
  stage('normal-visible-library-control-path-selected');

  await selectField(page, validated.dataset, config.occupiedFieldId);
  await page.locator('#orbital-show-atoms').check();

  currentStage = 'load-occupied-rhf-mo';
  await page.locator('#orbital-mode').selectOption('phase');
  const mo5State = await loadField(page, config.occupiedFieldId);
  recordDiagnostic('occupied-mo-loaded-before-content-assertions', { state: mo5State,
    selectedDatasetId: await page.locator('#orbital-dataset').inputValue(),
    selectedFieldId: await page.locator('#orbital-field').inputValue(),
    selectedMode: await page.locator('#orbital-mode').inputValue(),
    atomsVisible: await page.locator('#orbital-show-atoms').isChecked() });
  const mo5AtomsOn = await captureCanvas(page, 'cafes-rhf-mo5-atoms-on.png');
  assert.equal(mo5State.orbital.fieldQuantity, 'orbital');
  assert.ok(mo5State.orbital.min < 0 && mo5State.orbital.max > 0, 'occupied RHF MO must retain both signs');
  assert.equal(mo5State.orbital.surfaceCount, 2, 'occupied RHF MO phase mode must create both signed surfaces');
  const mo5Provenance = await page.locator('#orbital-provenance').innerText();
  assert.match(mo5Provenance, /qm9_000001:frame-000217/u);
  assert.match(mo5Provenance, /source RHF (?:spatial )?MO 5.*source occupation 2.*Hartree/iu);
  assert.match(mo5Provenance, /bohr\^?-?3\/2|bohr\^-3\/2/iu);
  recordDiagnostic('occupied-mo-before-hide', { state: mo5State, atomsVisible: await page.locator('#orbital-show-atoms').isChecked(),
    provenance: mo5Provenance });
  await page.locator('#orbital-show-atoms').uncheck();
  const mo5Image = await captureCanvas(page, 'cafes-rhf-mo5-phase.png');
  assert.ok(mo5Image.sha256 !== mo5AtomsOn.sha256, 'hiding atoms must leave a distinct MO surface image');
  const mo5Export = await exportCurrentField(page, config.occupiedFieldId, validated.dataset);
  assert.equal(mo5Export.entry.sourceIndex, 5);
  assert.equal(mo5Export.entry.sourceOccupation, 2);
  assert.equal(mo5Export.entry.mode, 'phase');
  stage('occupied-rhf-mo-5-rendered-hidden-and-exported', { field: mo5Export.entry,
    signedRange: { min: mo5State.orbital.min, max: mo5State.orbital.max }, phaseSurfaceCount: mo5State.orbital.surfaceCount,
    atomsHiddenImage: mo5Image, provenance: mo5Provenance });

  // Supersede MO6 before it can commit, then compare the returned geometry to
  // the captured baseline. Do not lower the evaluation grid or wait budget.
  currentStage = 'cancel-superseded-rhf-mo-6';
  await selectField(page, validated.dataset, config.virtualFieldId);
  await page.locator('#orbital-show-atoms').check();
  const cancelBaseline = await captureCanvas(page, 'cafes-structure-cancel-baseline.png');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(() => document.querySelector('#orbital-message')?.textContent === 'Verifying and loading the source volume…', null,
    { timeout: 5_000 });
  await page.locator('#orbital-field').selectOption(config.occupiedFieldId);
  await page.waitForFunction(() => {
    const state = window.__dataViewer?.getState?.();
    return state?.status === 'rendered' && state?.orbital?.fieldId == null && state?.orbital?.datasetId == null;
  }, null, { timeout: 15_000 });
  const cancelledState = await page.evaluate(() => window.__dataViewer.getState());
  const cancelledImage = await captureCanvas(page, 'cafes-structure-after-cancel.png');
  assert.equal(cancelledImage.sha256, cancelBaseline.sha256, 'superseded MO6 must not alter the structure-only scene');
  assert.equal(cancelledState.orbital.fieldId, null);
  assert.equal(cancelledState.orbital.datasetId, null);
  recordDiagnostic('superseded-mo6-load-aborted', { selectedField: await page.locator('#orbital-field').inputValue(),
    state: cancelledState, baseline: cancelBaseline, after: cancelledImage,
    message: await page.locator('#orbital-message').innerText() });
  stage('superseded-rhf-mo-6-load-does-not-commit', { baseline: cancelBaseline, after: cancelledImage,
    activeFieldAfterCancellation: cancelledState.orbital.fieldId, selectedField: await page.locator('#orbital-field').inputValue() });

  currentStage = 'load-virtual-rhf-mo';
  await selectField(page, validated.dataset, config.virtualFieldId);
  await page.locator('#orbital-mode').selectOption('phase');
  const mo6State = await loadField(page, config.virtualFieldId);
  assert.ok(mo6State.orbital.min < 0 && mo6State.orbital.max > 0, 'virtual RHF MO must retain both signs');
  assert.equal(mo6State.orbital.surfaceCount, 2, 'virtual RHF MO phase mode must create both signed surfaces');
  const mo6Provenance = await page.locator('#orbital-provenance').innerText();
  assert.match(mo6Provenance, /qm9_000001:frame-000217/u);
  assert.match(mo6Provenance, /source RHF (?:spatial )?MO 6.*source occupation 0.*Hartree/iu);
  await page.locator('#orbital-show-atoms').uncheck();
  const mo6Image = await captureCanvas(page, 'cafes-rhf-mo6-phase.png');
  assert.notEqual(mo6Image.sha256, mo5Image.sha256, 'MO6 must visibly differ from MO5');
  const mo6Export = await exportCurrentField(page, config.virtualFieldId, validated.dataset);
  assert.equal(mo6Export.entry.sourceIndex, 6);
  assert.equal(mo6Export.entry.sourceOccupation, 0);
  assert.equal(mo6Export.entry.mode, 'phase');
  stage('virtual-rhf-mo-6-rendered-hidden-and-exported', { field: mo6Export.entry,
    signedRange: { min: mo6State.orbital.min, max: mo6State.orbital.max }, phaseSurfaceCount: mo6State.orbital.surfaceCount,
    atomsHiddenImage: mo6Image, provenance: mo6Provenance });

  currentStage = 'load-source-ccsd-density';
  await selectField(page, validated.dataset, config.densityFieldId);
  await page.locator('#orbital-mode').selectOption('density');
  const densityState = await loadField(page, config.densityFieldId);
  assert.equal(densityState.orbital.fieldQuantity, 'electron-density');
  assert.ok(densityState.orbital.min >= 0, 'CCSD density must remain nonnegative');
  assert.equal(densityState.orbital.surfaceCount, 1, 'positive density mode must create one source-density isosurface');
  assert.ok(Math.abs(densityState.orbital.isovalue - 0.03) < 1e-8, 'density view must use its unit-aware display default');
  recordDiagnostic('density-field-loaded-before-visibility-gate', { state: densityState,
    selectedFieldId: await page.locator('#orbital-field').inputValue(), mode: await page.locator('#orbital-mode').inputValue(),
    isovalue: densityState.orbital.isovalue, units: validated.fields.density.units,
    note: '0.03 electron/bohr^3 is a viewer-chosen adjustable contour; raw source values remain unchanged.' });
  const densityProvenance = await page.locator('#orbital-provenance').innerText();
  assert.match(densityProvenance, /qm9_000001:frame-000217/u);
  assert.match(densityProvenance, /electron\/bohr\^3/iu);
  await page.locator('#orbital-show-atoms').uncheck();
  const densityImage = await captureCanvas(page, 'cafes-ccsd-density-surface.png');
  const densityExport = await exportCurrentField(page, config.densityFieldId, validated.dataset);
  assert.equal(densityExport.entry.quantity, 'electron-density');
  assert.equal(densityExport.entry.units, GRID_VALUE_UNITS.density);
  assert.ok(densityExport.entry.max > 0);
  assert.match(densityExport.entry.cubeHeader[1], /no extra spin factor/iu);
  stage('source-ccsd-density-surface-rendered-hidden-and-exported', { field: densityExport.entry,
    range: { min: densityState.orbital.min, max: densityState.orbital.max }, atomsHiddenImage: densityImage,
    provenance: densityProvenance });

  currentStage = 'mobile-virtual-mo-view';
  await selectField(page, validated.dataset, config.virtualFieldId);
  const mobileState = await loadField(page, config.virtualFieldId);
  await page.locator('#orbital-show-atoms').check();
  await page.setViewportSize({ width: 375, height: 812 });
  const mobileLayout = await page.evaluate(() => ({ width: innerWidth,
    documentWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    viewer: document.querySelector('#viewer-host')?.getBoundingClientRect().toJSON(),
    dataset: document.querySelector('#orbital-dataset')?.getBoundingClientRect().toJSON(),
    field: document.querySelector('#orbital-field')?.getBoundingClientRect().toJSON() }));
  const mobilePageBytes = await page.screenshot({ fullPage: true });
  assert.ok(mobilePageBytes.length > 0 && mobilePageBytes.length <= MAX_IMAGE_BYTES, 'mobile page screenshot exceeds its bound');
  mkdirSync(imageDir, { recursive: true });
  writeFileSync(path.join(imageDir, 'cafes-mo6-mobile.png'), mobilePageBytes);
  const mobilePageImage = { name: 'cafes-mo6-mobile.png', bytes: mobilePageBytes.length, sha256: sha256(mobilePageBytes) };
  evidence.images.push(mobilePageImage);
  save();
  const mobileCanvas = await captureCanvas(page, 'cafes-mo6-mobile-canvas.png');
  assert.ok(mobileLayout.documentWidth <= mobileLayout.width + 1, 'mobile page must not overflow horizontally');
  assert.ok(mobileLayout.viewer?.width > 0 && mobileLayout.dataset?.width > 0 && mobileLayout.field?.width > 0,
    'mobile viewer and source controls must remain visible');
  stage('mobile-mo6-controls-and-scene-visible', { fieldId: config.virtualFieldId, datasetId: config.datasetId,
    viewport: mobileLayout, pageImage: mobilePageImage, canvas: mobileCanvas,
    visibleFieldState: mobileState.orbital });

  evidence.state = 'passed';
  evidence.finishedAt = new Date().toISOString();
  evidence.elapsedMs = Date.parse(evidence.finishedAt) - Date.parse(evidence.startedAt);
  save();
}

try {
  save();
  await run();
} catch (error) {
  evidence.state = 'failed';
  evidence.finishedAt = new Date().toISOString();
  evidence.failure = { stage: currentStage, name: error?.name || 'Error', message: error?.message || String(error),
    stack: String(error?.stack || '').split('\n').slice(0, 10) };
  save();
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
}

