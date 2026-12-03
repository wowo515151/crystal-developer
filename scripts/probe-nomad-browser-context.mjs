import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

// One exact-entry normal-UI Graph prototype with strict TLS and ordinary
// browser CORS. Only first-party NOMAD client code is optionally overlaid.
assertHostedEnvironment();
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
const pagesUrl = process.env.PAGES_URL;
const expectedSiteCommit = process.env.EXPECTED_PAGES_COMMIT;
assert.match(expectedSiteCommit ?? '', /^[a-f0-9]{40}$/iu);
const pages = new URL(pagesUrl);
assert.equal(pages.origin, 'https://wowo515151.github.io');
assert.equal(pages.pathname.replace(/\/+$/u, ''), '/crystal-developer');

const entryId = process.env.NOMAD_ENTRY_ID ?? '1EJK0UuAd17kH1qdaTkAR_ISH9nc';
const query = process.env.NOMAD_QUERY ?? 'Si';
const expectedProgram = process.env.NOMAD_EXPECTED_PROGRAM ?? 'FHI-aims';
const expectedFormula = process.env.NOMAD_EXPECTED_FORMULA ?? null;
const searchMode = process.env.NOMAD_SEARCH_MODE ?? 'formula';
assert.match(entryId, /^[A-Za-z0-9_-]{20,64}$/u);
assert.ok(['formula', 'exact'].includes(searchMode));
const endpoint = 'https://nomad-lab.eu/prod/v1/api/v1/graph/query';
const plain = { m_request: { directive: 'plain' } };
const payload = JSON.stringify({ entries: { [entryId]: { archive: {
  metadata: { entry_id: plain, upload_id: plain, mainfile: plain, license: plain },
  results: {
    material: { chemical_formula_descriptive: plain, chemical_formula_reduced: plain, chemical_formula_hill: plain },
    method: { simulation: { program_name: plain } },
    properties: { electronic: {
      band_structure_electronic: { segment: plain, energy_fermi: plain },
      dos_electronic: { energies: plain, total: plain, energy_fermi: plain },
    } },
  },
} } } });
const candidateModules = process.env.CANDIDATE_UI_OVERLAY === 'true' ? {
  'nomad-electronic.mjs': readFileSync(path.resolve('dataviewer/clients/nomad-electronic.mjs'), 'utf8'),
} : null;
const candidateServedModules = candidateModules && Object.fromEntries(Object.entries(candidateModules).map(([name, content]) => [name,
  content.replace(/((?:from\s*|import\s*\(\s*|import\s*)['"])(\.{1,2}\/[^'"\s?]+\.mjs)(['"])/gu,
    (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${expectedSiteCommit}${quote}`)]));
const maxBytes = 8 * 1024 * 1024;
const evidencePath = path.resolve(`.runtime/nomad-browser-context-${entryId}.json`);
const renderDirectory = path.resolve(`.runtime/nomad-browser-context-render-${entryId}`);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const evidence = {
  schema: 1, state: 'running', observedAt: new Date().toISOString(),
  source: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
    workflowRunId: process.env.GITHUB_RUN_ID, expectedPagesCommit: expectedSiteCommit },
  entry: { id: entryId, source: 'nomad-electronic', query, searchMode, expectedProgram, expectedFormula },
  safety: { tls: 'strict Node HTTPS and normal Chrome validation; NODE_TLS_REJECT_UNAUTHORIZED is not disabled',
    browserCors: 'normal page origin; no CORS bypass, request interception, or response mocking',
    graphMode: 'three exact-entry Graph queries: identity/reference discovery, indexed selected arrays, and indexed system geometry; identity is checked on every response',
    retries: 0, redirectPolicy: 'manual for optional direct request; browser uses ordinary application behavior',
    browserCache: 'default Chrome behavior; no cache or service-worker overrides',
    maxResponseBytes: maxBytes, persistedResponseContent: false, persistedScalarArrays: false },
  direct: null,
  browser: null,
  candidateOverlay: candidateModules ? { mode: 'first-party client modules only; public NOMAD responses remain real', files: Object.fromEntries(
    Object.entries(candidateModules).map(([name, content]) => [name, { sourceSha256: sha256(content),
      servedSha256: sha256(candidateServedModules[name]), servedCount: 0 }])) } : { mode: 'none' },
  ui: { requestEvents: [], chromeNetworkEvents: [], consoleErrors: [], terminal: null },
};
function save() {
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
}
const safeHeaders = (headers, includeCors) => {
  const names = ['content-type', 'content-length', 'date', 'retry-after', 'server', 'vary', 'x-request-id', 'x-nomad-request-id'];
  if (includeCors) names.push('access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'access-control-max-age');
  return Object.fromEntries(names.map(name => [name, headers[name] ?? null]));
};
save();

// A direct request is optional so the already completed same-run paired result
// can serve as a baseline for the single final browser-only lifecycle attempt.
if (process.env.RUN_DIRECT_COMPARISON !== 'false') {
  const controller = new AbortController();
  const started = performance.now();
  const timer = setTimeout(() => controller.abort(new Error('paired direct diagnostic deadline')), 20_000);
  try {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: payload, signal: controller.signal, redirect: 'manual' });
    const headersMs = Math.round(performance.now() - started);
    const summary = { status: response.status, headersElapsedMs: headersMs, headers: safeHeaders(Object.fromEntries(response.headers), false),
      bodyBytes: null, bodyElapsedMs: null, identityMatches: null, program: null, bandSegmentPointerCount: null, dosPointerCount: null,
      disposition: null };
    evidence.direct = summary; save();
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {}); summary.disposition = 'redirect-not-followed';
    } else if (response.body) {
      const reader = response.body.getReader(); const chunks = []; let total = 0; let oversized = false;
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { oversized = true; await reader.cancel('over byte cap').catch(() => {}); break; }
        chunks.push(Buffer.from(value));
      }
      summary.bodyBytes = total; summary.bodyElapsedMs = Math.round(performance.now() - started) - headersMs;
      if (oversized) summary.disposition = 'rejected-over-byte-cap';
      else if (response.status !== 200) summary.disposition = 'bounded-non-200-response';
      else {
        const json = JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
        const archive = json?.data?.archive;
        const bands = archive?.results?.properties?.electronic?.band_structure_electronic ?? [];
        const dos = archive?.results?.properties?.electronic?.dos_electronic ?? [];
        summary.identityMatches = json?.data?.entry_id === entryId && archive?.metadata?.entry_id === entryId;
        summary.program = archive?.results?.method?.simulation?.program_name ?? null;
        summary.bandSegmentPointerCount = bands.reduce((n, band) => n + (Array.isArray(band?.segment) ? band.segment.filter(x => typeof x === 'string' && x.startsWith('#/')).length : 0), 0);
        summary.dosPointerCount = dos.reduce((n, item) => n + Number(typeof item?.energies === 'string' && item.energies.startsWith('#/'))
          + (Array.isArray(item?.total) ? item.total.filter(x => typeof x === 'string' && x.startsWith('#/')).length : 0), 0);
        summary.disposition = 'parsed-in-memory-summary-only';
      }
    } else summary.disposition = 'no-response-body';
    evidence.direct = summary; save();
  } catch (error) {
    evidence.direct = { outcome: controller.signal.aborted ? 'diagnostic-deadline' : 'request-error',
      elapsedMs: Math.round(performance.now() - started), error: String(error?.message ?? error).slice(0, 220) };
    save();
  } finally { clearTimeout(timer); }
} else {
  evidence.direct = { outcome: 'not-repeated', pairedBaselineRunId: '47169147586',
    note: 'This run isolates Chrome preflight/POST telemetry; the prior paired run on the same runner image measured direct HTTP 200 in 2.329 s and normal-UI POST timeout at 30 s.' };
  save();
}

const { chromium } = await import('playwright');
const allowedChromeVersions = new Set(['158.0.8127.36', '158.0.8127.88']);
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
evidence.browser = { channel: 'chrome', version: browser.version(), runnerImageVersion: process.env.ImageVersion ?? process.env.RUNNER_IMAGE_VERSION ?? null,
  cachePolicy: 'default; no cache or service-worker overrides' };
assert.ok(allowedChromeVersions.has(evidence.browser.version), `Unreviewed preinstalled Chrome version ${evidence.browser.version}`);
save();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
if (candidateModules) {
  for (const [name, content] of Object.entries(candidateModules)) {
    const target = new URL(`dataviewer/clients/${name}`, pages);
    await page.route(url => {
      try { const parsed = new URL(url); return parsed.origin === pages.origin && parsed.pathname === target.pathname; }
      catch { return false; }
    }, async route => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.origin !== pages.origin || requestUrl.pathname !== target.pathname || route.request().method() !== 'GET') {
        await route.continue(); return;
      }
      evidence.candidateOverlay.files[name].servedCount++;
      save();
      await route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: candidateServedModules[name] });
    });
  }
}
const tracked = new WeakMap();
let active = null;
let graphQueryCounter = 0;
const relevantUrl = raw => { try { const url = new URL(raw); return url.protocol === 'https:' && url.hostname === 'nomad-lab.eu'; } catch { return false; } };
// CDP supplies the browser's preflight and CORS failure details that ordinary
// Playwright request events intentionally omit. Persist only allowlisted
// headers and event metadata, never cookies, authorization, or response bodies.
const cdp = await page.context().newCDPSession(page);
await cdp.send('Network.enable');
const cdpRequests = new Map();
const cdpHeaders = headers => {
  const allowed = new Set(['origin', 'content-type', 'accept', 'access-control-request-method',
    'access-control-request-headers', 'access-control-allow-origin', 'access-control-allow-methods',
    'access-control-allow-headers', 'access-control-max-age', 'content-length', 'date', 'retry-after', 'vary']);
  return Object.fromEntries(Object.entries(headers ?? {}).filter(([key]) => allowed.has(key.toLowerCase()))
    .map(([key, value]) => [key.toLowerCase(), String(value).slice(0, 300)]));
};
const cdpTiming = timing => {
  if (!timing || typeof timing !== 'object') return null;
  const keys = ['requestTime', 'proxyStart', 'proxyEnd', 'dnsStart', 'dnsEnd', 'connectStart', 'connectEnd',
    'sslStart', 'sslEnd', 'workerStart', 'workerReady', 'sendStart', 'sendEnd', 'pushStart', 'pushEnd', 'receiveHeadersEnd'];
  return Object.fromEntries(keys.filter(key => Number.isFinite(timing[key])).map(key => [key, timing[key]]));
};
const cdpTarget = raw => {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname === 'nomad-lab.eu'
      && /^\/prod\/v1\/api\/v1\/(?:entries(?:\/|$)|graph\/query$)/u.test(url.pathname)
      ? { host: url.hostname, path: url.pathname.slice(0, 220) } : null;
  } catch { return null; }
};
const recordCdp = row => {
  if (evidence.ui.chromeNetworkEvents.length >= 80) return;
  evidence.ui.chromeNetworkEvents.push({ stage: active, ...row }); save();
};
cdp.on('Network.requestWillBeSent', event => {
  const target = cdpTarget(event.request.url); if (!target) return;
  const isGraphPointerQuery = event.request.method === 'POST' && target.path.endsWith('/graph/query')
    && typeof event.request.postData === 'string' && sha256(event.request.postData) === sha256(payload);
  const item = { host: target.host, path: target.path, method: event.request.method,
    resourceType: event.type, initiatorType: event.initiator?.type ?? null,
    requestHeaders: cdpHeaders(event.request.headers), timestamp: event.timestamp,
    initialGraphPointerQuery: isGraphPointerQuery };
  cdpRequests.set(event.requestId, item);
  recordCdp({ event: 'requestWillBeSent', ...item });
});
cdp.on('Network.requestWillBeSentExtraInfo', event => {
  const item = cdpRequests.get(event.requestId); if (!item) return;
  recordCdp({ event: 'requestExtraInfo', method: item.method, path: item.path,
    requestHeaders: cdpHeaders(event.headers) });
});
cdp.on('Network.responseReceived', event => {
  const item = cdpRequests.get(event.requestId); if (!item) return;
  recordCdp({ event: 'responseReceived', method: item.method, path: item.path, status: event.response.status,
    mimeType: String(event.response.mimeType ?? '').slice(0, 80), fromDiskCache: event.response.fromDiskCache === true,
    fromServiceWorker: event.response.fromServiceWorker === true, responseHeaders: cdpHeaders(event.response.headers),
    timing: cdpTiming(event.response.timing), timestamp: event.timestamp });
});
cdp.on('Network.responseReceivedExtraInfo', event => {
  const item = cdpRequests.get(event.requestId); if (!item) return;
  recordCdp({ event: 'responseExtraInfo', method: item.method, path: item.path, status: event.statusCode,
    responseHeaders: cdpHeaders(event.headers) });
});
cdp.on('Network.requestServedFromCache', event => {
  const item = cdpRequests.get(event.requestId); if (!item) return;
  recordCdp({ event: 'requestServedFromCache', method: item.method, path: item.path });
});
cdp.on('Network.loadingFailed', event => {
  const item = cdpRequests.get(event.requestId); if (!item) return;
  recordCdp({ event: 'loadingFailed', method: item.method, path: item.path, canceled: event.canceled === true,
    blockedReason: event.blockedReason ?? null, errorText: String(event.errorText ?? '').slice(0, 160),
    corsErrorStatus: event.corsErrorStatus ? { code: event.corsErrorStatus.corsError ?? null,
      failedParameter: String(event.corsErrorStatus.failedParameter ?? '').slice(0, 160) } : null,
    elapsedMs: Number.isFinite(item.timestamp) && Number.isFinite(event.timestamp) ? Math.round((event.timestamp - item.timestamp) * 1000) : null,
    timestamp: event.timestamp });
});
page.on('request', request => {
  if (!relevantUrl(request.url()) || evidence.ui.requestEvents.length >= 40) return;
  const url = new URL(request.url());
  const started = Date.now();
  const safe = request.headers();
  const postData = request.postDataBuffer();
  const isGraphPointerQuery = request.method() === 'POST' && url.pathname.endsWith('/graph/query')
    && postData != null && sha256(postData) === sha256(payload);
  const event = { event: 'request', stage: active, method: request.method(), host: url.hostname, path: url.pathname.slice(0, 180),
    resourceType: request.resourceType(), requestBytes: request.postDataBuffer()?.byteLength ?? 0,
    ...(isGraphPointerQuery ? { initialGraphPointerQuery: true, queryNumber: ++graphQueryCounter, startedAtMs: started } : {}),
    requestHeaders: Object.fromEntries(['origin', 'content-type', 'accept', 'access-control-request-method', 'access-control-request-headers']
      .map(key => [key, safe[key] ?? null])) };
  tracked.set(request, { started, event }); evidence.ui.requestEvents.push(event); save();
});
page.on('response', response => {
  const base = tracked.get(response.request()); if (!base || evidence.ui.requestEvents.length >= 40) return;
  const headers = response.headers();
  const event = { ...base.event, event: 'response', status: response.status(), elapsedMs: Date.now() - base.started,
    responseHeaders: safeHeaders(headers, true) };
  evidence.ui.requestEvents.push(event); save();
});
page.on('requestfailed', request => {
  const base = tracked.get(request); if (!base || evidence.ui.requestEvents.length >= 40) return;
  evidence.ui.requestEvents.push({ ...base.event, event: 'requestfailed', elapsedMs: Date.now() - base.started,
    failure: request.failure()?.errorText?.slice(0, 180) ?? null }); save();
});
page.on('console', message => {
  if (message.type() !== 'error' || !message.text().includes('nomad-lab.eu') || evidence.ui.consoleErrors.length >= 8) return;
  evidence.ui.consoleErrors.push(message.text().slice(0, 240)); save();
});

try {
  await page.goto(new URL('dataviewer/', pages).href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#source-list [data-source-id]').first().waitFor({ state: 'visible', timeout: 30_000 });
  const release = await page.evaluate(async () => {
    const response = await fetch(new URL('../site-release.json', location.href), { cache: 'no-store' });
    if (!response.ok) throw new Error(`site release HTTP ${response.status}`);
    const data = await response.json(); return { commit: data?.source?.commit ?? null, workflowRunId: data?.source?.workflowRunId ?? null };
  });
  evidence.publishedRelease = release; assert.equal(release.commit, expectedSiteCommit);
  if (candidateModules) {
    const localDependencyHashes = Object.fromEntries(['http.mjs', 'query.mjs'].map(name => [name,
      sha256(readFileSync(path.resolve(`dataviewer/clients/${name}`)))]));
    const remoteDependencyHashes = await page.evaluate(async () => {
      const names = ['http.mjs', 'query.mjs']; const result = {};
      for (const name of names) {
        const response = await fetch(new URL(`clients/${name}`, location.href), { cache: 'no-store' });
        if (!response.ok) throw new Error(`Published ${name} HTTP ${response.status}`);
        const bytes = await response.arrayBuffer();
        let binary = ''; for (const value of new Uint8Array(bytes)) binary += String.fromCharCode(value);
        result[name] = await crypto.subtle.digest('SHA-256', bytes).then(digest =>
          [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join(''));
      }
      return result;
    });
    evidence.candidateOverlay.dependencies = { localDependencyHashes, remoteDependencyHashes, matches: JSON.stringify(localDependencyHashes) === JSON.stringify(remoteDependencyHashes) };
    assert.equal(evidence.candidateOverlay.dependencies.matches, true, 'candidate imports must match the published dependency modules');
  }
  assert.equal(await page.locator('#model-title').innerText(), 'Water · isolated molecule');
  if (await page.locator('#results-tab').getAttribute('aria-selected') === 'true') await page.locator('#edit-search').click();
  await page.locator('#data-kind').selectOption('electronic');
  for (const row of await page.locator('#source-list .source-row[aria-pressed="true"]').all()) {
    if (await row.getAttribute('data-source-id') !== 'nomad-electronic') await row.click();
  }
  const sourceRow = page.locator('#source-list .source-row[data-source-id="nomad-electronic"]');
  if (await sourceRow.getAttribute('aria-pressed') !== 'true') await sourceRow.click();
  if (searchMode === 'exact') await page.locator('#search-mode').selectOption('exact');
  await page.locator('#query').fill(query);
  active = { stage: `visible NOMAD ${expectedProgram} ${query} search`, sourceId: 'nomad-electronic', query };
  await page.locator('#search-form button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#search-status')?.textContent !== 'Searching available sources…'
    && document.querySelector('#cancel-search')?.hidden === true, null, { timeout: 45_000 });
  const card = page.locator(`#result-list .result-card[data-source-id="nomad-electronic"][data-record-id="${entryId}"]`);
  evidence.ui.search = { status: (await page.locator('#search-status').innerText()).slice(0, 240), exactEntryCardCount: await card.count() };
  assert.equal(evidence.ui.search.exactEntryCardCount, 1);
  evidence.ui.preSelectionCanvasSha256 = sha256(await page.locator('#viewer-host canvas').first().screenshot());
  active = { stage: `visible exact NOMAD ${expectedProgram} record selection`, sourceId: 'nomad-electronic', query, recordId: entryId };
  const started = Date.now();
  await card.click();
  try {
    await page.waitForFunction(expected => {
      const state = window.__dataViewer?.getState?.();
      const status = document.querySelector('#search-status')?.textContent?.trim() ?? '';
      const overlay = document.querySelector('#viewer-overlay')?.textContent?.trim() ?? '';
      const done = state?.selectedSource === expected.source && state?.recordId === expected.record && state?.status === 'rendered';
      const failed = status.startsWith('Load failed.') && document.querySelector('#viewer-host')?.dataset.status !== 'loading'
        && (status !== expected.prior || overlay !== expected.overlay);
      return done || failed;
    }, { source: 'nomad-electronic', record: entryId, prior: evidence.ui.search.status, overlay: await page.locator('#viewer-overlay').innerText().catch(() => '') }, { timeout: 100_000 });
  } catch { /* bounded observation; the client total-load deadline is 90 s */ }
  evidence.ui.terminal = await page.evaluate(() => {
    const state = window.__dataViewer?.getState?.();
    return { status: document.querySelector('#search-status')?.textContent?.trim()?.slice(0, 300) ?? null,
      viewerStatus: document.querySelector('#viewer-host')?.dataset.status ?? null,
      title: document.querySelector('#model-title')?.textContent?.trim()?.slice(0, 180) ?? null,
      selectedSource: state?.selectedSource ?? null, recordId: state?.recordId ?? null,
      electronic: state?.electronic ? { kind: state.electronic.kind, bandLineCount: state.electronic.bandLineCount,
        bandPointCount: state.electronic.bandPointCount, dosCurveCount: state.electronic.dosCurveCount, dosPointCount: state.electronic.dosPointCount,
        energyUnits: state.electronic.energyUnits, energyReference: state.electronic.energyReference } : null };
  });
  evidence.ui.selectionElapsedMs = Date.now() - started;
  const graphRequests = evidence.ui.requestEvents.filter(item => item.event === 'request' && item.initialGraphPointerQuery === true);
  evidence.ui.graphPointerQueryCount = graphRequests.length;
  evidence.ui.graphPointerQuery = graphRequests.map(request => {
    const completion = evidence.ui.requestEvents.find(item => item.queryNumber === request.queryNumber
      && ['response', 'requestfailed'].includes(item.event));
    return { queryNumber: request.queryNumber, requestBytes: request.requestBytes,
      startedAfterSelectionMs: request.startedAtMs - started,
      completion: completion?.event ?? 'pending', elapsedMs: completion?.elapsedMs ?? null,
      httpStatus: completion?.status ?? null, failure: completion?.failure ?? null };
  });
  evidence.ui.graphAndArchiveRequests = evidence.ui.requestEvents.filter(item => item.event === 'request'
    && item.host === 'nomad-lab.eu').map(item => ({ stage: item.stage, method: item.method, path: item.path,
      requestBytes: item.requestBytes, initialGraphPointerQuery: item.initialGraphPointerQuery === true }));
  const graphEvents = evidence.ui.requestEvents.filter(item => item.host === 'nomad-lab.eu' && item.path.endsWith('/graph/query'));
  const graphPosts = graphEvents.filter(item => item.method === 'POST');
  const graphPostRequests = graphPosts.filter(item => item.event === 'request');
  const graphPostResponses = graphPosts.filter(item => item.event === 'response');
  evidence.ui.graphPhases = graphPostRequests.map((request, index) => ({ phase: index + 1, requestBytes: request.requestBytes,
    responseStatus: graphPostResponses[index]?.status ?? null, responseElapsedMs: graphPostResponses[index]?.elapsedMs ?? null,
    requestCompleted: graphPostResponses[index]?.status === 200 }));
  if (evidence.ui.terminal.viewerStatus === 'rendered' && evidence.ui.terminal.electronic?.bandPointCount > 0
    && evidence.ui.terminal.electronic?.dosPointCount > 0) {
    const bandsButton = page.locator('[data-view-mode="bands"]');
    assert.equal(await bandsButton.isDisabled(), false);
    await bandsButton.click();
    await page.waitForFunction(() => !document.querySelector('#electronic-plot')?.hidden, null, { timeout: 5_000 });
    const bandPng = await page.locator('#electronic-plot').screenshot();
    evidence.ui.bandGraph = { visible: await page.locator('#electronic-plot').isVisible(), pngSha256: sha256(bandPng),
      caption: (await page.locator('#electronic-caption').innerText()).slice(0, 280),
      series: await page.evaluate(() => { const item = window.__dataViewer.getState().electronic; return {
        bandLineCount: item.bandLineCount, bandPointCount: item.bandPointCount, energyUnits: item.energyUnits, energyReference: item.energyReference,
      }; }) };
    mkdirSync(renderDirectory, { recursive: true });
    const bandPngPath = path.join(renderDirectory, 'bands.png');
    writeFileSync(bandPngPath, bandPng);
    evidence.ui.bandGraph.pngPath = bandPngPath;
    evidence.ui.canvasPngSha256 = evidence.ui.bandGraph.pngSha256;
    assert.notEqual(evidence.ui.canvasPngSha256, evidence.ui.preSelectionCanvasSha256, 'the band graph pixels must differ from retained Water');
    const dosButton = page.locator('[data-view-mode="dos"]');
    assert.equal(await dosButton.isDisabled(), false);
    await dosButton.click();
    await page.waitForFunction(() => !document.querySelector('#dos-plot')?.hidden, null, { timeout: 5_000 });
    const dosPng = await page.locator('#dos-plot').screenshot();
    evidence.ui.dosGraph = { visible: await page.locator('#dos-plot').isVisible(), pngSha256: sha256(dosPng),
      series: await page.evaluate(() => { const item = window.__dataViewer.getState().electronic; return {
        dosCurveCount: item.dosCurveCount, dosPointCount: item.dosPointCount, energyUnits: item.energyUnits, energyReference: item.energyReference,
      }; }) };
    const dosPngPath = path.join(renderDirectory, 'dos.png');
    writeFileSync(dosPngPath, dosPng);
    evidence.ui.dosGraph.pngPath = dosPngPath;
  }
  if (candidateModules) {
    evidence.candidateOverlay.uiOutcome = evidence.ui.bandGraph?.visible && evidence.ui.dosGraph?.visible
      && evidence.ui.terminal.selectedSource === 'nomad-electronic' && evidence.ui.terminal.recordId === entryId
      ? 'loaded-bands-and-dos-rendered' : 'not-resolved';
    assert.equal(evidence.candidateOverlay.files['nomad-electronic.mjs'].servedCount, 1, 'the browser must load exactly the candidate NOMAD client module');
    assert.equal(evidence.ui.graphPointerQueryCount, 1, 'the selected entry must use exactly one Graph pointer query');
    assert.equal(evidence.ui.graphPointerQuery[0]?.httpStatus, 200, 'the Graph pointer query must receive a real HTTP response');
    assert.equal(graphPostRequests.length, 3, 'discovery, selected arrays and system geometry must each use one Graph request');
    assert.equal(graphPostResponses.length, 3, 'each bounded Graph phase must receive an HTTP response');
    assert.ok(evidence.ui.graphPhases.every(item => item.requestCompleted && item.requestBytes <= maxBytes), 'all three exact Graph phases must return HTTP 200 within the request body cap');
    assert.match(evidence.ui.terminal.title ?? '', new RegExp(expectedProgram.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    if (expectedFormula) assert.match(evidence.ui.terminal.title ?? '', new RegExp(expectedFormula.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
    assert.equal(evidence.candidateOverlay.uiOutcome, 'loaded-bands-and-dos-rendered', 'candidate UI must render the exact real source record and numeric bands/DOS');
  }
  if (evidence.ui.terminal.viewerStatus === 'rendered') {
    if (!evidence.ui.canvasPngSha256) {
      try { evidence.ui.canvasPngSha256 = sha256(await page.locator('#viewer-host canvas').first().screenshot()); } catch { evidence.ui.canvasPngSha256 = null; }
    }
  }
  evidence.ui.state = 'completed';
} catch (error) {
  evidence.ui.state = 'diagnostic-error'; evidence.ui.error = String(error?.message ?? error).slice(0, 300);
} finally {
  active = null; await cdp.detach().catch(() => {}); await browser.close();
  evidence.state = evidence.ui.state; save();
}
process.stdout.write(`${JSON.stringify({ state: evidence.state, directStatus: evidence.direct?.status ?? null,
  directElapsedMs: evidence.direct?.headersElapsedMs ?? evidence.direct?.elapsedMs ?? null,
  browserSelectionMs: evidence.ui.selectionElapsedMs ?? null, graphPointerQuery: evidence.ui.graphPointerQuery ?? [], requestEvents: evidence.ui.requestEvents.length,
  terminal: evidence.ui.terminal ?? null, error: evidence.ui.error ?? null, evidencePath }, null, 2)}\n`);
