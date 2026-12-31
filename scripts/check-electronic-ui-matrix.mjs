import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { bandInkMetrics, decodePngRgb, sceneInkMetrics } from './dataviewer-band-metrics.mjs';
import { assertMatrixCubeAtoms, assertMatrixCubeDisplayValues, assertMatrixCubeGeometry, parseMatrixCube } from './electronic-ui-matrix-utils.mjs';
import { ARCHIVED_DATASET_CASES, ELECTRONIC_IMAGE_NAMES, NOMAD_GRAPH_CASES, PUBLISHED_RELEASE_COMMIT, validateElectronicMatrixManifest } from './electronic-ui-matrix-spec.mjs';

assertHostedEnvironment();
const baseUrl = process.env.PAGES_URL;
const expectedCommit = process.env.EXPECTED_SOURCE_COMMIT;
assert.equal(expectedCommit, PUBLISHED_RELEASE_COMMIT, 'matrix must bind to the reviewed published release commit');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
const rootUrl = new URL(baseUrl);
assert.equal(rootUrl.protocol, 'https:');
assert.equal(rootUrl.origin, 'https://wowo515151.github.io');
assert.equal(rootUrl.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(rootUrl.search + rootUrl.hash + rootUrl.username + rootUrl.password, '');

const expectedLibrarySha = '54ffc4543bd6f92e38ec9dc7d4d7d2a3121411aeb46ba3be0c5e0910bccc977f';
const expectedLibraryBytes = 114778;
const matrixSegment = process.env.MATRIX_SEGMENT || 'full';
assert.ok(['full', 'electronic-tail', 'completion'].includes(matrixSegment), `unsupported matrix segment ${matrixSegment}`);
const imageDir = path.resolve('dataviewer-electronic-matrix-evidence/render-images');
const evidenceFile = path.resolve('dataviewer-electronic-matrix-evidence/report.json');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const imageBudget = new Set(ELECTRONIC_IMAGE_NAMES);
const evidence = {
  schema: 1, state: 'running', startedAt: new Date().toISOString(), url: rootUrl.href,
  matrixSegment, expectedReleaseCommit: PUBLISHED_RELEASE_COMMIT, manifest: { expectedSha256: expectedLibrarySha, expectedBytes: expectedLibraryBytes },
  ...(matrixSegment === 'electronic-tail' ? { reusedArchivedFieldChecks: { runId: 47252210473,
    sourceCommit: PUBLISHED_RELEASE_COMMIT, manifestSha256: expectedLibrarySha,
    scope: [...ARCHIVED_DATASET_CASES.map(item => `${item.datasetId}/${item.fieldId}`),
      'water-b3lyp-631gstar/mo6', 'water-b3lyp-631gstar/density'],
    note: 'These exact archive field checks passed individually in run 47252210473; that overall run stopped later at a test-driver Al range-slider value equality assertion. See that run’s JSON for source-grid, atom-frame, export and PNG evidence.' } } : {}),
  ...(matrixSegment === 'completion' ? { reusedElectronicTailChecks: { runId: 47255724232,
    sourceCommit: PUBLISHED_RELEASE_COMMIT, manifestSha256: expectedLibrarySha,
    scope: ['materials-cloud-al-neutral/neutral-electron-density', 'materialscloud-nio-down-projectors/nio-dn-00001',
      ...NOMAD_GRAPH_CASES.map(item => `nomad-electronic/${item.recordId}`)],
    note: 'Al and NiO controls plus all three visible NOMAD graph cases completed before the final empty-search assertion in this run; see that run for their bounded evidence and images.' } } : {}),
  reusedCoverageReference: { runId: 47234864956, sourceCommit: PUBLISHED_RELEASE_COMMIT,
    scope: 'Previously accepted discovery/error/cancel/race/mobile controls; this matrix focuses on expanded archived fields, Al/NiO renderings, and three current NOMAD graphs.' },
  browser: null, checks: [], fieldLoads: [], graphLoads: [], renderImages: [], limitations: [
    'All selections in this matrix use visible search controls and result cards on the published Pages origin.',
    'The matrix checks source-retrieved values and visualizations; it does not run an electronic-structure solver.',
  ],
};
let browser, page;
let currentContext = null;
const networkObservations = [];

async function waitForPaintFrames(count = 3) {
  await page.evaluate(frameCount => new Promise(resolve => {
    const step = remaining => remaining <= 0 ? resolve() : requestAnimationFrame(() => step(remaining - 1));
    step(frameCount);
  }), count);
}

function persist() {
  mkdirSync(path.dirname(evidenceFile), { recursive: true });
  writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2) + '\n');
}
function check(name, detail = {}) {
  evidence.checks.push({ name, state: 'passed', ...detail });
  persist();
}
function capture(name, bytes) {
  assert.ok(imageBudget.has(name), `unbudgeted matrix screenshot ${name}`);
  assert.ok(bytes.length > 0 && bytes.length <= 8 * 1024 * 1024, `${name} exceeds the image bound`);
  assert.ok(!evidence.renderImages.some(item => item.name === name), `duplicate screenshot ${name}`);
  const item = { name, bytes: bytes.length, sha256: sha256(bytes) };
  evidence.renderImages.push(item);
  mkdirSync(imageDir, { recursive: true });
  writeFileSync(path.join(imageDir, name), bytes);
  persist();
  return item;
}
async function fetchJson(url, maxBytes) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'error', cache: 'no-store' });
    assert.equal(response.status, 200, `${new URL(url).pathname} must return HTTP 200`);
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length)) assert.ok(length <= maxBytes, 'same-origin metadata exceeds its size bound');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length > 0 && bytes.length <= maxBytes, 'same-origin metadata response is outside its size bound');
    return { bytes, value: JSON.parse(bytes.toString('utf8')) };
  } finally { clearTimeout(timer); }
}

async function verifyReleaseAndManifest() {
  const releaseResponse = await fetchJson(new URL('site-release.json', rootUrl), 2 * 1024 * 1024);
  const release = releaseResponse.value;
  assert.equal(release.schema, 1);
  assert.equal(release.source?.repository, 'wowo515151/crystal-developer');
  assert.equal(release.source?.commit, PUBLISHED_RELEASE_COMMIT);
  assert.equal(release.orbitalLibrary?.path, 'dataviewer/orbitals/library.json');
  assert.equal(release.orbitalLibrary?.sha256, expectedLibrarySha);
  assert.equal(release.orbitalLibrary?.noSolvers, true, 'published field manifest must retain its no-solver provenance');
  const inventoryResponse = await fetchJson(new URL('site-inventory.json', rootUrl), 32 * 1024 * 1024);
  const inventoryItem = inventoryResponse.value.files?.find(file => file.path === 'dataviewer/orbitals/library.json');
  assert.ok(inventoryItem, 'published site inventory must contain the field manifest');
  assert.equal(inventoryItem.sha256, expectedLibrarySha);
  assert.equal(inventoryItem.bytes, expectedLibraryBytes);
  const manifestResponse = await fetchJson(new URL(release.orbitalLibrary.path, rootUrl), 1024 * 1024);
  assert.equal(manifestResponse.bytes.length, expectedLibraryBytes);
  assert.equal(sha256(manifestResponse.bytes), expectedLibrarySha);
  const manifest = manifestResponse.value;
  assert.equal(manifest.sourceCommit, PUBLISHED_RELEASE_COMMIT);
  assert.equal(manifest.sourceRepository, release.source.repository);
  assert.equal(manifest.sourceRef, release.source.ref);
  assert.equal(String(manifest.workflowRunId), String(release.source.workflowRunId));
  assert.equal(String(manifest.workflowRunAttempt), String(release.source.workflowRunAttempt));
  for (const dataset of manifest.datasets) {
    assert.equal(sha256(dataset.geometry.data), dataset.geometry.sha256, `${dataset.id} geometry payload hash must match manifest`);
    for (const field of dataset.fields) {
      assert.match(field.sha256 || '', /^[a-f0-9]{64}$/iu, `${dataset.id}/${field.id} field hash must be present`);
      assert.match(field.textSHA256 || '', /^[a-f0-9]{64}$/iu, `${dataset.id}/${field.id} source-text hash must be present`);
      assert.ok(Array.isArray(field.grid?.size) && field.grid.size.length === 3 && field.grid.size.every(value => Number.isSafeInteger(value) && value > 0),
        `${dataset.id}/${field.id} grid shape must be finite and positive`);
    }
  }
  const validated = validateElectronicMatrixManifest(manifest);
  evidence.source = { repository: release.source.repository, commit: release.source.commit, ref: release.source.ref,
    workflowRunId: release.source.workflowRunId, workflowRunAttempt: release.source.workflowRunAttempt };
  evidence.manifest = { ...evidence.manifest, actualSha256: sha256(manifestResponse.bytes), actualBytes: manifestResponse.bytes.length,
    datasetCount: manifest.datasets.length, fieldCount: validated.fieldCount,
    datasets: manifest.datasets.map(dataset => ({ id: dataset.id, providerId: dataset.providerId, formula: dataset.formula,
      geometrySha256: dataset.geometry.sha256, atomCount: Number(dataset.geometry.data.trim().split(/\r?\n/u)[0]),
      fields: dataset.fields.map(field => ({ id: field.id, quantity: field.quantity, orbitalKind: field.orbitalKind || null,
        units: field.units || null, unitsUnknown: field.unitsUnknown === true, probabilityAllowed: field.probabilityAllowed !== false,
        sha256: field.sha256, textSHA256: field.textSHA256, grid: field.grid?.size || null })) })) };
  check('published-release-inventory-and-source-manifest-hashes-match-exact-baseline', { source: evidence.source,
    manifestSha256: evidence.manifest.actualSha256, datasetCount: evidence.manifest.datasetCount, fieldCount: evidence.manifest.fieldCount });
  return manifest;
}

async function ensureSearch() {
  if (await page.locator('#results-tab').getAttribute('aria-selected') === 'true') await page.locator('#edit-search').click();
  if (await page.locator('#search-tab').getAttribute('aria-selected') !== 'true') await page.locator('#search-tab').click();
  assert.equal(await page.locator('#search-tab').getAttribute('aria-selected'), 'true');
}
async function search(query, sourceId, kind, timeoutMs = 30_000) {
  await ensureSearch();
  if (await page.locator('#data-kind').inputValue() !== kind) await page.locator('#data-kind').selectOption(kind);
  const row = sourceId === 'all' ? page.locator('#source-list .source-row').filter({ hasText: 'All searchable sources' })
    : page.locator(`#source-list [data-source-id="${sourceId}"]`);
  await row.waitFor({ state: 'visible', timeout: 15_000 });
  if (await row.getAttribute('aria-pressed') !== 'true') await row.click();
  assert.equal(await row.getAttribute('aria-pressed'), 'true', 'search must use the visibly selected source row');
  await page.locator('#query').fill(query);
  currentContext = { stage: 'visible-search', query: String(query).slice(0, 100), sourceId, kind };
  try {
    await page.locator('#search-form button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
      && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: timeoutMs });
  } finally { currentContext = null; }
  assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true', 'search must open Results visibly');
  evidence.searches ??= [];
  evidence.searches.push({ ...{ query: String(query).slice(0, 100), sourceId, kind }, status: await page.locator('#search-status').innerText(),
    cardCount: await page.locator('#result-list .result-card').count() });
  persist();
  return page.locator('#result-list .result-card');
}
async function waitForField(datasetId, fieldId, timeoutMs = 45_000) {
  await page.waitForFunction(({ datasetId: expectedDataset, fieldId: expectedField }) => {
    const status = document.querySelector('#search-status')?.textContent?.trim() || '';
    const state = window.__dataViewer?.getState?.();
    return state?.status === 'rendered' && /^Loaded /u.test(status)
      && state.orbital?.datasetId === expectedDataset && state.orbital?.fieldId === expectedField;
  }, { datasetId, fieldId }, { timeout: timeoutMs });
  return page.evaluate(() => window.__dataViewer.getState());
}
async function loadFieldCard(sourceId, dataset, field) {
  const recordId = `${dataset.id}::${field.id}`;
  const card = page.locator(`#result-list .result-card[data-source-id="${sourceId}"][data-record-id="${recordId}"]`);
  assert.equal(await card.count(), 1, `visible results must include exact field card ${recordId}`);
  const cardText = await card.innerText();
  assert.ok(cardText.includes(field.displayLabel || field.label), `${recordId} result card must show the source field label`);
  currentContext = { stage: 'visible-field-card-selection', sourceId, recordId, datasetId: dataset.id, fieldId: field.id };
  let state;
  try { await card.click(); state = await waitForField(dataset.id, field.id); }
  finally { currentContext = null; }
  assert.equal(state.selectedSource, sourceId);
  assert.equal(state.orbital.providerId, sourceId);
  assert.equal(state.atomCount, Number(dataset.geometry.data.trim().split(/\r?\n/u)[0]));
  assert.deepEqual(state.orbital.gridDimensions, field.grid.size);
  assert.equal(state.orbital.fieldQuantity, field.quantity);
  assert.equal(await card.getAttribute('aria-pressed'), 'true');
  return { state, cardText, card };
}
async function readExport(dataset, field, viewerState) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), page.locator('#orbital-export').click()]);
  const filename = await download.path();
  assert.ok(filename, 'volume export must produce a downloaded bundle');
  const statBytes = readFileSync(filename);
  assert.ok(statBytes.length <= 40 * 1024 * 1024, 'exported field bundle exceeds its bounded read size');
  const bundle = JSON.parse(statBytes.toString('utf8'));
  try { unlinkSync(filename); } catch { /* hosted temp cleanup is best effort */ }
  assert.equal(bundle.schema, 'crystal-developer.volume-field.v1');
  assert.equal(bundle.dataset?.id, dataset.id);
  assert.equal(bundle.dataset?.providerId, dataset.providerId);
  assert.equal(bundle.dataset?.geometry?.sha256, dataset.geometry.sha256);
  assert.equal(bundle.dataset?.source?.id || null, dataset.source?.id || null, 'downloaded bundle source identity must match the published dataset');
  assert.equal(bundle.dataset?.source?.url || null, dataset.source?.url || null, 'downloaded bundle source URL must match the published dataset');
  assert.equal(bundle.dataset?.license || bundle.dataset?.source?.license || null,
    dataset.license || dataset.source?.license || null, 'downloaded bundle license must match the published dataset');
  assert.equal(bundle.field?.id, field.id);
  assert.equal(bundle.field?.quantity, field.quantity);
  assert.equal(bundle.sourceValueUnits, field.units || null, 'source scalar units must remain distinct from selected display units');
  assert.equal(sha256(bundle.originalText || ''), field.textSHA256, `${dataset.id}/${field.id} source field export must retain its raw text checksum`);
  const sourceCube = parseMatrixCube(bundle.originalText, `${dataset.id}/${field.id} original field`);
  const displayedCube = parseMatrixCube(bundle.displayedVolumeText, `${dataset.id}/${field.id} displayed field`);
  assert.deepEqual(bundle.grid.dimensions, field.grid.size);
  assert.ok(Array.isArray(bundle.grid.origin) && bundle.grid.origin.length === 3, 'export must retain the sampled field origin');
  assert.ok(Array.isArray(bundle.grid.axes) && bundle.grid.axes.length === 3 && bundle.grid.axes.every(axis => axis.length === 3),
    'export must retain all three sampled grid axes');
  const rendererGeometry = viewerState.orbital?.rendererGeometry;
  assert.ok(rendererGeometry && rendererGeometry.origin.length === 3 && rendererGeometry.basis.length === 3,
    'active renderer must expose the loaded source-grid transform');
  const geometryDelta = Math.max(
    ...bundle.grid.origin.map((value, index) => Math.abs(value - rendererGeometry.origin[index])),
    ...bundle.grid.axes.flatMap((axis, index) => axis.map((value, component) => Math.abs(value - rendererGeometry.basis[index][component]))),
  );
  assert.ok(Number.isFinite(geometryDelta) && geometryDelta <= 2e-5, 'field export grid origin and full affine basis must match the rendered source grid');
  assert.deepEqual(sourceCube.dimensions, field.grid.size, 'source CUBE header dimensions must match manifest');
  assert.equal(sourceCube.atomCount, Number(dataset.geometry.data.trim().split(/\r?\n/u)[0]), 'exported source CUBE frame count must match source geometry');
  const atomFrame = assertMatrixCubeAtoms(sourceCube, dataset.geometry.data, `${dataset.id}/${field.id} source CUBE frame`);
  const headerDelta = assertMatrixCubeGeometry(sourceCube, { ...sourceCube, origin: bundle.grid.origin, axes: bundle.grid.axes }, 'export metadata vs source header');
  assert.equal(bundle.grid.coordinateUnits, 'angstrom', 'export grid coordinates must state the normalized unit');
  const displayedHeaderDelta = assertMatrixCubeGeometry(sourceCube, displayedCube, 'derived display CUBE vs source header');
  const probabilityMode = bundle.display.mode === 'probability';
  const valueMapping = assertMatrixCubeDisplayValues(sourceCube, displayedCube, bundle.display.mode);
  const stateRangeDelta = Math.max(Math.abs(displayedCube.min - viewerState.orbital.min), Math.abs(displayedCube.max - viewerState.orbital.max));
  assert.ok(stateRangeDelta <= 2e-6 * Math.max(1, Math.abs(displayedCube.min), Math.abs(displayedCube.max)),
    'exported display-grid min/max must match the actual active field mode in the viewer');
  assert.equal(bundle.displayedValuesExported, true);
  return { schema: bundle.schema, datasetId: bundle.dataset.id, providerId: bundle.dataset.providerId,
    fieldId: bundle.field.id, quantity: bundle.field.quantity, dimensions: bundle.grid.dimensions,
    coordinateUnits: bundle.grid.coordinateUnits, valueUnits: bundle.grid.valueUnits, origin: bundle.grid.origin, axes: bundle.grid.axes,
    rendererTransformKind: rendererGeometry.transformKind, exportRendererGeometryMaxDelta: geometryDelta,
    sourceHeaderGeometryMaxDelta: headerDelta, displayedHeaderGeometryMaxDelta: displayedHeaderDelta, scalarValueCount: sourceCube.values.length,
    sourceAtomFrame: atomFrame,
    sourceValueRange: { min: sourceCube.min, max: sourceCube.max }, displayedValueRange: { min: displayedCube.min, max: displayedCube.max },
    valueMapping, viewerRangeMaxDelta: stateRangeDelta,
    originalTextBytes: Buffer.byteLength(bundle.originalText), originalTextSha256: sha256(bundle.originalText),
    displayedMode: bundle.display.mode, displayedValuesExported: bundle.displayedValuesExported };
}
async function fieldPixels(dataset, field, imageName) {
  const mode = field.quantity === 'orbital' ? 'phase' : 'density';
  if (field.quantity === 'orbital' && field.probabilityAllowed !== false) {
    assert.equal(await page.locator('#orbital-mode option[value="probability"]').isDisabled(), false);
  }
  if (field.quantity === 'orbital' && field.unitsUnknown === true) {
    assert.equal(await page.locator('#orbital-mode option[value="probability"]').isDisabled(), true);
  }
  await page.locator('#orbital-mode').selectOption(mode);
  const atoms = page.locator('#orbital-show-atoms');
  if (await atoms.isChecked()) await atoms.uncheck();
  const bytes = await page.locator('#viewer-host canvas').first().screenshot();
  const image = capture(imageName, bytes);
  const metrics = sceneInkMetrics(bytes);
  assert.ok(metrics.sceneInkPixels > 8, `${dataset.id}/${field.id} must render visible field pixels with atoms hidden: ${JSON.stringify(metrics)}`);
  return { image, metrics, mode, bytes };
}
async function exerciseField(manifest, datasetId, fieldId, query, imageName, searchSourceId = null) {
  const dataset = manifest.datasets.find(item => item.id === datasetId);
  assert.ok(dataset, `manifest dataset ${datasetId} is required`);
  const field = dataset.fields.find(item => item.id === fieldId);
  assert.ok(field, `manifest field ${datasetId}/${fieldId} is required`);
  const cards = await search(query, searchSourceId || dataset.providerId, 'volumes');
  assert.ok(await cards.count() > 0, `${dataset.providerId} search for ${query} must return a selectable field`);
  const loaded = await loadFieldCard(dataset.providerId, dataset, field);
  assert.equal(await page.locator('#orbital-panel').getAttribute('open'), '');
  const provenance = await page.locator('#orbital-provenance').innerText();
  assert.ok(provenance.length > 10, 'selected field provenance must remain visible');
  if (dataset.providerId === 'archived-orbital-fields') assert.match(provenance, /archived references/iu,
    'visible field provenance must identify the archived reference collection');
  if (dataset.providerId === 'materials-cloud-electron-density') {
    assert.match(provenance, /CC BY 4.0/iu);
    assert.match(provenance, /all-electron versus valence-electron convention remains unresolved/iu);
  }
  if (dataset.providerId === 'materials-cloud-nio-spin-projectors') {
    assert.match(provenance, /units not reported/u);
    assert.match(provenance, /normalization is not assessed/u);
    assert.match(provenance, /does not report scalar units, MO energy, occupation, or a HOMO designation/u);
    assert.equal(loaded.state.orbital.probabilityAllowed, false);
    assert.equal(loaded.state.orbital.orbitalKind, 'wannier-function-projector');
    assert.equal(loaded.state.atomCount, 572);
    assert.ok(loaded.state.orbital.rendererGeometry?.transformKind === 'matrix');
    assert.ok(loaded.state.orbital.rendererGeometry.basis.some((axis, i) => axis.some((component, j) => i !== j && Math.abs(component) > 1e-6)),
      'NiO renderer must retain the source oblique grid basis');
  }
  const visual = await fieldPixels(dataset, field, imageName);
  const positiveThresholdIntersectsSourceRange = loaded.state.orbital.max >= loaded.state.orbital.isovalue;
  const negativeThresholdIntersectsSourceRange = field.quantity === 'orbital'
    && loaded.state.orbital.min <= -loaded.state.orbital.isovalue;
  const expectedSurfaces = field.quantity === 'orbital' && visual.mode === 'phase' ? 2 : 1;
  const item = { providerId: dataset.providerId, datasetId, fieldId, formula: dataset.formula, label: field.displayLabel || field.label,
    quantity: field.quantity, orbitalKind: field.orbitalKind || null, units: field.units || null,
    unitsBasis: field.unitsBasis || null, unitsUnknown: field.unitsUnknown === true,
    probabilityAllowed: field.probabilityAllowed !== false, sourceRecordId: dataset.source?.id || null,
    sourceUrl: dataset.source?.url || dataset.provenance?.sourceUrl || null, license: dataset.license || dataset.source?.license || null,
    atomCount: loaded.state.atomCount, geometrySha256: dataset.geometry.sha256, fieldSha256: field.sha256,
    sourceTextSha256: field.textSHA256, grid: field.grid.size, sampledRange: { min: loaded.state.orbital.min, max: loaded.state.orbital.max },
    isovalue: loaded.state.orbital.isovalue, surfaceCount: loaded.state.orbital.surfaceCount, expectedSurfaceCount: expectedSurfaces,
    sourceRangeThresholds: { positiveIntersects: positiveThresholdIntersectsSourceRange, negativeIntersects: negativeThresholdIntersectsSourceRange },
    renderer: loaded.state.orbital.rendererGeometry?.transformKind || null,
    fieldOnlyVisual: { image: visual.image, metrics: visual.metrics, mode: visual.mode }, densityControls: null, export: null };
  evidence.fieldLoads.push(item);
  check(`field-${datasetId}-${fieldId}-visible-selection-and-field-only-render`, item);
  assert.equal(loaded.state.orbital.surfaceCount, expectedSurfaces, 'viewer must report its configured signed-phase or scalar-density isosurface slots');
  if ((datasetId === 'water-b3lyp-631gstar' && ['mo5', 'mo6'].includes(fieldId))
    || datasetId === 'materialscloud-nio-down-projectors') {
    assert.ok(loaded.state.orbital.min < 0 && loaded.state.orbital.max > 0, `${datasetId}/${fieldId} known signed field must retain both source signs`);
    assert.equal(loaded.state.orbital.surfaceCount, 2, `${datasetId}/${fieldId} should draw the two sign-specific phase surfaces`);
    const decoded = decodePngRgb(visual.bytes);
    let positiveColorPixels = 0, negativeColorPixels = 0;
    for (let index = 0; index < decoded.pixels.length; index += decoded.channels) {
      const red = decoded.pixels[index], green = decoded.pixels[index + 1], blue = decoded.pixels[index + 2];
      if (blue - red > 45 && green - red > 25) positiveColorPixels++;
      if (red - blue > 50 && red - green > 25) negativeColorPixels++;
    }
    assert.ok(positiveColorPixels > 3 && negativeColorPixels > 3,
      `${datasetId}/${fieldId} field-only phase image must visibly retain both signed lobe colors`);
    item.phaseColors = { positiveColorPixels, negativeColorPixels };
  }
  const exportSummary = await readExport(dataset, field, loaded.state);
  item.export = exportSummary;
  evidence.fieldLoads[evidence.fieldLoads.length - 1] = item;
  check(`field-${datasetId}-${fieldId}-source-grid-and-export-binds`, { datasetId, fieldId, export: exportSummary });
  let densityControls = null;
  if (dataset.providerId === 'materials-cloud-electron-density') {
    densityControls = {};
    const opacity = page.locator('#orbital-opacity');
    const opacityStart = Number(await opacity.inputValue()), opacityBox = await opacity.boundingBox();
    assert.ok(opacityBox && opacityBox.width > 100, 'Al opacity control must be visibly reachable');
    const clickOpacityAt = async (fraction, previous) => {
      await opacity.click({ position: { x: opacityBox.width * fraction, y: opacityBox.height / 2 } });
      await page.waitForFunction(initial => {
        const inputValue = Number(document.querySelector('#orbital-opacity')?.value);
        const readout = Number(document.querySelector('#orbital-opacity-readout')?.textContent);
        return Number.isFinite(inputValue) && Math.abs(inputValue - initial) > 1e-9 && readout === Number(inputValue.toFixed(2));
      }, previous, { timeout: 5_000 });
      await waitForPaintFrames();
      return Number(await opacity.inputValue());
    };
    const lowOpacity = await clickOpacityAt(0.2, opacityStart);
    assert.ok(lowOpacity < opacityStart - 0.2, 'Al opacity pointer action must visibly select a lower opacity value');
    const lowOpacityFrame = await page.locator('#viewer-host canvas').first().screenshot();
    const lowOpacityMetrics = sceneInkMetrics(lowOpacityFrame);
    densityControls.lowOpacityMetrics = lowOpacityMetrics;
    assert.ok(lowOpacityMetrics.sceneInkPixels > 8,
      `Al isosurface must remain visible at the lower opacity before comparison: ${JSON.stringify(lowOpacityMetrics)}`);
    const highOpacity = await clickOpacityAt(0.8, lowOpacity);
    assert.ok(highOpacity > lowOpacity + 0.4, 'Al opacity pointer action must select a meaningfully higher value');
    const adjustedOpacity = await page.locator('#viewer-host canvas').first().screenshot();
    const highOpacityMetrics = sceneInkMetrics(adjustedOpacity);
    densityControls = { ...densityControls, opacityStart, lowOpacity, lowOpacityPixels: sha256(lowOpacityFrame),
      lowOpacityMetrics, opacity: highOpacity, opacityPixels: sha256(adjustedOpacity), highOpacityMetrics };
    item.densityControls = densityControls;
    evidence.fieldLoads[evidence.fieldLoads.length - 1] = item;
    check('al-density-visible-opacity-control-produces-a-recorded-frame', { datasetId, fieldId, densityControls });
    assert.ok(highOpacityMetrics.sceneInkPixels > 8,
      `Al isosurface must remain visible at the higher opacity before comparison: ${JSON.stringify(highOpacityMetrics)}`);
    assert.notEqual(sha256(adjustedOpacity), sha256(lowOpacityFrame), 'Al density opacity must change the atoms-hidden rendering at a fixed threshold');

    const threshold = page.locator('#orbital-isovalue'), start = Number(await threshold.inputValue());
    const sliderBox = await threshold.boundingBox();
    assert.ok(sliderBox && sliderBox.width > 100, 'Al threshold control must be visibly reachable');
    await threshold.click({ position: { x: sliderBox.width * 0.4, y: sliderBox.height / 2 } });
    await page.waitForFunction(initial => {
      const inputValue = Number(document.querySelector('#orbital-isovalue')?.value);
      const stateValue = window.__dataViewer?.getState()?.orbital?.isovalue;
      return Number.isFinite(inputValue) && Number.isFinite(stateValue) && Math.abs(inputValue - initial) > 1e-9
        && Math.abs(stateValue - inputValue) <= 1e-9 * Math.max(1, Math.abs(inputValue));
    }, start, { timeout: 10_000 });
    const next = Number(await threshold.inputValue());
    assert.ok(next > Number(await threshold.getAttribute('min')) && next < loaded.state.orbital.max,
      'Al threshold interaction must select a value strictly inside its actual source density range');
    await waitForPaintFrames();
    const adjusted = await page.locator('#viewer-host canvas').first().screenshot();
    const thresholdMetrics = sceneInkMetrics(adjusted);
    densityControls = { ...densityControls, thresholdStart: start, threshold: next, thresholdPixels: sha256(adjusted),
      thresholdMetrics, thresholdSurfaceVisible: thresholdMetrics.sceneInkPixels > 8,
      sampledRange: { min: loaded.state.orbital.min, max: loaded.state.orbital.max } };
    item.densityControls = densityControls;
    evidence.fieldLoads[evidence.fieldLoads.length - 1] = item;
    check('al-density-visible-threshold-control-changes-atoms-hidden-field', { datasetId, fieldId, densityControls });
    assert.notEqual(sha256(adjusted), sha256(visual.bytes), 'Al density threshold must change the atoms-hidden field pixels');
    await page.locator('#orbital-show-atoms').check();
    densityControls.atomsRestored = true;
  }
  item.densityControls = densityControls;
  check(`field-${datasetId}-${fieldId}-source-attributed-quantity-and-controls`, { datasetId, fieldId, densityControls });
  if (field.quantity === 'orbital' && field.probabilityAllowed !== false && datasetId === 'water-b3lyp-631gstar') {
    const before = sha256(visual.bytes);
    const atoms = page.locator('#orbital-show-atoms');
    if (await atoms.isChecked()) await atoms.uncheck();
    assert.equal(await atoms.isChecked(), false, 'phase and probability comparison must both hide atom markers');
    await page.locator('#orbital-mode').selectOption('probability');
    await page.waitForFunction(() => window.__dataViewer?.getState()?.orbital?.min >= 0, null, { timeout: 10_000 });
    const probability = await page.locator('#viewer-host canvas').first().screenshot();
    assert.ok(sceneInkMetrics(probability).sceneInkPixels > 0);
    assert.notEqual(sha256(probability), before, 'water probability mode must visibly differ from signed phase display');
    evidence.fieldLoads.at(-1).probability = { min: (await page.evaluate(() => window.__dataViewer.getState())).orbital.min,
      pixelsSha256: sha256(probability), sourceQuantityRemainsOrbital: true };
    const probabilityState = await page.evaluate(() => window.__dataViewer.getState());
    const probabilityExport = await readExport(dataset, field, probabilityState);
    assert.equal(probabilityExport.displayedMode, 'probability');
    evidence.fieldLoads.at(-1).probability.export = probabilityExport;
    await page.locator('#orbital-mode').selectOption('phase');
    check('water-orbital-probability-control-preserves-source-orbital-quantity', evidence.fieldLoads.at(-1).probability);
  }
  if (datasetId === 'materialscloud-nio-down-projectors') {
    await page.locator('#orbital-mode').selectOption('cloud');
    const atoms = page.locator('#orbital-show-atoms'); if (await atoms.isChecked()) await atoms.uncheck();
    await waitForPaintFrames();
    const cloud = await page.locator('#viewer-host canvas').first().screenshot();
    const cloudMetrics = sceneInkMetrics(cloud);
    assert.ok(cloudMetrics.sceneInkPixels > 8, 'NiO cloud must render a field-only visual');
    const cloudEvidence = { sha256: sha256(cloud), metrics: cloudMetrics };
    capture('materials-cloud-nio-projector-cloud.png', cloud);
    item.cloudPixels = cloudEvidence;
    check('nio-projector-cloud-field-only-frame', { datasetId, fieldId, cloud: cloudEvidence, image: evidence.renderImages.at(-1) });
    const opacity = page.locator('#orbital-opacity'), initialOpacity = Number(await opacity.inputValue());
    const opacityBox = await opacity.boundingBox();
    assert.ok(opacityBox && opacityBox.width > 100, 'NiO cloud opacity must be visibly reachable');
    await opacity.click({ position: { x: opacityBox.width * 0.2, y: opacityBox.height / 2 } });
    await page.waitForFunction(previous => {
      const value = Number(document.querySelector('#orbital-opacity')?.value);
      const readout = Number(document.querySelector('#orbital-opacity-readout')?.textContent);
      return Number.isFinite(value) && Number.isFinite(readout) && Math.abs(value - previous) > 0.01
        && Math.abs(readout - value) < 0.011;
    }, initialOpacity, { timeout: 5_000 });
    const changedOpacity = Number(await opacity.inputValue());
    assert.ok(changedOpacity < initialOpacity - 0.2, 'NiO cloud opacity pointer action must select a substantially lower value');
    await waitForPaintFrames();
    const opacityCloud = await page.locator('#viewer-host canvas').first().screenshot();
    const opacityCloudMetrics = sceneInkMetrics(opacityCloud);
    assert.ok(opacityCloudMetrics.sceneInkPixels > 8, 'NiO cloud remains visible at the changed opacity');
    assert.notEqual(sha256(opacityCloud), sha256(cloud), 'NiO cloud opacity must change the field-only pixels at a fixed threshold');

    const threshold = page.locator('#orbital-isovalue'), initialThreshold = Number(await threshold.inputValue());
    const minimum = Number(await threshold.getAttribute('min')), maximum = Number(await threshold.getAttribute('max'));
    const thresholdBox = await threshold.boundingBox();
    assert.ok(thresholdBox && thresholdBox.width > 100, 'NiO cloud threshold must be visibly reachable');
    await threshold.click({ position: { x: thresholdBox.width * 0.4, y: thresholdBox.height / 2 } });
    await page.waitForFunction(initial => {
      const inputValue = Number(document.querySelector('#orbital-isovalue')?.value);
      const stateValue = window.__dataViewer?.getState()?.orbital?.isovalue;
      return Number.isFinite(inputValue) && Number.isFinite(stateValue) && Math.abs(inputValue - initial) > 1e-9
        && Math.abs(stateValue - inputValue) <= 1e-9 * Math.max(1, Math.abs(inputValue));
    }, initialThreshold, { timeout: 10_000 });
    const changedThreshold = Number(await threshold.inputValue());
    await waitForPaintFrames();
    const thresholdCloud = await page.locator('#viewer-host canvas').first().screenshot();
    const thresholdCloudMetrics = sceneInkMetrics(thresholdCloud);
    assert.notEqual(sha256(thresholdCloud), sha256(opacityCloud), 'NiO cloud threshold must change field-only pixels at the same opacity');
    const cloudControls = { threshold: changedThreshold, thresholdPixels: sha256(thresholdCloud),
      thresholdMetrics: thresholdCloudMetrics, opacityStart: initialOpacity, opacity: changedOpacity,
      opacityPixels: sha256(opacityCloud), opacityMetrics: opacityCloudMetrics, minThreshold: minimum, maxThreshold: maximum };
    await page.locator('#orbital-mode').selectOption('phase');
    const camera = page.locator('#viewer-host canvas').first(), box = await camera.boundingBox();
    assert.ok(box && box.width > 200 && box.height > 200);
    const before = await camera.screenshot();
    const initialView = await page.evaluate(() => window.__dataViewer.getRendererView());
    await camera.hover({ position: { x: box.width / 2, y: box.height / 2 } });
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 65, box.y + box.height / 2 + 28, { steps: 5 }); await page.mouse.up();
    const moved = await camera.screenshot();
    assert.notEqual(sha256(moved), sha256(before), 'NiO projector camera rotation must visibly move the field');
    const rotatedView = await page.evaluate(() => window.__dataViewer.getRendererView());
    assert.ok(Array.isArray(rotatedView) && rotatedView.some((value, index) => Math.abs(value - initialView[index]) > 1e-9), 'NiO camera gesture must change the active renderer view');
    await page.locator('#reset-button').click();
    const reset = await camera.screenshot();
    const resetView = await page.evaluate(() => window.__dataViewer.getRendererView());
    assert.ok(Array.isArray(resetView) && resetView.length === initialView.length
      && resetView.every((value, index) => Math.abs(value - initialView[index]) <= 1e-9 + 1e-9 * Math.abs(initialView[index])),
    'NiO camera reset restores the actual renderer view');
    const beforeImage = decodePngRgb(before), resetImage = decodePngRgb(reset);
    assert.deepEqual([resetImage.width, resetImage.height], [beforeImage.width, beforeImage.height]);
    let changedPixels = 0, maxChannelDelta = 0, maxDeltaSum = 0;
    for (let index = 0; index < beforeImage.pixels.length; index += beforeImage.channels) {
      let delta = 0;
      for (let channel = 0; channel < 3; channel++) delta = Math.max(delta, Math.abs(beforeImage.pixels[index + channel] - resetImage.pixels[index + channel]));
      if (delta) changedPixels++;
      maxChannelDelta = Math.max(maxChannelDelta, delta); maxDeltaSum += delta;
    }
    const resetRaster = { changedPixels, maxChannelDelta, meanMaxChannelDeltaRaw: maxDeltaSum / (beforeImage.width * beforeImage.height) };
    assert.ok(changedPixels <= 100 && maxChannelDelta <= 16 && resetRaster.meanMaxChannelDeltaRaw <= 0.001,
      `NiO reset raster must match the reviewed strict tolerance: ${JSON.stringify(resetRaster)}`);
    await page.locator('#orbital-show-atoms').check();
    item.cloudControls = cloudControls;
    evidence.fieldLoads[evidence.fieldLoads.length - 1] = item;
    check('nio-projector-cloud-rotation-and-reset', { before: sha256(before), moved: sha256(moved), reset: sha256(reset), resetRaster,
      cloud: cloudEvidence, controls: cloudControls });
  } else {
    const showAtoms = page.locator('#orbital-show-atoms'); if (!(await showAtoms.isChecked())) await showAtoms.check();
  }
  return item;
}

async function exerciseNomadGraph(testCase, imagePrefix) {
  const cards = await search(testCase.query, 'nomad-electronic', 'electronic', 105_000);
  const card = page.locator(`#result-list .result-card[data-source-id="nomad-electronic"][data-record-id="${testCase.recordId}"]`);
  assert.equal(await card.count(), 1, `NOMAD search must return exact entry ${testCase.recordId}`);
  const cardText = await card.innerText();
  assert.ok(cardText.includes(testCase.recordId), `NOMAD result must visibly identify entry ${testCase.recordId}`);
  assert.ok(cardText.includes(testCase.formula), `NOMAD result must visibly carry formula ${testCase.formula}`);
  currentContext = { stage: 'visible-nomad-card-selection', sourceId: 'nomad-electronic', query: testCase.query, recordId: testCase.recordId };
  try {
    await card.click();
    await page.waitForFunction(({ id }) => {
      const state = window.__dataViewer?.getState?.();
      return state?.status === 'rendered' && state.selectedSource === 'nomad-electronic' && state.recordId === id
        && /^Loaded /u.test(document.querySelector('#search-status')?.textContent?.trim() || '');
    }, { id: testCase.recordId }, { timeout: 105_000 });
  } finally { currentContext = null; }
  const state = await page.evaluate(() => window.__dataViewer.getState());
  assert.ok(state.electronic.bandLineCount > 0 && state.electronic.bandPointCount > 0);
  assert.ok(state.electronic.dosCurveCount > 0 && state.electronic.dosPointCount > 1);
  assert.equal(state.electronic.energyUnits, 'eV');
  assert.match(state.electronic.energyReference, /Fermi level|absolute/u);
  if (/Fermi level/iu.test(state.electronic.energyReference)) assert.ok(Number.isFinite(state.electronic.fermiEVAbsolute), 'Fermi-relative graph must retain its numeric absolute Fermi value');
  assert.ok(state.lattice?.sourceCell?.volume > 0, `${testCase.recordId} should expose its source cell metrics`);
  const sourceUrl = await page.locator('#source-link').getAttribute('href');
  assert.match(sourceUrl || '', /^https:\/\//u);
  await page.locator('[data-view-mode="bands"]').click();
  const bandCanvas = page.locator('#electronic-plot');
  await page.waitForFunction(() => !document.querySelector('#electronic-plot')?.hidden, null, { timeout: 5_000 });
  const bandPng = await bandCanvas.screenshot();
  const bandImage = capture(`${imagePrefix}-bands.png`, bandPng);
  const bandDataUrl = await bandCanvas.evaluate(node => node.toDataURL('image/png'));
  const bandMetrics = bandInkMetrics(Buffer.from(bandDataUrl.split(',')[1], 'base64'));
  assert.ok(bandMetrics.inkPixels > 200 && bandMetrics.coverageX >= 0.35 && bandMetrics.coverageY >= 0.35,
    `${testCase.recordId} bands plot must have readable visible data: ${JSON.stringify(bandMetrics)}`);
  await page.locator('[data-view-mode="dos"]').click();
  await page.waitForFunction(() => !document.querySelector('#dos-plot')?.hidden, null, { timeout: 5_000 });
  const dosCanvas = page.locator('#dos-plot');
  const dosPng = await dosCanvas.screenshot();
  const dosImage = capture(`${imagePrefix}-dos.png`, dosPng);
  const dosMetrics = sceneInkMetrics(dosPng);
  assert.ok(dosMetrics.sceneInkPixels > 100, `${testCase.recordId} DOS plot must show a separate nonempty numeric series`);
  assert.match(await dosCanvas.getAttribute('aria-label'), /states per electron volt.*energy in electron volts/iu);
  const item = { sourceId: 'nomad-electronic', query: testCase.query, actualQueryInput: await page.locator('#query').inputValue(),
    recordId: state.recordId, program: testCase.program, formula: testCase.formula, sourceUrl, atomCount: state.atomCount,
    bands: { lineCount: state.electronic.bandLineCount, pointCount: state.electronic.bandPointCount, units: state.electronic.energyUnits,
      reference: state.electronic.energyReference, image: bandImage, metrics: bandMetrics },
    dos: { curveCount: state.electronic.dosCurveCount, pointCount: state.electronic.dosPointCount, image: dosImage, metrics: dosMetrics } };
  if (testCase.recordId === NOMAD_GRAPH_CASES[0].recordId) {
    await page.locator('[data-view-mode="bands"]').click();
    const canvas = page.locator('#electronic-plot'), box = await canvas.boundingBox();
    assert.ok(box && box.width > 250 && box.height > 200);
    const before = await canvas.screenshot();
    await canvas.hover({ position: { x: box.width / 2, y: box.height / 2 } });
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 20, { steps: 5 }); await page.mouse.up();
    const moved = await canvas.screenshot();
    assert.notEqual(sha256(moved), sha256(before), 'NOMAD bands rotate by pointer drag');
    await page.locator('#reset-button').click();
    const reset = await canvas.screenshot();
    assert.equal(sha256(reset), sha256(before), 'NOMAD bands reset restores the initial view');
    item.bands.camera = { before: sha256(before), moved: sha256(moved), reset: sha256(reset) };
    await page.locator('[data-view-mode="dos"]').click();
  }
  evidence.graphLoads.push(item);
  check(`nomad-${testCase.program.toLowerCase()}-${testCase.formula}-bands-and-dos-visible`, item);
  return state;
}

async function main() {
  persist();
  const manifest = await verifyReleaseAndManifest();
  const { chromium } = await import('playwright');
  const channel = process.env.BROWSER_CHANNEL;
  assert.equal(channel, 'chrome', 'matrix requires the preinstalled, reviewed Chrome channel');
  browser = await chromium.launch({ headless: true, channel });
  const version = browser.version();
  const allowedChrome = new Set(['158.0.8127.36', '158.0.8127.88']);
  assert.ok(allowedChrome.has(version), `unreviewed hosted Chrome version ${version}`);
  evidence.browser = { channel, version, runnerImageVersion: process.env.ImageVersion || process.env.RUNNER_IMAGE_VERSION || null };
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error.message).slice(0, 240)));
  page.on('response', response => {
    if (networkObservations.length >= 240) return;
    try {
      const url = new URL(response.url());
      if (url.protocol === 'https:' && !url.hostname.endsWith('github.io')) networkObservations.push({ kind: 'response', host: url.host,
        path: url.pathname.slice(0, 160), status: response.status(), method: response.request().method(), context: currentContext });
    } catch { /* retain only safe URL/status metadata */ }
  });
  page.on('requestfailed', request => {
    if (networkObservations.length >= 240) return;
    try {
      const url = new URL(request.url());
      if (url.protocol === 'https:' && !url.hostname.endsWith('github.io')) networkObservations.push({ kind: 'requestfailed', host: url.host,
        path: url.pathname.slice(0, 160), method: request.method(), failure: request.failure()?.errorText?.slice(0, 160) || null, context: currentContext });
    } catch { /* retain only safe URL/status metadata */ }
  });
  await page.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#viewer-host canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => window.__dataViewer?.getState()?.status === 'rendered'
    && document.querySelector('#orbital-library-status')?.textContent?.includes('9 source-attributed datasets'), null, { timeout: 30_000 });
  const frame = await page.locator('.viewer-frame').boundingBox();
  assert.ok(frame && frame.height >= 540, 'large scientific viewer must remain available while using the Results workspace');
  assert.equal(await page.locator('#orbital-panel').getAttribute('open'), null, 'volume details drawer starts collapsed');
  check('published-ui-ready-with-large-viewer-and-collapsed-field-drawer', { frame, browserVersion: version });

  const archiveCases = [
    ...ARCHIVED_DATASET_CASES.map(target => ({ ...target, image: `archive-${target.datasetId === 'carbon-dioxide-b3lyp-631gstar' ? 'carbon-dioxide' : target.datasetId.replace(/-b3lyp-631gstar|-lda-gth-szv/gu, '')}-${target.fieldId}.png`, query: target.formula })),
    { datasetId: 'water-b3lyp-631gstar', fieldId: 'mo6', query: 'H2O', image: 'archive-water-mo6.png' },
    { datasetId: 'water-b3lyp-631gstar', fieldId: 'density', query: 'H2O', image: 'archive-water-density.png' },
  ];
  const seenImages = new Set();
  if (matrixSegment === 'full') {
    for (const target of archiveCases) {
      assert.ok(imageBudget.has(target.image), `archive image name must be part of the finite budget: ${target.image}`);
      assert.ok(!seenImages.has(target.image), `archive image collision: ${target.image}`); seenImages.add(target.image);
      await exerciseField(manifest, target.datasetId, target.fieldId, target.query, target.image,
        target.datasetId === 'water-b3lyp-631gstar' && target.fieldId === 'mo5' ? 'all' : null);
    }
  }
  if (matrixSegment !== 'completion') {
    const al = manifest.datasets.find(dataset => dataset.providerId === 'materials-cloud-electron-density');
    await exerciseField(manifest, al.id, al.fields[0].id, 'Al', 'materials-cloud-al-density.png');
    const nio = manifest.datasets.find(dataset => dataset.providerId === 'materials-cloud-nio-spin-projectors');
    await exerciseField(manifest, nio.id, nio.fields[0].id, 'NiO', 'materials-cloud-nio-projector-phase.png');
  }

  const graphCases = matrixSegment === 'completion' ? [NOMAD_GRAPH_CASES[2]] : NOMAD_GRAPH_CASES;
  for (const testCase of graphCases) {
    const imagePrefix = testCase.recordId === NOMAD_GRAPH_CASES[0].recordId ? 'nomad-fhi-si'
      : testCase.recordId === NOMAD_GRAPH_CASES[1].recordId ? 'nomad-fhi-al2o3' : 'nomad-vasp-si';
    await exerciseNomadGraph(testCase, imagePrefix);
  }
  const retainedGraph = await page.evaluate(() => {
    const state = window.__dataViewer.getState();
    return { source: state.selectedSource, recordId: state.recordId, atomCount: state.atomCount,
      viewerMode: document.querySelector('[data-view-mode][aria-pressed="true"]')?.dataset.viewMode || null,
      bandLineCount: state.electronic.bandLineCount, dosPointCount: state.electronic.dosPointCount };
  });
  assert.equal(retainedGraph.source, 'nomad-electronic');
  const retainedGraphPixels = await page.locator('#dos-plot').screenshot();
  const noResultCards = await search('NaCl', 'archived-orbital-fields', 'volumes');
  assert.equal(await noResultCards.count(), 0, 'an unmatched archived formula must be visibly empty');
  assert.deepEqual(await page.evaluate(() => {
    const state = window.__dataViewer.getState();
    return { source: state.selectedSource, recordId: state.recordId, atomCount: state.atomCount,
      viewerMode: document.querySelector('[data-view-mode][aria-pressed="true"]')?.dataset.viewMode || null,
      bandLineCount: state.electronic.bandLineCount, dosPointCount: state.electronic.dosPointCount };
  }), retainedGraph, 'empty search must retain the prior visible graph identity and data');
  const afterGraphPixels = await page.locator('#dos-plot').screenshot();
  assert.equal(sha256(afterGraphPixels), sha256(retainedGraphPixels), 'empty field search must not change the active graph pixels');
  check('source-filtered-empty-search-is-explicit-and-preserves-current-nomad-graph', { query: 'NaCl', retainedGraph,
    graphPixels: sha256(afterGraphPixels),
    status: await page.locator('#search-status').innerText() });

  const mobilePage = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  await mobilePage.goto(new URL('dataviewer/', rootUrl).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await mobilePage.locator('#viewer-host canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
  await mobilePage.waitForFunction(() => document.querySelector('#orbital-library-status')?.textContent?.includes('9 source-attributed datasets'), null, { timeout: 30_000 });
  await mobilePage.locator('#data-kind').selectOption('volumes');
  const nioRow = mobilePage.locator('#source-list [data-source-id="materials-cloud-nio-spin-projectors"]');
  await nioRow.waitFor({ state: 'visible', timeout: 15_000 }); await nioRow.click();
  await mobilePage.locator('#query').fill('NiO'); await mobilePage.locator('#search-form button[type="submit"]').click();
  await mobilePage.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 30_000 });
  const mobileCard = mobilePage.locator('#result-list .result-card[data-source-id="materials-cloud-nio-spin-projectors"][data-record-id="materialscloud-nio-down-projectors::nio-dn-00001"]');
  assert.equal(await mobileCard.count(), 1);
  const mobileCardBox = await mobileCard.boundingBox();
  const mobileCardText = await mobileCard.innerText();
  assert.ok(mobileCardBox && mobileCardBox.width <= 375 && mobileCardBox.height > 40);
  await mobileCard.click();
  await mobilePage.waitForFunction(() => {
    const state = window.__dataViewer?.getState?.();
    return state?.orbital?.datasetId === 'materialscloud-nio-down-projectors' && state.orbital.fieldId === 'nio-dn-00001'
      && /^Loaded /u.test(document.querySelector('#search-status')?.textContent?.trim() || '');
  }, null, { timeout: 45_000 });
  const mobileOverflow = await mobilePage.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth,
    viewport: innerWidth, card: document.querySelector('.result-card[aria-pressed="true"]')?.getBoundingClientRect().toJSON() }));
  assert.ok(mobileOverflow.doc <= mobileOverflow.viewport && mobileOverflow.body <= mobileOverflow.viewport,
    `mobile result view must not overflow horizontally: ${JSON.stringify(mobileOverflow)}`);
  const mobileAtoms = mobilePage.locator('#orbital-show-atoms'); if (await mobileAtoms.isChecked()) await mobileAtoms.uncheck();
  const mobilePng = await mobilePage.locator('#viewer-host canvas').first().screenshot();
  const mobileImage = capture('mobile-nioprojector-field.png', mobilePng);
  assert.ok(sceneInkMetrics(mobilePng).sceneInkPixels > 8, 'mobile NiO field-only scene must render nonblank');
  evidence.mobile = { width: 375, height: 812, cardText: mobileCardText, geometry: mobileOverflow, image: mobileImage };
  check('mobile-search-selection-and-field-render-fit-without-horizontal-overflow', evidence.mobile);
  await mobilePage.close();
  assert.equal(seenImages.size, matrixSegment === 'full' ? 9 : 0);
  const expectedFieldLoads = matrixSegment === 'full' ? 11 : matrixSegment === 'electronic-tail' ? 2 : 0;
  assert.equal(evidence.fieldLoads.length, expectedFieldLoads,
    matrixSegment === 'full' ? 'matrix must record nine archived fields plus Al and the one published NiO field'
      : matrixSegment === 'electronic-tail' ? 'electronic tail must record Al and the one published NiO field'
        : 'completion segment validates graph preservation and mobile UI only');
  assert.equal(evidence.graphLoads.length, matrixSegment === 'completion' ? 1 : 3,
    matrixSegment === 'completion' ? 'completion must exercise the pinned VASP Si graph' : 'matrix must record all three pinned NOMAD electronic records');
  const expectedImages = matrixSegment === 'full' ? [...imageBudget] : matrixSegment === 'electronic-tail'
    ? [...imageBudget].filter(name => name.startsWith('materials-cloud-') || name.startsWith('nomad-') || name === 'mobile-nioprojector-field.png')
    : ['nomad-vasp-si-bands.png', 'nomad-vasp-si-dos.png', 'mobile-nioprojector-field.png'];
  assert.deepEqual([...new Set(evidence.renderImages.map(item => item.name))].sort(), expectedImages.sort(), 'every predeclared segment visual must be captured exactly once');
  assert.deepEqual(pageErrors, [], 'published app must not throw page errors during electronic field and graph flows');
  evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString();
  evidence.networkObservations = networkObservations;
  persist();
}

try {
  await main();
} catch (error) {
  evidence.state = 'failed'; evidence.finishedAt = new Date().toISOString();
  evidence.failure = { name: error?.name || 'Error', message: String(error?.message || error).slice(0, 600),
    stack: String(error?.stack || '').slice(0, 1200), context: currentContext };
  evidence.networkObservations = networkObservations;
  persist();
  throw error;
} finally {
  await browser?.close();
}
