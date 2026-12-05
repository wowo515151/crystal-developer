import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { assertHostedEnvironment } from './acquisition.mjs';
import { sceneInkMetrics } from './dataviewer-band-metrics.mjs';

assertHostedEnvironment();
const pagesUrl = new URL(process.env.PAGES_URL || '');
const expectedProductCommit = String(process.env.EXPECTED_SOURCE_COMMIT || '').toLowerCase();
const expectedCheckerCommit = String(process.env.EXPECTED_CHECKER_COMMIT || expectedProductCommit).toLowerCase();
const anchorOnlyMode = process.env.RECOVERY_ANCHOR_ONLY === 'true';
assert.ok(!process.env.RECOVERY_ANCHOR_ONLY || ['true', 'false'].includes(process.env.RECOVERY_ANCHOR_ONLY));
assert.equal(pagesUrl.protocol, 'https:');
assert.equal(pagesUrl.origin, 'https://wowo515151.github.io');
assert.equal(pagesUrl.pathname.replace(/\/+$/u, ''), '/crystal-developer');
assert.equal(pagesUrl.search + pagesUrl.hash + pagesUrl.username + pagesUrl.password, '');
assert.match(expectedProductCommit, /^[a-f0-9]{40}$/u);
assert.match(expectedCheckerCommit, /^[a-f0-9]{40}$/u);
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
if (process.env.GITHUB_SHA) assert.equal(expectedCheckerCommit, process.env.GITHUB_SHA.toLowerCase());
assert.ok(!process.env.BROWSER_CHANNEL || process.env.BROWSER_CHANNEL === 'chrome');

const SOURCE_ID = 'iochem-bd-molecular-electronics';
const SERVICE_HOST = 'crystal-molecular-data-20261204.just-mule-4855.chatgpt.site';
const DENSITY_FIELD = 'source-density-grid';
const C6H6 = { itemId: '000137727', uuid: '16b23dc9-d7e9-4f96-848d-61f5e92f5668', formula: 'C6H6' };
const ANCHOR = { itemId: '000010270', uuid: 'cf7c46b2-8433-40dc-a4e7-a60e586ca4f5' };
const REPLACEMENT = { itemId: '000105026', uuid: 'b85b6339-f742-463e-b6dc-643cf210bec9', formula: 'CH4' };
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const BUSY_MESSAGE = 'Another bounded ioChem-BD source file is being checked; retry after it completes.';
const BUSY_RESPONSE_BODY = JSON.stringify({ error: BUSY_MESSAGE, source: 'ioChem-BD Browse API', status: 503 });
assert.equal(Buffer.byteLength(BUSY_RESPONSE_BODY), 138, 'controlled busy fixture must match the observed 138-byte error envelope');
const evidenceDir = path.resolve('dataviewer-evidence');
const imageDir = path.join(evidenceDir, 'iochem-on-demand-recovery-images');
const evidencePath = path.join(evidenceDir, 'iochem-on-demand-recovery.json');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = {
  schema: 1, state: 'running', startedAt: new Date().toISOString(), pagesUrl: pagesUrl.href,
  appUrl: new URL('dataviewer/', new URL('/crystal-developer/', pagesUrl.origin)).href,
  expectedProductCommit, expectedCheckerCommit, repository: process.env.GITHUB_REPOSITORY,
  workflowRunId: process.env.GITHUB_RUN_ID || null, attempt: process.env.GITHUB_RUN_ATTEMPT || null,
  priorEvidenceReferences: { broadRun: '47461871140', focusedRun: '47460106865', ordinaryChrome: 'on-demand-broad-ordinary-completion.json' },
  reusedEvidence: anchorOnlyMode ? [{ runId: '47472113302', artifact: 'iochem-on-demand-recovery.json',
    sha256: 'a4a2f61a8c5a207090a176e1804af8b3eec8875fd4e81c452027d90782fe310a',
    scope: 'same-product C6H6 mobile MO+density screenshots and numeric layout metrics; prior invocation passed these checks but failed later during CH4 retry recovery' }] : [],
  bounds: { formulaQueries: 2, selectedItems: 3, screenshots: MAX_IMAGES, screenshotBytes: MAX_IMAGE_BYTES,
    capturedErrorBodyBytes: 512, providerPayloadsAreLive: true, localCatalogueOrPayloadFallback: false, anchorOnlyMode },
  searches: [], selections: [], browserRequests: [], browserResponses: [], browserRequestFailures: [], images: [],
  mobileLayouts: [], cancellation: null,
};
let browser;
let page;
const responseBodyReads = [];
const syntheticBusyRequests = new WeakSet();
const syntheticBusyAttempts = [];
const liveReplacementOutputContinuations = [];

function save() {
  mkdirSync(evidenceDir, { recursive: true }); mkdirSync(imageDir, { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}

function getState() { return page.evaluate(() => window.__dataViewer?.getState?.() || null); }

function safeUuid(value) { return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(String(value || '')); }

async function capture(label) {
  assert.ok(evidence.images.length < MAX_IMAGES, 'bounded image count exceeded');
  const canvas = page.locator('#viewer-host canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 25_000 });
  const bytes = await canvas.screenshot();
  assert.ok(bytes.length > 0 && bytes.length <= MAX_IMAGE_BYTES, `${label}: image cap`);
  const name = `iochem-recovery-${label}.png`;
  const filePath = path.join(imageDir, name); writeFileSync(filePath, bytes);
  const metrics = sceneInkMetrics(bytes);
  const item = { name, relativePath: path.relative(process.cwd(), filePath).replaceAll('\\', '/'),
    bytes: bytes.length, sha256: digest(bytes), sceneInkPixels: metrics.sceneInkPixels,
    width: metrics.width, height: metrics.height };
  evidence.images.push(item); save(); return item;
}

async function layoutMetrics(label) {
  const data = await page.evaluate(() => {
    const selectors = ['.app-shell', '.workspace', '.sidebar', '.results-section', '#result-list', '.viewer-column', '#viewer-host', '#viewer-host canvas', '.details-panel'];
    const elements = selectors.map(selector => {
      const element = document.querySelector(selector); if (!element) return { selector, missing: true };
      const rect = element.getBoundingClientRect();
      return { selector, left: rect.left, right: rect.right, width: rect.width, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth };
    });
    const overflow = [...document.querySelectorAll('body *')].map(element => {
      const rect = element.getBoundingClientRect();
      return { tag: element.tagName.toLowerCase(), id: element.id || null,
        className: typeof element.className === 'string' ? element.className.slice(0, 80) : null,
        right: rect.right, width: rect.width, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth };
    }).filter(item => item.width > 0 && (item.right > innerWidth + 1 || item.left < -1))
      .sort((a, b) => b.right - a.right).slice(0, 12);
    return { viewportWidth: innerWidth, documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth, bodyClientWidth: document.body.clientWidth,
      bodyScrollWidth: document.body.scrollWidth, elements, overflow };
  });
  evidence.mobileLayouts.push({ label, ...data }); save(); return data;
}

async function visibleSearch(query) {
  await page.locator('#search-tab').click();
  await page.locator('#query').fill(query);
  const responsePromise = page.waitForResponse(response => {
    const url = new URL(response.url()); return url.hostname === SERVICE_HOST && url.pathname === '/v1/iochem/search';
  }, { timeout: 90_000 });
  await page.locator('#search-form').evaluate(form => form.requestSubmit());
  const response = await responsePromise;
  await page.waitForFunction(() => !/Searching|Loading source records/u.test(document.querySelector('#search-status')?.textContent || ''), null, { timeout: 90_000 });
  const cards = page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"]`);
  const count = await cards.count(); const candidates = [];
  for (let index = 0; index < count; index++) {
    const card = cards.nth(index); const itemId = await card.getAttribute('data-source-record-id');
    const uuid = await card.getAttribute('data-record-id');
    if (itemId && safeUuid(uuid)) candidates.push({ card, itemId, uuid, text: await card.innerText() });
  }
  const row = { query, status: response.status(), displayedCards: count,
    candidates: candidates.map(item => ({ itemId: item.itemId, uuid: item.uuid, text: item.text })) };
  evidence.searches.push(row); save();
  assert.equal(response.status(), 200, `visible search ${query} must succeed`);
  return candidates;
}

async function selectRecord(record) {
  const candidates = await visibleSearch(`id:${record.itemId}`);
  const candidate = candidates.find(item => item.itemId === record.itemId && item.uuid === record.uuid);
  assert.ok(candidate, `exact visible result card missing for ${record.itemId}`);
  await candidate.card.click();
  await page.waitForFunction(({ itemId, uuid }) => {
    const state = window.__dataViewer?.getState?.();
    return state?.orbital?.providerId === 'iochem-bd-molecular-electronics'
      && state?.orbital?.sourceRecordId === itemId && state?.orbital?.datasetId === `iochem-${uuid}`
      && state?.orbital?.fieldType === 'orbital';
  }, { itemId: record.itemId, uuid: record.uuid }, { timeout: 90_000 });
  const state = await getState();
  evidence.selections.push({ itemId: record.itemId, uuid: record.uuid, formula: state?.metadata?.formula || state?.orbital?.formula || null,
    fieldId: state?.orbital?.fieldId || null, fieldType: state?.orbital?.fieldType || null, atomCount: state?.atomCount || null });
  save(); return state;
}

async function waitForSelectedRecordOutcome(record, timeoutMs = 45_000) {
  await page.waitForFunction(({ itemId, uuid }) => {
    const state = window.__dataViewer?.getState?.();
    const status = document.querySelector('#search-status')?.textContent || '';
    const loaded = state?.orbital?.providerId === 'iochem-bd-molecular-electronics'
      && state?.orbital?.sourceRecordId === itemId && state?.orbital?.datasetId === `iochem-${uuid}`
      && state?.orbital?.fieldType === 'orbital';
    return loaded || /^Load failed\.|^Structure loaded; matching source volume could not be displayed\./u.test(status);
  }, { itemId: record.itemId, uuid: record.uuid }, { timeout: timeoutMs });
  const state = await getState();
  const status = await page.locator('#search-status').innerText();
  const loaded = state?.orbital?.providerId === 'iochem-bd-molecular-electronics'
    && state?.orbital?.sourceRecordId === record.itemId && state?.orbital?.datasetId === `iochem-${record.uuid}`
    && state?.orbital?.fieldType === 'orbital';
  return { outcome: loaded ? 'loaded' : 'source-volume-failed', state, status };
}

async function loadDensity(record) {
  await page.locator('#orbital-field').selectOption(DENSITY_FIELD);
  await page.locator('#orbital-mode').selectOption('cloud');
  const requestPromise = page.waitForRequest(request => {
    const url = new URL(request.url()); return url.hostname === SERVICE_HOST
      && url.pathname === `/v1/iochem/item/${record.uuid}/field/density-cube`;
  }, { timeout: 30_000 });
  await page.locator('#orbital-load').click();
  await requestPromise;
  await page.waitForFunction(({ itemId, uuid }) => {
    const state = window.__dataViewer?.getState?.();
    return state?.orbital?.sourceRecordId === itemId && state?.orbital?.datasetId === `iochem-${uuid}`
      && state?.orbital?.fieldId === 'source-density-grid' && state?.orbital?.fieldType === 'electron-density';
  }, { itemId: record.itemId, uuid: record.uuid }, { timeout: 90_000 });
  return getState();
}

async function prepareUi() {
  await page.goto(evidence.appUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('#search-form').waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator('#data-kind').selectOption('electronic');
  const source = page.locator(`#source-list [data-source-id="${SOURCE_ID}"]`);
  await source.waitFor({ state: 'visible', timeout: 45_000 }); await source.click();
  await page.waitForFunction(() => { const input = document.querySelector('#query'); return input && !input.disabled; }, null, { timeout: 60_000 });
  await page.waitForFunction(() => { const select = document.querySelector('#orbital-dataset'); return select && !select.disabled; }, null, { timeout: 60_000 });
  evidence.sourceReadyAt = new Date().toISOString(); save();
}

async function run() {
  save();
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}) });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 }); page.setDefaultTimeout(25_000);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.hostname === SERVICE_HOST && url.pathname.startsWith('/v1/iochem/')) {
      evidence.browserRequests.push({ method: request.method(), path: url.pathname, at: new Date().toISOString() }); save();
    }
    if (url.hostname === 'iochem-bd.bsc.es') evidence.directProviderRequest = true;
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.hostname !== SERVICE_HOST || !url.pathname.startsWith('/v1/iochem/')) return;
    const headers = response.headers();
    const row = { method: response.request().method(), path: url.pathname, status: response.status(), at: new Date().toISOString(),
      contentLength: Number(headers['content-length']) || null, itemId: headers['x-iochem-item-id'] || null,
      entryUuid: headers['x-iochem-entry-uuid'] || null, fieldKey: headers['x-iochem-field-key'] || null,
      sourceSha256: headers['x-iochem-file-sha256'] || null, providerChecksumVerified: headers['x-iochem-provider-checksum-verified'] || null,
      accessControlAllowOrigin: headers['access-control-allow-origin'] || null,
      injectedByHarness: syntheticBusyRequests.has(response.request()) };
    const pendingSyntheticAttempt = response.status() === 503 && syntheticBusyAttempts.find(item => item.path === url.pathname && !item.responseAt);
    if (pendingSyntheticAttempt) {
      pendingSyntheticAttempt.responseAt = row.at;
      row.injectedByHarness = true;
      row.syntheticAttempt = pendingSyntheticAttempt.attempt;
    }
    evidence.browserResponses.push(row); save();
    if (response.status() === 503 && url.pathname.includes('/field/') && Number(headers['content-length']) <= 512) {
      const read = response.body().then(bytes => {
        if (bytes.length > 512) return;
        let body; try { body = JSON.parse(bytes.toString('utf8')); } catch { return; }
        row.error = typeof body?.error === 'string' ? body.error.slice(0, 240) : null; save();
      }).catch(() => {});
      responseBodyReads.push(read);
    }
  });
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    if (url.hostname === SERVICE_HOST && url.pathname.startsWith('/v1/iochem/')) {
      evidence.browserRequestFailures.push({ method: request.method(), path: url.pathname,
        failureText: request.failure()?.errorText || null, at: new Date().toISOString() }); save();
    }
  });
  await prepareUi();

  let state;
  await page.setViewportSize({ width: 375, height: 812 });
  if (anchorOnlyMode) {
    evidence.reusedEvidenceStatus = 'same-product C6H6 mobile subchecks referenced from run 47472113302; this invocation continues only anchor MO198, cancellation, and CH4 transition';
    save();
  } else {
  const c6Cards = await visibleSearch('C6H6');
  evidence.c6h6Query = { displayed: c6Cards.length, selectedItemId: C6H6.itemId,
    selectedSourceUuid: C6H6.uuid, targetCardText: c6Cards.find(item => item.itemId === C6H6.itemId && item.uuid === C6H6.uuid)?.text || null };
  save();
  await layoutMetrics('C6H6 query results at 375px');
  const c6Card = c6Cards.find(item => item.itemId === C6H6.itemId && item.uuid === C6H6.uuid);
  assert.ok(c6Card, 'C6H6 visible formula results must contain the exact inspected record');
  await c6Card.card.click();
  await page.waitForFunction(({ itemId, uuid }) => {
    const state = window.__dataViewer?.getState?.();
    return state?.orbital?.providerId === 'iochem-bd-molecular-electronics'
      && state?.orbital?.sourceRecordId === itemId && state?.orbital?.datasetId === `iochem-${uuid}`
      && state?.orbital?.fieldType === 'orbital';
  }, { itemId: C6H6.itemId, uuid: C6H6.uuid }, { timeout: 90_000 });
  state = await getState();
  evidence.c6h6Mo = { itemId: state.orbital.sourceRecordId, uuid: state.orbital.datasetId.replace(/^iochem-/u, ''),
    fieldId: state.orbital.fieldId, fieldType: state.orbital.fieldType, units: state.orbital.fieldUnits,
    atomCount: state.atomCount, gridDimensions: state.orbital.gridDimensions, visibleInkPixels: null };
  save();
  const c6MoImage = await capture('c6h6-mobile-mo'); evidence.c6h6Mo.visibleInkPixels = c6MoImage.sceneInkPixels; save();
  const c6MoLayout = await layoutMetrics('C6H6 MO at 375px');
  assert.ok(c6MoImage.sceneInkPixels > 80, 'C6H6 mobile MO must show a nonblank field');

  await loadDensity(C6H6); state = await getState();
  evidence.c6h6Density = { itemId: state.orbital.sourceRecordId, uuid: state.orbital.datasetId.replace(/^iochem-/u, ''),
    fieldId: state.orbital.fieldId, fieldType: state.orbital.fieldType, units: state.orbital.fieldUnits,
    atomCount: state.atomCount, gridDimensions: state.orbital.gridDimensions, visibleInkPixels: null }; save();
  const c6DensityImage = await capture('c6h6-mobile-density'); evidence.c6h6Density.visibleInkPixels = c6DensityImage.sceneInkPixels; save();
  const c6DensityLayout = await layoutMetrics('C6H6 density at 375px');
  assert.ok(c6DensityImage.sceneInkPixels > 80, 'C6H6 mobile density must show a nonblank cloud');
  }

  state = await selectRecord(ANCHOR);
  evidence.anchorDefault = { itemId: state.orbital.sourceRecordId, fieldId: state.orbital.fieldId,
    fieldType: state.orbital.fieldType, units: state.orbital.fieldUnits, atomCount: state.atomCount };
  save();
  await page.locator('#orbital-field').selectOption('source-mo-198');
  const contourSlider = page.locator('#orbital-isovalue');
  await page.locator('#orbital-load').click();
  await page.waitForFunction(() => window.__dataViewer?.getState?.()?.orbital?.fieldId === 'source-mo-198', null, { timeout: 45_000 });
  await page.locator('#orbital-mode').selectOption('phase');
  const legalContourMinimum = await contourSlider.getAttribute('min');
  assert.ok(legalContourMinimum, 'source contour slider must expose its legal minimum');
  await contourSlider.focus();
  await contourSlider.press('Home');
  const selectedLegalContour = await contourSlider.inputValue();
  const contourTolerance = 1e-12 * Math.max(1, Math.abs(Number(legalContourMinimum)));
  assert.ok(Math.abs(Number(selectedLegalContour) - Number(legalContourMinimum)) < contourTolerance,
    'anchor MO198 must use the actual legal slider minimum');
  evidence.anchorLastMoRequestedContour = { legalMinimum: legalContourMinimum, selected: selectedLegalContour };
  save();
  const coreLastState = await getState();
  evidence.anchorLastMo = { itemId: coreLastState.orbital.sourceRecordId, fieldId: coreLastState.orbital.fieldId,
    fieldType: coreLastState.orbital.fieldType, units: coreLastState.orbital.fieldUnits,
    isovalue: coreLastState.orbital.isovalue, atomCount: coreLastState.atomCount };
  assert.ok(Math.abs(coreLastState.orbital.isovalue - Number(legalContourMinimum)) < contourTolerance,
    'active MO198 contour must reflect the actual legal slider minimum');
  save();
  const lastMoImage = await capture('anchor-mo198-low-contour');
  evidence.anchorLastMo.visibleInkPixels = lastMoImage.sceneInkPixels; save();
  assert.ok(lastMoImage.sceneInkPixels > 80, 'anchor source MO 198 must render at a recorded legal contour');

  await page.locator('#orbital-field').selectOption(DENSITY_FIELD);
  await page.locator('#orbital-mode').selectOption('cloud');
  const pendingDensityRequest = page.waitForRequest(request => {
    const url = new URL(request.url()); return url.hostname === SERVICE_HOST && url.pathname === `/v1/iochem/item/${ANCHOR.uuid}/field/density-cube`;
  }, { timeout: 30_000 });
  await page.locator('#orbital-load').click(); await pendingDensityRequest;
  const anchorPendingMessage = await page.locator('#orbital-message').innerText();
  const replacementSearch = page.waitForResponse(response => {
    const url = new URL(response.url()); return url.hostname === SERVICE_HOST && url.pathname === '/v1/iochem/search';
  }, { timeout: 90_000 });
  await page.locator('#search-tab').click(); await page.locator('#query').fill(`id:${REPLACEMENT.itemId}`);
  await page.locator('#search-form').evaluate(form => form.requestSubmit());
  const postSearchCancellationMessage = await page.locator('#orbital-message').innerText();
  const searchResponse = await replacementSearch;
  await page.waitForFunction(() => !/Searching|Loading source records/u.test(document.querySelector('#search-status')?.textContent || ''), null, { timeout: 90_000 });
  const replacementCards = page.locator(`#result-list .result-card[data-source-id="${SOURCE_ID}"]`);
  const count = await replacementCards.count(); let replacement = null;
  for (let index = 0; index < count; index++) {
    const card = replacementCards.nth(index); const itemId = await card.getAttribute('data-source-record-id');
    const uuid = await card.getAttribute('data-record-id');
    if (itemId === REPLACEMENT.itemId && uuid === REPLACEMENT.uuid) replacement = { card, itemId, uuid, text: await card.innerText() };
  }
  evidence.cancellation = { pendingRecord: ANCHOR, pendingField: DENSITY_FIELD, pendingMessage: anchorPendingMessage,
    postSearchCancellationMessage,
    searchResponseStatus: searchResponse.status(), replacement: replacement ? { itemId: replacement.itemId, uuid: replacement.uuid, text: replacement.text } : null,
    busyResponses: [], densityAbort: null, replacementState: null, status: 'replacement-search-started' };
  save();
  assert.match(postSearchCancellationMessage, /field loading was cancelled because a new search started/i);
  assert.equal(searchResponse.status(), 200);
  assert.ok(replacement, 'cancellation recovery must switch through the exact visible CH4 result card');
  const replacementOutputPath = `/v1/iochem/item/${REPLACEMENT.uuid}/field/gaussian-output`;
  const replacementOutputUrl = `https://${SERVICE_HOST}${replacementOutputPath}`;
  let injectedBusyCount = 0;
  const injectedBusyRoute = async route => {
    const request = route.request();
    if (request.method() === 'GET' && injectedBusyCount < 6) {
      injectedBusyCount++;
      syntheticBusyRequests.add(request);
      syntheticBusyAttempts.push({ attempt: injectedBusyCount, method: request.method(), path: replacementOutputPath,
        source: 'controlled-test-route; not an ioChem-BD provider response', at: new Date().toISOString(),
        status: 503, contentLength: Buffer.byteLength(BUSY_RESPONSE_BODY), bodySha256: digest(Buffer.from(BUSY_RESPONSE_BODY)),
        corsAllowOrigin: pagesUrl.origin, responseAt: null });
      await route.fulfill({ status: 503, body: BUSY_RESPONSE_BODY, headers: {
        'access-control-allow-origin': pagesUrl.origin, 'access-control-allow-methods': 'GET, OPTIONS',
        'access-control-allow-headers': 'Accept', 'access-control-max-age': '600', 'vary': 'Origin',
        'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(BUSY_RESPONSE_BODY)),
      } });
      return;
    }
    liveReplacementOutputContinuations.push({ method: request.method(), path: replacementOutputPath,
      source: 'live fixed ioChem-BD Sites service', at: new Date().toISOString() });
    await route.continue();
  };
  await page.route(replacementOutputUrl, injectedBusyRoute);
  const anchorStateBeforeReplacement = await getState();
  evidence.cancellation.previousRecordState = { sourceItemId: evidence.anchorLastMo.itemId, fieldId: evidence.anchorLastMo.fieldId,
    atomCount: evidence.anchorLastMo.atomCount, viewerStateAtomCount: anchorStateBeforeReplacement?.atomCount || null };
  evidence.cancellation.controlledBusyInjection = { exactUrl: replacementOutputUrl, exactOnly: true,
    intendedResponses: 6, body: BUSY_RESPONSE_BODY, contentLength: Buffer.byteLength(BUSY_RESPONSE_BODY),
    bodySha256: digest(Buffer.from(BUSY_RESPONSE_BODY)), corsAllowOrigin: pagesUrl.origin,
    sourceDisclosure: 'Injected by the UI test harness; not returned by the provider or service.',
    injectedResponses: syntheticBusyAttempts, liveContinuations: liveReplacementOutputContinuations };
  save();
  await replacement.card.click();
  const firstReplacementOutcome = await waitForSelectedRecordOutcome(REPLACEMENT);
  evidence.cancellation.firstReplacementAttempt = { outcome: firstReplacementOutcome.outcome,
    visibleStatus: firstReplacementOutcome.status, sourceRecordId: firstReplacementOutcome.state?.orbital?.sourceRecordId || null,
    fieldId: firstReplacementOutcome.state?.orbital?.fieldId || null,
    datasetId: firstReplacementOutcome.state?.orbital?.datasetId || null,
    atomCount: firstReplacementOutcome.state?.atomCount || null,
    loadSelectedFieldEnabled: !(await page.locator('#orbital-load').isDisabled()) };
  await Promise.all(responseBodyReads);
  evidence.cancellation.busyResponses = evidence.browserResponses.filter(item => item.status === 503 && item.path.includes('/field/'));
  evidence.cancellation.automaticAttemptOutputResponses = evidence.browserResponses
    .filter(item => item.path === replacementOutputPath);
  evidence.cancellation.automaticAttemptTerminalResponse = evidence.cancellation.automaticAttemptOutputResponses.at(-1) || null;
  evidence.cancellation.automaticRetriesEndedOnInjectedBusyError = evidence.cancellation.automaticAttemptTerminalResponse?.status === 503
    && evidence.cancellation.automaticAttemptTerminalResponse.error === BUSY_MESSAGE
    && evidence.cancellation.automaticAttemptTerminalResponse.injectedByHarness === true;
  evidence.cancellation.controlledBusyInjection.injectedResponseCount = syntheticBusyAttempts.length;
  evidence.cancellation.controlledBusyInjection.liveContinuations = liveReplacementOutputContinuations;
  assert.equal(syntheticBusyAttempts.length, 6, 'the controlled route must inject exactly six bounded busy responses');
  assert.equal(evidence.cancellation.automaticAttemptOutputResponses.length, 6,
    'the selected Gaussian output must make exactly six requests before the client displays the bounded busy error');
  assert.ok(evidence.cancellation.automaticAttemptOutputResponses.every(item => item.injectedByHarness === true
    && item.status === 503 && item.contentLength === 138 && item.error === BUSY_MESSAGE
    && item.accessControlAllowOrigin === pagesUrl.origin),
  'all six automatic retry responses must be the exact 138-byte CORS-readable controlled busy fixture');
  assert.equal(firstReplacementOutcome.outcome, 'source-volume-failed', 'the controlled busy sequence must produce the visible source failure before recovery');
  assert.match(firstReplacementOutcome.status, /Load failed\. Data source: Another bounded ioChem-BD source file is being checked/u);
  assert.equal(firstReplacementOutcome.state?.atomCount, evidence.anchorLastMo.atomCount,
    'the previous 39-atom source model must remain visible after the injected busy failure');
  assert.notEqual(firstReplacementOutcome.state?.orbital?.sourceRecordId, REPLACEMENT.itemId,
    'the injected busy failure must not commit the replacement record as loaded');
  const retainedAnchorImage = await capture('anchor-retained-after-injected-busy');
  evidence.cancellation.retainedPreviousRecordAfterBusy = { expectedItemId: evidence.anchorLastMo.itemId,
    expectedFieldId: evidence.anchorLastMo.fieldId, expectedAtomCount: evidence.anchorLastMo.atomCount,
    currentStateAtomCount: firstReplacementOutcome.state?.atomCount || null,
    currentStateItemId: firstReplacementOutcome.state?.orbital?.sourceRecordId || null,
    canvasSceneInkPixels: retainedAnchorImage.sceneInkPixels, imageSha256: retainedAnchorImage.sha256 };
  assert.ok(retainedAnchorImage.sceneInkPixels > 80, 'the prior source orbital scene must remain visible during the controlled busy error');
  evidence.cancellation.controlledBusyInjection.injectedResponses = syntheticBusyAttempts;
  evidence.cancellation.controlledBusyInjection.status = 'six exact busy 503 responses injected by the UI test route; later route requests continue live';
  save();
  if (firstReplacementOutcome.outcome !== 'loaded') {
    evidence.cancellation.status = evidence.cancellation.automaticRetriesEndedOnInjectedBusyError
      ? 'automatic-retries-ended-on-controlled-injected-busy-error' : 'replacement-failed-with-visible-source-error';
    evidence.cancellation.firstReplacementFailureStatus = firstReplacementOutcome.status;
    const densityAbort = evidence.browserRequestFailures.find(item => item.path === `/v1/iochem/item/${ANCHOR.uuid}/field/${DENSITY_FIELD}`
      && /ERR_ABORTED/u.test(item.failureText || ''));
    assert.ok(densityAbort, 'late recovery must be timed from the exact canceled anchor-density request');
    const densityAbortAt = Date.parse(densityAbort.at);
    assert.ok(Number.isFinite(densityAbortAt), 'the canceled density request must have a valid timestamp');
    const lateRetryAt = densityAbortAt + 55_000;
    const waitMs = Math.min(55_000, Math.max(0, lateRetryAt - Date.now()));
    evidence.cancellation.lateVisibleRetryWait = { baseline: 'anchor density request abort', abortAt: densityAbort.at,
      targetAt: new Date(lateRetryAt).toISOString(), startedAt: new Date().toISOString(), waitMs, status: 'waiting' };
    save();
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
    evidence.cancellation.lateVisibleRetryWait.completedAt = new Date().toISOString();
    evidence.cancellation.lateVisibleRetryWait.status = 'elapsed-before-visible-card-reselect';
    save();
    const outputRequestsBeforeRetry = evidence.browserRequests.filter(item => item.path === replacementOutputPath).length;
    const retryOutputRequest = page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.hostname === SERVICE_HOST && url.pathname === replacementOutputPath;
    }, { timeout: 30_000 });
    await replacement.card.click();
    const observedRetryOutputRequest = await retryOutputRequest;
    const manualRetryOutcome = await waitForSelectedRecordOutcome(REPLACEMENT, 45_000);
    state = manualRetryOutcome.state || await getState();
    await page.unroute(replacementOutputUrl, injectedBusyRoute);
    const outputRequestsAfterRetry = evidence.browserRequests.filter(item => item.path === `/v1/iochem/item/${REPLACEMENT.uuid}/field/gaussian-output`).length;
    assert.ok(outputRequestsAfterRetry > outputRequestsBeforeRetry,
      'reselecting the visible CH4 result must start a fresh Gaussian-output request for its exact UUID');
    const liveGaussianResponse = evidence.browserResponses.filter(item => item.path === replacementOutputPath).at(-1) || null;
    assert.ok(liveReplacementOutputContinuations.length > 0,
      'the visible retry after the injected busy sequence must continue through to the live fixed service');
    assert.equal(liveGaussianResponse?.status, 200, 'visible retry must receive the real selected Gaussian output');
    assert.equal(liveGaussianResponse?.injectedByHarness, false, 'the committed Gaussian output must not be a harness response');
    assert.equal(liveGaussianResponse?.itemId, REPLACEMENT.itemId);
    assert.equal(liveGaussianResponse?.entryUuid, REPLACEMENT.uuid);
    assert.equal(liveGaussianResponse?.fieldKey, 'gaussian-output');
    assert.equal(liveGaussianResponse?.accessControlAllowOrigin, pagesUrl.origin);
    assert.match(liveGaussianResponse?.sourceSha256 || '', /^[a-f0-9]{64}$/u);
    assert.equal(liveGaussianResponse?.providerChecksumVerified, 'true');
    const replacementSourceGeometry = { atomCount: state?.atomCount || null,
      sourceRecordId: state?.orbital?.sourceRecordId || null,
      datasetId: state?.orbital?.datasetId || null, fieldId: state?.orbital?.fieldId || null };
    assert.equal(replacementSourceGeometry.fieldId, 'source-mo-5', 'the real CH4 load must expose its actual source MO 5');
    evidence.cancellation.manualVisibleRetry = { outputRequestsBeforeRetry, fieldId: state?.orbital?.fieldId || null,
      reselectedVisibleCard: { itemId: replacement.itemId, uuid: replacement.uuid, text: replacement.text },
      retryOutputRequest: { method: observedRetryOutputRequest.method(), url: new URL(observedRetryOutputRequest.url()).pathname },
      outputRequestsAfterRetry, replacementSourceGeometry,
      liveGaussianResponse,
      outcome: manualRetryOutcome.outcome === 'loaded'
        && replacementSourceGeometry.sourceRecordId === REPLACEMENT.itemId
        && replacementSourceGeometry.datasetId === `iochem-${REPLACEMENT.uuid}`
        && replacementSourceGeometry.atomCount === 5 ? 'loaded' : 'failed',
      visibleStatus: await page.locator('#search-status').innerText(),
      firstRetryOutcome: manualRetryOutcome.outcome,
      selectedFieldButtonEnabled: !(await page.locator('#orbital-load').isDisabled()) };
    save();
    assert.equal(evidence.cancellation.manualVisibleRetry.outcome, 'loaded',
      'one visible retry after the bounded busy response must load the selected record once the prior transfer finishes');
  } else state = firstReplacementOutcome.state;
  await Promise.all(responseBodyReads);
  evidence.cancellation.busyResponses = evidence.browserResponses.filter(item => item.status === 503 && item.path.includes('/field/'));
  evidence.cancellation.outputResponsesAfterRetry = evidence.browserResponses
    .filter(item => item.path === `/v1/iochem/item/${REPLACEMENT.uuid}/field/gaussian-output`);
  evidence.cancellation.outputTerminalResponseAfterRetry = evidence.cancellation.outputResponsesAfterRetry.at(-1) || null;
  evidence.cancellation.densityAbort = evidence.browserRequestFailures.find(item => item.path === `/v1/iochem/item/${ANCHOR.uuid}/field/density-cube`) || null;
  evidence.cancellation.replacementState = { itemId: state?.orbital?.sourceRecordId || null, fieldId: state?.orbital?.fieldId || null,
    fieldType: state?.orbital?.fieldType || null, atomCount: state?.atomCount || null };
  evidence.cancellation.status = 'replacement-record-loaded-after-cancelled-density'; save();
  assert.equal(evidence.cancellation.replacementState.itemId, REPLACEMENT.itemId);
  assert.equal(evidence.cancellation.replacementState.fieldType, 'orbital');
  assert.notEqual(evidence.cancellation.replacementState.fieldId, DENSITY_FIELD);
  assert.equal(evidence.directProviderRequest || false, false, 'browser must use only the fixed service facade, never contact the provider directly');

  await page.setViewportSize({ width: 375, height: 812 });
  const replacementImage = await capture('ch4-mobile-record-transition');
  const replacementLayout = await layoutMetrics('CH4 mobile transition at 375px');
  evidence.mobileTransition = { itemId: REPLACEMENT.itemId, uuid: REPLACEMENT.uuid,
    sceneInkPixels: replacementImage.sceneInkPixels, layout: replacementLayout };
  save();
  assert.ok(replacementImage.sceneInkPixels > 80, 'mobile record transition must retain a visible source MO');
  evidence.mobileLayoutAssertions = {
    c6h6MoFits: anchorOnlyMode ? null : c6MoLayout.documentScrollWidth <= 376 && c6MoLayout.bodyScrollWidth <= 376,
    c6h6DensityFits: anchorOnlyMode ? null : c6DensityLayout.documentScrollWidth <= 376 && c6DensityLayout.bodyScrollWidth <= 376,
    replacementFits: replacementLayout.documentScrollWidth <= 376 && replacementLayout.bodyScrollWidth <= 376,
  };
  save();
  assert.ok(evidence.mobileLayoutAssertions.replacementFits,
    'CH4 replacement view must fit the 375px viewport without horizontal document overflow');
  if (!anchorOnlyMode) assert.ok(evidence.mobileLayoutAssertions.c6h6MoFits && evidence.mobileLayoutAssertions.c6h6DensityFits,
    'C6H6 mobile views must fit the 375px viewport without horizontal document overflow');

  evidence.state = 'passed'; evidence.completedAt = new Date().toISOString(); save();
  console.log(JSON.stringify({ state: evidence.state, c6h6VisibleMatches: evidence.c6h6Query?.displayed ?? null,
    busy503Responses: evidence.cancellation.busyResponses.length, mobileWidth: evidence.mobileTransition.layout.viewportWidth,
    images: evidence.images.length }));
}

try { await run(); }
catch (error) {
  evidence.state = 'failed'; evidence.failure = { name: error?.name || 'Error', message: String(error?.message || error).slice(0, 1000), stack: String(error?.stack || '').slice(0, 5000) };
  try { evidence.failure.currentState = await getState(); } catch {}
  evidence.completedAt = new Date().toISOString(); save(); throw error;
} finally { await browser?.close().catch(() => {}); }
