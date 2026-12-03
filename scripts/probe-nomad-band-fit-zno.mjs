import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { bandInkMetrics } from './dataviewer-band-metrics.mjs';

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

  const entries = [
    { query: 'Si', id: '1EJK0UuAd17kH1qdaTkAR_ISH9nc', short: 'fhi-si', program: 'FHI-aims', formula: 'Si' },
    { query: 'Al2O3', id: 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA', short: 'fhi-al2o3', program: 'FHI-aims', formula: 'Al2O3' },
    { query: 'id:4L2AFCIuYbEwEw-qWFU-ECNhrw_0', id: '4L2AFCIuYbEwEw-qWFU-ECNhrw_0', short: 'vasp-si', program: 'VASP', formula: 'Si' },
  ];
  for (const entry of entries) await loadAndMeasure(entry);

  evidence.nomadOptimadeZnO = { query: 'ZnO', canonicalReducedFormula: 'OZn', sourceId: 'optimade-nomad',
    stage: 'prior visible source-only UI search', previousRunId: '47191648215', exactCardCount: 0, recordIds: [],
    request: { method: 'GET', path: '/prod/v1/optimade/v1/structures', filter: 'chemical_formula_reduced="OZn"',
      pageLimit: 30, responseFields: ['chemical_formula_descriptive', 'chemical_formula_reduced', 'nsites', 'lattice_vectors'],
      requestParametersReconstructedFromReviewedClientBuilder: true },
    responseStatuses: [{ status: 500, classification: 'HTTP server response; body not retained' }],
    classification: 'http-response-error-no-retry' };
  // One bounded diagnostic of NOMAD's official public Entry search and, only
  // for a matching hit, a single exact-entry Graph request for OPTIMADE geometry.
  // This does not alter the product UI or intercept/modify provider traffic.
  activeUiContext = { query: 'OZn', sourceId: 'nomad-native-entry-query', stage: 'bounded browser-origin diagnosis' };
  try { evidence.nomadNativeZnO = await page.evaluate(async () => {
    const base = 'https://nomad-lab.eu/prod/v1/api/v1';
    const safeHeaders = response => ({ contentType: response.headers.get('content-type'), retryAfter: response.headers.get('retry-after') });
    async function boundedJson(url, body, cap) {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20_000);
      try {
        const response = await fetch(url, { method: 'POST', mode: 'cors', redirect: 'error', cache: 'default', signal: controller.signal,
          headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const headers = safeHeaders(response), length = Number(response.headers.get('content-length'));
        if (Number.isFinite(length) && length > cap) { await response.body?.cancel(); return { status: response.status, headers, error: 'content-length-exceeds-bound' }; }
        if (!response.ok) { await response.body?.cancel(); return { status: response.status, headers, error: `HTTP ${response.status}` }; }
        const reader = response.body?.getReader();
        if (!reader) return { status: response.status, headers, error: 'response-body-unavailable' };
        const chunks = []; let size = 0;
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          size += value.byteLength; if (size > cap) { await reader.cancel(); return { status: response.status, headers, error: 'response-exceeds-bound' }; }
          chunks.push(value);
        }
        let cursor = 0; const merged = new Uint8Array(size);
        for (const chunk of chunks) { merged.set(chunk, cursor); cursor += chunk.length; }
        const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(merged));
        return { status: response.status, headers, json };
      } catch (error) { return { status: null, headers: null, error: String(error?.message || error).slice(0, 180) }; }
      finally { clearTimeout(timer); }
    }
    const queryBody = { owner: 'public', query: { 'results.material.chemical_formula_reduced': 'OZn' },
      pagination: { page_size: 3, order_by: 'entry_id', order: 'asc' },
      required: { include: ['entry_id', 'upload_id', 'mainfile', 'results.material.chemical_formula_reduced', 'results.material.chemical_formula_hill', 'results.material.elements'] } };
    const search = await boundedJson(`${base}/entries/query`, queryBody, 1_000_000);
    const hits = search.json && Array.isArray(search.json.data) ? search.json.data.slice(0, 3) : [];
    const hitSummary = hits.map(hit => ({ entryId: typeof hit?.entry_id === 'string' ? hit.entry_id.slice(0, 40) : null,
      uploadId: typeof hit?.upload_id === 'string' ? hit.upload_id.slice(0, 128) : null,
      mainfile: typeof hit?.mainfile === 'string' ? hit.mainfile.slice(0, 240) : null,
      formulaReduced: typeof hit?.results?.material?.chemical_formula_reduced === 'string' ? hit.results.material.chemical_formula_reduced.slice(0, 80) : null,
      formulaHill: typeof hit?.results?.material?.chemical_formula_hill === 'string' ? hit.results.material.chemical_formula_hill.slice(0, 80) : null,
      elements: Array.isArray(hit?.results?.material?.elements) ? hit.results.material.elements.slice(0, 16) : null }));
    const result = { endpoint: `${base}/entries/query`, query: queryBody.query, owner: 'public', pageSize: 3,
      response: { status: search.status, headers: search.headers, error: search.error || null, hitCount: hits.length, hits: hitSummary },
      graph: null, responseBodiesPersisted: false };
    const first = hits[0], entryId = first?.entry_id, uploadId = first?.upload_id;
    if (!search.json || search.status !== 200 || typeof entryId !== 'string' || typeof uploadId !== 'string') return result;
    const plain = { m_request: { directive: 'plain' } };
    const graphBody = { entries: { [entryId]: { archive: { metadata: {
      entry_id: plain, upload_id: plain, license: plain,
      optimade: { chemical_formula_reduced: plain, chemical_formula_descriptive: plain, nsites: plain,
        lattice_vectors: plain, cartesian_site_positions: plain, species_at_sites: plain, species: plain },
    } } } } };
    const graph = await boundedJson(`${base}/graph/query`, graphBody, 8 * 1024 * 1024);
    const graphEntries = graph.json?.entries;
    const archive = graphEntries?.[entryId]?.archive;
    const optimade = archive?.metadata?.optimade;
    const vectors = optimade?.lattice_vectors, positions = optimade?.cartesian_site_positions;
    const validCell = Array.isArray(vectors) && vectors.length === 3 && vectors.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))
      && Math.abs(vectors[0][0] * (vectors[1][1] * vectors[2][2] - vectors[1][2] * vectors[2][1])
        - vectors[0][1] * (vectors[1][0] * vectors[2][2] - vectors[1][2] * vectors[2][0])
        + vectors[0][2] * (vectors[1][0] * vectors[2][1] - vectors[1][1] * vectors[2][0])) > 1e-8;
    const siteCount = Array.isArray(positions) ? positions.length : null;
    const speciesDefinitions = Array.isArray(optimade?.species) ? optimade.species.slice(0, 32) : [];
    const speciesNames = new Set(speciesDefinitions.map(species => species?.name).filter(name => typeof name === 'string' && name.length <= 64));
    const validSites = Array.isArray(positions) && positions.length <= 25_000 && positions.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite))
      && Array.isArray(optimade?.species_at_sites) && optimade.species_at_sites.length === positions.length
      && optimade.species_at_sites.every(name => speciesNames.has(name)) && Array.isArray(optimade?.species)
      && Number.isInteger(optimade?.nsites) && optimade.nsites === positions.length;
    const compositionMatch = ['OZn', 'ZnO'].includes(optimade?.chemical_formula_reduced);
    const determinant = validCell ? Math.abs(vectors[0][0] * (vectors[1][1] * vectors[2][2] - vectors[1][2] * vectors[2][1])
      - vectors[0][1] * (vectors[1][0] * vectors[2][2] - vectors[1][2] * vectors[2][0])
      + vectors[0][2] * (vectors[1][0] * vectors[2][1] - vectors[1][1] * vectors[2][0])) : null;
    const speciesCounts = validSites ? Object.fromEntries([...new Set(optimade.species_at_sites)].slice(0, 16)
      .map(name => [name.slice(0, 32), optimade.species_at_sites.filter(item => item === name).length])) : null;
    result.graph = { endpoint: `${base}/graph/query`, status: graph.status, headers: graph.headers, error: graph.error || null,
      entryId, uploadId, graphEntryCount: graphEntries && typeof graphEntries === 'object' ? Object.keys(graphEntries).length : 0,
      returnedEntryId: archive?.metadata?.entry_id ?? null, returnedUploadId: archive?.metadata?.upload_id ?? null,
      license: typeof archive?.metadata?.license === 'string' ? archive.metadata.license.slice(0, 240) : null,
      optimadeKeys: optimade && typeof optimade === 'object' ? Object.keys(optimade).slice(0, 32) : [],
      formulaReduced: typeof optimade?.chemical_formula_reduced === 'string' ? optimade.chemical_formula_reduced.slice(0, 80) : null,
      cellVectorsPresent: validCell, cellVolumeAbs: determinant, siteCount, speciesCounts, sitesMatch: validSites, compositionMatch,
      geometryReady: graph.status === 200 && graphEntries && Object.keys(graphEntries).length === 1
        && archive?.metadata?.entry_id === entryId && archive?.metadata?.upload_id === uploadId
        && validCell && determinant > 1e-8 && validSites && compositionMatch };
    return result;
  }); } finally { activeUiContext = null; }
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
