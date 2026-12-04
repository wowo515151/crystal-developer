import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

assertHostedEnvironment();
const rootUrl = process.env.PAGES_URL;
const expectedBaselineCommit = process.env.EXPECTED_BASELINE_COMMIT;
assert.ok(rootUrl, 'candidate reset smoke requires the published Pages root');
assert.match(expectedBaselineCommit || '', /^[a-f0-9]{40}$/iu, 'candidate reset smoke must bind to an exact baseline commit');
const root = new URL(rootUrl);
assert.equal(root.protocol, 'https:');
assert.equal(root.origin, 'https://wowo515151.github.io');
assert.equal(root.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(root.username + root.password + root.search + root.hash, '');
const appUrl = new URL('dataviewer/', root).href;
const releaseUrl = new URL('site-release.json', root).href;
const candidateCssUrl = new URL('dataviewer/style.css', root);
const candidateCssPath = path.resolve('dataviewer/style.css');
const evidencePath = path.resolve('dataviewer-evidence/molecular-reset-candidate.json');
const imagePath = path.resolve('dataviewer-evidence/molecular-reset-candidate.png');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const evidence = {
  schema: 1,
  state: 'running',
  baselineUrl: appUrl,
  expectedBaselineCommit,
  candidateOverlay: { asset: 'dataviewer/style.css', sha256: sha256(readFileSync(candidateCssPath)), scope: 'stylesheet response only; provider responses are untouched' },
  startedAt: new Date().toISOString(),
  provider: 'NOMAD live public API through the published Pages origin',
};
let browser;
let page;
let styleOverlayHits = 0;
let stage = 'startup';
function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}

try {
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  page.setDefaultTimeout(15_000);
  await page.route(url => {
    try {
      const requestUrl = new URL(url);
      return requestUrl.origin === candidateCssUrl.origin
        && requestUrl.pathname === candidateCssUrl.pathname;
    } catch {
      return false;
    }
  }, async route => {
    styleOverlayHits += 1;
    await route.fulfill({ path: candidateCssPath, contentType: 'text/css; charset=utf-8' });
  });
  stage = 'published baseline identity';
  await page.goto(appUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  const release = await page.evaluate(async url => {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error('Published site-release.json returned HTTP ' + response.status);
    return response.json();
  }, releaseUrl);
  evidence.publishedSourceCommit = release?.source?.commit || null;
  evidence.publishedReleaseRoute = release?.routes?.dataViewer || null;
  assert.equal(evidence.publishedSourceCommit, expectedBaselineCommit, 'the CSS candidate is tested against the approved published baseline');
  assert.equal(evidence.publishedReleaseRoute, 'dataviewer/index.html');
  stage = 'candidate stylesheet and UI readiness';
  await page.waitForFunction(() => Boolean(window.__dataViewer?.getState()), null, { timeout: 15_000 });
  await page.locator('#data-kind').selectOption('electronic');
  const source = page.locator('#source-list [data-source-id="nomad-molecular-levels"]');
  await source.waitFor({ state: 'visible', timeout: 15_000 });
  if (await source.getAttribute('aria-pressed') !== 'true') await source.click();
  assert.equal(await source.getAttribute('aria-pressed'), 'true');
  evidence.styleOverlayHits = styleOverlayHits;
  assert.equal(styleOverlayHits, 1, 'the one candidate stylesheet overlay must have been applied');

  stage = 'caffeine visible formula search';
  await page.locator('#query').fill('C8H10N4O2');
  await page.locator('#search-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 60_000 });
  const caffeineId = 'XYgRdySZycvKykOj7bUuhCOCMq0t';
  const card = page.locator('#result-list .result-card[data-source-id="nomad-molecular-levels"][data-record-id="' + caffeineId + '"]');
  await card.waitFor({ state: 'visible', timeout: 15_000 });
  evidence.formulaResultCount = await page.locator('#result-list .result-card[data-source-id="nomad-molecular-levels"]').count();
  evidence.selectedEntryId = caffeineId;
  evidence.selectedCardText = await card.innerText();
  await card.click();
  await page.waitForFunction(id => document.querySelector('#search-status')?.textContent?.startsWith('Loaded ')
    && document.querySelector('#detail-id')?.textContent === id
    && window.__dataViewer?.getState()?.status === 'rendered', caffeineId, { timeout: 45_000 });
  const geometryLink = page.locator('#geometry-source-link');
  const state = await page.evaluate(() => window.__dataViewer.getState());
  evidence.loaded = {
    sourceId: state.selectedSource,
    entryId: state.recordId,
    formula: await page.locator('#detail-formula').innerText(),
    atomCount: state.atomCount,
    viewMode: state.viewerMode,
    levelCount: state.electronic?.molecularLevelCount,
    sourceEnergyReference: state.electronic?.sourceEnergyReference ?? null,
    geometryEntryId: state.electronic?.molecularProvenance?.geometryEntryId,
    geometryUploadId: state.electronic?.molecularProvenance?.geometryUploadId,
    energyUploadId: state.electronic?.molecularProvenance?.energyUploadId,
    geometrySourceHref: await geometryLink.getAttribute('href'),
  };
  assert.equal(evidence.loaded.sourceId, 'nomad-molecular-levels');
  assert.equal(evidence.loaded.entryId, caffeineId);
  assert.equal(evidence.loaded.formula, 'C8H10N4O2');
  assert.equal(evidence.loaded.atomCount, 24);
  assert.equal(evidence.loaded.geometryEntryId, 'MGblLv76VLGnBHSjML69H-rg8ApG');
  assert.equal(evidence.loaded.energyUploadId, evidence.loaded.geometryUploadId);
  assert.match(evidence.loaded.geometrySourceHref, new RegExp(evidence.loaded.geometryEntryId, 'u'));

  stage = 'molecular levels window and pointer reset';
  await page.locator('button[data-view-mode="molecular-levels"]').click();
  await page.waitForFunction(() => !document.querySelector('#molecular-level-plot')?.hidden
    && document.querySelector('[data-view-mode="molecular-levels"]')?.getAttribute('aria-pressed') === 'true'
    && window.__dataViewer?.getState()?.electronic?.molecularVisibleLevels > 0, null, { timeout: 10_000 });
  const initial = await page.evaluate(() => window.__dataViewer.getState().electronic);
  const [sourceMin, sourceMax] = initial.molecularWindow.sourceRangeEV;
  assert.ok(Number.isFinite(sourceMin) && Number.isFinite(sourceMax) && sourceMax > sourceMin);
  const span = sourceMax - sourceMin;
  const requestedMin = sourceMin + span * 0.25;
  const requestedMax = sourceMin + span * 0.75;
  await page.locator('#level-window-min').fill(String(requestedMin));
  await page.locator('#level-window-max').fill(String(requestedMax));
  await page.waitForFunction(() => window.__dataViewer?.getState()?.electronic?.molecularClippedLevels > 0, null, { timeout: 10_000 });
  const windowed = await page.evaluate(() => window.__dataViewer.getState().electronic);
  evidence.windowed = {
    visibleLevels: windowed.molecularVisibleLevels,
    clippedLevels: windowed.molecularClippedLevels,
    sourceRangeEV: windowed.molecularWindow.sourceRangeEV,
    displayRangeEV: windowed.molecularWindow.displayRangeEV,
  };
  assert.ok(evidence.windowed.visibleLevels > 0);
  const reset = page.locator('#level-window-reset');
  await reset.scrollIntoViewIfNeeded();
  evidence.resetButtonHitTest = await reset.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return {
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom },
      viewport: { width: innerWidth, height: innerHeight },
      centerInViewport: x >= 0 && x < innerWidth && y >= 0 && y < innerHeight,
      centerTargetsButton: hit === element || element.contains(hit),
      hitElementId: hit?.id || null,
    };
  });
  save();
  assert.equal(evidence.resetButtonHitTest.centerInViewport, true);
  assert.equal(evidence.resetButtonHitTest.centerTargetsButton, true);
  await reset.click();
  await page.waitForFunction(() => document.querySelector('#level-window-min')?.value === ''
    && document.querySelector('#level-window-max')?.value === ''
    && window.__dataViewer?.getState()?.electronic?.molecularClippedLevels === 0, null, { timeout: 10_000 });
  const restored = await page.evaluate(() => window.__dataViewer.getState().electronic);
  evidence.reset = {
    inputValues: await page.locator('#level-window-min, #level-window-max').evaluateAll(elements => elements.map(element => element.value)),
    visibleLevels: restored.molecularVisibleLevels,
    clippedLevels: restored.molecularClippedLevels,
    sourceRangeEV: restored.molecularWindow.sourceRangeEV,
    displayRangeEV: restored.molecularWindow.displayRangeEV,
  };
  assert.deepEqual(evidence.reset.inputValues, ['', '']);
  assert.deepEqual(evidence.reset.displayRangeEV, evidence.reset.sourceRangeEV);
  assert.equal(evidence.reset.visibleLevels, initial.molecularVisibleLevels);
  mkdirSync(path.dirname(imagePath), { recursive: true });
  await page.locator('#molecular-level-plot').screenshot({ path: imagePath });
  const image = readFileSync(imagePath);
  assert.ok(image.length > 0 && image.length <= 8 * 1024 * 1024);
  evidence.reset.plotImage = { path: 'dataviewer-evidence/molecular-reset-candidate.png', bytes: image.length, sha256: sha256(image) };
  evidence.state = 'passed';
  evidence.finishedAt = new Date().toISOString();
} catch (error) {
  evidence.state = 'failed';
  evidence.failure = { stage, name: error?.name || 'Error', message: String(error?.message || error).slice(0, 500) };
  evidence.finishedAt = new Date().toISOString();
  save();
  throw error;
} finally {
  if (browser) await browser.close();
}
save();
