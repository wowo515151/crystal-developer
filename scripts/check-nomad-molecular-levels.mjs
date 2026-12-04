import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { bandInkMetrics, decodePngRgb, sceneInkMetrics } from './dataviewer-band-metrics.mjs';

assertHostedEnvironment();
const baseUrl = process.env.PAGES_URL;
const expectedCommit = process.env.EXPECTED_SOURCE_COMMIT;
assert.ok(baseUrl, 'molecular-levels UI verifier requires the published Pages URL');
assert.match(expectedCommit || '', /^[a-f0-9]{40}$/iu, 'molecular-levels UI verifier must bind to the deployed source commit');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
const target = new URL(baseUrl);
assert.equal(target.protocol, 'https:');
assert.equal(target.origin, 'https://wowo515151.github.io');
assert.equal(target.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(target.username + target.password + target.search + target.hash, '');
const appUrl = new URL('dataviewer/', target).href;

const browserChannel = process.env.BROWSER_CHANNEL || null;
assert.ok(browserChannel === null || browserChannel === 'chrome', 'only the reviewed Chrome channel may be selected');
const { chromium } = await import('playwright');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const evidencePath = path.resolve('dataviewer-evidence/molecular-levels.json');
const imageDirectory = path.resolve('dataviewer-evidence/molecular-levels-images');
const evidence = {
  schema: 1,
  state: 'running',
  url: baseUrl,
  sourceCommit: expectedCommit,
  startedAt: new Date().toISOString(),
  browserChannel,
  cases: [],
  formulaSearches: [],
  network: [],
  images: [],
  limitations: [
    'Formula matches do not identify an isomer; every selected record is bound to its exact NOMAD entry ID and calculation/system reference.',
    'NOMAD levels are displayed as indexed source energy arrays, not as spatial orbitals. Source J values are converted to eV without a reference offset.',
    'The visible molecular-level plot supports one source k-point per channel; source energy reference, spin, and occupations are not inferred.',
  ],
};
let browser;
let page;
let currentStage = 'startup';
let failure = null;

function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
}

function captureImage(name, bytes, metrics) {
  assert.match(name, /^molecular-levels-(?:(?:structure)-(?:water|benzene|caffeine)|(?:plot)-(?:water|benzene|caffeine(?:-reset)?|methane|ammonia|carbon-dioxide|glucose|c2h6o|hydrogen-fluoride|hydrogen-chloride-vasp|hydrogen-chloride-fhi|hydrogen-sulfide)|mobile-(?:water|caffeine))\.png$/u);
  assert.ok(bytes.length > 0 && bytes.length <= 8 * 1024 * 1024, 'rendered image must be nonempty and at most 8 MiB');
  assert.ok(!evidence.images.some(image => image.name === name), `image name must be unique: ${name}`);
  mkdirSync(imageDirectory, { recursive: true });
  writeFileSync(path.join(imageDirectory, name), bytes);
  evidence.images.push({ name, bytes: bytes.length, sha256: sha256(bytes), ...metrics });
  save();
}

function noteNetwork(request, response) {
  try {
    const url = new URL(request.url());
    if (url.origin !== 'https://nomad-lab.eu' || !url.pathname.startsWith('/prod/v1/api/v1/')) return;
    const responseHeaders = response.headers();
    const item = { stage: currentStage, method: request.method(), path: url.pathname, status: response.status(), retryAfterPresent: Boolean(responseHeaders['retry-after']) };
    if (request.method() === 'POST') {
      const body = JSON.parse(request.postData() || '{}');
      item.queryFormula = body.query?.['results.material.chemical_formula_hill'] || null;
      item.queryEntryId = body.query?.entry_id || null;
      item.graphEntryIds = body.entries ? Object.keys(body.entries).slice(0, 2) : [];
    }
    evidence.network.push(item);
    save();
  } catch { /* Keep telemetry allowlisted and omit malformed/non-JSON request details. */ }
}

async function visibleSearch(query, stage) {
  currentStage = stage;
  await page.locator('#search-tab').click();
  await page.locator('#data-kind').selectOption('electronic');
  const source = page.locator('#source-list [data-source-id="nomad-molecular-levels"]');
  await source.waitFor({ state: 'visible', timeout: 15_000 });
  if (await source.getAttribute('aria-pressed') !== 'true') await source.click();
  assert.equal(await source.getAttribute('aria-pressed'), 'true');
  await page.locator('#query').fill(query);
  await page.locator('#search-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 60_000 });
  assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#results-pane').isVisible(), true);
  return page.locator('#result-list .result-card[data-source-id="nomad-molecular-levels"]');
}

async function waitForLoaded(entryId) {
  await page.waitForFunction(id => document.querySelector('#search-status')?.textContent?.startsWith('Loaded ')
    && document.querySelector('#detail-id')?.textContent === id
    && window.__dataViewer?.getState()?.status === 'rendered', entryId, { timeout: 105_000 });
}

try {
  browser = await chromium.launch({ headless: true, ...(browserChannel ? { channel: browserChannel } : {}) });
  page = await browser.newPage({ viewport: { width: 1440, height: 980 }, acceptDownloads: true });
  page.setDefaultTimeout(15_000);
  page.on('response', response => noteNetwork(response.request(), response));
  page.on('requestfailed', request => {
    try {
      const url = new URL(request.url());
      if (url.origin === 'https://nomad-lab.eu' && url.pathname.startsWith('/prod/v1/api/v1/')) {
        evidence.network.push({ stage: currentStage, method: request.method(), path: url.pathname, failure: request.failure()?.errorText || 'failed without browser detail' });
        save();
      }
    } catch { /* Do not retain arbitrary request data. */ }
  });
  await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await page.waitForFunction(() => Boolean(window.__dataViewer?.getState()), null, { timeout: 15_000 });
  await page.locator('#data-kind').selectOption('electronic');
  await page.locator('#source-list [data-source-id="nomad-molecular-levels"]').waitFor({ state: 'visible', timeout: 30_000 });
  evidence.browserVersion = browser.version();
  evidence.readyAt = new Date().toISOString();
  save();

  const cases = [
    { formula: 'H2O', label: 'water', entryId: 'czNnMuzPMPn3s82f30Evtk3WnH8k', geometryEntryId: 'czNnMuzPMPn3s82f30Evtk3WnH8k', expectedSites: 3, expectedLevels: 8, program: 'VASP', retainStructureImage: true },
    { formula: 'C6H6', label: 'benzene', entryId: 'dThDN5t6yO42qNT6ju9YfpXKoYMM', geometryEntryId: 'rsXvVPw06aBmUZl9E5ilgT78XZzf', expectedSites: 12, expectedLevels: 466, program: 'FHI-aims', retainStructureImage: true },
    { formula: 'C8H10N4O2', label: 'caffeine', entryId: 'XYgRdySZycvKykOj7bUuhCOCMq0t', geometryEntryId: 'MGblLv76VLGnBHSjML69H-rg8ApG', expectedSites: 24, expectedLevels: 1098, program: 'FHI-aims', retainStructureImage: true },
    { formula: 'CH4', label: 'methane', entryId: '--XZeCgPhIT0KniZ4ygW8PGoW2-l', geometryEntryId: '--XZeCgPhIT0KniZ4ygW8PGoW2-l', expectedSites: 5, expectedLevels: 99, program: 'FHI-aims', requireFormulaPage: true },
    { formula: 'H3N', label: 'ammonia', entryId: '0CoJWkLtcrSc8d15z2FWRSPnaJqo', geometryEntryId: '0CoJWkLtcrSc8d15z2FWRSPnaJqo', expectedSites: 4, expectedLevels: 72, program: 'FHI-aims', requireFormulaPage: true },
    { formula: 'CO2', label: 'carbon-dioxide', entryId: '-EjkTLdoHekubyjQCjIQY1uxoKus', geometryEntryId: '-EjkTLdoHekubyjQCjIQY1uxoKus', expectedSites: 3, expectedLevels: 20, program: 'FHI-aims', requireFormulaPage: true },
    { formula: 'C6H12O6', label: 'glucose', entryId: '-5dEZvaHiAyHi-GMUv0oxr7CuWoi', geometryEntryId: 'RisO3F5XDSNj3eAvmw3Tcm8gvl7B', expectedSites: 24, expectedLevels: 1044, program: 'FHI-aims', requireFormulaPage: true },
    { formula: 'C2H6O', label: 'c2h6o', entryId: '-ZJVjU6jJrhX0uLinbQrL82mvUc0', geometryEntryId: 'pfJlrql7KWK0SKtHdEqPYV4CImvT', expectedSites: 9, expectedLevels: 615, program: 'FHI-aims', requireFormulaPage: true, identityNote: 'Formula-only match; no ethanol or dimethyl ether identity asserted.' },
    { formula: 'HF', expectedCardFormula: 'FH', label: 'hydrogen-fluoride', entryId: '-85SBKElWDFDl0KF9B_ZNOdy3fSG', geometryEntryId: '-85SBKElWDFDl0KF9B_ZNOdy3fSG', expectedSites: 2, expectedLevels: 36, expectedChannels: 2, expectedDimensionality: null, program: 'VASP', requireFormulaPage: true },
    { formula: 'HCl', expectedCardFormula: 'ClH', label: 'hydrogen-chloride-vasp', entryId: '-UwuJtM8taqpSMu6UQO4W9qpX0tk', geometryEntryId: '-UwuJtM8taqpSMu6UQO4W9qpX0tk', expectedSites: 2, expectedLevels: 36, expectedChannels: 2, expectedDimensionality: null, program: 'VASP', requireFormulaPage: true },
    { formula: 'HCl', expectedCardFormula: 'ClH', label: 'hydrogen-chloride-fhi', entryId: '-enJCdQ0culd92l3iT3Kuig1ex9r', geometryEntryId: 'SvMdfS_LPPXEcMXO-E8F4hwOiFpx', expectedSites: 2, expectedLevels: 43, program: 'FHI-aims', requireFormulaPage: true },
    { formula: 'H2S', label: 'hydrogen-sulfide', entryId: '-AuLQEQiIXXOIWCm6-bA7kmreHHs', geometryEntryId: '-AuLQEQiIXXOIWCm6-bA7kmreHHs', expectedSites: 3, expectedLevels: 69, program: 'FHI-aims', requireFormulaPage: true },
  ];
  assert.equal(cases.length, 12, 'the finite matrix must cover twelve source configurations');
  assert.equal(new Set(cases.map((item) => item.formula)).size, 11, 'the matrix spans eleven formula queries; the second HCl record is an alternate program configuration, not a new formula');
  const requestedCaseLabels = (process.env.MOLECULAR_CASES || '').split(',').map(value => value.trim()).filter(Boolean);
  const runCases = requestedCaseLabels.length
    ? cases.filter(item => requestedCaseLabels.includes(item.label))
    : cases;
  assert.ok(runCases.length > 0, 'at least one known molecular source case must be selected');
  assert.equal(runCases.length, requestedCaseLabels.length || cases.length, 'case selection must contain only unique known labels');
  evidence.caseScope = requestedCaseLabels.length ? { mode: 'targeted', labels: runCases.map(item => item.label) }
    : { mode: 'complete-matrix', labels: runCases.map(item => item.label) };

  for (const item of runCases) {
    const record = { ...item, stage: 'formula search' };
    const networkStart = evidence.network.length;
    evidence.cases.push(record); save();
    try {
    const formulaCards = await visibleSearch(item.formula, `formula:${item.formula}`);
    record.formulaSearchCount = await formulaCards.count();
    record.formulaSearchIds = (await formulaCards.evaluateAll(cards => cards.slice(0, 20).map(card => card.dataset.recordId))).filter(Boolean);
    record.formulaSearchStatus = await page.locator('#search-status').innerText();
    evidence.formulaSearches.push({ formula: item.formula, cards: record.formulaSearchCount, firstPageIds: record.formulaSearchIds });
    save();

    if (item.requireFormulaPage) {
      assert.ok(record.formulaSearchIds.includes(item.entryId), `${item.label} must be reachable from its visible formula search page`);
      record.formulaPageIndex = record.formulaSearchIds.indexOf(item.entryId);
    }

    if (await page.locator(`#result-list .result-card[data-source-id="nomad-molecular-levels"][data-record-id="${item.entryId}"]`).count() === 0) {
      const found = await visibleSearch(`id:${item.entryId}`, `exact-id:${item.entryId}`);
      record.exactIdSearchCount = await found.count();
    }
    const card = page.locator(`#result-list .result-card[data-source-id="nomad-molecular-levels"][data-record-id="${item.entryId}"]`);
    await card.waitFor({ state: 'visible', timeout: 20_000 });
    record.cardTitle = await card.locator('.result-title').innerText();
    record.cardMetadata = await card.locator('.result-meta').innerText();
    record.cardEntryIdentity = await card.locator('.result-id').innerText();
    assert.match(record.cardTitle, new RegExp(item.expectedCardFormula || item.formula, 'u'));
    assert.match(record.cardMetadata, new RegExp(item.expectedCardFormula || item.formula, 'u'), 'the search card metadata must show its source formula');
    assert.equal(record.cardEntryIdentity, `Entry ${item.entryId}`);
    record.stage = 'visible record selection'; save();
    await card.click();
    await waitForLoaded(item.entryId);
    const state = await page.evaluate(() => window.__dataViewer.getState());
    record.visibleStatus = await page.locator('#search-status').innerText();
    record.detailsEntryId = await page.locator('#detail-id').innerText();
    record.visibleDetailFormula = await page.locator('#detail-formula').innerText();
    record.visibleSourceLink = await page.locator('#source-link').getAttribute('href');
    record.visibleGeometryLink = await page.locator('#geometry-source-link').getAttribute('href');
    record.visibleGeometryLinkText = await page.locator('#geometry-source-link').innerText();
    record.visibleDetails = await page.locator('#detail-description').innerText();
    record.state = {
      selectedSource: state.selectedSource, recordId: state.recordId, atomCount: state.atomCount,
      viewerMode: state.viewerMode, electronic: state.electronic, molecularProvenance: state.electronic.molecularProvenance,
    };
    assert.equal(state.selectedSource, 'nomad-molecular-levels');
    assert.equal(state.recordId, item.entryId);
    assert.equal(record.visibleDetailFormula, item.expectedCardFormula || item.formula, 'the selected entry detail pane must show its exact source formula');
    assert.equal(state.atomCount, item.expectedSites);
    assert.equal(state.electronic.kind, 'molecular-levels');
    assert.equal(state.electronic.sourceProgram, item.program);
    assert.equal(state.electronic.sourceEnergyUnits, 'J');
    assert.equal(state.electronic.sourceEnergyReference, null);
    assert.equal(state.electronic.sourceMolecularLevelCount, item.expectedLevels);
    assert.equal(state.electronic.sourceChannelCount, item.expectedChannels || 1);
    record.sourceSpinLabels = state.electronic.sourceSpinLabels;
    assert.equal(state.electronic.sourceSystemEntryId, item.geometryEntryId);
    assert.ok(state.electronic.molecularProvenance.energyMainfile);
    assert.ok(state.electronic.molecularProvenance.geometryMainfile);
    assert.equal(state.electronic.hasMolecularLevels, true);
    assert.ok(state.electronic.molecularLevelCount > 0);
    assert.equal(state.electronic.molecularProvenance.energyEntryId, item.entryId);
    assert.equal(state.electronic.molecularProvenance.geometryEntryId, item.geometryEntryId);
    assert.equal(state.electronic.molecularProvenance.energyUploadId, state.electronic.molecularProvenance.geometryUploadId);
    assert.ok(state.electronic.molecularProvenance.energyLicense);
    assert.ok(state.electronic.molecularProvenance.geometryLicense);
    assert.equal(state.electronic.molecularProvenance.energyLicense, 'CC BY 4.0');
    assert.equal(state.electronic.molecularProvenance.geometryLicense, 'CC BY 4.0');
    assert.equal(state.electronic.molecularProvenance.sourceStructuralDimensionality,
      item.expectedDimensionality === undefined ? '0D' : item.expectedDimensionality);
    assert.equal(record.visibleGeometryLink, state.electronic.molecularProvenance.geometrySourceUrl);
    assert.equal(record.visibleSourceLink, `https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/${item.entryId}`);
    assert.match(record.visibleDetails, new RegExp(item.geometryEntryId, 'u'));
    assert.match(record.visibleDetails, /system_ref/u);
    assert.match(record.visibleDetails, new RegExp(state.electronic.molecularProvenance.energyMainfile.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.match(record.visibleDetails, new RegExp(state.electronic.molecularProvenance.geometryMainfile.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));

    const structureCanvas = page.locator('#viewer-host canvas').first();
    const structurePng = await structureCanvas.screenshot();
    const structureMetrics = sceneInkMetrics(structurePng);
    assert.ok(structureMetrics.sceneInkPixels > 0, `actual source geometry frame must render for ${item.formula}`);
    record.structureImageMetrics = structureMetrics;
    if (item.retainStructureImage) captureImage(`molecular-levels-structure-${item.label}.png`, structurePng, structureMetrics);

    record.stage = 'source energy-level plot'; save();
    const modeButton = page.locator('[data-view-mode="molecular-levels"]');
    assert.equal(await modeButton.isDisabled(), false);
    await modeButton.click();
    await page.waitForFunction(() => !document.querySelector('#molecular-level-plot')?.hidden
      && document.querySelector('[data-view-mode="molecular-levels"]')?.getAttribute('aria-pressed') === 'true'
      && window.__dataViewer?.getState()?.electronic?.molecularVisibleLevels > 0, null, { timeout: 10_000 });
    record.plotChrome = await page.locator('.viewer-frame').evaluate(frame => Object.fromEntries(
      ['.viewer-hud', '.viewer-help', '.axis-legend'].map(selector => [selector, getComputedStyle(frame.querySelector(selector)).display])));
    assert.ok(Object.values(record.plotChrome).every(display => display === 'none'), '3D structure HUD and legend stay off the molecular-level plot');
    record.visibleCaption = await page.locator('#electronic-caption').innerText();
    const initialElectronicState = (await page.evaluate(() => window.__dataViewer.getState())).electronic;
    record.plotMetrics = { visibleLevels: initialElectronicState.molecularVisibleLevels, clippedLevels: initialElectronicState.molecularClippedLevels,
      sourceRangeEV: initialElectronicState.molecularWindow.sourceRangeEV, displayRangeEV: initialElectronicState.molecularWindow.displayRangeEV };
    assert.match(record.visibleCaption, /reference not supplied/u);
    assert.match(record.visibleCaption, /not a spatial orbital/u);
    assert.equal(record.plotMetrics.visibleLevels > 0, true);
    assert.equal(record.plotMetrics.clippedLevels, 0, 'initial plot shows the full source level range');
    assert.equal(record.plotMetrics.visibleLevels, item.expectedLevels, 'source level count remains exact for this pinned record');
    const plotPng = await page.locator('#molecular-level-plot').screenshot();
    const plotInk = bandInkMetrics(plotPng, record.plotMetrics.plotFrame);
    assert.ok(plotInk.inkPixels > 0, `actual molecular-level series pixels must render for ${item.formula}`);
    record.plotImageMetrics = plotInk;
    captureImage(`molecular-levels-plot-${item.label}.png`, plotPng, plotInk);

    if (item.label === 'caffeine') {
      const sourceRange = record.plotMetrics.sourceRangeEV;
      assert.ok(Array.isArray(sourceRange) && sourceRange.length === 2 && sourceRange[1] > sourceRange[0]);
      const span = sourceRange[1] - sourceRange[0];
      await page.locator('#level-window-min').fill(String(sourceRange[0] + span * 0.25));
      await page.locator('#level-window-max').fill(String(sourceRange[0] + span * 0.75));
      await page.waitForFunction(() => document.querySelector('#molecular-level-window-controls')?.hidden === false
        && window.__dataViewer?.getState()?.electronic?.molecularClippedLevels > 0, null, { timeout: 10_000 });
      const windowedState = (await page.evaluate(() => window.__dataViewer.getState())).electronic;
      record.windowedPlot = { visibleLevels: windowedState.molecularVisibleLevels, clippedLevels: windowedState.molecularClippedLevels,
        sourceRangeEV: windowedState.molecularWindow.sourceRangeEV, displayRangeEV: windowedState.molecularWindow.displayRangeEV };
      assert.ok(record.windowedPlot.visibleLevels > 0, 'caffeine energy window retains visible supplied levels');
      const resetButton = page.locator('#level-window-reset');
      await resetButton.scrollIntoViewIfNeeded();
      record.windowedPlot.resetButtonHitTest = await resetButton.evaluate(element => {
        const rect = element.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom },
          centerInViewport: x >= 0 && x < innerWidth && y >= 0 && y < innerHeight,
          centerTargetsButton: hit === element || element.contains(hit), hitElementId: hit?.id || null };
      });
      save();
      assert.equal(record.windowedPlot.resetButtonHitTest.centerInViewport, true, 'range-reset button center is visible in the viewport');
      assert.equal(record.windowedPlot.resetButtonHitTest.centerTargetsButton, true, 'range-reset button center is not covered by viewer text');
      await resetButton.click();
      await page.waitForFunction(() => document.querySelector('#level-window-min')?.value === ''
        && document.querySelector('#level-window-max')?.value === ''
        && window.__dataViewer?.getState()?.electronic?.molecularClippedLevels === 0, null, { timeout: 10_000 });
      const resetState = (await page.evaluate(() => window.__dataViewer.getState())).electronic;
      record.windowReset = { visibleLevels: resetState.molecularVisibleLevels, clippedLevels: resetState.molecularClippedLevels,
        sourceRangeEV: resetState.molecularWindow.sourceRangeEV, displayRangeEV: resetState.molecularWindow.displayRangeEV };
      record.windowReset.inputValues = await page.locator('#level-window-min, #level-window-max').evaluateAll(elements => elements.map(element => element.value));
      assert.deepEqual(record.windowReset.inputValues, ['', ''], 'full-range reset clears both visible energy-window inputs');
      assert.deepEqual(record.windowReset.displayRangeEV, record.windowReset.sourceRangeEV);
      assert.equal(record.windowReset.visibleLevels, record.plotMetrics.visibleLevels, 'full-range reset restores every source level');
      const resetPlotPng = await page.locator('#molecular-level-plot').screenshot();
      const resetPlotInk = bandInkMetrics(resetPlotPng, record.plotMetrics.plotFrame);
      assert.ok(resetPlotInk.inkPixels > 0, 'full-range reset leaves visible molecular level rows');
      record.windowReset.plotImageMetrics = resetPlotInk;
      record.windowReset.plotImageSha256 = sha256(resetPlotPng);
      captureImage('molecular-levels-plot-caffeine-reset.png', resetPlotPng, resetPlotInk);
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
      const downloadedPath = await download.path();
      assert.ok(downloadedPath, 'source-bound record export must complete');
      const exportBytes = await readFile(downloadedPath);
      assert.ok(exportBytes.length > 0 && exportBytes.length <= 2 * 1024 * 1024);
      const exported = JSON.parse(exportBytes.toString('utf8'));
      assert.equal(exported.id, item.entryId);
      assert.equal(exported.source, 'nomad-molecular-levels');
      assert.equal(exported.metadata.sourceEnergyEntryId, item.entryId);
      assert.equal(exported.metadata.sourceGeometryEntryId, item.geometryEntryId);
      assert.equal(exported.metadata.sourceEnergyUploadId, exported.metadata.sourceGeometryUploadId);
      assert.equal(exported.metadata.sourceEnergyLicense, 'CC BY 4.0');
      assert.equal(exported.metadata.sourceGeometryLicense, 'CC BY 4.0');
      assert.equal(exported.metadata.mainfile, state.electronic.molecularProvenance.energyMainfile);
      assert.equal(exported.metadata.sourceGeometryMainfile, state.electronic.molecularProvenance.geometryMainfile);
      assert.match(exported.data.split(/\r?\n/u)[1], /system_ref=\.\.\/upload\/archive\/MGblLv76VLGnBHSjML69H-rg8ApG#\/run\/0\/system\/0/u);
      assert.ok(Array.isArray(exported.electronic.levels) && exported.electronic.levels.length === 1);
      assert.equal(exported.electronic.sourceSystemRef, exported.metadata.sourceSystemRef);
      assert.equal(exported.electronic.sourceSystemRef, state.electronic.sourceSystemRef);
      const exportedChannels = exported.electronic.levels;
      assert.ok(Array.isArray(exportedChannels) && exportedChannels.length === (item.expectedChannels || 1));
      const exportedPointCounts = exportedChannels.map(channel => channel.kpoints?.length ?? 0);
      assert.deepEqual(exportedPointCounts, Array(item.expectedChannels || 1).fill(1), 'export preserves exactly one supplied source k-point per channel');
      const exportedLevelCounts = exportedChannels.map(channel => channel.kpoints[0].energiesEV?.length ?? 0);
      assert.ok(exportedLevelCounts.every(count => count > 0));
      record.export = { schema: exported.schema, bytes: exportBytes.length, sha256: sha256(exportBytes), sourceGeometryEntryId: exported.metadata.sourceGeometryEntryId,
        sourceSystemRef: exported.metadata.sourceSystemRef, sourceEnergyLicense: exported.metadata.sourceEnergyLicense,
        sourceGeometryLicense: exported.metadata.sourceGeometryLicense, levelCount: exported.electronic.sourceLevelCount,
        sourceKpointCount: exported.electronic.sourceKpointCount, channelPointCounts: exportedPointCounts, channelLevelCounts: exportedLevelCounts };
    }
    record.stage = 'passed';
    record.finishedAt = new Date().toISOString();
    save();
    } catch (error) {
      record.stage = 'failed';
      record.failure = { stage: currentStage, name: error?.name || 'Error', message: String(error?.message || error).slice(0, 400) };
      record.finishedAt = new Date().toISOString();
      save();
      const attemptNetwork = evidence.network.slice(networkStart);
      if (attemptNetwork.some(event => event.status === 429 || event.retryAfterPresent)) {
        evidence.providerCampaignStopped = { case: item.label, reason: 'HTTP 429 or visible Retry-After observed; no further NOMAD requests issued.' };
        save();
        break;
      }
      try {
        await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await page.waitForFunction(() => Boolean(window.__dataViewer?.getState()), null, { timeout: 15_000 });
        await page.locator('#data-kind').selectOption('electronic');
        await page.locator('#source-list [data-source-id="nomad-molecular-levels"]').waitFor({ state: 'visible', timeout: 30_000 });
      } catch (recoveryError) {
        evidence.recoveryFailure = { name: recoveryError?.name || 'Error', message: String(recoveryError?.message || recoveryError).slice(0, 300) };
        save();
        break;
      }
    }
  }

  const failedCases = evidence.cases.filter(item => item.stage === 'failed');
  if (failedCases.length || evidence.providerCampaignStopped || evidence.recoveryFailure) {
    evidence.skippedDependentTail = 'Unsupported-name retention and mobile checks require a successfully loaded source record; prior release coverage remains separate.';
    evidence.state = 'failed';
    evidence.failure = { stage: 'molecular matrix completion', name: 'AggregateCaseFailure', message: `${failedCases.length} of ${runCases.length} selected source configurations failed or the provider campaign stopped.` };
    evidence.completedAt = new Date().toISOString();
    save();
    failure = new Error(evidence.failure.message);
  } else {
  currentStage = 'unsupported molecule-name query';
  const priorEntry = evidence.cases.at(-1).entryId;
  const requestsBeforeName = evidence.network.length;
  const nameResults = await visibleSearch('benzene', 'unsupported-name:benzene');
  const nameStatus = await page.locator('#search-status').innerText();
  assert.equal(await nameResults.count(), 0);
  assert.match(nameStatus, /exact molecular formula or NOMAD entry ID/u);
  assert.equal((await page.evaluate(() => window.__dataViewer.getState())).recordId, priorEntry, 'an unsupported named-isomer query preserves the previous good record');
  assert.equal(evidence.network.length, requestsBeforeName, 'unsupported name input is rejected without a provider request');
  evidence.unsupportedNameOutcome = { query: 'benzene', status: nameStatus, retainedRecordId: priorEntry, providerRequests: 0 };
  save();

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileCase = runCases[0];
  await visibleSearch(`id:${mobileCase.entryId}`, `mobile-exact-id:${mobileCase.entryId}`);
  const mobileCard = page.locator(`#result-list .result-card[data-source-id="nomad-molecular-levels"][data-record-id="${mobileCase.entryId}"]`);
  await mobileCard.click();
  await waitForLoaded(mobileCase.entryId);
  await page.locator('[data-view-mode="molecular-levels"]').click();
  await page.waitForFunction(() => !document.querySelector('#molecular-level-plot')?.hidden, null, { timeout: 10_000 });
  const mobileLayout = await page.evaluate(() => ({ viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth,
    plot: document.querySelector('#molecular-level-plot').getBoundingClientRect().toJSON(),
    windowControls: document.querySelector('#molecular-level-window-controls').getBoundingClientRect().toJSON(),
    plotChrome: Object.fromEntries(['.viewer-hud', '.viewer-help', '.axis-legend'].map(selector => [selector, getComputedStyle(document.querySelector(`.viewer-frame ${selector}`)).display])),
    recordId: window.__dataViewer.getState().recordId, visibleLevels: window.__dataViewer.getState().electronic.molecularVisibleLevels }));
  assert.ok(mobileLayout.documentWidth <= mobileLayout.viewportWidth + 1, 'molecular levels view must not create horizontal mobile overflow');
  assert.ok(mobileLayout.plot.width >= 300 && mobileLayout.visibleLevels > 0);
  assert.ok(Object.values(mobileLayout.plotChrome).every(display => display === 'none'), 'mobile molecular plot hides structure-only HUD and element legend');
  evidence.mobile = mobileLayout;
  const mobilePng = await page.locator('#molecular-level-plot').screenshot();
  const mobileInk = bandInkMetrics(mobilePng);
  assert.ok(mobileInk.inkPixels > 0, 'mobile molecular plot must contain visible source level pixels');
  evidence.mobile.plotImageMetrics = mobileInk;
  captureImage(`molecular-levels-mobile-${mobileCase.label}.png`, mobilePng, mobileInk);
  save();
  evidence.state = 'passed';
  evidence.completedAt = new Date().toISOString();
  save();
  }
} catch (error) {
  failure = error;
  evidence.state = 'failed';
  evidence.failure = { stage: currentStage, name: error?.name || 'Error', message: String(error?.message || error).slice(0, 500) };
  try { if (page) evidence.failure.url = page.url(); } catch { /* no-op */ }
  evidence.completedAt = new Date().toISOString();
  save();
} finally {
  if (browser) await browser.close();
}

if (failure) throw failure;
