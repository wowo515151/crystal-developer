import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { assertHostedEnvironment } from './acquisition.mjs';

// One bounded hosted normal-UI diagnostic for the scaled NOMAD graph and the
// current OPTIMADE ZnO query outcome. Only first-party app/plot modules are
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
};
const servedModules = {
  ...moduleSources,
  'app.mjs': moduleSources['app.mjs'].replace(/((?:from\s*|import\s*\(\s*|import\s*)['"])(\.{1,2}\/[^'"\s?]+\.mjs)(['"])/gu,
    (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${expectedCommit}${quote}`),
};
const evidencePath = path.resolve('.runtime/nomad-band-fit-zno.json');
const imageDirectory = path.resolve('.runtime/nomad-band-fit-zno-images');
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
  records: [], nomadOptimadeZnO: null, pageErrors: [], consoleErrors: [],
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
function decodePng(buffer) {
  assert.equal(buffer.toString('ascii', 1, 4), 'PNG');
  let offset = 8, width = 0, height = 0, depth = 0, colorType = 0;
  const chunks = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString('ascii', offset + 4, offset + 8);
    const chunk = buffer.subarray(offset + 8, offset + 8 + length); offset += length + 12;
    if (type === 'IHDR') { width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); depth = chunk[8]; colorType = chunk[9]; }
    if (type === 'IDAT') chunks.push(chunk);
    if (type === 'IEND') break;
  }
  assert.equal(depth, 8); assert.ok(colorType === 2 || colorType === 6);
  const channels = colorType === 6 ? 4 : 3, stride = width * channels, raw = inflateSync(Buffer.concat(chunks));
  const pixels = Buffer.alloc(height * stride); let cursor = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[cursor++], row = pixels.subarray(y * stride, (y + 1) * stride);
    const previous = y ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const value = raw[cursor++], left = x >= channels ? row[x - channels] : 0, above = previous ? previous[x] : 0;
      const upperLeft = previous && x >= channels ? previous[x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = above;
      else if (filter === 3) predictor = Math.floor((left + above) / 2);
      else if (filter === 4) {
        const p = left + above - upperLeft, pa = Math.abs(p - left), pb = Math.abs(p - above), pc = Math.abs(p - upperLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? above : upperLeft;
      } else assert.equal(filter, 0);
      row[x] = (value + predictor) & 255;
    }
  }
  return { width, height, channels, pixels };
}
function bandMetrics(buffer) {
  const { width, height, channels, pixels } = decodePng(buffer);
  let minX = width, minY = height, maxX = -1, maxY = -1, inkPixels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * channels, red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
    if (green - red < 35 || blue - red < 25) continue;
    inkPixels++; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return { width, height, inkPixels,
    bounds: inkPixels ? { minX, minY, maxX, maxY } : null,
    coverageX: inkPixels ? (maxX - minX + 1) / width : 0,
    coverageY: inkPixels ? (maxY - minY + 1) / height : 0 };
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
    requestEvents.push({ kind, query: activeUiContext?.query ?? null, sourceId: activeUiContext?.sourceId ?? null,
      stage: activeUiContext?.stage ?? null, method: request.method(), host: url.host, path: url.pathname.slice(0, 180),
      queryParameters: /\/structures\/?$/u.test(url.pathname) ? { filter: url.searchParams.get('filter'), pageLimit: url.searchParams.get('page_limit'), responseFields: url.searchParams.get('response_fields') } : null,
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
    const row = page.locator(`#source-list [data-source-id="${sourceId}"]`);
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
    const bandsInitial = await page.locator('#electronic-plot').screenshot();
    const initialMetrics = bandMetrics(bandsInitial);
    assert.ok(initialMetrics.inkPixels > 200, `${entry.id}: bands must render colored series ${JSON.stringify(initialMetrics)}`);
    assert.ok(initialMetrics.coverageX >= 0.35 && initialMetrics.coverageY >= 0.35,
      `${entry.id}: band series must span a readable part of the canvas ${JSON.stringify(initialMetrics)}`);
    const initialImage = saveImage(`${entry.short}-bands-initial.png`, bandsInitial);
    const label = await page.locator('#electronic-plot').getAttribute('aria-label');
    assert.match(label, /fractional reciprocal coordinates with segment gaps.*independently scaled for display/iu);
    await page.locator('#electronic-plot').hover({ position: { x: Math.round(initialMetrics.width * .52), y: Math.round(initialMetrics.height * .48) } });
    await page.mouse.down(); await page.mouse.move(Math.round(initialMetrics.width * .66), Math.round(initialMetrics.height * .58), { steps: 5 }); await page.mouse.up();
    const bandsMoved = await page.locator('#electronic-plot').screenshot();
    assert.notEqual(sha256(bandsMoved), sha256(bandsInitial), `${entry.id}: drag must visibly rotate bands`);
    const movedImage = saveImage(`${entry.short}-bands-moved.png`, bandsMoved);
    await page.locator('#reset-button').click();
    const bandsReset = await page.locator('#electronic-plot').screenshot();
    assert.equal(sha256(bandsReset), sha256(bandsInitial), `${entry.id}: reset must restore initial bands pixels`);
    const resetImage = saveImage(`${entry.short}-bands-reset.png`, bandsReset);
    await page.locator('[data-view-mode="dos"]').click();
    const dos = await page.locator('#dos-plot').screenshot();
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

  const entries = [
    { query: 'Si', id: '1EJK0UuAd17kH1qdaTkAR_ISH9nc', short: 'fhi-si', program: 'FHI-aims', formula: 'Si' },
    { query: 'Al2O3', id: 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA', short: 'fhi-al2o3', program: 'FHI-aims', formula: 'Al2O3' },
    { query: 'id:4L2AFCIuYbEwEw-qWFU-ECNhrw_0', id: '4L2AFCIuYbEwEw-qWFU-ECNhrw_0', short: 'vasp-si', program: 'VASP', formula: 'Si' },
  ];
  for (const entry of entries) await loadAndMeasure(entry);

  const zno = await searchVisible('ZnO', 'optimade-nomad', 'structures');
  const znoEvents = zno.requestEvents.filter(event => event.host === 'nomad-lab.eu' && /\/structures\/?$/u.test(event.path));
  const dataEvents = znoEvents.filter(event => event.method !== 'OPTIONS');
  const responseStatuses = dataEvents.filter(event => event.kind === 'response').map(event => ({ method: event.method, status: event.status, path: event.path }));
  const failures = dataEvents.filter(event => event.kind === 'requestfailed').map(event => ({ method: event.method, failure: event.failure, path: event.path }));
  assert.ok(znoEvents.length > 0, 'the visible NOMAD OPTIMADE ZnO search must issue and record a bounded provider request');
  const exactIds = zno.visibleCards.map(card => card.recordId).filter(Boolean);
  evidence.nomadOptimadeZnO = { query: 'ZnO', sourceId: 'optimade-nomad', stage: 'visible source-only UI search', statusText: zno.status,
    exactCardCount: zno.cardCount, recordIds: exactIds, responseStatuses, failures,
    classification: exactIds.length ? 'visible-results-returned' : responseStatuses.some(event => event.status === 200)
      ? 'http-200-empty-or-filtered-results' : responseStatuses.length ? 'http-response-error'
        : failures.length ? 'browser-request-failed-before-http' : 'request-outcome-unclassified' };
  save();
  assert.deepEqual(evidence.records.map(record => record.recordId), entries.map(entry => entry.id));
  assert.deepEqual(Object.values(evidence.moduleOverlay).map(module => module.servedCount), [1, 1]);
  assert.deepEqual(evidence.records.map(record => record.resetMatchesInitial), [true, true, true]);
  assert.deepEqual(evidence.records.map(record => record.bandDragChangesPixels), [true, true, true]);
  assert.equal(evidence.pageErrors.length, 0);
  evidence.state = 'passed'; evidence.finishedAt = new Date().toISOString(); save();
} catch (error) {
  evidence.state = 'failed'; evidence.failure = String(error?.stack || error).slice(0, 1200); evidence.finishedAt = new Date().toISOString(); save();
  throw error;
} finally {
  if (browser) await browser.close();
}
