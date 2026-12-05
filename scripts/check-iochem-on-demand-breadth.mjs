import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { iochemExportSourceMetadata } from './iochem-export-evidence.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';
import { parseCube } from '../dataviewer/orbitals/volume.mjs';

assertHostedEnvironment();
const pagesUrl = new URL(process.env.PAGES_URL || '');
const expectedProductCommit = String(process.env.EXPECTED_SOURCE_COMMIT || '').toLowerCase();
const expectedCheckerCommit = String(process.env.EXPECTED_CHECKER_COMMIT || expectedProductCommit).toLowerCase();
assert.equal(pagesUrl.protocol, 'https:');
assert.equal(pagesUrl.origin, 'https://wowo515151.github.io');
assert.equal(pagesUrl.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(pagesUrl.search + pagesUrl.hash + pagesUrl.username + pagesUrl.password, '');
assert.match(expectedProductCommit, /^[a-f0-9]{40}$/u);
assert.match(expectedCheckerCommit, /^[a-f0-9]{40}$/u);
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
if (process.env.GITHUB_SHA) assert.equal(expectedCheckerCommit, process.env.GITHUB_SHA.toLowerCase());
assert.ok(!process.env.BROWSER_CHANNEL || process.env.BROWSER_CHANNEL === 'chrome');

const { chromium } = await import('playwright');
const SOURCE_ID = 'iochem-bd-molecular-electronics';
const DENSITY_FIELD = 'source-density-grid';
const TARGET_PAIRS = 12;
const MAX_FORMULA_QUERIES = 8;
const MAX_CANDIDATE_LOADS = 24;
const MAX_EXPORTS = 6;
const MAX_IMAGES = 40;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_EXPORT_BYTES = 32 * 1024 * 1024;
const FORMULA_QUERIES = [
  { formula: 'CH4', family: 'small hydrocarbon' },
  { formula: 'NH3', family: 'nitrogen hydride' },
  { formula: 'H2O', family: 'oxygen hydride' },
  { formula: 'C2H6O', family: 'oxygenated organic; isomer identity unverified' },
  { formula: 'C6H6', family: 'aromatic hydrocarbon' },
  { formula: 'C7H8', family: 'aromatic hydrocarbon' },
  { formula: 'C8H10N4O2', family: 'nitrogen/oxygen heteroaromatic formula' },
  { formula: 'C15H24', family: 'larger hydrocarbon' },
];
const ANCHOR_ITEM_ID = '000010270';
const ANCHOR_QUERY = `id:${ANCHOR_ITEM_ID}`;
const evidenceDir = path.resolve('dataviewer-evidence');
const imageDir = path.join(evidenceDir, 'iochem-on-demand-breadth-images');
const evidencePath = path.join(evidenceDir, 'iochem-on-demand-breadth.json');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  schema: 1, state: 'running', startedAt: new Date().toISOString(), pagesUrl: pagesUrl.href,
  appUrl: new URL('dataviewer/', new URL('/crystal-developer/', pagesUrl.origin)).href,
  expectedProductCommit, expectedCheckerCommit, repository: process.env.GITHUB_REPOSITORY,
  workflowRunId: process.env.GITHUB_RUN_ID || null, attempt: process.env.GITHUB_RUN_ATTEMPT || null,
  scope: { targetPairs: TARGET_PAIRS, maxFormulaQueries: MAX_FORMULA_QUERIES, maxCandidateLoads: MAX_CANDIDATE_LOADS,
    maxExports: MAX_EXPORTS, maxImages: MAX_IMAGES, onlyVisibleSearchAndResultCardSelection: true,
    sourceMOAndSameItemDensityRequiredPerPositive: true, localCatalogFallbackUsed: false },
  formulaQueries: [], candidateAttempts: [], completePairs: [], exports: [], images: [],
  browserRequests: [], browserResponses: [], browserRequestFailures: [], unsupported: [], mobile: null, cancellation: null,
};
let browser;
let page;
let candidateLoadCount = 0;
let sourceFormulaQueryCount = 0;
const seenSourceUuids = new Set();

function save() {
  mkdirSync(evidenceDir, { recursive: true }); mkdirSync(imageDir, { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}
function record(name, details = {}) {
  evidence.stages ||= []; evidence.stages.push({ name, at: new Date().toISOString(), ...details }); save();
}
function browserState() { return page.evaluate(() => window.__dataViewer?.getState?.() || null); }
function safeUuid(value) { return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(String(value || '')); }
function canonicalFormula(value) {
  const source = String(value || '').replace(/\s+/gu, '');
  if (!source) return null;
  const counts = new Map(); let offset = 0;
  for (const match of source.matchAll(/([A-Z][a-z]?)(\d*)/gu)) {
    if (match.index !== offset) return null;
    const amount = match[2] ? Number(match[2]) : 1;
    if (!Number.isSafeInteger(amount) || amount < 1) return null;
    counts.set(match[1], (counts.get(match[1]) || 0) + amount); offset += match[0].length;
  }
  if (!counts.size || offset !== source.length) return null;
  const elements = [...counts.keys()];
  const order = elements.includes('C') ? ['C', ...(elements.includes('H') ? ['H'] : []), ...elements.filter(item => item !== 'C' && item !== 'H').sort()]
    : elements.sort();
  return order.map(element => `${element}${counts.get(element) === 1 ? '' : counts.get(element)}`).join('');
}

async function capture(name) {
  assert.ok(evidence.images.length < MAX_IMAGES, 'bounded image budget exceeded');
  assert.match(name, /^iochem-[a-f0-9-]+-[a-z0-9-]+\.png$/u);
  const canvas = page.locator('#viewer-host canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 20_000 });
  const bytes = await canvas.screenshot();
  assert.ok(bytes.length > 0 && bytes.length <= MAX_IMAGE_BYTES);
  const target = path.join(imageDir, name); writeFileSync(target, bytes);
  const metrics = sceneInkMetrics(bytes);
  const item = { name, path: path.relative(process.cwd(), target).replaceAll('\\', '/'), bytes: bytes.length,
    sha256: digest(bytes), sceneInkPixels: metrics.sceneInkPixels, dimensions: { width: metrics.width, height: metrics.height } };
  evidence.images.push(item); save(); return item;
}

function parseXyz(text) {
  const lines = String(text || '').trimEnd().split(/\r?\n/u); const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 512); assert.ok(lines.length >= count + 2);
  const atoms = lines.slice(2, 2 + count).map(line => {
    const parts = line.trim().split(/\s+/u); const positionAngstrom = parts.slice(1, 4).map(Number);
    assert.equal(positionAngstrom.length, 3); assert.ok(positionAngstrom.every(Number.isFinite));
    return { element: parts[0], positionAngstrom };
  });
  return { count, atoms };
}

function compareFrame(grid, xyz, label) {
  assert.equal(grid.atoms.length, xyz.count, `${label}: source grid atom count differs from paired XYZ`);
  const periodicTable = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  let maximumDeltaAngstrom = 0;
  for (let index = 0; index < grid.atoms.length; index++) {
    const cubeAtom = grid.atoms[index], xyzAtom = xyz.atoms[index];
    assert.equal(periodicTable[cubeAtom.atomicNumber], xyzAtom.element, `${label}: atom ${index + 1} element/order differs`);
    for (let axis = 0; axis < 3; axis++) maximumDeltaAngstrom = Math.max(maximumDeltaAngstrom, Math.abs(cubeAtom.position[axis] - xyzAtom.positionAngstrom[axis]));
  }
  assert.ok(maximumDeltaAngstrom <= 2e-5, `${label}: exported CUBE and exact source frame differ by ${maximumDeltaAngstrom} Å`);
  return { atomCount: xyz.count, maximumDeltaAngstrom };
}

async function exportField(label, itemId, expectedUuid, expectedFieldId, expectedFormula) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20_000 }), page.locator('#orbital-export').click()]);
  const location = await download.path(); assert.ok(location, `${label}: export has no download path`);
  const bytes = readFileSync(location); assert.ok(bytes.length > 0 && bytes.length <= MAX_EXPORT_BYTES, `${label}: export exceeds inspection cap`);
  const bundle = JSON.parse(bytes.toString('utf8'));
  assert.equal(bundle.schema, 'crystal-developer.volume-field.v1'); assert.equal(bundle.field.id, expectedFieldId);
  assert.equal(bundle.dataset.providerId, SOURCE_ID); assert.equal(bundle.dataset.source.id, itemId);
  assert.equal(bundle.dataset.source.entryUuid, expectedUuid); assert.ok(typeof bundle.originalText === 'string' && bundle.originalText.length > 0);
  assert.equal(canonicalFormula(bundle.dataset.formula), expectedFormula, `${label}: exported source formula must match the visible source card`);
  const sourceMeta = iochemExportSourceMetadata(bundle); const grid = parseCube(bundle.originalText); const xyz = parseXyz(bundle.dataset.geometry.data);
  const frame = compareFrame(grid, xyz, label);
  if (expectedFieldId === DENSITY_FIELD) {
    const sourceResponse = responseFor(expectedUuid, 'density-cube');
    assert.ok(sourceResponse, `${label}: same-item density response must be retained for export checks`);
    assert.equal(sourceMeta.sourceDownload.itemId, itemId, `${label}: density export must retain the same ioChem item ID`);
    assert.equal(sourceMeta.sourceDownload.entryUuid, expectedUuid, `${label}: density export must retain the same ioChem item UUID`);
    assert.equal(sourceMeta.sourceDownload.compressedBytes, sourceResponse.contentLength,
      `${label}: density export compressed byte count must match the HTTP payload, not decoded CUBE size`);
    assert.equal(sourceMeta.sourceDownload.compressedSHA256, sourceResponse.fileSha256,
      `${label}: density export compressed SHA-256 must match the verified source response`);
    assert.equal(sourceMeta.sourceDownload.providerChecksumVerified, true, `${label}: provider checksum must be retained as verified`);
    if (itemId === ANCHOR_ITEM_ID) assert.match(String(bundle.field.sourceDensityConvention), /83\.999275.*114.*unresolved/u,
      'export must retain the exact C15H24 density convention caveat');
    else assert.doesNotMatch(String(bundle.field.sourceDensityConvention || ''), /83\.999275/u,
      'export must not carry the C15H24 caveat onto another source item');
  }
  const summary = { label, fileName: download.suggestedFilename(), bytes: bytes.length, sha256: digest(bytes),
    itemId, sourceUuid: expectedUuid, formula: canonicalFormula(bundle.dataset.formula), sourceFormula: bundle.dataset.formula,
    sourceDensityConvention: bundle.field.sourceDensityConvention || null, field: { id: bundle.field.id, quantity: bundle.field.quantity,
      units: bundle.field.units || null, sourceIndex: bundle.field.evaluator?.sourceIndex ?? null,
      occupancyMarker: bundle.field.occupancyMarker || null,
      sourceOutputSHA256: bundle.field.evaluator?.sourceOutputSHA256 || null },
    grid: { dimensions: grid.dimensions, voxelCount: grid.voxelCount, min: grid.min, max: grid.max }, frame,
    sourceSampling: sourceMeta.sourceSampling ? { sourceDimensions: sourceMeta.sourceSampling.sourceDimensions,
      displayDimensions: sourceMeta.sourceSampling.displayDimensions, sourceVoxelCount: sourceMeta.sourceSampling.sourceVoxelCount,
      displayedVoxelCount: sourceMeta.sourceSampling.displayedVoxelCount, stride: sourceMeta.sourceSampling.stride,
      sourceSpatialUnits: sourceMeta.sourceSampling.sourceSpatialUnits, scalarValuesUnchanged: sourceMeta.sourceSampling.scalarValuesUnchanged,
      sourceCompressedSHA256: sourceMeta.sourceSampling.sourceCompressedSHA256 } : null,
    sourceDownload: sourceMeta.sourceDownload ? { fileName: sourceMeta.sourceDownload.fileName,
      compressedBytes: sourceMeta.sourceDownload.compressedBytes, compressedSHA256: sourceMeta.sourceDownload.compressedSHA256,
      providerChecksumVerified: sourceMeta.sourceDownload.providerChecksumVerified,
      providerChecksumAlgorithm: sourceMeta.sourceDownload.providerChecksumAlgorithm,
      sourceUrl: sourceMeta.sourceDownload.sourceUrl } : null };
  evidence.exports.push(summary); save(); return { bundle, grid, xyz, summary, sourceMeta };
}

async function submitVisibleSearch(query) {
  await page.locator('#search-tab').click();
  await page.locator('#query').fill(query);
  const responsePromise = page.waitForResponse(response => {
    const url = new URL(response.url()); return url.hostname === 'crystal-molecular-data-20261204.just-mule-4855.chatgpt.site'
      && url.pathname === '/v1/iochem/search';
  }, { timeout: 90_000 });
  await page.locator('#search-form').evaluate(form => form.requestSubmit());
  const response = await responsePromise; assert.equal(response.status(), 200, `visible search ${query} must receive an HTTP 200`);
  await page.waitForFunction(() => {
    const status = document.querySelector('#search-status')?.textContent || '';
    return !/Searching|Loading source records/u.test(status);
  }, null, { timeout: 90_000 });
  await page.waitForTimeout(80);
  return response;
}

async function waitCandidateSelection(itemId, uuid) {
  await page.waitForFunction(({ itemId, uuid }) => {
    const state = window.__dataViewer?.getState?.();
    const overlay = document.querySelector('#viewer-overlay'); const overlayText = overlay && !overlay.hidden ? overlay.textContent || '' : '';
    const selected = state?.orbital?.providerId === 'iochem-bd-molecular-electronics'
      && state?.orbital?.sourceRecordId === itemId && state?.orbital?.datasetId === `iochem-${uuid}`;
    return selected || /Could not load this record|Could not load .*Still displaying/u.test(overlayText);
  }, { itemId, uuid }, { timeout: 90_000 });
  await page.waitForTimeout(100);
  return browserState();
}

function responseFor(uuid, key) {
  return evidence.browserResponses.find(item => item.path.includes(`/item/${uuid}/field/${key}`) && item.status === 200) || null;
}

async function attemptCandidate({ formula, family, query, card, resultCount, isAnchor = false }) {
  const itemId = await card.getAttribute('data-source-record-id');
  const uuid = await card.getAttribute('data-record-id');
  const cardText = await card.innerText();
  const cardFormulaText = String(await card.locator('.result-meta').innerText().catch(() => '')).split('·')[0].trim();
  const observedFormula = canonicalFormula(cardFormulaText);
  const expectedFormula = canonicalFormula(formula);
  const attempt = { formula: expectedFormula, queriedFormula: formula, sourceFormula: cardFormulaText, family, query, itemId, sourceUuid: uuid, cardText, resultCount, isAnchor,
    selectedAt: new Date().toISOString(), outcome: 'selected-unresolved' };
  evidence.candidateAttempts.push(attempt); candidateLoadCount++; save();
  assert.ok(candidateLoadCount <= MAX_CANDIDATE_LOADS, 'candidate load budget exceeded');
  if (!/^\d{6,12}$/u.test(String(itemId || '')) || !safeUuid(uuid)) {
    attempt.outcome = 'rejected-invalid-visible-card-identity'; save(); return null;
  }
  if (!observedFormula || observedFormula !== expectedFormula) {
    attempt.outcome = 'visible-card-formula-does-not-match-query';
    attempt.reason = { expectedFormula, observedFormula, sourceFormula: cardFormulaText };
    evidence.unsupported.push({ formula: expectedFormula, itemId, sourceUuid: uuid, outcome: attempt.outcome, reason: attempt.reason }); save(); return null;
  }
  await card.click();
  const state = await waitCandidateSelection(itemId, uuid);
  const orbital = state?.orbital || {};
  if (orbital.providerId !== SOURCE_ID || orbital.sourceRecordId !== itemId || orbital.datasetId !== `iochem-${uuid}`
    || orbital.fieldType !== 'orbital' || !orbital.fieldId) {
    const overlayText = await page.locator('#viewer-overlay').innerText().catch(() => '');
    attempt.outcome = 'selected-record-not-supported-as-renderable-source-MO';
    attempt.reason = overlayText || await page.locator('#search-status').innerText();
    attempt.previousVisibleItemId = orbital.sourceRecordId || null;
    evidence.unsupported.push({ formula, itemId, sourceUuid: uuid, outcome: attempt.outcome, reason: attempt.reason }); save(); return null;
  }
  const outputResponse = responseFor(uuid, 'gaussian-output');
  if (!outputResponse?.fileSha256 || !/^[a-f0-9]{64}$/iu.test(outputResponse.fileSha256)) {
    attempt.outcome = 'MO-parsed-but-source-output-response-hash-missing'; attempt.reason = outputResponse; save(); return null;
  }
  assert.equal(outputResponse.providerChecksumVerified, 'true', 'selected output provider checksum must be verified');
  assert.equal(orbital.atomCount, orbital.rendererGeometry?.mappedAtomCount, 'all source geometry atoms must map onto the selected MO grid');
  assert.equal(orbital.rendererGeometry?.unmappedAtomCount, 0);
  const fieldOptions = await page.locator('#orbital-field option').evaluateAll(nodes => nodes.map(node => ({ value: node.value, label: node.textContent || '' })));
  const selectedMoOption = fieldOptions.find(option => option.value === orbital.fieldId);
  attempt.fieldOptions = { count: fieldOptions.length, selectedFieldId: orbital.fieldId, selectedLabel: selectedMoOption?.label || null,
    firstMoLabel: fieldOptions.find(option => option.value.startsWith('source-mo-'))?.label || null,
    lastMoLabel: fieldOptions.filter(option => option.value.startsWith('source-mo-')).at(-1)?.label || null,
    occupancyMarkers: { occupied: fieldOptions.filter(option => /source occupation\s+O\b/u.test(option.label)).length,
      virtual: fieldOptions.filter(option => /source occupation\s+V\b/u.test(option.label)).length } };
  save();
  assert.ok(selectedMoOption && /source occupation\s+O\b/u.test(selectedMoOption.label), 'the initial source MO must be marked occupied by the source field label');
  if (!fieldOptions.some(option => option.value === DENSITY_FIELD)) {
    attempt.outcome = 'MO-supported-but-same-item-density-not-listed';
    attempt.sourceOutputSHA256 = outputResponse.fileSha256;
    attempt.license = orbital.sourceLicense; attempt.method = orbital.provenanceSummary;
    attempt.field = { id: orbital.fieldId, quantity: orbital.fieldQuantity, units: orbital.fieldUnits, atomCount: orbital.atomCount };
    evidence.unsupported.push({ formula, itemId, sourceUuid: uuid, outcome: attempt.outcome, sourceOutputSHA256: outputResponse.fileSha256 }); save();
    return null;
  }

  const recordData = { formula: observedFormula, sourceFormula: cardFormulaText, family, itemId, sourceUuid: uuid, query, cardText, resultCount,
    methodLabel: orbital.provenanceSummary, license: orbital.sourceLicense, sourceOutputSHA256: outputResponse.fileSha256,
    sourceOutputProviderChecksumVerified: true, mo: { fieldId: orbital.fieldId, fieldLabel: selectedMoOption.label, occupancyMarker: 'O',
      quantity: orbital.fieldQuantity, units: orbital.fieldUnits,
      min: orbital.min, max: orbital.max, isovalue: orbital.isovalue, gridDimensions: orbital.gridDimensions, atomCount: orbital.atomCount,
      mappedAtomCount: orbital.rendererGeometry.mappedAtomCount, geometryOrigin: orbital.rendererGeometry.origin,
      geometryBasis: orbital.rendererGeometry.basis }, density: null, images: [], exports: [] };
  const exportedItems = new Set(evidence.exports.map(entry => entry.itemId));
  const exportedFormulas = new Set(evidence.exports.map(entry => entry.formula));
  const exportThisItem = itemId === ANCHOR_ITEM_ID || (!exportedItems.has(itemId) && exportedItems.size < 3 && !exportedFormulas.has(observedFormula));
  recordData.exportSelected = exportThisItem;
  attempt.outcome = 'source-MO-loaded-density-pending'; attempt.sourceOutputSHA256 = outputResponse.fileSha256;
  attempt.moFieldId = orbital.fieldId; attempt.atomCount = orbital.atomCount; attempt.methodLabel = orbital.provenanceSummary;
  attempt.license = orbital.sourceLicense; save();

  const pairOrdinal = evidence.completePairs.length;
  const richImage = pairOrdinal < 4;
  if (await page.locator('#orbital-show-atoms').isChecked()) await page.locator('#orbital-show-atoms').uncheck();
  await page.locator('#orbital-mode').selectOption('phase'); await page.waitForTimeout(100);
  if (richImage) {
    const moImage = await capture(`iochem-${uuid}-mo.png`);
    recordData.images.push({ ...moImage, quantity: 'orbital', fieldId: orbital.fieldId });
    if (moImage.sceneInkPixels <= 80) {
      const minimum = Number(await page.locator('#orbital-isovalue').getAttribute('min'));
      await page.locator('#orbital-isovalue').focus(); await page.locator('#orbital-isovalue').press('Home'); await page.waitForTimeout(150);
      const adjustedImage = await capture(`iochem-${uuid}-mo-low-contour.png`);
      recordData.images.push({ ...adjustedImage, quantity: 'orbital', fieldId: orbital.fieldId, threshold: minimum });
      if (adjustedImage.sceneInkPixels <= 80) { attempt.outcome = 'source-MO-loaded-but-no-visible-phase-at-legal-thresholds'; save(); return null; }
    }
  }

  if (exportThisItem && evidence.exports.length < MAX_EXPORTS && !evidence.exports.some(entry => entry.itemId === itemId)) {
    const exportedMo = await exportField(`MO ${itemId}`, itemId, uuid, orbital.fieldId, observedFormula);
    recordData.exports.push(exportedMo.summary);
  }

  if (isAnchor) {
    const options = await page.locator('#orbital-field option').evaluateAll(nodes => nodes.map(node => ({ value: node.value, label: node.textContent || '' })));
    const virtualOption = options.find(option => option.value !== orbital.fieldId && /source occupation\s+V\b/u.test(option.label));
    const coreOption = options.find(option => option.value === 'source-mo-1');
    const lastOption = options.find(option => option.value === 'source-mo-198');
    assert.ok(virtualOption, 'anchor output must expose a source-labeled virtual MO option');
    assert.ok(coreOption && lastOption, 'anchor output must expose its source core MO 1 and last MO 198');
    for (const alternative of [
      { key: 'virtual', option: virtualOption }, { key: 'core', option: coreOption }, { key: 'last', option: lastOption },
    ]) {
      await page.locator('#orbital-field').selectOption(alternative.option.value);
      await page.locator('#orbital-load').click();
      await page.waitForFunction(({ itemId, uuid, fieldId }) => { const state = window.__dataViewer?.getState?.(); return state?.orbital?.sourceRecordId === itemId
        && state?.orbital?.datasetId === `iochem-${uuid}` && state?.orbital?.fieldId === fieldId && state?.orbital?.fieldType === 'orbital'; },
      { itemId, uuid, fieldId: alternative.option.value }, { timeout: 120_000 });
      await page.locator('#orbital-mode').selectOption('phase'); await page.waitForTimeout(120);
      const image = await capture(`iochem-${uuid}-${alternative.key}-mo.png`);
      const alternateState = await browserState();
      const result = { fieldId: alternateState.orbital.fieldId, label: alternative.option.label,
        occupancyMarker: alternative.option.label.match(/source occupation\s+([OV])\b/u)?.[1] || null,
        min: alternateState.orbital.min, max: alternateState.orbital.max, defaultSceneInkPixels: image.sceneInkPixels, image };
      if (image.sceneInkPixels <= 80) {
        result.defaultContourWasTinyOrBlank = true;
        result.legalMinimum = Number(await page.locator('#orbital-isovalue').getAttribute('min'));
        await page.locator('#orbital-isovalue').focus(); await page.locator('#orbital-isovalue').press('Home'); await page.waitForTimeout(140);
        result.lowContourImage = await capture(`iochem-${uuid}-${alternative.key}-mo-low-contour.png`);
        assert.ok(result.lowContourImage.sceneInkPixels > 80, `${alternative.key} MO must render at the visible legal minimum contour`);
      }
      recordData[`${alternative.key}MO`] = result;
      recordData.images.push({ ...image, quantity: `orbital-${alternative.key}`, fieldId: alternateState.orbital.fieldId });
      save();
    }
    await page.locator('#orbital-field').selectOption(orbital.fieldId); await page.locator('#orbital-load').click();
    await page.waitForFunction(({ itemId, uuid, fieldId }) => { const state = window.__dataViewer?.getState?.(); return state?.orbital?.sourceRecordId === itemId
      && state?.orbital?.datasetId === `iochem-${uuid}` && state?.orbital?.fieldId === fieldId && state?.orbital?.fieldType === 'orbital'; },
    { itemId, uuid, fieldId: orbital.fieldId }, { timeout: 120_000 });
    attempt.virtualMO = { fieldId: recordData.virtualMO.fieldId, occupancyMarker: recordData.virtualMO.occupancyMarker };
    attempt.coreMO = { fieldId: recordData.coreMO.fieldId, occupancyMarker: recordData.coreMO.occupancyMarker };
    attempt.lastMO = { fieldId: recordData.lastMO.fieldId, occupancyMarker: recordData.lastMO.occupancyMarker }; save();
  }

  await page.locator('#orbital-field').selectOption(DENSITY_FIELD);
  const beforeDensity = evidence.browserRequests.filter(item => item.path.includes(`/item/${uuid}/field/density-cube`)).length;
  assert.equal(beforeDensity, 0, 'selecting a density option must not start its payload request before explicit Load');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(({ itemId, uuid }) => {
    const state = window.__dataViewer?.getState?.();
    return state?.orbital?.providerId === 'iochem-bd-molecular-electronics' && state?.orbital?.sourceRecordId === itemId
      && state?.orbital?.datasetId === `iochem-${uuid}` && state?.orbital?.fieldId === 'source-density-grid'
      && state?.orbital?.fieldType === 'electron-density';
  }, { itemId, uuid }, { timeout: 120_000 });
  await page.waitForTimeout(120);
  const densityState = await browserState(); const densityOrbital = densityState.orbital;
  const densityResponse = responseFor(uuid, 'density-cube');
  if (!densityResponse?.fileSha256 || !/^[a-f0-9]{64}$/iu.test(densityResponse.fileSha256)
    || densityResponse.providerChecksumVerified !== 'true') {
    attempt.outcome = 'density-loaded-but-source-checksum-response-not-verified'; save(); return null;
  }
  assert.equal(densityOrbital.probabilityAllowed, false, 'electron-density must not enable squared-amplitude probability mode');
  assert.equal(densityOrbital.atomCount, densityOrbital.rendererGeometry?.mappedAtomCount);
  assert.equal(densityOrbital.rendererGeometry?.unmappedAtomCount, 0);
  const visibleDensityProvenance = await page.locator('#orbital-provenance').innerText();
  recordData.density = { fieldId: densityOrbital.fieldId, quantity: densityOrbital.fieldQuantity, units: densityOrbital.fieldUnits,
    unitsBasis: densityOrbital.fieldUnitsBasis, min: densityOrbital.min, max: densityOrbital.max, isovalue: densityOrbital.isovalue,
    gridDimensions: densityOrbital.gridDimensions, atomCount: densityOrbital.atomCount, mappedAtomCount: densityOrbital.rendererGeometry.mappedAtomCount,
    geometryOrigin: densityOrbital.rendererGeometry.origin, geometryBasis: densityOrbital.rendererGeometry.basis,
    sourceCubesRequested: evidence.browserResponses.filter(item => item.path.includes(`/item/${uuid}/field/density-cube`)).length,
    sourceFileSHA256: densityResponse.fileSha256, providerChecksum: densityResponse.providerChecksum,
    providerChecksumVerified: densityResponse.providerChecksumVerified, sourceFileName: densityResponse.fileName,
    sourceFileBytes: densityResponse.contentLength, densityFetchedBeforeExplicitLoad: beforeDensity > 0,
    sourceDensityConvention: visibleDensityProvenance };
  if (itemId === ANCHOR_ITEM_ID) assert.match(visibleDensityProvenance, /83\.999275.*114.*unresolved/u,
    'the observed C15H24 source-integral caveat must be present on this exact density field');
  else assert.doesNotMatch(visibleDensityProvenance, /83\.999275/u,
    'the C15H24 source-integral caveat must not be attributed to another item');
  attempt.densityFieldId = densityOrbital.fieldId; attempt.sourceDensitySHA256 = densityResponse.fileSha256;

  await page.locator('#orbital-mode').selectOption('cloud');
  await page.locator('#orbital-cloud-note').waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(150);
  let densityImage = await capture(`iochem-${uuid}-density.png`);
  if (densityImage.sceneInkPixels <= 80) {
    recordData.density.defaultThresholdImage = { ...densityImage, blankAtDefaultThreshold: true };
    await page.locator('#orbital-isovalue').focus(); await page.locator('#orbital-isovalue').press('Home'); await page.waitForTimeout(180);
    const lowThreshold = Number(await page.locator('#orbital-isovalue').inputValue());
    const lowerImage = await capture(`iochem-${uuid}-density-lower-threshold.png`);
    densityImage = lowerImage; recordData.density.isovalue = Number((await browserState()).orbital.isovalue);
    recordData.density.lowerThreshold = lowThreshold;
  }
  recordData.images.push({ ...densityImage, quantity: 'electron-density', fieldId: densityOrbital.fieldId });
  if (densityImage.sceneInkPixels <= 80) {
    attempt.outcome = 'source-MO-and-density-loaded-but-density-cloud-not-visible-at-legal-thresholds'; save(); return null;
  }

  if (exportThisItem && evidence.exports.length < MAX_EXPORTS && evidence.exports.some(entry => entry.itemId === itemId && entry.field.id)) {
    const exportedDensity = await exportField(`density ${itemId}`, itemId, uuid, DENSITY_FIELD, observedFormula);
    recordData.exports.push(exportedDensity.summary);
    const sourceMeta = exportedDensity.sourceMeta;
    recordData.density.export = { sourceHeader: sourceMeta.sourceSampling.sourceHeader || null,
      sourceDensityConvention: exportedDensity.summary.sourceDensityConvention,
      originalSourceDimensions: sourceMeta.sourceSampling.sourceDimensions,
      displayDimensions: sourceMeta.sourceSampling.displayDimensions,
      stride: sourceMeta.sourceSampling.stride, scalarValuesUnchanged: sourceMeta.sourceSampling.scalarValuesUnchanged,
      maxSourceFrameDeltaAngstrom: exportedDensity.summary.frame.maximumDeltaAngstrom };
  }
  attempt.outcome = 'complete-source-MO-and-same-item-density';
  recordData.completedAt = new Date().toISOString();
  evidence.completePairs.push(recordData); save();
  return recordData;
}

async function prepareUi() {
  await page.goto(evidence.appUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('#search-form').waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator('#data-kind').selectOption('electronic');
  const sourceRow = page.locator(`#source-list [data-source-id="${SOURCE_ID}"]`);
  await sourceRow.waitFor({ state: 'visible', timeout: 45_000 }); await sourceRow.click();
  const start = Date.now();
  await page.waitForFunction(() => {
    const select = document.querySelector('#orbital-dataset');
    return select && !select.disabled;
  }, null, { timeout: 60_000 });
  evidence.startupToSourceReadyMs = Date.now() - start;
  record('electronic-source-visible-and-library-ready', { startupToSourceReadyMs: evidence.startupToSourceReadyMs });
}

async function findVisibleCard(query, exactItemId = null) {
  const cards = page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"]`);
  const count = await cards.count();
  const candidates = [];
  for (let index = 0; index < count; index++) {
    const card = cards.nth(index); const itemId = await card.getAttribute('data-source-record-id');
    const uuid = await card.getAttribute('data-record-id'); const cardText = await card.innerText();
    if (exactItemId && itemId !== exactItemId) continue;
    if (itemId && safeUuid(uuid)) candidates.push({ card, itemId, uuid, cardText });
  }
  return { count, candidates };
}

async function run() {
  save();
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}) });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  page.setDefaultTimeout(20_000);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname === 'crystal-molecular-data-20261204.just-mule-4855.chatgpt.site' && url.pathname.startsWith('/v1/iochem/')) {
      evidence.browserRequests.push({ method: request.method(), path: `${url.pathname}${url.search}`, at: new Date().toISOString() }); save();
    }
    if (url.hostname === 'iochem-bd.bsc.es') evidence.browserRequests.push({ method: request.method(), path: `${url.pathname}${url.search}`, directProviderRequest: true, at: new Date().toISOString() });
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.hostname !== 'crystal-molecular-data-20261204.just-mule-4855.chatgpt.site' || !url.pathname.startsWith('/v1/iochem/')) return;
    const headers = response.headers();
    evidence.browserResponses.push({ method: response.request().method(), path: `${url.pathname}${url.search}`, status: response.status(), at: new Date().toISOString(),
      itemId: headers['x-iochem-item-id'] || null, entryUuid: headers['x-iochem-entry-uuid'] || null,
      fieldKey: headers['x-iochem-field-key'] || null, fileName: headers['x-iochem-file-name'] || null,
      fileSha256: headers['x-iochem-file-sha256'] || null, providerChecksum: headers['x-iochem-provider-checksum'] || null,
      providerChecksumAlgorithm: headers['x-iochem-provider-checksum-algorithm'] || null,
      providerChecksumVerified: headers['x-iochem-provider-checksum-verified'] || null,
      contentLength: Number(headers['content-length']) || null, sourceUrl: headers['x-iochem-source-url'] || null }); save();
  });
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    if (url.hostname === 'crystal-molecular-data-20261204.just-mule-4855.chatgpt.site' && url.pathname.startsWith('/v1/iochem/')) {
      evidence.browserRequestFailures.push({ method: request.method(), path: `${url.pathname}${url.search}`,
        failureText: request.failure()?.errorText || null, at: new Date().toISOString() }); save();
    }
  });
  const coldStart = Date.now();
  await prepareUi(); evidence.coldStartToSourceReadyMs = Date.now() - coldStart; save();

  const anchorSearchResponse = await submitVisibleSearch(ANCHOR_QUERY);
  const anchorRows = await findVisibleCard(ANCHOR_QUERY, ANCHOR_ITEM_ID);
  evidence.anchorSearch = { query: ANCHOR_QUERY, resultCount: anchorRows.count, sourceSearchRequestStatus: anchorSearchResponse.status(), cardText: anchorRows.candidates[0]?.cardText || null };
  assert.ok(anchorRows.count >= 1 && anchorRows.candidates.length >= 1, 'known integration anchor must be found by visible exact ID search');
  const anchor = anchorRows.candidates.find(item => item.itemId === ANCHOR_ITEM_ID);
  if (anchor && candidateLoadCount < MAX_CANDIDATE_LOADS) {
    seenSourceUuids.add(anchor.uuid);
    await attemptCandidate({ formula: 'C15H24', family: 'larger hydrocarbon', query: ANCHOR_QUERY, card: anchor.card, resultCount: anchorRows.count, isAnchor: true });
  }

  for (const target of FORMULA_QUERIES) {
    if (sourceFormulaQueryCount >= MAX_FORMULA_QUERIES || candidateLoadCount >= MAX_CANDIDATE_LOADS || evidence.completePairs.length >= TARGET_PAIRS) break;
    const response = await submitVisibleSearch(target.formula); sourceFormulaQueryCount++;
    const found = await findVisibleCard(target.formula);
    const formulaQuery = { formula: target.formula, family: target.family, totalVisibleCards: found.count,
      sourceSearchStatus: response.status(), exactResults: found.candidates.length,
      selectedItemIds: [], sourceUuids: [], outcome: found.candidates.length ? 'visible-candidates' : 'no-visible-result' };
    evidence.formulaQueries.push(formulaQuery); save();
    const alreadyForFormula = evidence.completePairs.filter(item => canonicalFormula(item.formula) === canonicalFormula(target.formula)).length;
    let formulaSelections = 0;
    for (const candidate of found.candidates) {
      if (candidateLoadCount >= MAX_CANDIDATE_LOADS || evidence.completePairs.length >= TARGET_PAIRS || formulaSelections >= 3) break;
      if (seenSourceUuids.has(candidate.uuid)) continue;
      seenSourceUuids.add(candidate.uuid); formulaSelections++;
      formulaQuery.selectedItemIds.push(candidate.itemId); formulaQuery.sourceUuids.push(candidate.uuid); save();
      await attemptCandidate({ ...target, query: target.formula, card: candidate.card, resultCount: found.count });
    }
    formulaQuery.completePairs = evidence.completePairs.filter(item => canonicalFormula(item.formula) === canonicalFormula(target.formula)).length;
    formulaQuery.candidateSelections = formulaSelections; formulaQuery.preexistingPairs = alreadyForFormula; save();
  }

  if (evidence.completePairs.length >= 2) {
    const first = evidence.completePairs[0], replacement = evidence.completePairs[1];
    await submitVisibleSearch(`id:${first.itemId}`);
    const firstRows = await findVisibleCard(`id:${first.itemId}`, first.itemId);
    const firstCard = firstRows.candidates.find(item => item.uuid === first.sourceUuid);
    assert.ok(firstCard, 'cancellation source must be reselected from its visible exact-ID result card');
    await firstCard.card.click(); await waitCandidateSelection(first.itemId, first.sourceUuid);
    await page.locator('#orbital-field').selectOption(DENSITY_FIELD);
    const densityRequest = page.waitForRequest(request => { const url = new URL(request.url()); return url.pathname === `/v1/iochem/item/${first.sourceUuid}/field/density-cube`; }, { timeout: 30_000 });
    await page.locator('#orbital-load').click(); await densityRequest;
    await page.locator('#search-tab').click(); await page.locator('#query').fill(`id:${replacement.itemId}`);
    const replacementResponsePromise = page.waitForResponse(response => { const url = new URL(response.url()); return url.hostname === 'crystal-molecular-data-20261204.just-mule-4855.chatgpt.site'
      && url.pathname === '/v1/iochem/search'; }, { timeout: 90_000 });
    await page.locator('#search-form').evaluate(form => form.requestSubmit());
    const cancellationMessage = await page.locator('#orbital-message').innerText();
    evidence.cancellation = { pendingItemId: first.itemId, pendingSourceUuid: first.sourceUuid,
      replacementItemId: replacement.itemId, replacementSourceUuid: replacement.sourceUuid, fieldKey: DENSITY_FIELD,
      messageAtReplacementSearch: cancellationMessage,
      densityRequestFailure: null, outcome: 'replacement-search-superseded-density-field-load' }; save();
    assert.match(cancellationMessage, /field loading was cancelled because a new search started/i);
    const replacementResponse = await replacementResponsePromise; assert.equal(replacementResponse.status(), 200);
    const replacementRows = await findVisibleCard(`id:${replacement.itemId}`, replacement.itemId);
    const replacementCard = replacementRows.candidates.find(item => item.uuid === replacement.sourceUuid);
    assert.ok(replacementCard, 'replacement must be selected from its visible exact-ID result card');
    await replacementCard.card.click(); await waitCandidateSelection(replacement.itemId, replacement.sourceUuid);
    await page.waitForTimeout(100);
    const afterCancellation = await browserState();
    evidence.cancellation.densityRequestFailure = evidence.browserRequestFailures.find(item => item.path.includes(`/item/${first.sourceUuid}/field/density-cube`)) || null;
    evidence.cancellation.finalState = { sourceRecordId: afterCancellation?.orbital?.sourceRecordId || null,
      fieldId: afterCancellation?.orbital?.fieldId || null, fieldType: afterCancellation?.orbital?.fieldType || null };
    evidence.cancellation.outcome = 'replacement-search-kept-current-record-and-no-stale-density-commit'; save();
    assert.equal(afterCancellation?.orbital?.sourceRecordId, replacement.itemId);
    assert.equal(afterCancellation?.orbital?.fieldType, 'orbital');
    assert.notEqual(afterCancellation?.orbital?.fieldId, DENSITY_FIELD);
  }

  // A bounded mobile flow reuses two already-selected source records. It makes no new search family or provider acquisition.
  if (evidence.completePairs.length > 0) {
    const first = evidence.completePairs[0];
    const mobileSearch = await submitVisibleSearch(`id:${first.itemId}`); const mobileRows = await findVisibleCard(`id:${first.itemId}`, first.itemId);
    evidence.mobile = { itemId: first.itemId, sourceUuid: first.sourceUuid, exactIdResultCount: mobileRows.count, sourceSearchStatus: mobileSearch.status(), screenshots: [], transitions: [] }; save();
    const firstCard = mobileRows.candidates.find(item => item.uuid === first.sourceUuid);
    assert.ok(firstCard, 'mobile case must be selectable from its visible exact-ID result card');
    if (firstCard) {
      await firstCard.card.click(); await waitCandidateSelection(first.itemId, first.sourceUuid);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.locator('#orbital-mode').selectOption('phase'); await page.locator('#orbital-show-atoms').uncheck().catch(() => {}); await page.waitForTimeout(120);
      const mobileMo = await capture(`iochem-${first.sourceUuid}-mobile-mo.png`); evidence.mobile.screenshots.push({ ...mobileMo, quantity: 'orbital' }); save();
      const moMobileState = await browserState(); evidence.mobile.moState = { itemId: moMobileState.orbital.sourceRecordId, fieldId: moMobileState.orbital.fieldId, fieldType: moMobileState.orbital.fieldType };
      await page.locator('#orbital-field').selectOption(DENSITY_FIELD); await page.locator('#orbital-load').click();
      await page.waitForFunction(({ itemId, uuid }) => { const s = window.__dataViewer?.getState?.(); return s?.orbital?.sourceRecordId === itemId && s?.orbital?.datasetId === `iochem-${uuid}` && s?.orbital?.fieldId === 'source-density-grid'; },
        { itemId: first.itemId, uuid: first.sourceUuid }, { timeout: 120_000 });
      await page.locator('#orbital-mode').selectOption('cloud'); await page.waitForTimeout(120);
      const mobileDensity = await capture(`iochem-${first.sourceUuid}-mobile-density.png`); evidence.mobile.screenshots.push({ ...mobileDensity, quantity: 'electron-density' }); save();
      const state = await browserState(); evidence.mobile.densityState = { itemId: state.orbital.sourceRecordId, fieldId: state.orbital.fieldId, fieldType: state.orbital.fieldType,
        viewportWidth: 375, documentWidth: await page.evaluate(() => document.documentElement.scrollWidth), canvasWidth: await page.locator('#viewer-host canvas').evaluate(el => el.getBoundingClientRect().width) };
      assert.ok(mobileMo.sceneInkPixels > 80 && mobileDensity.sceneInkPixels > 80, 'mobile source MO and cloud must have visible scene pixels');
      assert.ok(evidence.mobile.densityState.documentWidth <= 376 && evidence.mobile.densityState.canvasWidth > 0, 'mobile document/canvas must fit the viewport');
      // Return to a second already selected record via a visible exact-ID result and prove no previous field remains.
      const second = evidence.completePairs.find(item => item.sourceUuid !== first.sourceUuid);
      if (second) {
        await submitVisibleSearch(`id:${second.itemId}`);
        const secondRows = await findVisibleCard(`id:${second.itemId}`, second.itemId);
        const secondCard = secondRows.candidates.find(item => item.uuid === second.sourceUuid);
        assert.ok(secondCard, 'mobile transition record must come from its visible exact-ID result card');
        await secondCard.card.click(); await waitCandidateSelection(second.itemId, second.sourceUuid);
        const after = await browserState();
        evidence.mobile.transitions.push({ itemId: second.itemId, sourceUuid: second.sourceUuid, selectedSource: after.selectedSource,
          fieldType: after.orbital.fieldType, fieldId: after.orbital.fieldId, activeSourceRecordId: after.orbital.sourceRecordId }); save();
        assert.equal(after.orbital.sourceRecordId, second.itemId); assert.equal(after.orbital.fieldType, 'orbital');
        assert.notEqual(after.orbital.fieldId, DENSITY_FIELD, 'transition must clear the prior source density field');
        const transitionImage = await capture(`iochem-${second.sourceUuid}-mobile-transition.png`);
        evidence.mobile.screenshots.push({ ...transitionImage, quantity: 'orbital-after-record-transition' }); save();
        assert.ok(transitionImage.sceneInkPixels > 80);
      }
    }
  }

  const sourceFormulaCounts = new Map();
  for (const item of evidence.completePairs) sourceFormulaCounts.set(item.formula, (sourceFormulaCounts.get(item.formula) || 0) + 1);
  const repeatedFormulaGroups = [...sourceFormulaCounts.entries()].filter(([, count]) => count >= 2).map(([formula]) => formula);
  evidence.coverage = { completePairs: evidence.completePairs.length, distinctSourceUuids: new Set(evidence.completePairs.map(item => item.sourceUuid)).size,
    distinctItemIds: new Set(evidence.completePairs.map(item => item.itemId)).size, formulaCounts: Object.fromEntries(sourceFormulaCounts),
    distinctFormulaCount: sourceFormulaCounts.size, repeatedFormulaGroups, sourceFormulaQueryCount, candidateLoadCount,
    exportCount: evidence.exports.length, exportItemCount: new Set(evidence.exports.map(item => item.itemId)).size,
    screenshotCount: evidence.images.length, allSelectedRequestsUsedServiceFacade: evidence.browserRequests.every(item => !item.directProviderRequest),
    pairRequestBindings: evidence.completePairs.map(item => ({ itemId: item.itemId, sourceUuid: item.sourceUuid,
      outputResponse: responseFor(item.sourceUuid, 'gaussian-output'), densityResponse: responseFor(item.sourceUuid, 'density-cube') })) };
  record('bounded-live-source-coverage-summary', evidence.coverage);
  assert.equal(evidence.coverage.completePairs, TARGET_PAIRS, `expected ${TARGET_PAIRS} live selected records with same-item MO and density; actual pair evidence retained`);
  assert.equal(evidence.coverage.distinctSourceUuids, TARGET_PAIRS, 'each complete pair must come from a distinct source UUID');
  assert.ok(evidence.coverage.distinctFormulaCount >= 6, 'broad acceptance requires at least six exact source formula groups');
  assert.ok(evidence.coverage.repeatedFormulaGroups.length >= 2, 'the search flow must show distinct source records for at least two same-formula groups; isomer identity remains unverified');
  assert.equal(evidence.coverage.exportCount, MAX_EXPORTS, 'six bounded exports must cover MO and density from three records');
  assert.equal(evidence.coverage.exportItemCount, 3);
  assert.ok(new Set(evidence.exports.map(item => item.formula)).size >= 3, 'parsed export pairs must span at least three distinct source formulas');
  assert.ok(evidence.coverage.allSelectedRequestsUsedServiceFacade, 'no browser direct-provider request is permitted');
  assert.ok(evidence.images.length <= MAX_IMAGES);
  assert.equal(evidence.mobile?.screenshots?.length, 3, 'mobile proof must include signed MO, density cloud, and record transition images');
  assert.ok(evidence.cancellation?.finalState?.fieldType === 'orbital', 'field-load cancellation must end on the replacement record without stale density');
  evidence.state = 'passed'; evidence.completedAt = new Date().toISOString(); save();
}

try { await run(); }
catch (error) {
  evidence.state = 'failed'; evidence.failure = { name: error?.name || 'Error', message: String(error?.message || error), stack: String(error?.stack || '').slice(0, 5000),
    currentState: await browserState().catch(() => null) };
  evidence.completedAt = new Date().toISOString(); save(); throw error;
}
finally { save(); if (browser) await browser.close(); }

console.log(JSON.stringify({ state: evidence.state, formulaQueries: evidence.formulaQueries.length, candidateAttempts: evidence.candidateAttempts.length,
  completePairs: evidence.completePairs.length, formulas: evidence.coverage?.distinctFormulaCount || null, exports: evidence.exports.length, images: evidence.images.length }));
