import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';
import { expandCompactQh9Fields } from '../dataviewer/orbitals/library.mjs';

// Broad UI acceptance for the compact, retained 100-record CAFES-QM9 subset.
// Every molecule uses the visible source search, result card, structure and
// default-field path. A bounded subset then exercises alternate stored fields.
const SOURCE_ID = 'cafes-qm9-spatial';
const RECORD_ID = '23068308';
const RICH_IDS = Object.freeze([
  'qm9_000001', 'qm9_000002', 'qm9_000003', 'qm9_000004', 'qm9_000006', 'qm9_000014',
  'qm9_000015', 'qm9_000020', 'qm9_000053', 'qm9_000184', 'qm9_000214', 'qm9_000230',
]);
const IMAGE_NAMES = new Set(['cafes-broad-qm9_000001-mo-occupied.png', 'cafes-broad-qm9_000001-mo-virtual.png',
  'cafes-broad-qm9_000001-mo-core-default.png', 'cafes-broad-qm9_000001-mo-core-lower-contour.png',
  'cafes-broad-qm9_000001-mo-last.png', 'cafes-broad-qm9_000184-mo-core-default.png',
  'cafes-broad-qm9_000184-mo-core-lower-contour.png',
  'cafes-broad-qm9_000001-density.png', 'cafes-broad-qm9_000184-mo.png', 'cafes-broad-qm9_000214-mo.png',
  'cafes-broad-qm9_000002-source-field.png', 'cafes-broad-qm9_000003-source-field.png',
  'cafes-broad-qm9_000004-source-field.png', 'cafes-broad-qm9_000006-source-field.png',
  'cafes-broad-qm9_000014-source-field.png', 'cafes-broad-qm9_000015-source-field.png',
  'cafes-broad-qm9_000020-source-field.png', 'cafes-broad-qm9_000053-source-field.png',
  'cafes-broad-qm9_000230-source-field.png',
  'cafes-broad-qm9_000001-mobile-full.png', 'cafes-broad-qm9_000001-mobile-canvas.png',
  'cafes-broad-qm9_000184-mobile-full.png', 'cafes-broad-qm9_000184-mobile-canvas.png',
  'cafes-broad-qm9_000230-mobile-full.png', 'cafes-broad-qm9_000230-mobile-canvas.png']);
const LIMITS = Object.freeze({ manifestBytes: 2_000_000, evidenceImages: 25, imageBytes: 8 * 1024 * 1024,
  exportBytes: 32 * 1024 * 1024, gridVoxels: 35_000, fieldTimeoutMs: 90_000 });
const CONFIG = Object.freeze({
  pagesUrl: process.env.PAGES_URL || '',
  expectedCommit: String(process.env.EXPECTED_SOURCE_COMMIT || '').toLowerCase(),
  expectedCheckerCommit: String(process.env.EXPECTED_CHECKER_COMMIT || '').toLowerCase(),
  expectedLibrarySha: String(process.env.CAFES_EXPECTED_LIBRARY_SHA256 || '').toLowerCase(),
  browserChannel: process.env.BROWSER_CHANNEL || null,
  outputDir: path.resolve(process.env.CAFES_SPATIAL_EVIDENCE_DIR || 'dataviewer-evidence'),
});
const imageDir = path.join(CONFIG.outputDir, 'cafes-spatial-catalogue-images');
const evidenceFile = path.join(CONFIG.outputDir, 'cafes-spatial-catalogue.json');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const evidence = { schema: 1, kind: 'cafes-qm9-100-record-visible-spatial-ui-acceptance', state: 'running',
  startedAt: new Date().toISOString(), source: { id: SOURCE_ID, recordId: RECORD_ID }, expectedSourceCommit: CONFIG.expectedCommit,
  expectedCheckerCommit: CONFIG.expectedCheckerCommit || null, actualCheckerCommit: process.env.GITHUB_SHA || null,
  expectedLibrarySHA256: CONFIG.expectedLibrarySha, baseUrl: null, browser: null, manifest: null,
  selectionCases: [], richFieldCases: [], coreAndLastMo: [], formulaIdentityCases: [], exports: [], images: [], timings: {}, stages: [], failure: null,
  limits: LIMITS, richMoleculeIds: RICH_IDS,
  limitations: ['The 100 retained source structures use the visible search → exact result card → structure/default-field load path.',
    'Twelve named source molecules receive additional field/render checks; this is a 100-record staged subset, not all QM9.',
    'The site serves stored source geometry, RHF coefficients and CCSD 1-RDM data; no solver, SCF, optimization, or source download is run.'] };
let browser, page, stageName = 'initialize';

function persist() { mkdirSync(CONFIG.outputDir, { recursive: true }); writeFileSync(evidenceFile, `${JSON.stringify(evidence, null, 2)}\n`); }
function save() { persist(); }
function stage(name, details = {}) { stageName = name; evidence.stages.push({ name, state: 'passed', at: new Date().toISOString(), ...details }); persist(); }
function assertEnvironment() {
  assertHostedEnvironment();
  assert.match(CONFIG.expectedCommit, /^[a-f0-9]{40}$/u, 'EXPECTED_SOURCE_COMMIT must pin the reviewed published source commit');
  if (CONFIG.expectedCheckerCommit) {
    assert.match(CONFIG.expectedCheckerCommit, /^[a-f0-9]{40}$/u, 'EXPECTED_CHECKER_COMMIT must pin the verification-only checker commit');
  }
  assert.match(CONFIG.expectedLibrarySha, /^[a-f0-9]{64}$/u, 'CAFES_EXPECTED_LIBRARY_SHA256 must pin the exact published library');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  if (process.env.GITHUB_SHA) {
    const expectedWorkflowCommit = CONFIG.expectedCheckerCommit || CONFIG.expectedCommit;
    assert.equal(expectedWorkflowCommit, process.env.GITHUB_SHA.toLowerCase(),
      'GITHUB_SHA must bind the checked-out workflow/checker commit; the published product commit is verified independently from its live manifest');
  }
  const url = new URL(CONFIG.pagesUrl);
  assert.equal(url.protocol, 'https:'); assert.equal(url.origin, 'https://wowo515151.github.io');
  assert.equal(url.pathname.replace(/\/+$/u, ''), '/crystal-developer');
  assert.equal(url.search + url.hash + url.username + url.password, '');
  assert.ok(CONFIG.browserChannel === null || CONFIG.browserChannel === 'chrome');
}
function captureImage(name, bytes, { checkInk = false, allowLowInk = false } = {}) {
  assert.ok(IMAGE_NAMES.has(name), `image is outside the named evidence budget: ${name}`);
  assert.ok(bytes.length > 0 && bytes.length <= LIMITS.imageBytes, `${name} exceeds the PNG evidence bound`);
  const metric = checkInk ? sceneInkMetrics(bytes, { region: { left: 0.12, right: 0.88, top: 0.12, bottom: 0.88 } }) : null;
  const item = { name, bytes: bytes.length, sha256: sha256(bytes), ...(metric ? { sceneInk: metric } : {}) };
  mkdirSync(imageDir, { recursive: true }); writeFileSync(path.join(imageDir, name), bytes);
  evidence.images.push(item); save();
  if (metric && !allowLowInk) assert.ok(metric.sceneInkPixels > 80, `${name} is blank or has too little scene ink`);
  return item;
}
async function verifyManifest(page, pageUrl) {
  const url = new URL('orbitals/library.json', pageUrl);
  assert.equal(url.origin, new URL(pageUrl).origin);
  const response = await page.request.get(url.href, { timeout: 20_000, maxRedirects: 0 });
  assert.equal(response.status(), 200, 'same-origin published field library must load');
  const bytes = await response.body();
  evidence.manifest = { url: url.href, responseStatus: response.status(), bytes: bytes.length, actualSHA256: sha256(bytes),
    expectedSHA256: CONFIG.expectedLibrarySha, validationState: 'captured-before-assertions' };
  persist();
  assert.ok(bytes.length > 0 && bytes.length <= LIMITS.manifestBytes, 'published field library exceeds its bound');
  assert.equal(sha256(bytes), CONFIG.expectedLibrarySha, 'published field library SHA must match the reviewed exact artifact');
  const manifest = JSON.parse(bytes.toString('utf8'));
  Object.assign(evidence.manifest, { sourceCommit: manifest.sourceCommit, sourceRepository: manifest.sourceRepository,
    datasetCount: manifest.datasets?.length, librarySchema: manifest.schema || null });
  persist();
  assert.equal(manifest.sourceCommit, CONFIG.expectedCommit);
  assert.equal(manifest.sourceRepository, process.env.GITHUB_REPOSITORY);
  assert.ok(manifest.toolchain?.noSolver !== false);
  const catalogue = manifest.cafesSpatialCatalogue;
  assert.equal(catalogue?.record, `https://zenodo.org/records/${RECORD_ID}`);
  assert.equal(catalogue?.doi, '10.5281/zenodo.23068308');
  assert.equal(catalogue?.license, 'CC BY 4.0');
  const retained = catalogue.samples.filter(sample => sample.status === 'retained');
  const unsupported = catalogue.samples.filter(sample => sample.status !== 'retained');
  assert.equal(retained.length, 100, 'published catalogue must contain exactly 100 retained source structures');
  for (const sample of retained) {
    const frame = sample.sample_id.split(':')[1];
    assert.equal(sample.payload_artifact, `data/cafes-qm9/${sample.molecule_id}__${frame}.json.gz`);
    assert.ok(Number.isSafeInteger(sample.payload_bytes) && sample.payload_bytes > 0);
    assert.match(sample.payload_sha256 || '', /^[a-f0-9]{64}$/iu);
    assert.match(sample.source_raw_json_sha256 || '', /^[a-f0-9]{64}$/iu);
    assert.match(sample.geometry_frame_sha256 || '', /^[a-f0-9]{64}$/iu);
  }
  expandCompactQh9Fields(manifest);
  const datasets = manifest.datasets.filter(dataset => dataset.providerId === SOURCE_ID);
  assert.equal(datasets.length, 100, 'each retained source structure must have a matching spatial field dataset');
  const byMolecule = new Map(datasets.map(dataset => [dataset.source?.moleculeId, dataset]));
  assert.equal(byMolecule.size, 100);
  const records = retained.map(sample => {
    assert.match(sample.molecule_id, /^qm9_\d{6}$/u);
    assert.equal(sample.sample_id.split(':')[0], sample.molecule_id);
    assert.match(sample.sample_id, /^qm9_\d{6}:frame-\d{6}$/u);
    const dataset = byMolecule.get(sample.molecule_id);
    assert.ok(dataset, `${sample.molecule_id} must bind to a field dataset`);
    assert.equal(dataset.source.id, sample.molecule_id);
    assert.equal(dataset.source.moleculeId, sample.molecule_id);
    assert.equal(dataset.source.recordId, RECORD_ID);
    assert.equal(dataset.source.sampleId, sample.sample_id);
    assert.equal(dataset.formula, sample.formula);
    assert.equal(dataset.geometry.sampleId, sample.sample_id);
    assert.equal(dataset.geometry.sourceFrame, sample.sample_id);
    assert.match(dataset.geometry.frameSHA256 || '', /^[a-f0-9]{64}$/u);
    assert.equal(dataset.geometry.frameSHA256, sample.geometry_frame_sha256);
    assert.equal(dataset.provenance.sourceGeometryFrameSHA256, dataset.geometry.frameSHA256);
    for (const field of dataset.fields) {
      assert.equal(field.file, sample.payload_artifact);
      assert.equal(field.bytes, sample.payload_bytes);
      assert.equal(field.sha256, sample.payload_sha256);
      assert.equal(field.evaluator?.sourceShardSHA256, dataset.source.shardSHA256);
    }
    const sourceOrbitals = dataset.fields.filter(field => field.quantity === 'orbital');
    assert.equal(dataset.fields.length, sourceOrbitals.length + 1);
    assert.ok(sourceOrbitals.every(field => field.units === 'bohr^-3/2'
      && field.evaluator?.type === 'stored-qh9-rhf-mo'
      && field.evaluator.sourceItemId === sample.molecule_id
      && field.evaluator.sourceSampleId === sample.sample_id
      && field.evaluator.geometryFrameSHA256 === dataset.geometry.frameSHA256
      && field.sourceSpinInfo === dataset.source.spinSemantics
      && Number.isFinite(field.sourceOccupation) && Number.isFinite(field.sourceEigenvalue)
      && field.sourceEnergyUnits === 'Hartree'), `${sample.molecule_id} RHF fields must bind source occupation, energy, spin semantics, and geometry`);
    const density = dataset.fields.find(field => field.id === 'ccsd-density');
    assert.ok(density && density.evaluator?.type === 'stored-qh9-ccsd-density'
      && density.evaluator.sourceItemId === sample.molecule_id && density.evaluator.sourceSampleId === sample.sample_id
      && density.evaluator.geometryFrameSHA256 === dataset.geometry.frameSHA256
      && density.quantity === 'electron-density' && density.units === 'electron/bohr^3'
      && density.probabilityAllowed === false
      && /CCSD 1-RDM/u.test(density.unitsBasis || '')
      && /without an added spin factor/u.test(density.unitsBasis || ''), `${sample.molecule_id} density must bind source CCSD convention and units`);
    const occupiedFields = dataset.fields.filter(field => field.quantity === 'orbital'
      && Number.isFinite(field.sourceOccupation) && field.sourceOccupation > 0)
      .sort((a, b) => a.evaluator.sourceIndex - b.evaluator.sourceIndex);
    const defaultField = occupiedFields.at(-1) || dataset.fields.find(field => field.quantity === 'electron-density')
      || dataset.fields[0];
    assert.ok(defaultField && (defaultField.quantity === 'orbital' || defaultField.quantity === 'electron-density'));
    assert.equal(defaultField.evaluator?.type, defaultField.quantity === 'orbital' ? 'stored-qh9-rhf-mo' : 'stored-qh9-ccsd-density');
    assert.equal(defaultField.evaluator?.sourceItemId, sample.molecule_id);
    assert.equal(defaultField.evaluator?.sourceSampleId, sample.sample_id);
    assert.equal(defaultField.evaluator?.geometryFrameSHA256, dataset.geometry.frameSHA256);
    return { moleculeId: sample.molecule_id, sampleId: sample.sample_id, formula: sample.formula,
      datasetId: dataset.id, frameSHA256: dataset.geometry.frameSHA256, defaultFieldId: defaultField.id,
      atomCount: Number(dataset.geometry.data.split(/\r?\n/u, 1)[0]), fieldCount: dataset.fields.length };
  });
  const formulas = new Map();
  for (const sample of retained) formulas.set(sample.formula, [...(formulas.get(sample.formula) || []), sample.molecule_id]);
  const isomerPair = formulas.get('C2H6O');
  assert.ok(isomerPair?.includes('qm9_000014') && isomerPair.includes('qm9_000015'), 'exact-formula isomer control records must both be retained');
  evidence.manifest = { url: url.href, bytes: bytes.length, sha256: sha256(bytes), sourceCommit: manifest.sourceCommit,
    datasetCount: manifest.datasets.length, retainedCount: retained.length, unsupportedCount: unsupported.length,
    retainedMoleculeIds: records.map(row => row.moleculeId), sourceRecordId: RECORD_ID,
    formulaCounts: Object.fromEntries([...formulas].map(([formula, ids]) => [formula, ids.length])), isomerControl: isomerPair };
  persist(); return { manifest, records, byMolecule, formulas };
}
async function visibleSearch(query, page) {
  if (await page.locator('#results-tab').getAttribute('aria-selected') === 'true') await page.locator('#edit-search').click();
  if (await page.locator('#search-tab').getAttribute('aria-selected') !== 'true') await page.locator('#search-tab').click();
  await page.locator('#data-kind').selectOption('structures');
  await page.locator('#search-mode').selectOption('exact');
  const source = page.locator(`#source-list [data-source-id="${SOURCE_ID}"]`);
  await source.waitFor({ state: 'visible', timeout: 20_000 });
  if (await source.getAttribute('aria-pressed') !== 'true') await source.click();
  assert.equal(await source.getAttribute('aria-pressed'), 'true');
  await page.locator('#query').fill(query);
  const started = performance.now();
  await page.locator('#search-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 20_000 });
  return { elapsedMs: performance.now() - started, status: await page.locator('#search-status').innerText() };
}
async function selectExactRecord(row, page, dataset) {
  const search = await visibleSearch(`id:${row.moleculeId}`, page);
  const cards = page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"]`);
  const count = await cards.count();
  const target = page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"][data-record-id="${row.moleculeId}"]`);
  assert.equal(await target.count(), 1, `${row.moleculeId} exact visible search must return one identity card (saw ${count})`);
  const cardBefore = { title: await target.locator('.result-title').innerText(), meta: await target.locator('.result-meta').innerText(),
    recordId: await target.getAttribute('data-record-id'), sourceId: await target.getAttribute('data-source-id'),
    datasetId: await target.getAttribute('data-volume-dataset-id'), fieldId: await target.getAttribute('data-volume-field-id') };
  const observation = { moleculeId: row.moleculeId, query: `id:${row.moleculeId}`, sampleId: row.sampleId, formula: row.formula,
    datasetId: row.datasetId, geometryFrameSHA256: dataset.geometry.frameSHA256, searchMs: Number(search.elapsedMs.toFixed(2)),
    exactCardCount: count, card: cardBefore, validationState: 'card-captured-before-assertions' };
  evidence.selectionCases.push(observation); persist();
  assert.equal(cardBefore.recordId, row.moleculeId); assert.equal(cardBefore.sourceId, SOURCE_ID);
  assert.equal(cardBefore.datasetId, row.datasetId); assert.equal(cardBefore.fieldId, row.defaultFieldId);
  assert.ok(cardBefore.title.includes(row.sampleId), `${row.moleculeId} visible card must display exact source sample ID`);
  assert.ok(cardBefore.title.includes(row.formula), `${row.moleculeId} visible card must display its source formula`);
  const clickStarted = performance.now();
  await target.click();
  try {
    await page.waitForFunction(({ id, datasetId, fieldId }) => {
      const state = window.__dataViewer?.getState?.();
      const status = document.querySelector('#search-status')?.textContent || '';
      return status.startsWith('Loaded ') && state?.status === 'rendered' && state?.selectedSource === 'cafes-qm9-spatial'
        && state?.orbital?.sourceRecordId === id && state?.orbital?.datasetId === datasetId && state?.orbital?.fieldId === fieldId;
    }, { id: row.moleculeId, datasetId: row.datasetId, fieldId: row.defaultFieldId }, { timeout: LIMITS.fieldTimeoutMs });
  } catch (error) {
    observation.loadFailure = error?.message || String(error);
    observation.statusAtFailure = await page.locator('#search-status').innerText().catch(() => 'unavailable');
    observation.stateAtFailure = await page.evaluate(() => window.__dataViewer?.getState?.() || null).catch(() => null);
    persist(); throw error;
  }
  const state = await page.evaluate(() => window.__dataViewer.getState());
  const cardAfter = await target.getAttribute('aria-pressed');
  const provenance = await page.locator('#orbital-provenance').innerText();
  const visibleDatasetText = await page.locator('#orbital-dataset option:checked').innerText();
  Object.assign(observation, { loadedState: state, cardAfter, provenance, visibleDatasetText,
    status: await page.locator('#search-status').innerText(), validationState: 'loaded-state-captured-before-assertions' });
  persist();
  assert.equal(cardAfter, 'true');
  assert.equal(state.orbital.sourceRecordId, row.moleculeId); assert.equal(state.selectedSource, SOURCE_ID);
  assert.equal(state.atomCount, row.atomCount);
  assert.equal(state.orbital.datasetId, row.datasetId); assert.equal(state.orbital.providerId, SOURCE_ID);
  assert.equal(state.orbital.sourceRecordId, row.moleculeId); assert.equal(state.orbital.fieldId, row.defaultFieldId);
  assert.equal(state.orbital.fieldQuantity, 'orbital');
  assert.equal(state.orbital.rendererGeometry?.mappedAtomCount, row.atomCount);
  assert.equal(state.orbital.rendererGeometry?.unmappedAtomCount, 0);
  assert.ok(provenance.includes(row.sampleId), `${row.moleculeId} loaded provenance must identify the source sample`);
  assert.ok(visibleDatasetText.includes(row.sampleId), `${row.moleculeId} visible library option must identify the source sample`);
  Object.assign(observation, { defaultFieldId: row.defaultFieldId, atomCount: state.atomCount,
    selectionAndDefaultFieldMs: Number((performance.now() - clickStarted).toFixed(2)), orbital: state.orbital,
    validationState: 'passed' });
  persist(); return observation;
}
function choiceFields(dataset) {
  const mos = dataset.fields.filter(field => field.quantity === 'orbital').sort((a, b) => a.evaluator.sourceIndex - b.evaluator.sourceIndex);
  assert.ok(mos.length > 1);
  // The first occupied source column is commonly a compact core orbital. Use
  // the highest-index occupied column for a representative visible field;
  // the source occupation/index remain explicit and no HOMO label is inferred.
  const occupied = mos.filter(field => field.sourceOccupation > 0).at(-1);
  const virtual = mos.find(field => field.sourceOccupation === 0);
  const density = dataset.fields.find(field => field.id === 'ccsd-density');
  assert.ok(occupied && virtual && density, `${dataset.source.moleculeId} must expose occupied, virtual and CCSD density fields`);
  assert.equal(density.evaluator.type, 'stored-qh9-ccsd-density'); assert.equal(density.probabilityAllowed, false);
  assert.equal(density.quantity, 'electron-density'); assert.equal(density.units, 'electron/bohr^3');
  return { mos, occupied, virtual, core: mos[0], lowest: mos[0], latest: mos.at(-1), density };
}
async function setIsovalueByKeyboard(page, target) {
  const slider = page.locator('#orbital-isovalue');
  const minimum = Number(await slider.getAttribute('min')), maximum = Number(await slider.getAttribute('max'));
  const step = Number(await slider.getAttribute('step'));
  const steps = Math.round((target - minimum) / step);
  assert.ok(Number.isFinite(step) && step > 0 && target >= minimum && target <= maximum
    && Math.abs(minimum + steps * step - target) < 1e-9, 'requested display contour must be a legal slider value');
  await slider.focus(); await slider.press('Home');
  for (let i = 0; i < steps; i++) await slider.press('ArrowRight');
  await page.waitForFunction(expected => {
    const input = document.querySelector('#orbital-isovalue');
    const state = window.__dataViewer?.getState?.();
    return Math.abs(Number(input?.value) - expected) < 1e-9
      && Math.abs((state?.orbital?.isovalue ?? NaN) - expected) < 1e-9;
  }, target, { timeout: 5_000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return await page.evaluate(() => ({ input: Number(document.querySelector('#orbital-isovalue')?.value),
    readout: document.querySelector('#orbital-isovalue-readout')?.textContent || '',
    orbital: window.__dataViewer?.getState?.()?.orbital || null }));
}
async function loadField(row, dataset, field, page, { mode, screenshot } = {}) {
  const selectStart = performance.now();
  await page.locator('#orbital-dataset').selectOption(dataset.id);
  await page.locator('#orbital-field').selectOption(field.id);
  if (mode) await page.locator('#orbital-mode').selectOption(mode);
  if (await page.locator('#orbital-show-atoms').isChecked()) await page.locator('#orbital-show-atoms').uncheck();
  assert.equal(await page.locator('#orbital-dataset').inputValue(), dataset.id);
  assert.equal(await page.locator('#orbital-field').inputValue(), field.id);
  const fieldLabel = await page.locator('#orbital-field option:checked').innerText();
  await page.locator('#orbital-load').click();
  try {
    await page.waitForFunction(({ datasetId, fieldId }) => {
      const state = window.__dataViewer?.getState?.();
      return state?.status === 'rendered' && state?.orbital?.datasetId === datasetId && state?.orbital?.fieldId === fieldId;
    }, { datasetId: dataset.id, fieldId: field.id }, { timeout: LIMITS.fieldTimeoutMs });
  } catch (error) {
    evidence.richFieldCases.push({ moleculeId: row.moleculeId, sampleId: row.sampleId, datasetId: dataset.id,
      fieldId: field.id, quantity: field.quantity, units: field.units, fieldLabel, mode,
      loadFailure: error?.message || String(error), statusAtFailure: await page.locator('#orbital-message').innerText().catch(() => 'unavailable'),
      stateAtFailure: await page.evaluate(() => window.__dataViewer?.getState?.() || null).catch(() => null) });
    persist(); throw error;
  }
  const state = await page.evaluate(() => window.__dataViewer.getState());
  const provenance = await page.locator('#orbital-provenance').innerText();
  const item = { moleculeId: row.moleculeId, sampleId: row.sampleId, datasetId: dataset.id, fieldId: field.id,
    quantity: field.quantity, units: field.units, fieldLabel, mode: mode || await page.locator('#orbital-mode').inputValue(),
    elapsedMs: Number((performance.now() - selectStart).toFixed(2)), state: state.orbital, provenance,
    validationState: 'field-state-captured-before-image-and-assertions' };
  evidence.richFieldCases.push(item); persist();
  if (screenshot) {
    const canvas = page.locator('#viewer-host canvas').first(); await canvas.waitFor({ state: 'visible', timeout: 10_000 });
    item.image = captureImage(screenshot, await canvas.screenshot(), { checkInk: true });
  }
  persist();
  assert.equal(state.orbital.sourceRecordId, row.moleculeId); assert.equal(state.orbital.providerId, SOURCE_ID);
  assert.equal(state.orbital.fieldQuantity, field.quantity);
  assert.equal(state.orbital.fieldUnits, field.units); assert.ok(provenance.includes(row.sampleId));
  assert.equal(field.evaluator?.geometryFrameSHA256, dataset.geometry.frameSHA256);
  assert.equal(field.evaluator?.sourceSampleId, row.sampleId);
  assert.ok(Number.isSafeInteger(state.orbital.gridDimensions?.reduce((a, b) => a * b, 1))
    && state.orbital.gridDimensions.reduce((a, b) => a * b, 1) <= LIMITS.gridVoxels);
  if (field.quantity === 'orbital') {
    assert.ok(Number.isFinite(state.orbital.min) && Number.isFinite(state.orbital.max));
    assert.ok(Number.isFinite(state.orbital.isovalue) && state.orbital.isovalue > 0);
    assert.ok(state.orbital.max >= state.orbital.isovalue || state.orbital.min <= -state.orbital.isovalue,
      'the source grid must cross at least one signed phase contour at the selected source-unit isovalue');
    assert.equal(state.orbital.probabilityAllowed, true);
  } else {
    assert.ok(state.orbital.min >= 0); assert.equal(state.orbital.probabilityAllowed, false);
    if (item.mode === 'density') assert.equal(state.orbital.surfaceCount, 1, 'positive density mode must render one isosurface');
  }
  item.validationState = 'passed'; persist(); return { state, item };
}
async function exportCurrent(page, row, dataset, field) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20_000 }), page.locator('#orbital-export').click()]);
  const file = await download.path(); assert.ok(file);
  const bytes = readFileSync(file); assert.ok(bytes.length > 0 && bytes.length <= LIMITS.exportBytes);
  const bundle = JSON.parse(bytes.toString('utf8'));
  assert.equal(typeof bundle.originalText, 'string');
  const cubeHeader = bundle.originalText.replace(/\r\n?/gu, '\n').split('\n').slice(0, 2);
  const item = { moleculeId: row.moleculeId, sampleId: row.sampleId, datasetId: dataset.id, fieldId: field.id,
    filename: download.suggestedFilename(), bytes: bytes.length, sha256: sha256(bytes), bundleSchema: bundle.schema,
    exportIdentity: { providerId: bundle.dataset?.providerId, moleculeId: bundle.dataset?.source?.moleculeId || bundle.dataset?.source?.id,
      sampleId: bundle.dataset?.source?.sampleId, frameSHA256: bundle.dataset?.geometry?.frameSHA256 },
    field: bundle.field, grid: bundle.grid, display: bundle.display, cubeHeader };
  evidence.exports.push(item); persist();
  assert.equal(bundle.schema, 'crystal-developer.volume-field.v1');
  assert.equal(bundle.dataset.id, dataset.id); assert.equal(bundle.dataset.providerId, SOURCE_ID);
  assert.equal(item.exportIdentity.moleculeId, row.moleculeId); assert.equal(item.exportIdentity.sampleId, row.sampleId);
  assert.equal(item.exportIdentity.frameSHA256, dataset.geometry.frameSHA256);
  assert.equal(bundle.field.id, field.id); assert.equal(bundle.field.units, field.units);
  assert.equal(bundle.field.evaluator?.sourceSampleId, row.sampleId);
  assert.equal(bundle.field.evaluator?.geometryFrameSHA256, dataset.geometry.frameSHA256);
  assert.ok(Array.isArray(bundle.grid?.dimensions) && bundle.grid.dimensions.length === 3
    && bundle.grid.dimensions.every(value => Number.isSafeInteger(value) && value > 0)
    && bundle.grid.dimensions.reduce((a, b) => a * b, 1) <= LIMITS.gridVoxels);
  assert.equal(bundle.grid?.valueUnits, field.units);
  if (field.quantity === 'electron-density') assert.match(cubeHeader[1] || '', /no extra spin factor/iu);
  return item;
}
async function verifyCoreContour(page, row, dataset, field, imageStem, { exportLower = false } = {}) {
  stageName = `rich-field-${row.moleculeId}-core-default`;
  const coreResult = await loadField(row, dataset, field, page, { mode: 'phase' });
  const coreDefaultImage = captureImage(`${imageStem}-core-default.png`,
    await page.locator('#viewer-host canvas').first().screenshot(), { checkInk: true, allowLowInk: true });
  const sourceMetadata = { sourceIndex: field.evaluator.sourceIndex, sourceOccupation: field.sourceOccupation,
    sourceEigenvalue: field.sourceEigenvalue, sourceEnergyUnits: field.sourceEnergyUnits,
    units: field.units, geometryFrameSHA256: dataset.geometry.frameSHA256, sampleId: row.sampleId };
  const coreDefault = { moleculeId: row.moleculeId, datasetId: dataset.id, fieldId: field.id,
    sourceMetadata, state: coreResult.state.orbital, image: coreDefaultImage };
  evidence.coreAndLastMo.push({ kind: 'core-default-contour', validationState: 'captured-before-assertions', ...coreDefault }); persist();
  assert.equal(coreResult.state.orbital.sourceRecordId, row.moleculeId);
  assert.equal(coreResult.state.orbital.fieldId, field.id); assert.equal(sourceMetadata.sourceIndex, 1);
  assert.equal(sourceMetadata.units, 'bohr^-3/2'); assert.equal(coreResult.state.orbital.fieldUnits, sourceMetadata.units);
  assert.ok(coreResult.item.fieldLabel.includes(`Source RHF MO ${sourceMetadata.sourceIndex}`));
  assert.ok(coreResult.item.fieldLabel.includes(`source occupation ${sourceMetadata.sourceOccupation}`));
  assert.ok(coreResult.item.fieldLabel.includes(`source eigenvalue ${sourceMetadata.sourceEigenvalue} Hartree`));
  assert.equal(coreResult.state.orbital.datasetId, dataset.id);
  assert.equal(coreResult.state.orbital.rendererGeometry?.mappedAtomCount, row.atomCount);

  const defaultThreshold = Number(coreResult.state.orbital.isovalue);
  const lowerThreshold = Number(await page.locator('#orbital-isovalue').getAttribute('min'));
  assert.ok(Number.isFinite(defaultThreshold) && lowerThreshold > 0 && lowerThreshold < defaultThreshold,
    'the core field must expose a legal lower contour in its source units');
  const lowered = await setIsovalueByKeyboard(page, lowerThreshold);
  const coreLowerImage = captureImage(`${imageStem}-core-lower-contour.png`,
    await page.locator('#viewer-host canvas').first().screenshot(), { checkInk: true, allowLowInk: true });
  const loweredState = await page.evaluate(() => window.__dataViewer.getState());
  const coreLower = { moleculeId: row.moleculeId, datasetId: dataset.id, fieldId: field.id, sourceMetadata,
    defaultDisplayThreshold: defaultThreshold, requestedDisplayThreshold: lowerThreshold,
    thresholdControl: lowered, state: loweredState.orbital, image: coreLowerImage };
  evidence.coreAndLastMo.push({ kind: 'core-lower-source-unit-contour', validationState: 'captured-before-assertions', ...coreLower }); persist();
  assert.ok(Math.abs(lowered.input - lowerThreshold) < 1e-9);
  assert.ok(Math.abs(loweredState.orbital.isovalue - lowerThreshold) < 1e-9,
    'viewer isovalue must match the native source-unit contour within float serialization precision');
  assert.equal(loweredState.orbital.sourceRecordId, row.moleculeId); assert.equal(loweredState.orbital.fieldId, field.id);
  assert.equal(loweredState.orbital.datasetId, dataset.id);
  assert.equal(loweredState.orbital.rendererGeometry?.mappedAtomCount, row.atomCount);
  assert.ok(Number.isFinite(loweredState.orbital.min) && Number.isFinite(loweredState.orbital.max));
  assert.ok(loweredState.orbital.max >= lowerThreshold || loweredState.orbital.min <= -lowerThreshold,
    'lowered contour must intersect the actual source amplitude range');
  assert.ok(lowered.readout.includes(sourceMetadata.units), 'the contour control must retain the source amplitude units');
  assert.ok(coreLowerImage.sceneInk.sceneInkPixels > 80,
    `${row.moleculeId} source MO1 must become visible at its legal lower source-unit contour`);
  if (exportLower) await exportCurrent(page, row, dataset, field);
  return { coreDefault, coreLower };
}
async function verifyMethaneCoreAndLastMo(page, loaded, rich) {
  const row = rich.get('qm9_000001'), dataset = loaded.byMolecule.get(row.moleculeId), fields = choiceFields(dataset);
  await selectExactRecord(row, page, dataset);
  const core = await verifyCoreContour(page, row, dataset, fields.core, 'cafes-broad-qm9_000001-mo', { exportLower: true });

  stageName = 'rich-field-qm9_000001-last-source-mo';
  const lastResult = await loadField(row, dataset, fields.latest, page, { mode: 'phase' });
  const lastImage = captureImage('cafes-broad-qm9_000001-mo-last.png',
    await page.locator('#viewer-host canvas').first().screenshot(), { checkInk: true, allowLowInk: true });
  const lastMetadata = { sourceIndex: fields.latest.evaluator.sourceIndex, sourceOccupation: fields.latest.sourceOccupation,
    sourceEigenvalue: fields.latest.sourceEigenvalue, sourceEnergyUnits: fields.latest.sourceEnergyUnits,
    units: fields.latest.units, geometryFrameSHA256: dataset.geometry.frameSHA256, sampleId: row.sampleId };
  const lastEvidence = { moleculeId: row.moleculeId, datasetId: dataset.id, fieldId: fields.latest.id,
    sourceMetadata: lastMetadata, state: lastResult.state.orbital, image: lastImage };
  evidence.coreAndLastMo.push({ kind: 'last-source-mo', validationState: 'captured-before-assertions', ...lastEvidence }); persist();
  assert.equal(lastResult.state.orbital.sourceRecordId, row.moleculeId);
  assert.equal(lastResult.state.orbital.fieldId, fields.latest.id); assert.equal(lastMetadata.sourceIndex, fields.mos.length);
  assert.equal(lastResult.state.orbital.fieldUnits, lastMetadata.units);
  assert.ok(lastResult.item.fieldLabel.includes(`Source RHF MO ${lastMetadata.sourceIndex}`));
  assert.ok(lastResult.item.fieldLabel.includes(`source occupation ${lastMetadata.sourceOccupation}`));
  assert.ok(lastResult.item.fieldLabel.includes(`source eigenvalue ${lastMetadata.sourceEigenvalue} Hartree`));
  assert.ok(Number.isFinite(lastResult.state.orbital.isovalue) && lastResult.state.orbital.isovalue > 0);
  assert.ok(lastImage.sceneInk.sceneInkPixels > 80, 'last source MO must render a visible signed field');
  await exportCurrent(page, row, dataset, fields.latest);
  stage('methane-core-and-last-source-mo-fields-verified', { core, last: lastEvidence });
}
async function run() {
  assertEnvironment();
  const rootUrl = new URL('/crystal-developer/', new URL(CONFIG.pagesUrl).origin).href;
  evidence.baseUrl = rootUrl; persist();
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true, ...(CONFIG.browserChannel ? { channel: CONFIG.browserChannel } : {}) });
  evidence.browser = { channel: CONFIG.browserChannel || 'playwright-chromium', version: browser.version() }; persist();
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  page.setDefaultTimeout(20_000);
  const pageUrl = new URL('dataviewer/', rootUrl).href;
  const startupStart = performance.now();
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('#viewer-host canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => window.__dataViewer?.getState?.()?.status === 'rendered', null, { timeout: 30_000 });
  await page.locator('#source-list [data-source-id="cafes-qm9-spatial"]').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => (document.querySelector('#orbital-dataset')?.options.length || 0) >= 100, null, { timeout: 45_000 });
  evidence.timings.startupMs = Number((performance.now() - startupStart).toFixed(2)); persist();
  const loaded = await verifyManifest(page, pageUrl);
  stage('pinned-published-manifest-and-browser-startup-verified', { startupMs: evidence.timings.startupMs,
    manifestSha256: evidence.manifest.sha256, retainedCount: loaded.records.length });

  const loopStart = performance.now();
  for (const row of loaded.records) {
    stageName = `visible-select-${row.moleculeId}`;
    await selectExactRecord(row, page, loaded.byMolecule.get(row.moleculeId));
  }
  evidence.timings.all100VisibleSelectionMs = Number((performance.now() - loopStart).toFixed(2));
  evidence.timings.meanVisibleSelectionMs = Number((evidence.timings.all100VisibleSelectionMs / loaded.records.length).toFixed(2));
  stage('all-100-retained-structures-selected-through-visible-search-and-cards', { count: evidence.selectionCases.length,
    elapsedMs: evidence.timings.all100VisibleSelectionMs, meanMs: evidence.timings.meanVisibleSelectionMs });

  const rich = new Map(RICH_IDS.map(id => [id, loaded.records.find(row => row.moleculeId === id)]));
  for (const [id, row] of rich) assert.ok(row, `${id} must be included in the published retained 100`);
  const isomerSearch = await visibleSearch('C2H6O', page);
  const isomerCards = await page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"]`).evaluateAll(cards => cards.map(card => ({
    id: card.dataset.recordId, title: card.querySelector('.result-title')?.textContent || '',
    datasetId: card.dataset.volumeDatasetId || null, fieldId: card.dataset.volumeFieldId || null,
  })));
  evidence.formulaIdentityCases.push({ query: 'C2H6O', elapsedMs: Number(isomerSearch.elapsedMs.toFixed(2)), cards: isomerCards }); persist();
  assert.deepEqual(isomerCards.map(card => card.id).sort(), ['qm9_000014', 'qm9_000015']);
  for (const card of isomerCards) {
    const sample = rich.get(card.id); assert.ok(card.title.includes(sample.sampleId)); assert.equal(card.datasetId, sample.datasetId);
  }
  const idSearch = await visibleSearch('id:qm9_000184', page);
  const idCards = await page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"]`).evaluateAll(cards => cards.map(card => ({ id: card.dataset.recordId, title: card.querySelector('.result-title')?.textContent || '' })));
  evidence.formulaIdentityCases.push({ query: 'id:qm9_000184', elapsedMs: Number(idSearch.elapsedMs.toFixed(2)), cards: idCards }); persist();
  assert.deepEqual(idCards.map(card => card.id), ['qm9_000184']);
  assert.ok(idCards[0].title.includes(rich.get('qm9_000184').sampleId));
  stage('exact-formula-isomer-and-id-search-controls-verified', { formulaResults: isomerCards.map(card => card.id), idResults: idCards.map(card => card.id) });

  // Curated deep checks keep costly alternate-field work bounded while covering
  // low/high atomic-number elements, isomeric formulas and the largest molecule.
  const deepPlan = [
    ['qm9_000001', 'occupied', 'phase', 'cafes-broad-qm9_000001-mo-occupied.png', true],
    ['qm9_000001', 'virtual', 'phase', 'cafes-broad-qm9_000001-mo-virtual.png', true],
    ['qm9_000001', 'density', 'density', 'cafes-broad-qm9_000001-density.png', true],
    ['qm9_000002', 'occupied', 'phase', null, false], ['qm9_000003', 'virtual', 'phase', null, false],
    ['qm9_000004', 'occupied', 'phase', null, false], ['qm9_000006', 'virtual', 'phase', null, false],
    ['qm9_000014', 'occupied', 'phase', null, false], ['qm9_000015', 'virtual', 'phase', null, false],
    ['qm9_000020', 'density', 'density', null, false], ['qm9_000053', 'occupied', 'phase', null, false],
    ['qm9_000184', 'occupied', 'phase', 'cafes-broad-qm9_000184-mo.png', true],
    ['qm9_000214', 'latest', 'phase', 'cafes-broad-qm9_000214-mo.png', true],
    ['qm9_000214', 'density', 'density', null, true], ['qm9_000230', 'occupied', 'phase', null, true],
  ];
  const richUiSelected = new Set();
  const richCanvasCaptured = new Set();
  for (const [id, choice, mode, screenshot, exportIt] of deepPlan) {
    const row = rich.get(id), dataset = loaded.byMolecule.get(id), fields = choiceFields(dataset);
    if (!richUiSelected.has(id)) {
      await selectExactRecord(row, page, dataset);
      richUiSelected.add(id);
    }
    const field = fields[choice];
    if (!field) throw new Error(`${id} lacks planned ${choice} field`);
    stageName = `rich-field-${id}-${field.id}`;
    const canvasScreenshot = screenshot || (richCanvasCaptured.has(id) ? null : `cafes-broad-${id}-source-field.png`);
    const result = await loadField(row, dataset, field, page, { mode, screenshot: canvasScreenshot });
    if (canvasScreenshot) richCanvasCaptured.add(id);
    if (exportIt) await exportCurrent(page, row, dataset, field);
  }
  const completedRichIds = [...new Set(evidence.richFieldCases.filter(item => item.validationState === 'passed').map(item => item.moleculeId))].sort();
  const expectedRichIds = [...RICH_IDS].sort();
  evidence.richCoverage = { expectedMoleculeIds: expectedRichIds, completedMoleculeIds: completedRichIds,
    completedCount: completedRichIds.length, fieldEvaluationCount: evidence.richFieldCases.length, validationState: 'captured-before-assertions' };
  persist();
  assert.deepEqual(completedRichIds, expectedRichIds, 'all twelve planned rich-check molecules must complete at least one source-bound field load');
  stage('curated-12-molecule-occupied-virtual-density-fields-evaluated', { richMoleculeCount: completedRichIds.length,
    fieldEvaluationCount: evidence.richFieldCases.length, exportCount: evidence.exports.length });

  const cf4Row = rich.get('qm9_000184'), cf4Dataset = loaded.byMolecule.get('qm9_000184');
  await selectExactRecord(cf4Row, page, cf4Dataset);
  const cf4Core = await verifyCoreContour(page, cf4Row, cf4Dataset, choiceFields(cf4Dataset).core,
    'cafes-broad-qm9_000184-mo');
  stage('cf4-core-default-and-lowered-contours-retained', cf4Core);
  await verifyMethaneCoreAndLastMo(page, loaded, rich);

  // Cancellation: start a source field evaluation and immediately select a
  // different visible exact result; stale volume identity must not survive.
  const cancelRow = rich.get('qm9_000230');
  await selectExactRecord(cancelRow, page, loaded.byMolecule.get(cancelRow.moleculeId));
  await page.locator('#orbital-field').selectOption(choiceFields(loaded.byMolecule.get(cancelRow.moleculeId)).density.id);
  await page.locator('#orbital-mode').selectOption('density');
  await page.locator('#orbital-load').click();
  const cancelStarted = performance.now();
  await page.waitForFunction(() => document.querySelector('#orbital-message')?.textContent === 'Verifying and loading the source volume…', null, { timeout: 5_000 });
  await visibleSearch('id:qm9_000184', page);
  const abortObservation = { elapsedMs: Number((performance.now() - cancelStarted).toFixed(2)),
    message: await page.locator('#orbital-message').innerText(), state: await page.evaluate(() => window.__dataViewer.getState()),
    visibleResultCount: await page.locator('#result-list .result-card[data-source-id="cafes-qm9-spatial"]').count() };
  evidence.cancellation = { startedFor: cancelRow.moleculeId, supersedingQuery: 'id:qm9_000184', abortObservation,
    validationState: 'aborted-state-captured-before-assertions' }; persist();
  assert.match(abortObservation.message, /Field loading was cancelled because a new search started/u,
    'starting the replacement exact search must cancel the in-flight stored field evaluation');
  await page.locator('#result-list .result-card[data-source-id="cafes-qm9-spatial"][data-record-id="qm9_000184"]').click();
  await page.waitForFunction(() => window.__dataViewer?.getState?.()?.orbital?.sourceRecordId === 'qm9_000184'
    && window.__dataViewer?.getState?.()?.status === 'rendered', null, { timeout: LIMITS.fieldTimeoutMs });
  const cancelState = await page.evaluate(() => window.__dataViewer.getState());
  const cancelEvidence = { elapsedMs: Number((performance.now() - cancelStarted).toFixed(2)), abortObservation, state: cancelState,
    message: await page.locator('#orbital-message').innerText(), viewerRecordId: cancelState.recordId,
    sourceMoleculeId: cancelState.orbital.sourceRecordId };
  evidence.cancellation = cancelEvidence; persist();
  assert.equal(cancelState.orbital.sourceRecordId, 'qm9_000184');
  assert.ok(cancelState.orbital.fieldId === null || cancelState.orbital.datasetId !== loaded.byMolecule.get('qm9_000230').id,
    'superseded field load must not commit against the prior molecule');
  stage('superseded-source-field-does-not-commit-to-prior-molecule', cancelEvidence);

  const mobileCases = [];
  for (const id of ['qm9_000001', 'qm9_000184', 'qm9_000230']) {
    stageName = `mobile-render-${id}`;
    const row = rich.get(id), dataset = loaded.byMolecule.get(id), field = choiceFields(dataset).occupied;
    await selectExactRecord(row, page, dataset);
    const mobileField = await loadField(row, dataset, field, page, { mode: 'phase' });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const layout = await page.evaluate(() => ({ viewport: innerWidth, documentWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      viewer: document.querySelector('#viewer-host')?.getBoundingClientRect().toJSON(), field: document.querySelector('#orbital-field')?.getBoundingClientRect().toJSON(),
      dataset: document.querySelector('#orbital-dataset')?.getBoundingClientRect().toJSON() }));
    const stem = `cafes-broad-${id}-mobile`;
    const fullPage = captureImage(`${stem}-full.png`, await page.screenshot({ fullPage: true }));
    const canvas = captureImage(`${stem}-canvas.png`, await page.locator('#viewer-host canvas').first().screenshot(), { checkInk: true });
    const item = { moleculeId: id, sampleId: row.sampleId, datasetId: dataset.id, fieldId: field.id,
      sourceRecordId: mobileField.state.orbital.sourceRecordId, state: mobileField.state.orbital, layout, fullPage, canvas };
    mobileCases.push(item); evidence.mobile = mobileCases; persist();
    assert.equal(item.sourceRecordId, id); assert.equal(item.state.datasetId, dataset.id); assert.equal(item.state.fieldId, field.id);
    assert.ok(layout.documentWidth <= layout.viewport + 1);
    assert.ok(layout.viewer?.width > 0 && layout.field?.width > 0 && layout.dataset?.width > 0);
    assert.ok(canvas.sceneInk.sceneInkPixels > 80, `${id} mobile source field must remain visibly rendered`);
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  assert.deepEqual(mobileCases.map(item => item.moleculeId), ['qm9_000001', 'qm9_000184', 'qm9_000230']);
  stage('mobile-methane-cf4-and-largest-molecule-fields-and-controls-fit-375px', { mobileCases });

  const capturedImageNames = evidence.images.map(item => item.name).sort();
  const expectedImageNames = [...IMAGE_NAMES].sort();
  const exportedMolecules = [...new Set(evidence.exports.map(item => item.moleculeId))].sort();
  evidence.visualAndExportCoverage = { capturedImageNames, expectedImageNames, imageCount: capturedImageNames.length,
    exportedMolecules, requiredExportMolecules: ['qm9_000001', 'qm9_000184', 'qm9_000214', 'qm9_000230'],
    validationState: 'captured-before-final-assertions' }; persist();
  assert.deepEqual(capturedImageNames, expectedImageNames, 'all named 12-rich canvas, core/last and three mobile evidence images must be retained');
  for (const id of ['qm9_000001', 'qm9_000184', 'qm9_000214', 'qm9_000230']) {
    assert.ok(exportedMolecules.includes(id), `${id} must have a parsed source-frame export`);
  }

  evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString();
  evidence.elapsedMs = Date.parse(evidence.finishedAt) - Date.parse(evidence.startedAt); persist();
}
try { persist(); await run(); }
catch (error) {
  evidence.state = 'failed'; evidence.finishedAt = new Date().toISOString();
  evidence.failure = { stage: stageName, name: error?.name || 'Error', message: error?.message || String(error),
    stack: String(error?.stack || '').split('\n').slice(0, 12) }; persist(); console.error(error); process.exitCode = 1;
} finally { await browser?.close(); }
