import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';
import { iochemExportSourceMetadata } from './iochem-export-evidence.mjs';
import { parseCube } from '../dataviewer/orbitals/volume.mjs';

// A focused, normal-UI check for one live ioChem-BD result. It fetches no
// provider data itself; all searches and selected file downloads come from the
// browser through the deployed, fixed-origin service.
assertHostedEnvironment();
const pagesUrl = new URL(process.env.PAGES_URL || '');
const expectedCommit = String(process.env.EXPECTED_SOURCE_COMMIT || '').toLowerCase();
const expectedCheckerCommit = String(process.env.EXPECTED_CHECKER_COMMIT || expectedCommit).toLowerCase();
assert.equal(pagesUrl.protocol, 'https:');
assert.equal(pagesUrl.origin, 'https://wowo515151.github.io');
assert.equal(pagesUrl.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(pagesUrl.search + pagesUrl.hash + pagesUrl.username + pagesUrl.password, '');
assert.match(expectedCommit, /^[a-f0-9]{40}$/u);
assert.match(expectedCheckerCommit, /^[a-f0-9]{40}$/u);
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
if (process.env.GITHUB_SHA) assert.equal(expectedCheckerCommit, process.env.GITHUB_SHA.toLowerCase());
assert.ok(!process.env.BROWSER_CHANNEL || process.env.BROWSER_CHANNEL === 'chrome');

const { chromium } = await import('playwright');
const SOURCE_ID = 'iochem-bd-molecular-electronics';
const ITEM_ID = '000010270';
const MO_FIELD = 'source-mo-57';
const DENSITY_FIELD = 'source-density-grid';
const MAX_EXPORT_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const evidenceDir = path.resolve('dataviewer-evidence');
const imageDir = path.join(evidenceDir, 'iochem-on-demand-images');
const evidencePath = path.join(evidenceDir, 'iochem-on-demand-ui.json');
const expectedImages = new Set(['iochem-on-demand-mo57.png', 'iochem-on-demand-density.png', 'iochem-on-demand-density-mobile.png']);
const appUrl = new URL('dataviewer/', new URL('/crystal-developer/', pagesUrl.origin)).href;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  schema: 1, state: 'running', startedAt: new Date().toISOString(), pagesUrl: pagesUrl.href,
  appUrl, expectedProductCommit: expectedCommit, expectedCheckerCommit, repository: process.env.GITHUB_REPOSITORY,
  workflowRunId: process.env.GITHUB_RUN_ID || null, attempt: process.env.GITHUB_RUN_ATTEMPT || null,
  target: { sourceId: SOURCE_ID, query: `id:${ITEM_ID}`, itemId: ITEM_ID, sourceUuid: null },
  limits: { selectedRecords: 1, screenshots: expectedImages.size, maxImageBytes: MAX_IMAGE_BYTES, maxExportBytes: MAX_EXPORT_BYTES,
    noSourceCodeOrAcquisition: true, densityFetchedOnlyAfterFieldSelection: true },
  browserRequests: [], stages: [], images: [], exports: [], diagnostics: [],
  sourceData: { mode: 'external on-demand search and selected-record file reads; no local library fallback used for ioChem results' },
};
let browser;
let page;

function save() {
  mkdirSync(evidenceDir, { recursive: true });
  mkdirSync(imageDir, { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}
function stage(name, data = {}) { evidence.stages.push({ name, at: new Date().toISOString(), ...data }); save(); }
function sha256(buffer) { return digest(buffer); }

function parseXyz(text) {
  const lines = String(text || '').trimEnd().split(/\r?\n/u);
  const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 512);
  assert.ok(lines.length >= count + 2);
  const atoms = lines.slice(2, 2 + count).map(line => {
    const parts = line.trim().split(/\s+/u); const positionAngstrom = parts.slice(1, 4).map(Number);
    assert.equal(positionAngstrom.length, 3); assert.ok(positionAngstrom.every(Number.isFinite));
    return { element: parts[0], positionAngstrom };
  });
  return { count, atoms };
}

function compareSourceFrame(grid, xyz, label) {
  assert.equal(grid.atoms.length, xyz.count, `${label} CUBE and XYZ atom counts differ`);
  const periodicTable = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
  let maximumDeltaAngstrom = 0;
  for (let i = 0; i < grid.atoms.length; i++) {
    const cubeAtom = grid.atoms[i], xyzAtom = xyz.atoms[i];
    assert.equal(periodicTable[cubeAtom.atomicNumber], xyzAtom.element, `${label} atom ${i + 1} source element/order differs`);
    for (let axis = 0; axis < 3; axis++) maximumDeltaAngstrom = Math.max(maximumDeltaAngstrom, Math.abs(cubeAtom.position[axis] - xyzAtom.positionAngstrom[axis]));
  }
  assert.ok(maximumDeltaAngstrom <= 2e-5, `${label} exported CUBE and paired source geometry differ by ${maximumDeltaAngstrom} Å`);
  return { atomCount: xyz.count, maximumDeltaAngstrom };
}

async function capture(name) {
  assert.ok(expectedImages.has(name));
  const canvas = page.locator('#viewer-host canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 20_000 });
  const bytes = await canvas.screenshot();
  assert.ok(bytes.length > 0 && bytes.length <= MAX_IMAGE_BYTES);
  const pathName = path.join(imageDir, name); writeFileSync(pathName, bytes);
  const metrics = sceneInkMetrics(bytes);
  const entry = { name, path: path.relative(process.cwd(), pathName).replaceAll('\\', '/'), bytes: bytes.length, sha256: sha256(bytes), sceneInkPixels: metrics.sceneInkPixels, dimensions: { width: metrics.width, height: metrics.height } };
  evidence.images.push(entry); save();
  return entry;
}

async function state() { return page.evaluate(() => window.__dataViewer?.getState?.() || null); }
async function waitForLoaded(fieldId) {
  await page.waitForFunction(id => {
    const current = window.__dataViewer?.getState?.();
    const message = document.querySelector('#orbital-message')?.textContent || '';
    return current?.status === 'rendered' && current?.orbital?.fieldId === id && message.includes('loaded with its matching');
  }, fieldId, { timeout: 120_000 });
  await page.waitForTimeout(150);
  return state();
}

async function exportField(label, expectedFieldId) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20_000 }), page.locator('#orbital-export').click()]);
  const location = await download.path();
  assert.ok(location, `${label} export did not produce a download`);
  const bytes = readFileSync(location);
  assert.ok(bytes.byteLength > 0 && bytes.byteLength <= MAX_EXPORT_BYTES, `${label} export exceeded the bounded inspection size`);
  const bundle = JSON.parse(bytes.toString('utf8'));
  assert.equal(bundle.schema, 'crystal-developer.volume-field.v1');
  const sourceMetadata = iochemExportSourceMetadata(bundle);
  assert.equal(bundle.field.id, expectedFieldId);
  assert.equal(bundle.dataset.providerId, SOURCE_ID);
  assert.equal(bundle.dataset.source.id, ITEM_ID);
  assert.equal(bundle.dataset.source.entryUuid, evidence.target.sourceUuid);
  assert.ok(typeof bundle.originalText === 'string' && bundle.originalText.length > 0);
  const grid = parseCube(bundle.originalText); const xyz = parseXyz(bundle.dataset.geometry.data);
  const frame = compareSourceFrame(grid, xyz, label);
  const entry = { label, fileName: download.suggestedFilename(), bytes: bytes.byteLength, sha256: sha256(bytes),
    sourceId: bundle.dataset.source.id, sourceUuid: bundle.dataset.source.entryUuid, formula: bundle.dataset.formula,
    field: { id: bundle.field.id, quantity: bundle.field.quantity, units: bundle.field.units, sourceIndex: bundle.field.evaluator?.sourceIndex ?? null,
      occupancyMarker: bundle.field.occupancyMarker || null, sourceOutputSHA256: bundle.field.evaluator?.sourceOutputSHA256 || null },
    cube: { dimensions: grid.dimensions, voxelCount: grid.voxelCount, min: grid.min, max: grid.max }, frame,
    sourceOutputSHA256: bundle.dataset.source.sourceOutputSHA256 || null,
    density: sourceMetadata.sourceSampling,
    densityDownload: sourceMetadata.sourceDownload };
  evidence.exports.push(entry); save();
  return { bundle, grid, xyz, entry, sourceMetadata };
}

async function run() {
  save();
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}) });
  evidence.browser = { channel: process.env.BROWSER_CHANNEL || 'playwright chromium', version: browser.version() }; save();
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  page.setDefaultTimeout(20_000);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname === 'crystal-molecular-data-20261204.just-mule-4855.chatgpt.site') {
      evidence.browserRequests.push({ method: request.method(), path: `${url.pathname}${url.search}`, at: new Date().toISOString() }); save();
    }
    if (url.hostname === 'iochem-bd.bsc.es') evidence.diagnostics.push({ kind: 'direct-provider-request', url: `${url.origin}${url.pathname}` });
  });
  const coldStart = Date.now();
  const response = await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  assert.equal(response?.status(), 200, 'published DataViewer route must load');
  await page.locator('#search-form').waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator('#data-kind').selectOption('electronic');
  const sourceRow = page.locator(`#source-list [data-source-id="${SOURCE_ID}"]`);
  await sourceRow.waitFor({ state: 'visible', timeout: 45_000 });
  const sourceReadyMs = Date.now() - coldStart;
  assert.ok(sourceReadyMs < 30_000, `cold startup to visible ioChem source took ${sourceReadyMs} ms`);
  await sourceRow.click();
  evidence.sourceReadyMs = sourceReadyMs; stage('app-started-source-visible', { sourceReadyMs });

  await page.locator('#query').fill(`id:${ITEM_ID}`);
  const searchStarted = Date.now();
  await page.locator('#search-form').evaluate(form => form.requestSubmit());
  await page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"][data-source-record-id="${ITEM_ID}"]`).waitFor({ state: 'visible', timeout: 90_000 });
  const card = page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"][data-source-record-id="${ITEM_ID}"]`);
  const cardText = await card.innerText();
  assert.match(cardText, new RegExp(`Item\\s+${ITEM_ID}`, 'u'));
  assert.match(await page.locator('#search-status').innerText(), /1 exact record/u);
  const searchMs = Date.now() - searchStarted;
  const cardUuid = await card.getAttribute('data-record-id');
  stage('source-item-found-by-visible-id-search', { searchMs, cardText, cardUuid, resultCount: await page.locator('#result-list .result-card').count() });
  assert.equal(cardUuid?.length, 36);
  await card.click();

  await page.waitForFunction(id => {
    const select = document.querySelector('#orbital-dataset');
    return select && Array.from(select.options).some(option => option.value.startsWith('iochem-') && option.textContent.includes(id));
  }, ITEM_ID, { timeout: 120_000 });
  const moState = await waitForLoaded(MO_FIELD);
  assert.equal(moState.orbital.providerId, SOURCE_ID);
  assert.equal(moState.orbital.sourceRecordId, ITEM_ID);
  assert.equal(moState.orbital.fieldQuantity, 'orbital');
  assert.equal(moState.orbital.atomCount, 39);
  assert.ok(moState.orbital.min < 0 && moState.orbital.max > 0);
  evidence.target.sourceUuid = moState.orbital.datasetId.replace(/^iochem-/u, '');
  const hasOutputRead = evidence.browserRequests.some(item => item.path.includes(`/item/${evidence.target.sourceUuid}/field/gaussian-output`));
  assert.ok(hasOutputRead, 'Selecting the source result must fetch its stored Gaussian output from the service.');
  assert.ok(!evidence.browserRequests.some(item => item.path.includes('/field/density-cube')),
    'Density bytes must remain unfetched until the source density field is selected.');
  stage('selected-source-mo-rendered', { state: moState.orbital, message: await page.locator('#orbital-message').innerText() });
  const moImage = await capture('iochem-on-demand-mo57.png');
  assert.ok(moImage.sceneInkPixels > 80, 'source MO must show a nonblank visible surface');
  const moExport = await exportField('source MO 57', MO_FIELD);
  assert.equal(moExport.bundle.field.evaluator.sourceIndex, 57);
  assert.equal(moExport.bundle.field.occupancyMarker, 'O');
  assert.match(moExport.bundle.dataset.source.method, /RPBEPBE/iu);
  assert.equal(moExport.bundle.dataset.source.sourceOutputSHA256, '78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf');
  assert.equal(moExport.bundle.dataset.source.sourceProviderChecksumVerified, true);

  await page.locator('#orbital-field').selectOption(DENSITY_FIELD);
  await page.locator('#orbital-load').click();
  const densityState = await waitForLoaded(DENSITY_FIELD);
  assert.equal(densityState.orbital.fieldQuantity, 'electron-density');
  assert.equal(densityState.orbital.probabilityAllowed, false);
  assert.equal(densityState.orbital.atomCount, 39);
  assert.equal(densityState.orbital.gridDimensions.reduce((a, b) => a * b, 1), 293832);
  assert.ok(densityState.orbital.min < 0 && densityState.orbital.max > 0,
    'unmodified density sampling must preserve the source numerical range, including tiny negative source values');
  assert.ok(evidence.browserRequests.some(item => item.path.includes(`/item/${evidence.target.sourceUuid}/field/density-cube`)),
    'Selecting density must fetch the source CUBE from this same item.');
  await page.locator('#orbital-mode').selectOption('cloud');
  await page.waitForFunction(() => document.querySelector('#orbital-cloud-note')?.hidden === false);
  await page.waitForTimeout(150);
  stage('selected-source-density-rendered-as-cloud', { state: densityState.orbital, displayMode: await page.locator('#orbital-mode').inputValue(), message: await page.locator('#orbital-message').innerText() });
  const densityImage = await capture('iochem-on-demand-density.png');
  assert.ok(densityImage.sceneInkPixels > 80, 'source density grid must render a visible cloud');
  const densityExport = await exportField('source density grid', DENSITY_FIELD);
  assert.equal(densityExport.bundle.field.quantity, 'electron-density');
  assert.equal(densityExport.bundle.display.mode, 'cloud');
  assert.match(densityExport.bundle.originalText.split(/\r?\n/u)[1], /Electron density from Total SCF Density/u);
  assert.deepEqual(densityExport.sourceMetadata.sourceSampling.sourceDimensions, [153, 143, 105]);
  assert.deepEqual(densityExport.sourceMetadata.sourceSampling.displayDimensions, [77, 72, 53]);
  assert.equal(densityExport.sourceMetadata.sourceSampling.displayedVoxelCount, 293832);
  assert.equal(densityExport.sourceMetadata.sourceSampling.scalarValuesUnchanged, true);
  assert.equal(densityExport.sourceMetadata.sourceDownload.compressedSHA256, '6cf8945bef86207426c9b03081d9432c0b26d50707636907a8386a86746d9386');
  assert.equal(densityExport.sourceMetadata.sourceDownload.providerChecksumVerified, true);
  assert.match(String(densityExport.sourceMetadata.sourceDownload.sourceUrl), /iochem-bd\.bsc\.es/u);
  assert.match(String(densityExport.bundle.field.unitsBasis), /inferred|not stated/iu);

  await page.setViewportSize({ width: 375, height: 812 });
  const mobileCanvas = await capture('iochem-on-demand-density-mobile.png');
  assert.ok(mobileCanvas.sceneInkPixels > 80, 'mobile canvas must retain the visible source density cloud');
  const mobileOverflow = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, canvas: document.querySelector('#viewer-host canvas')?.getBoundingClientRect().width || 0 }));
  evidence.mobile = { ...mobileOverflow, screenshot: mobileCanvas.name };
  assert.ok(mobileOverflow.canvas > 0 && mobileOverflow.document <= mobileOverflow.viewport + 1, 'mobile viewer canvas must fit without horizontal overflow');
  assert.equal(evidence.diagnostics.filter(item => item.kind === 'direct-provider-request').length, 0,
    'the browser must use the fixed service route rather than making direct ioChem-BD requests.');
  stage('mobile-source-density-visible', evidence.mobile);
  evidence.state = 'passed'; evidence.completedAt = new Date().toISOString(); save();
}

try { await run(); }
catch (error) {
  evidence.state = 'failed'; evidence.failure = { name: error?.name || 'Error', message: String(error?.message || error).slice(0, 800), stack: String(error?.stack || '').slice(0, 5000) };
  try { if (page) evidence.failure.currentState = await state(); } catch {}
  save(); throw error;
} finally { await browser?.close().catch(() => {}); }
