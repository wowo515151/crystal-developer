import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { bandInkMetrics, decodePngRgb } from './dataviewer-band-metrics.mjs';

// One bounded hosted normal-UI diagnostic for the readable NOMAD graph and
// the candidate identity-bound ZnO fallback. Only first-party modules are
// overlaid; provider requests and responses are never intercepted or changed.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const pagesUrl = process.env.PAGES_URL;
const expectedCommit = process.env.EXPECTED_PAGES_COMMIT;
assert.match(expectedCommit ?? '', /^[a-f0-9]{40}$/iu);
const pages = new URL(pagesUrl);
assert.equal(pages.origin, 'https://wowo515151.github.io');
assert.equal(pages.pathname.replace(/\/+$/u, ''), '/crystal-developer/dataviewer');
assert.equal(pages.search + pages.hash + pages.username + pages.password, '');

const { chromium } = await import('playwright');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const moduleSources = {
  'app.mjs': readFileSync(path.resolve('dataviewer/app.mjs'), 'utf8'),
  'electronic/plot.mjs': readFileSync(path.resolve('dataviewer/electronic/plot.mjs'), 'utf8'),
  'clients/index.mjs': readFileSync(path.resolve('dataviewer/clients/index.mjs'), 'utf8'),
  'clients/optimade.mjs': readFileSync(path.resolve('dataviewer/clients/optimade.mjs'), 'utf8'),
};
const withVersionedImports = source => source.replace(/((?:from\s*|import\s*\(\s*|import\s*)['"])(\.{1,2}\/[^'"\s?]+\.mjs)(['"])/gu,
  (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${expectedCommit}${quote}`);
const servedModules = Object.fromEntries(Object.entries(moduleSources).map(([name, source]) => [name, withVersionedImports(source)]));
const evidencePath = path.resolve('.runtime/nomad-band-fit-zno.json');
const imageDirectory = path.resolve('.runtime/nomad-band-fit-zno-images');
const nomadUploadId = 'JhbxQD1lRlKWk6RvU779Lg';
const evidence = {
  schema: 1, state: 'running', observedAt: new Date().toISOString(),
  source: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
    workflowRunId: process.env.GITHUB_RUN_ID, expectedPagesCommit: expectedCommit },
  browser: null,
  moduleOverlay: Object.fromEntries(Object.keys(moduleSources).map(name => [name, {
    sourceSHA256: sha256(moduleSources[name]), servedSHA256: sha256(servedModules[name]), servedCount: 0,
  }])),
  safety: { normalHttpsAndTLS: true, providerTrafficIntercepted: false, providerResponsesModified: false,
    sourceArraysPersisted: false, providerResponseBodiesPersisted: false, retryCount: 0 },
  records: [], nomadOptimadeZnO: null, nomadNativeZnO: null, pageErrors: [], consoleErrors: [],
};
function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
function saveImage(name, bytes) {
  assert.match(name, /^[a-z0-9-]+\.png$/u);
  assert.ok(bytes.length > 0 && bytes.length <= 4 * 1024 * 1024);
  mkdirSync(imageDirectory, { recursive: true });
  writeFileSync(path.join(imageDirectory, name), bytes);
  return { name, bytes: bytes.length, sha256: sha256(bytes) };
}
const canvasPng = async locator => Buffer.from((await locator.evaluate(canvas => canvas.toDataURL('image/png'))).split(',')[1], 'base64');
async function stableCanvasScreenshot(locator, { maskOverlay = false, attempts = 12 } = {}) {
  const mask = maskOverlay ? await page.addStyleTag({ content: '.viewer-overlay{visibility:hidden!important}' }) : null;
  let priorHash = null, bytes = null;
  try {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      bytes = await locator.screenshot();
      const hash = sha256(bytes);
      if (hash === priorHash) return { bytes, sha256: hash, stable: true, captures: attempt };
      priorHash = hash; await page.waitForTimeout(80);
    }
    return { bytes, sha256: priorHash, stable: false, captures: attempts };
  } finally { if (mask) await mask.evaluate(style => style.remove()); }
}
function sceneRasterMetrics(beforeBytes, afterBytes) {
  const before = decodePngRgb(beforeBytes), after = decodePngRgb(afterBytes);
  assert.deepEqual([after.width, after.height, after.channels], [before.width, before.height, before.channels]);
  let changedPixels = 0, maxChannelDelta = 0, totalMaxPixelDelta = 0;
  const pixelCount = before.width * before.height;
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const offset = pixel * before.channels; let pixelDelta = 0;
    for (let channel = 0; channel < 3; channel++) {
      const delta = Math.abs(before.pixels[offset + channel] - after.pixels[offset + channel]);
      maxChannelDelta = Math.max(maxChannelDelta, delta); pixelDelta = Math.max(pixelDelta, delta);
    }
    if (pixelDelta > 0) changedPixels++;
    totalMaxPixelDelta += pixelDelta;
  }
  const background = before.pixels.slice(0, 3); let nonBackgroundPixels = 0;
  for (let index = 0; index < before.pixels.length; index += before.channels) {
    if (Math.max(Math.abs(before.pixels[index] - background[0]), Math.abs(before.pixels[index + 1] - background[1]),
      Math.abs(before.pixels[index + 2] - background[2])) > 8) nonBackgroundPixels++;
  }
  return { width: before.width, height: before.height, changedPixels, maxChannelDelta,
    meanMaxChannelDeltaRaw: totalMaxPixelDelta / pixelCount, nonBackgroundPixels };
}
let browser, page, activeUiContext = null;
const requestEvents = [];
try {
  save();
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  evidence.browser = { channel: 'chrome', version: browser.version(), imageVersion: process.env.ImageVersion || process.env.RUNNER_IMAGE_VERSION || null };
  const allowedVersions = new Map([
    ['158.0.8127.36', '20261122.23.1'],
    ['158.0.8127.88', '20261129.29.1'],
  ]);
  assert.ok(allowedVersions.has(evidence.browser.version), `unreviewed preinstalled Chrome ${evidence.browser.version}`);
  if (evidence.browser.imageVersion) {
    const imageVersion = evidence.browser.imageVersion.replace(/^ubuntu24\//u, '').replace(/\/$/u, '');
    const aliases = new Map([['20261122.23', '20261122.23.1'], ['20261129.29', '20261129.29.1']]);
    assert.equal(allowedVersions.get(evidence.browser.version), aliases.get(imageVersion) || imageVersion);
  }

  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => evidence.pageErrors.push(String(error.message).slice(0, 240)));
  page.on('console', message => { if (message.type() === 'error') evidence.consoleErrors.push(String(message.text()).slice(0, 240)); });
  const safeEvent = (kind, request, status = null, failure = null, responseHeaders = null) => {
    const url = new URL(request.url());
    if (url.hostname !== 'nomad-lab.eu') return;
    let safePost = null;
    if (url.pathname.endsWith('/entries/query') && request.method() === 'POST') {
      try {
        const body = request.postDataJSON();
        safePost = { owner: body?.owner ?? null, pageSize: body?.pagination?.page_size ?? null,
          reducedFormula: body?.query?.['results.material.chemical_formula_reduced'] ?? null,
          exactEntryId: body?.query?.entry_id ?? null };
      } catch { safePost = { parse: 'bounded JSON request metadata unavailable' }; }
    } else if (url.pathname.endsWith('/graph/query') && request.method() === 'POST') {
      try {
        const body = request.postDataJSON();
        safePost = { entryKeys: body?.entries && typeof body.entries === 'object' ? Object.keys(body.entries).slice(0, 1) : [] };
      } catch { safePost = { parse: 'bounded JSON request metadata unavailable' }; }
    }
    requestEvents.push({ kind, query: activeUiContext?.query ?? null, sourceId: activeUiContext?.sourceId ?? null,
      stage: activeUiContext?.stage ?? null, method: request.method(), host: url.host, path: url.pathname.slice(0, 180),
      queryParameters: /\/structures\/?$/u.test(url.pathname) ? { filter: url.searchParams.get('filter'), pageLimit: url.searchParams.get('page_limit'), responseFields: url.searchParams.get('response_fields') } : null,
      safePost,
      status, failure: failure?.slice(0, 160) || null,
      responseHeaders: responseHeaders ? { contentType: responseHeaders['content-type'] || null, retryAfter: responseHeaders['retry-after'] || null } : null });
  };
  page.on('response', response => { try { safeEvent('response', response.request(), response.status(), null, response.headers()); } catch { /* ignore invalid URLs */ } });
  page.on('requestfailed', request => { try { safeEvent('requestfailed', request, null, request.failure()?.errorText || null); } catch { /* ignore invalid URLs */ } });

  for (const [name, body] of Object.entries(servedModules)) {
    const routePath = `/crystal-developer/dataviewer/${name}`;
    await page.route(url => url.origin === pages.origin && url.pathname === routePath, async route => {
      evidence.moduleOverlay[name].servedCount++;
      await route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body });
      save();
    });
  }
  await page.goto(pagesUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#model-title').waitFor({ state: 'visible', timeout: 20_000 });
  assert.ok(await page.locator('#query').count() === 1);

  async function searchVisible(query, sourceId, kind) {
    if (await page.locator('#results-tab').getAttribute('aria-selected') === 'true') await page.locator('#edit-search').click();
    if (await page.locator('#data-kind').inputValue() !== kind) await page.locator('#data-kind').selectOption(kind);
    const row = sourceId === 'all' ? page.locator('#source-list .source-row:not([data-source-id])') : page.locator(`#source-list [data-source-id="${sourceId}"]`);
    await row.waitFor({ state: 'visible', timeout: 10_000 });
    if (await row.getAttribute('aria-pressed') !== 'true') await row.click();
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    await page.locator('#query').fill(query);
    const context = { query, sourceId, stage: 'visible UI search' };
    activeUiContext = context;
    const start = requestEvents.length;
    try {
      await page.locator('#search-form button[type="submit"]').click();
      await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
        && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 50_000 });
    } finally { activeUiContext = null; }
    assert.equal(await page.locator('#results-tab').getAttribute('aria-selected'), 'true');
    const status = await page.locator('#search-status').innerText();
    const cards = page.locator('#result-list .result-card');
    const cardCount = await cards.count();
    const visibleCards = [];
    for (let index = 0; index < Math.min(cardCount, 30); index++) {
      const card = cards.nth(index);
      visibleCards.push({ recordId: await card.getAttribute('data-record-id'), title: (await card.locator('.result-title').innerText()).slice(0, 120) });
    }
    return { status, cardCount, visibleCards, requestEvents: requestEvents.slice(start).filter(event => event.query === query && event.sourceId === sourceId) };
  }

  async function loadAndMeasure(entry) {
    const result = await searchVisible(entry.query, 'nomad-electronic', 'electronic');
    const card = page.locator(`#result-list .result-card[data-record-id="${entry.id}"]`);
    assert.equal(await card.count(), 1, `${entry.id} must appear as one result card; search status: ${result.status}`);
    assert.ok((await card.innerText()).includes(entry.id));
    const context = { query: entry.query, sourceId: 'nomad-electronic', stage: 'visible UI load', recordId: entry.id };
    activeUiContext = context;
    let loadStart = requestEvents.length;
    try {
      await card.click();
      await page.waitForFunction(id => {
        const state = window.__dataViewer?.getState();
        return state?.selectedSource === 'nomad-electronic' && state?.recordId === id
          && document.querySelector('#viewer-host')?.dataset.status === 'rendered';
      }, entry.id, { timeout: 100_000 });
    } finally { activeUiContext = null; }
    const state = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(state.selectedSource, 'nomad-electronic'); assert.equal(state.recordId, entry.id);
    assert.ok(state.electronic.bandLineCount > 0 && state.electronic.bandPointCount > 0);
    assert.ok(state.electronic.dosCurveCount > 0 && state.electronic.dosPointCount > 1);
    assert.equal(state.electronic.energyUnits, 'eV');
    assert.match(state.electronic.energyReference, /Fermi level|absolute/u);
    assert.match(await page.locator('#electronic-caption').innerText(), /fractional reciprocal coordinates with segment gaps.*scaled independently/iu);

    await page.locator('[data-view-mode="bands"]').click();
    await page.waitForFunction(() => !document.querySelector('#electronic-plot')?.hidden, null, { timeout: 5_000 });
    const bandsInitial = await canvasPng(page.locator('#electronic-plot'));
    const initialMetrics = bandInkMetrics(bandsInitial);
    assert.ok(initialMetrics.inkPixels > 200, `${entry.id}: bands must render colored series ${JSON.stringify(initialMetrics)}`);
    assert.ok(initialMetrics.coverageX >= 0.35 && initialMetrics.coverageY >= 0.35,
      `${entry.id}: band series must span a readable part of the canvas ${JSON.stringify(initialMetrics)}`);
    const initialImage = saveImage(`${entry.short}-bands-initial.png`, bandsInitial);
    const label = await page.locator('#electronic-plot').getAttribute('aria-label');
    assert.match(label, /fractional reciprocal coordinates with segment gaps.*independently scaled for display/iu);
    await page.locator('#electronic-plot').hover({ position: { x: Math.round(initialMetrics.width * .52), y: Math.round(initialMetrics.height * .48) } });
    await page.mouse.down(); await page.mouse.move(Math.round(initialMetrics.width * .66), Math.round(initialMetrics.height * .58), { steps: 5 }); await page.mouse.up();
    const bandsMoved = await canvasPng(page.locator('#electronic-plot'));
    assert.notEqual(sha256(bandsMoved), sha256(bandsInitial), `${entry.id}: drag must visibly rotate bands`);
    const movedImage = saveImage(`${entry.short}-bands-moved.png`, bandsMoved);
    await page.locator('#reset-button').click();
    const bandsReset = await canvasPng(page.locator('#electronic-plot'));
    assert.equal(sha256(bandsReset), sha256(bandsInitial), `${entry.id}: reset must restore initial bands pixels`);
    const resetImage = saveImage(`${entry.short}-bands-reset.png`, bandsReset);
    await page.locator('[data-view-mode="dos"]').click();
    const dos = await canvasPng(page.locator('#dos-plot'));
    assert.notEqual(sha256(dos), sha256(bandsInitial), `${entry.id}: DOS must remain a distinct chart`);
    assert.match(await page.locator('#dos-plot').getAttribute('aria-label'), /states per electron volt.*energy in electron volts/iu);
    const dosImage = saveImage(`${entry.short}-dos.png`, dos);
    const graphRequestEvents = requestEvents.slice(loadStart).filter(event => event.query === entry.query && event.sourceId === 'nomad-electronic');
    const record = { query: entry.query, recordId: entry.id, expectedProgram: entry.program, expectedFormula: entry.formula,
      title: await page.locator('#model-title').innerText(), atomCount: state.atomCount, lattice: state.lattice.sourceCell,
      bandLineCount: state.electronic.bandLineCount, bandPointCount: state.electronic.bandPointCount,
      dosCurveCount: state.electronic.dosCurveCount, dosPointCount: state.electronic.dosPointCount,
      energyUnits: state.electronic.energyUnits, energyReference: state.electronic.energyReference,
      sourceSearchEvents: result.requestEvents, graphRequestEvents, initialMetrics,
      pixels: { bandsInitial: initialImage, bandsMoved: movedImage, bandsReset: resetImage, dos: dosImage },
      resetMatchesInitial: sha256(bandsReset) === sha256(bandsInitial), bandDragChangesPixels: sha256(bandsMoved) !== sha256(bandsInitial),
      ariaLabel: label };
    evidence.records.push(record); save();
    return record;
  }

  async function exerciseNomadStructureSearch(query, sourceId, suffix, expectedId, timeoutMs, expectedAtoms = query === 'SiO2' ? 12 : 2) {
    const search = await searchVisible(query, sourceId, 'structures');
    const card = page.locator('#result-list .result-card[data-source-id="optimade-nomad"][data-record-id="' + expectedId + '"]');
    assert.equal(await card.count(), 1, sourceId + ' NOMAD ' + query + ' must show the receipt-bound exact entry; status=' + search.status);
    assert.ok((await card.innerText()).includes(expectedId));
    const searchEvents = requestEvents.filter(event => event.query === query && event.sourceId === sourceId && event.stage === 'visible UI search');
    const primary = searchEvents.find(event => event.method === 'GET' && event.path.endsWith('/optimade/v1/structures'));
    const entries = searchEvents.find(event => event.method === 'POST' && event.path.endsWith('/entries/query'));
    if (query === 'ZnO') {
      assert.ok(primary && primary.status === 500, sourceId + ' ' + query + ' must record the primary OPTIMADE 500');
      assert.ok(entries && entries.status === 200, sourceId + ' ' + query + ' must record the Entries API fallback');
      assert.deepEqual(entries.safePost, { owner: 'public', pageSize: 20, reducedFormula: 'OZn', exactEntryId: null });
    } else {
      assert.ok(primary && primary.status === 200, sourceId + ' ' + query + ' must retain the primary OPTIMADE response');
      assert.equal(entries, undefined, 'primary success must not call the native Entries fallback');
    }
    const before = await canvasPng(page.locator('#viewer-host canvas').first());
    activeUiContext = { query, sourceId, stage: 'visible UI load', recordId: expectedId };
    try {
      await card.click();
      await page.waitForFunction(id => {
        const state = window.__dataViewer?.getState();
        return state?.selectedSource === 'optimade-nomad' && state?.recordId === id && document.querySelector('#viewer-host')?.dataset.status === 'rendered';
      }, expectedId, { timeout: timeoutMs });
    } finally { activeUiContext = null; }
    const state = await page.evaluate(() => window.__dataViewer.getState());
    const after = await canvasPng(page.locator('#viewer-host canvas').first());
    assert.equal(state.recordId, expectedId);
    assert.equal(state.atomCount, expectedAtoms);
    assert.ok(state.lattice.sourceCell && state.lattice.sourceCell.volume > 0, query + ' must load the actual source cell');
    assert.notEqual(sha256(after), sha256(before), query + ' selection must replace the prior rendered model');
    assert.equal(await page.locator('#detail-source').innerText(), 'NOMAD');
    const sourceHref = await page.locator('#source-link').getAttribute('href');
    if (query === 'ZnO') assert.equal(sourceHref, 'https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/' + expectedId);
    else assert.ok(sourceHref.startsWith('https://nomad-lab.eu/prod/v1/optimade/v1/structures/' + expectedId + '?'), 'primary success must retain its OPTIMADE record URL');
    const description = await page.locator('#detail-description').innerText();
    if (query === 'ZnO') {
      assert.match(description, /public Entries API.*identity-matched Graph/u);
      assert.ok(description.includes(expectedId), 'selected NOMAD description must retain its exact entry ID');
      const uploadMatch = description.match(/upload ([A-Za-z0-9_-]{8,80})\./u);
      assert.ok(uploadMatch, 'selected NOMAD description must show the matching upload identity');
      if (expectedId === '-0PErIpuBxg6lWmUYMB9KfppzNF5') assert.equal(uploadMatch[1], nomadUploadId);
      const entryLicense = await page.locator('#detail-license').innerText();
      assert.ok(entryLicense.trim(), 'selected NOMAD entry must show its returned license status');
      if (expectedId === '-0PErIpuBxg6lWmUYMB9KfppzNF5') assert.match(entryLicense, /CC BY 4\.0/u);
    } else {
      assert.match(description, /OPTIMADE JSON/u, 'SiO2 must continue to use the primary OPTIMADE record path');
    }
    const loadEvents = requestEvents.filter(event => event.query === query && event.sourceId === sourceId && event.stage === 'visible UI load');
    const graph = loadEvents.find(event => event.method === 'POST' && event.path.endsWith('/graph/query'));
    if (query === 'ZnO') {
      assert.ok(graph && graph.status === 200, 'selected ZnO must load geometry from one matching Graph request');
      assert.deepEqual(graph.safePost && graph.safePost.entryKeys, [expectedId]);
    } else {
      assert.equal(loadEvents.some(event => event.method === 'POST'), false, 'SiO2 primary success must not invoke the native fallback');
    }
    const image = saveImage('nomad-' + suffix + '-visible.png', await page.locator('.viewer-column').screenshot());
    const result = { query, sourceId, status: search.status, recordId: state.recordId, atoms: state.atomCount,
      sourceCell: state.lattice.sourceCell, sourceUrl: state.sourceUrl, detailLicense: await page.locator('#detail-license').innerText(),
      detailDescription: description, changedCanvasPixels: sha256(after) !== sha256(before),
      searchEvents, loadEvents, screenshot: image };
    evidence.records.push({ kind: 'visible-structure-selection', ...result }); save();
    return result;
  }

  const entries = [
    { query: 'Al2O3', id: 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA', short: 'fhi-al2o3', program: 'FHI-aims', formula: 'Al2O3' },
  ];
  if (process.env.NOMAD_DIAGNOSTIC_MODE === 'reject-disorder-retention') {
    const search = await searchVisible('ZnO', 'optimade-nomad', 'structures');
    const priorId = '-b3lD-N_GIYU7q12M9jqrNZ2WHCw';
    const priorCard = page.locator(`#result-list .result-card[data-source-id="optimade-nomad"][data-record-id="${priorId}"]`);
    assert.equal(await priorCard.count(), 1, `the valid prior entry must be in the same visible result list: ${search.status}`);
    activeUiContext = { query: 'ZnO', sourceId: 'optimade-nomad', stage: 'visible UI load', recordId: priorId };
    try {
      await priorCard.click();
      await page.waitForFunction(id => {
        const state = window.__dataViewer?.getState();
        return state?.selectedSource === 'optimade-nomad' && state?.recordId === id
          && document.querySelector('#viewer-host')?.dataset.status === 'rendered';
      }, priorId, { timeout: 100_000 });
    } finally { activeUiContext = null; }
    const priorState = await page.evaluate(() => window.__dataViewer.getState());
    assert.equal(priorState.atomCount, 4);
    assert.ok(priorState.lattice.sourceCell && priorState.lattice.sourceCell.volume > 0);
    assert.equal(await priorCard.getAttribute('aria-pressed'), 'true');
    const rejectedId = '-cxR1rKnz97fZ01ytaCnwbDJqbYA';
    const card = page.locator(`#result-list .result-card[data-source-id="optimade-nomad"][data-record-id="${rejectedId}"]`);
    assert.equal(await card.count(), 1, `the exact disordered entry must be returned by the visible ZnO query: ${search.status}`);
    const before = await stableCanvasScreenshot(page.locator('#viewer-host canvas').first());
    const beforeState = await page.evaluate(() => ({ state: window.__dataViewer.getState(), view: window.__dataViewer.getRendererView() }));
    assert.equal(beforeState.state.recordId, priorId);
    const detailSource = await page.locator('#detail-source').innerText();
    const title = await page.locator('#model-title').innerText();
    const start = requestEvents.length;
    activeUiContext = { query: 'ZnO', sourceId: 'optimade-nomad', stage: 'visible UI load', recordId: rejectedId };
    try {
      await card.click();
      await page.waitForFunction(() => /^Load failed\. Data source: NOMAD: disordered or non-element species cannot be represented as XYZ atoms$/u.test(
        document.querySelector('#search-status')?.textContent?.trim() || ''), null, { timeout: 30_000 });
    } finally { activeUiContext = null; }
    const after = await stableCanvasScreenshot(page.locator('#viewer-host canvas').first(), { maskOverlay: true });
    const visibleFrame = await page.locator('.viewer-column').screenshot();
    const visibleAlert = page.locator('.viewer-overlay [role="alert"]');
    const visibleAlertBounds = await visibleAlert.boundingBox();
    const afterState = await page.evaluate(() => ({ state: window.__dataViewer.getState(), view: window.__dataViewer.getRendererView() }));
    const pixels = sceneRasterMetrics(before.bytes, after.bytes);
    const maxViewDelta = Math.max(...beforeState.view.map((value, index) => Math.abs(afterState.view[index] - value)));
    const images = {
      before: saveImage('nomad-rejection-prior-canvas.png', before.bytes),
      afterAlertMasked: saveImage('nomad-rejection-after-canvas.png', after.bytes),
      visibleAlert: saveImage('nomad-rejection-visible-alert.png', visibleFrame),
    };
    const visibleCards = await page.locator('#result-list .result-card').evaluateAll(cards => cards.map(item => ({
      sourceId: item.dataset.sourceId, recordId: item.dataset.recordId, pressed: item.getAttribute('aria-pressed') === 'true',
    })));
    const loadEvents = requestEvents.slice(start).filter(event => event.stage === 'visible UI load'
      && event.query === 'ZnO' && event.sourceId === 'optimade-nomad');
    const graph = loadEvents.find(event => event.method === 'POST' && event.path.endsWith('/graph/query'));
    evidence.nomadDisorderedRetention = { kind: 'actual Pages-origin UI limitation, not a mocked route', query: 'ZnO', sourceId: 'optimade-nomad',
      attemptedRecordId: rejectedId, status: await page.locator('#search-status').innerText(), error: await visibleAlert.innerText(),
      priorRecord: { id: beforeState.state.recordId, sourceId: beforeState.state.selectedSource, sourceUrl: beforeState.state.sourceUrl,
        atomCount: beforeState.state.atomCount, title, detailSource },
      afterRecord: { id: afterState.state.recordId, sourceId: afterState.state.selectedSource, sourceUrl: afterState.state.sourceUrl, atomCount: afterState.state.atomCount },
      visibleCards, images, overlayBounds: visibleAlertBounds,
      loadEvents, graphRequest: graph || null,
      canvasComparison: { before: { sha256: before.sha256, stable: before.stable, captures: before.captures },
        after: { sha256: after.sha256, stable: after.stable, captures: after.captures }, ...pixels, rendererViewMaxDelta: maxViewDelta,
        comparison: 'Only #viewer-overlay is hidden for the supplemental canvas comparison; it is visible in the separately captured UI frame.' } };
    save();
    assert.ok(before.stable && after.stable, 'both retained-scene captures must be frame-stable');
    assert.ok(pixels.nonBackgroundPixels > 100, 'prior model canvas must be nonblank before and after rejection');
    assert.equal(afterState.state.recordId, beforeState.state.recordId);
    assert.equal(afterState.state.selectedSource, beforeState.state.selectedSource);
    assert.equal(afterState.state.sourceUrl, beforeState.state.sourceUrl);
    assert.equal(afterState.state.atomCount, beforeState.state.atomCount);
    assert.ok(beforeState.view.every((value, index) => Math.abs(afterState.view[index] - value) <= 1e-9 + 1e-9 * Math.abs(value)),
      `renderer view changed after the rejected selection; max delta ${maxViewDelta}`);
    assert.ok(pixels.changedPixels <= 100 && pixels.maxChannelDelta <= 16 && pixels.meanMaxChannelDeltaRaw <= 0.001,
      `canvas pixels changed beyond the reviewed raster tolerance after masking only the alert: ${JSON.stringify(pixels)}`);
    assert.equal(await card.getAttribute('aria-pressed'), 'false');
    const pressedCards = page.locator('#result-list .result-card[aria-pressed="true"]');
    assert.equal(await pressedCards.count(), 1);
    assert.equal(await pressedCards.getAttribute('data-record-id'), beforeState.state.recordId);
    assert.equal(await page.locator('#detail-id').innerText(), beforeState.state.recordId);
    assert.equal(await page.locator('#detail-source').innerText(), detailSource);
    assert.equal(await page.locator('#model-title').innerText(), title);
    assert.equal(await visibleAlert.isVisible(), true);
    assert.ok(visibleAlertBounds?.width > 0 && visibleAlertBounds.height > 0);
    assert.match(await visibleAlert.innerText(), /Could not load .*Still displaying /u);
    assert.ok(await page.locator('#export-button').isEnabled() && await page.locator('#reset-button').isEnabled());
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    const exportedPath = await download.path(); assert.ok(exportedPath);
    const exportedBytes = readFileSync(exportedPath); assert.ok(exportedBytes.length > 0 && exportedBytes.length <= 8 * 1024 * 1024);
    const exported = JSON.parse(exportedBytes.toString('utf8'));
    assert.equal(exported.id, beforeState.state.recordId);
    assert.equal(exported.source, beforeState.state.selectedSource);
    assert.equal(exported.sourceUrl, beforeState.state.sourceUrl);
    assert.ok(graph?.status === 200, 'the rejected entry must be a real Graph response, not a route fixture');
    assert.deepEqual(graph.safePost?.entryKeys, [rejectedId]);
    evidence.nomadDisorderedRetention = { kind: 'actual Pages-origin UI limitation, not a mocked route', query: 'ZnO', sourceId: 'optimade-nomad',
      attemptedRecordId: rejectedId, title: await card.innerText(), status: await page.locator('#search-status').innerText(),
      error: await visibleAlert.innerText(), priorRecord: { id: beforeState.state.recordId, sourceId: beforeState.state.selectedSource,
        sourceUrl: beforeState.state.sourceUrl, atomCount: beforeState.state.atomCount, title, detailSource },
      afterRecord: { id: afterState.state.recordId, sourceId: afterState.state.selectedSource, sourceUrl: afterState.state.sourceUrl, atomCount: afterState.state.atomCount },
      canvasComparison: { before: { sha256: before.sha256, stable: before.stable, captures: before.captures },
        after: { sha256: after.sha256, stable: after.stable, captures: after.captures }, ...pixels, rendererViewMaxDelta: maxViewDelta,
        comparison: 'Only #viewer-overlay is hidden for the supplemental canvas comparison; it is visible in the separately captured UI frame.' },
      overlayBounds: visibleAlertBounds, selectedCardState: { attemptedPressed: await card.getAttribute('aria-pressed'), priorPressed: await pressedCards.getAttribute('data-record-id') },
      export: { filename: download.suggestedFilename(), bytes: exportedBytes.length, sha256: sha256(exportedBytes), recordId: exported.id, source: exported.source, sourceUrl: exported.sourceUrl },
      graphRequest: graph, searchRequestEvents: search.requestEvents, images };
    save();
    assert.equal(evidence.pageErrors.length, 0);
    assert.deepEqual(Object.values(evidence.moduleOverlay).map(module => module.servedCount), [1, 1, 1, 1]);
    evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString(); save();
  } else {
  for (const entry of entries) await loadAndMeasure(entry);
  const nomadSourceOnlyZnO = await exerciseNomadStructureSearch('ZnO', 'optimade-nomad', 'source-only-zno', '-0PErIpuBxg6lWmUYMB9KfppzNF5', 30_000);
  const nomadSiO2 = await exerciseNomadStructureSearch('SiO2', 'optimade-nomad', 'primary-sio2', '-2nsqKeGm9AP7ql3dm8vVyPRt_3K', 30_000);
  const nomadAllSourcesZnO = await exerciseNomadStructureSearch('ZnO', 'all', 'all-sources-zno', '-0PErIpuBxg6lWmUYMB9KfppzNF5', 90_000);
  evidence.nomadNativeZnO = { sourceOnly: nomadSourceOnlyZnO, allSources: nomadAllSourcesZnO,
    priorIdentityBoundDiagnosticRun: '47195276543', noDirectProviderOrBrowserRequestBypass: true };
  evidence.nomadSiO2Primary = nomadSiO2;
  evidence.priorGraphBandUiReceipts = { runId: '47195276543', priorRecords: [
    { recordId: '1EJK0UuAd17kH1qdaTkAR_ISH9nc', formula: 'Si', program: 'FHI-aims', priorBandPoints: 185130, priorDosPoints: 5000 },
    { recordId: 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA', formula: 'Al2O3', program: 'FHI-aims', priorBandPoints: 16575, priorDosPoints: 3001 },
    { recordId: '4L2AFCIuYbEwEw-qWFU-ECNhrw_0', formula: 'Si', program: 'VASP', priorBandPoints: 42240, priorDosPoints: 301 },
  ] };
  save();
  const electronicRecords = evidence.records.filter(record => !record.kind);
  assert.deepEqual(electronicRecords.map(record => record.recordId), entries.map(entry => entry.id));
  assert.deepEqual(Object.values(evidence.moduleOverlay).map(module => module.servedCount), [1, 1, 1, 1]);
  assert.equal(electronicRecords.length, entries.length);
  assert.ok(electronicRecords.every(record => record.resetMatchesInitial), 'all current band cases must reset to their initial plot');
  assert.ok(electronicRecords.every(record => record.bandDragChangesPixels), 'all current band cases must visibly respond to rotation');
  assert.equal(evidence.pageErrors.length, 0);
  evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString(); save();
  }
} catch (error) {
  evidence.state = 'failed'; evidence.failure = String(error?.stack || error).slice(0, 1200); evidence.finishedAt = new Date().toISOString(); save();
  throw error;
} finally {
  if (browser) await browser.close();
}
