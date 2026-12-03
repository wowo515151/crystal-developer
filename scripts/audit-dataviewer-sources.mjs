import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

// This guard intentionally runs before loading Playwright or opening a browser.
assertHostedEnvironment();
assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true', 'source audit requires hosted execution authorization');
const { chromium } = await import('playwright');

const pagesUrl = new URL(process.env.PAGES_URL ?? 'https://wowo515151.github.io/crystal-developer/');
assert.equal(pagesUrl.origin, 'https://wowo515151.github.io', 'audit is pinned to the published Pages origin');
assert.equal(pagesUrl.pathname.replace(/\/$/u, ''), '/crystal-developer', 'audit is pinned to the project Pages path');
const appUrl = new URL('dataviewer/', pagesUrl);
const reportPath = path.resolve('source-audit-evidence/report.json');
const privatePath = path.resolve('.runtime/source-audit-delivery.json');
const clientRevision = process.env.AUDIT_CLIENT_REVISION ?? 'published';
assert.ok(['published', 'checkout'].includes(clientRevision), 'unsupported client audit revision');
const headerNames = new Set(['access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers',
  'access-control-expose-headers', 'access-control-request-method', 'access-control-request-headers',
  'origin', 'retry-after', 'location', 'content-type', 'date', 'server', 'via',
  'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-rate-limit-limit',
  'x-rate-limit-remaining', 'x-throttling-control', 'x-request-id', 'request-id', 'cf-ray']);
const origins = {
  pubchem: ['https://pubchem.ncbi.nlm.nih.gov'],
  'rcsb-pdb': ['https://search.rcsb.org', 'https://files.rcsb.org', 'https://data.rcsb.org'],
  cod: ['https://www.crystallography.net'],
  'optimade-aflow': ['https://aflow.org'], 'optimade-alexandria': ['https://alexandria.icams.rub.de'],
  'optimade-cod': ['https://www.crystallography.net'], 'optimade-jarvis': ['https://jarvis.nist.gov'],
  'optimade-nomad': ['https://nomad-lab.eu'], 'optimade-oqmd': ['https://oqmd.org'],
  'optimade-mp': ['https://optimade.materialsproject.org'],
  'materials-cloud-mc3d-pbesol-v2': ['https://optimade.materialscloud.org'],
  'materials-cloud-mc3d-pbe-v1': ['https://optimade.materialscloud.org'],
  'optimade-odbx-gnome': ['https://optimade-gnome.odbx.science'],
  'optimade-odbx-misc': ['https://optimade-misc.odbx.science'],
  'optimade-matterverse': ['https://optimade.matterverse.ai'],
  'optimade-anyterial-altermagnets': ['https://altermagnets.anyterial.se'],
  'nomad-electronic': ['https://nomad-lab.eu'],
  'materials-cloud-electron-density': ['https://wowo515151.github.io'],
  'archived-orbital-fields': ['https://wowo515151.github.io'],
  'materials-cloud-nio-spin-projectors': ['https://wowo515151.github.io'],
};
const plan = {
  pubchem: [{ query: 'Water' }, { query: 'aspirin' }],
  'rcsb-pdb': [{ query: '1CRN' }, { query: '4HHB' }, { query: 'hemoglobin', broadText: true }],
  cod: [{ query: 'SiO2' }, { query: 'quartz' }, { query: '9008565' }],
  'optimade-aflow': [{ query: 'Si' }, { query: 'SiO2' }],
  'optimade-alexandria': [{ query: 'Si' }, { query: 'SiO2' }],
  'optimade-cod': [{ query: 'Si' }, { query: 'SiO2' }],
  'optimade-jarvis': [{ query: 'Si' }, { query: 'SiO2' }],
  'optimade-nomad': [{ query: 'Si' }, { query: 'SiO2' }],
  'optimade-oqmd': [{ query: 'Si' }, { query: 'SiO2' }],
  'optimade-mp': [{ query: 'Si' }, { query: 'SiO2' }],
  'materials-cloud-mc3d-pbesol-v2': [{ query: 'Si' }, { query: 'SiO2' }],
  'materials-cloud-mc3d-pbe-v1': [{ query: 'P2Zn' }],
  'optimade-odbx-gnome': [{ query: 'CsS6Zr3' }],
  'optimade-odbx-misc': [{ query: 'Ge2Li2O5' }],
  'optimade-matterverse': [{ query: 'B2O4Pd' }],
  // CrSb is one of the provider's documented altermagnet examples. This is a
  // single finite formula query; prior discovery failed without an HTTP reply.
  'optimade-anyterial-altermagnets': [{ query: 'CrSb' }],
  'nomad-electronic': [{ query: 'Si' }, { query: 'Al2O3' }],
  'materials-cloud-electron-density': [{ query: 'Al' }, { query: 'Al2O3' }],
  'archived-orbital-fields': [{ query: 'water' }],
  'materials-cloud-nio-spin-projectors': [{ query: 'NiO' }],
};
const evidence = { schema: 1, state: 'running', startedAt: new Date().toISOString(), pagesUrl: appUrl.href,
  workflowIdentity: { repository: process.env.GITHUB_REPOSITORY ?? null, ref: process.env.GITHUB_REF ?? null,
    checkoutCommit: process.env.GITHUB_SHA ?? null, runId: process.env.GITHUB_RUN_ID ?? null, attempt: process.env.GITHUB_RUN_ATTEMPT ?? null },
  publishedSiteIdentity: null, clientRevision,
  sourceCatalogue: [], audits: [], deferredUiRemovalCandidates: [], browserErrors: [],
  notes: ['Hosted observations only; transient provider failures do not prove permanent unavailability.',
    'No-match, CORS, HTTP, timeout, and rate-limit outcomes are kept distinct.',
    'No API keys are supplied, no provider data are retained, and no catalogue row is changed.',
    'Deferred entries are review candidates for selectable-UI removal, not automatic removals.',
    'Real-source evidence does not inject a mocked 429; UI rate-limit messaging can be verified separately with a controlled fixture.'],
  auto51Handoff: { state: 'authorized_scope_technical_evidence_pending', specDevelopmentReady: true, requiresExplicitApproval: false,
    note: 'The current DataViewer upgrade is authorized. Source evidence and hosted acceptance remain technical gates; original CrystalDeveloper R2 work remains deferred.' } };
let browser, context, page, active;

function short(value, limit = 500) { return String(value ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ').slice(0, limit); }
function boundedHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).filter(([key]) => headerNames.has(key.toLowerCase()))
    .map(([key, value]) => [key.toLowerCase(), short(value, 220)]));
}
function safeUrl(input) {
  try { const url = new URL(input); return `${url.origin}${url.pathname}${url.search}`.slice(0, 1200); }
  catch { return short(input, 1200); }
}
function matchesProvider(id, url) {
  try { return origins[id]?.includes(new URL(url).origin) ?? false; } catch { return false; }
}
function hasThrottleSignal(headers = {}) {
  return /\b(?:red|yellow|orange|throttled|exceeded|over[ -]?limit)\b/iu.test(headers['x-throttling-control'] ?? '');
}
function save() {
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify(evidence, null, 2) + '\n');
  mkdirSync(path.dirname(privatePath), { recursive: true });
  writeFileSync(privatePath, JSON.stringify({ schema: 1, state: evidence.state, generatedAt: new Date().toISOString(),
    run: { repository: process.env.GITHUB_REPOSITORY ?? null, ref: process.env.GITHUB_REF ?? null,
      commit: process.env.GITHUB_SHA ?? null, runId: process.env.GITHUB_RUN_ID ?? null, attempt: process.env.GITHUB_RUN_ATTEMPT ?? null },
    sourceFindings: evidence.audits, deferredUiRemovalCandidates: evidence.deferredUiRemovalCandidates,
    auto51Handoff: evidence.auto51Handoff,
    approval: 'The current DataViewer upgrade is authorized; technical source evidence and hosted acceptance remain pending. Original CrystalDeveloper R2 work remains deferred.' }, null, 2) + '\n');
}

async function metadataProbe(sourceId, request) {
  if (!request) return { state: 'not_available', reason: 'no matching browser request was observed' };
  let url;
  try { url = new URL(request.url); } catch { return { state: 'not_available', reason: 'invalid observed request URL' }; }
  if (url.protocol !== 'https:' || !origins[sourceId]?.includes(url.origin)) return { state: 'not_run', reason: 'origin is not allowlisted' };
  if (request.status === 429 || request.responseHeaders?.['retry-after'])
    return { state: 'skipped', reason: 'rate-limit/backoff response observed; no extra request sent' };
  const method = ['POST', 'OPTIONS'].includes(request.method) ? request.method : 'GET';
  const body = method === 'POST' && typeof request.postData === 'string' && request.postData.length <= 4096 ? request.postData : undefined;
  const headers = {};
  if (request.requestHeaders?.accept) headers.accept = request.requestHeaders.accept.slice(0, 160);
  if (body !== undefined) headers['content-type'] = request.requestHeaders?.['content-type']?.slice(0, 120) ?? 'application/json';
  if (method === 'OPTIONS') {
    headers.origin = pagesUrl.origin;
    for (const key of ['access-control-request-method', 'access-control-request-headers']) {
      if (request.requestHeaders?.[key]) headers[key] = request.requestHeaders[key].slice(0, 160);
    }
  }
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 9_000);
  const result = { state: 'network_error', method, url: safeUrl(url.href), timeoutMs: 9_000 };
  try {
    const response = await fetch(url.href, { method, headers, body, redirect: 'manual', signal: controller.signal });
    result.state = 'response'; result.status = response.status; result.statusText = short(response.statusText, 100);
    result.headers = boundedHeaders(Object.fromEntries(response.headers.entries()));
    const location = response.headers.get('location');
    if (location) { try { result.redirectOrigin = new URL(location, url).origin; } catch { result.redirectOrigin = 'invalid'; } }
    try { await response.body?.cancel(); } catch {}
  } catch (error) { result.error = short(`${error?.name ?? 'Error'}: ${error?.message ?? error}`, 350); }
  finally { clearTimeout(timer); }
  return result;
}

function classify(observation) {
  const statuses = observation.requests.map(item => item.status).filter(Number.isInteger);
  const retryAfter = observation.requests.some(item => Boolean(item.responseHeaders?.['retry-after']));
  const throttleSignal = observation.requests.some(item => hasThrottleSignal(item.responseHeaders ?? {}));
  if (throttleSignal) return 'provider_throttle_signal_observed';
  if (statuses.includes(429) || retryAfter) return 'rate_limited_backoff_observed';
  if (statuses.some(code => code === 401 || code === 403)) return 'http_auth_or_forbidden';
  if (statuses.includes(404)) return 'http_404_endpoint_or_record';
  if (statuses.some(code => code >= 500)) return 'http_server_error';
  if (observation.result?.state === 'loaded_and_rendered') return 'loaded_and_rendered';
  if (observation.result?.state === 'record_load_failed') return 'record_load_failed';
  if (observation.result?.state === 'no_matches') return 'no_matches';
  const failures = observation.requests.map(item => item.failure ?? '').join(' ');
  if (/timeout|timed out/iu.test(failures) || /timed out|TimeoutError/iu.test([observation.result?.error, ...(observation.result?.aggregateErrors ?? [])].join(' '))) return 'timeout';
  if (failures || observation.result?.state === 'error') return 'browser_network_or_client_error';
  return 'audit_interaction_error';
}

async function runCase(sourceId, test) {
  const observation = { sourceId, query: test.query, broadText: Boolean(test.broadText), requests: [], consoleErrors: [], pageErrors: [], startedAt: new Date().toISOString() };
  active = observation;
  try {
    observation.result = await page.evaluate(async ({ sourceId, query, broadText }) => {
      const moduleUrl = new URL('clients/index.mjs', location.href);
      moduleUrl.search = new URL(document.querySelector('script[type=module][src]').src).search;
      const api = await import(moduleUrl);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new DOMException('audit request timed out', 'TimeoutError')), 90_000);
      try {
        const results = await api.searchDatabases(query, { sourceIds: [sourceId], signal: controller.signal, broadText });
        const related = broadText ? results.relatedResults ?? [] : [];
        if (!results.length && !related.length) return { state: 'no_matches', errors: (results.errors ?? []).map(item => String(item.error).slice(0, 500)) };
        const selected = results[0] ?? related[0];
        const record = await api.loadStructure(sourceId, selected.id, { signal: controller.signal });
        if (!record || typeof record.data !== 'string' || !record.data.trim()) throw new Error('empty structure payload');
        const state = await window.__dataViewer.loadRecord(record);
        const rendered = state?.status === 'rendered' && Number(state.atomCount) > 0 && state.selectedSource === sourceId;
        return { state: rendered ? 'loaded_and_rendered' : 'record_load_failed', resultCount: results.length, relatedCount: related.length, matchType: selected.matchType ?? null,
          recordId: String(selected.id).slice(0, 120), title: String(selected.title ?? '').slice(0, 240), format: selected.format ?? null,
          sourceUrl: String(record.sourceUrl ?? '').slice(0, 700), atomCount: Number(state?.atomCount ?? 0),
          viewerStatus: state?.status ?? null, errors: (results.errors ?? []).map(item => String(item.error).slice(0, 500)) };
      } catch (error) {
        return { state: 'error', error: `${error?.name ?? 'Error'}: ${String(error?.message ?? error).slice(0, 700)}`,
          aggregateErrors: Array.isArray(error?.errors) ? error.errors.slice(0, 4).map(item => String(item?.message ?? item).slice(0, 300)) : [] };
      } finally { clearTimeout(timer); }
    }, { sourceId, query: test.query, broadText: Boolean(test.broadText) });
  } catch (error) { observation.result = { state: 'automation_error', error: short(error?.message ?? error, 900) }; }
  finally {
    active = null;
    observation.requests = observation.requests.map(({ _request, ...item }) => item);
    observation.finishedAt = new Date().toISOString();
  }
  observation.outcome = classify(observation);
  observation.corsAssessment = 'not_indicated';
  const browserFailure = observation.requests.some(item => item.failure || [401, 403, 404, 429].includes(item.status) || item.status >= 500)
    || observation.result?.state === 'error';
  if (browserFailure && !observation.requests.some(item => item.status === 429 || item.responseHeaders?.['retry-after']
    || hasThrottleSignal(item.responseHeaders ?? {}))) {
    const request = observation.requests.find(item => item.failure || item.status >= 400) ?? observation.requests.find(item => item.status === null);
    observation.nodeProbe = await metadataProbe(sourceId, request);
    const browserMessage = [...observation.consoleErrors, ...observation.requests.map(item => item.failure ?? '')].join(' ');
    const acaOrigin = observation.nodeProbe.headers?.['access-control-allow-origin'];
    const nodeSuccess = Number(observation.nodeProbe.status) >= 200 && Number(observation.nodeProbe.status) < 300;
    const noBrowserHttpResponse = observation.requests.some(item => item.failure && !Number.isInteger(item.status));
    if (observation.nodeProbe.status === 429 || observation.nodeProbe.headers?.['retry-after']) observation.outcome = 'rate_limited_backoff_observed';
    else if (hasThrottleSignal(observation.nodeProbe.headers ?? {})) observation.outcome = 'provider_throttle_signal_observed';
    else if (observation.nodeProbe.status === 401 || observation.nodeProbe.status === 403) observation.outcome = 'http_auth_or_forbidden';
    else if (observation.nodeProbe.status === 404) observation.outcome = 'http_404_endpoint_or_record';
    else if (Number(observation.nodeProbe.status) >= 500) observation.outcome = 'http_server_error';
    if (/cors|cross-origin|access-control/iu.test(browserMessage) || (noBrowserHttpResponse && nodeSuccess && ![pagesUrl.origin, '*'].includes(acaOrigin))) {
      observation.corsAssessment = 'browser_cors_failure_supported_by_direct_http_probe';
    } else if (/cors|cross-origin|access-control/iu.test(browserMessage)) observation.corsAssessment = 'browser_cors_error_observed';
    else observation.corsAssessment = 'direct_http_probe_compared';
  } else if (['rate_limited_backoff_observed', 'provider_throttle_signal_observed'].includes(observation.outcome)) {
    observation.nodeProbe = { state: 'skipped', reason: 'no extra call after provider rate-limit/backoff response' };
  }
  return observation;
}

function sourceRecommendation(cases) {
  const loaded = cases.filter(item => item.outcome === 'loaded_and_rendered').length;
  const rateLimited = cases.some(item => ['rate_limited_backoff_observed', 'provider_throttle_signal_observed'].includes(item.outcome));
  const cors = cases.some(item => item.corsAssessment?.startsWith('browser_cors'));
  const access = cases.some(item => item.outcome === 'http_auth_or_forbidden');
  const hardErrors = cases.filter(item => !['loaded_and_rendered', 'no_matches', 'rate_limited_backoff_observed'].includes(item.outcome));
  if (loaded && rateLimited) return 'working_with_rate_limit_observation_review_backoff';
  if (loaded && hardErrors.length) return 'working_with_partial_failures_review_errors';
  if (loaded) return 'keep_observed_working';
  if (rateLimited) return 'rate_limited_observation_keep_pending_later_review';
  if (cors) return 'investigate_browser_cors_before_remove_decision';
  if (access) return 'review_access_or_key_policy_before_remove_decision';
  if (cases.length && cases.every(item => item.outcome === 'no_matches')) return 'endpoint_reachable_but_sample_queries_returned_no_matches';
  return 'insufficient_success_evidence_review_before_remove_decision';
}

try {
  browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
  context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: false });
  page = await context.newPage();
  if (clientRevision === 'checkout') {
    // Execute only reviewed first-party client files from this workflow checkout
    // in the hosted browser. No remote module acquisition or redirect bypass.
    const clientFiles = new Set(['index.mjs', 'http.mjs', 'query.mjs', 'pubchem.mjs', 'rcsb.mjs', 'cod.mjs', 'optimade.mjs', 'nomad-electronic.mjs', 'field-library.mjs']);
    await page.route(`${pagesUrl.origin}/crystal-developer/dataviewer/clients/*.mjs*`, async route => {
      const filename = new URL(route.request().url()).pathname.split('/').pop();
      assert.ok(clientFiles.has(filename), 'candidate client file must be allowlisted');
      await route.fulfill({ status: 200, contentType: 'text/javascript', body: readFileSync(path.resolve('dataviewer/clients', filename), 'utf8') });
    });
    await page.route(`${pagesUrl.origin}/crystal-developer/dataviewer/sources.json*`, async route => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: readFileSync(path.resolve('dataviewer/sources.json'), 'utf8') });
    });
  }
  page.on('request', request => {
    if (!active || !matchesProvider(active.sourceId, request.url()) || active.requests.length >= 25) return;
    const body = request.postData();
    active.requests.push({ url: safeUrl(request.url()), method: request.method(), postData: body && body.length <= 4096 ? body : null,
      requestHeaders: boundedHeaders(request.headers()), status: null, responseHeaders: {}, failure: null, _request: request });
  });
  page.on('response', response => {
    const item = active?.requests.find(candidate => candidate._request === response.request());
    if (item) { item.status = response.status(); item.responseHeaders = boundedHeaders(response.headers()); }
  });
  page.on('requestfailed', request => {
    const item = active?.requests.find(candidate => candidate._request === request);
    if (item) item.failure = short(request.failure()?.errorText ?? 'request failed', 300);
  });
  page.on('console', message => {
    if (active && message.type() === 'error' && active.consoleErrors.length < 8) active.consoleErrors.push(short(message.text(), 500));
  });
  page.on('pageerror', error => {
    const issue = { message: short(error.message, 500), at: new Date().toISOString() };
    if (active) active.pageErrors.push(issue); else evidence.browserErrors.push(issue);
  });
  await page.goto(appUrl.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.locator('#source-list [data-source-id="pubchem"]').waitFor({ state: 'visible', timeout: 25_000 });
  await page.waitForFunction(() => Boolean(window.__dataViewer?.getState()), null, { timeout: 20_000 });
  const siteMetadata = await page.evaluate(async () => {
    const response = await fetch('./sources.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`source catalogue HTTP ${response.status}`);
      return { families: (await response.json()).families ?? [], release: await fetch('../site-release.json', { cache: 'no-store' }).then(result => result.ok ? result.json() : null) };
  });
  const { families: catalogue, release } = siteMetadata;
  const registry = await page.evaluate(async () => {
    const moduleUrl = new URL('./clients/index.mjs', location.href);
    moduleUrl.search = new URL(document.querySelector('script[type=module][src]').src).search;
    const { sources } = await import(moduleUrl);
    return sources.map(({ id, supported, available, unavailableReason, capabilities }) => ({ id, supported, available, unavailableReason, capabilities }));
  });
  evidence.sourceVisibility = { registry, visibleIds: await page.locator('#source-list [data-source-id]').evaluateAll(rows => rows.map(row => row.dataset.sourceId)) };
  const implemented = catalogue.filter(item => item.status === 'implemented');
  const deferred = catalogue.filter(item => item.status !== 'implemented');
  const plannedIds = Object.keys(plan).sort();
  const implementedIds = implemented.map(item => item.id).sort();
  assert.deepEqual(plannedIds, implementedIds, 'audit plan and published implemented-source catalogue differ');
  assert.equal(deferred.length, 6, 'expected six deferred catalogue rows; review audit plan if the catalogue changed');
  evidence.sourceCatalogue = catalogue.map(({ id, name, kind, status, apiKey, endpoint, access, terms, limitations }) =>
    ({ id, name, kind, status, apiKey, endpoint, access, terms, limitations }));
  evidence.publishedSiteIdentity = release?.source ? { url: pagesUrl.href, repository: release.source.repository ?? null,
    ref: release.source.ref ?? null, commit: release.source.commit ?? null, workflowRunId: release.source.workflowRunId ?? null,
    workflowRunAttempt: release.source.workflowRunAttempt ?? null } : { url: pagesUrl.href, state: 'site-release-metadata-unavailable' };
  evidence.deferredUiRemovalCandidates = deferred.map(item => ({ id: item.id, name: item.name, apiKey: item.apiKey,
    reason: item.limitations, candidate: 'remove_from_selectable_source_ui_after_manager_review', tested: false }));
  save();

  for (const source of implemented) {
    if (clientRevision === 'published' && registry.find(item => item.id === source.id)?.available === false) {
      evidence.audits.push({ id: source.id, name: source.name, currentStatus: source.status, cases: [],
        recommendation: 'not_requested_unavailable_in_published_ui',
        reason: registry.find(item => item.id === source.id)?.unavailableReason });
      save();
      continue;
    }
    const cases = [];
    const tests = plan[source.id] ?? [];
    let backoffObserved = false;
    for (const [index, test] of tests.entries()) {
      if (backoffObserved) {
        cases.push({ sourceId: source.id, query: test.query, outcome: 'skipped_after_rate_limit_no_retry',
          reason: 'A prior query returned 429, Retry-After, or an explicit throttle signal; further calls to this provider were suppressed.',
          successfulRender: false, rateLimitDetected: true, requests: [] });
        evidence.audits = evidence.audits.filter(item => item.id !== source.id);
        evidence.audits.push({ id: source.id, name: source.name, currentStatus: source.status, apiKey: source.apiKey,
          cases, recommendation: sourceRecommendation(cases) });
        save();
        continue;
      }
      const observation = await runCase(source.id, test);
      cases.push(observation);
      backoffObserved = ['rate_limited_backoff_observed', 'provider_throttle_signal_observed'].includes(observation.outcome);
      evidence.audits = evidence.audits.filter(item => item.id !== source.id);
      evidence.audits.push({ id: source.id, name: source.name, currentStatus: source.status, apiKey: source.apiKey,
        cases, recommendation: sourceRecommendation(cases) });
      save();
      // Space independent provider searches/loads to avoid inducing throttle responses.
      if (!backoffObserved && index < tests.length - 1) await new Promise(resolve => setTimeout(resolve, 1_500));
    }
  }
  const allCases = evidence.audits.flatMap(item => item.cases);
  evidence.summary = { catalogueRows: catalogue.length, implementedRows: implemented.length, deferredRows: deferred.length,
    plannedQueryCases: Object.values(plan).reduce((sum, cases) => sum + cases.length, 0),
    attemptedQueryCases: allCases.filter(item => !String(item.outcome).startsWith('skipped_')).length,
    skippedAfterBackoff: allCases.filter(item => item.outcome === 'skipped_after_rate_limit_no_retry').length,
    renderedRecords: allCases.filter(item => item.outcome === 'loaded_and_rendered').length,
    rateLimitOrBackoffObservations: allCases.filter(item => ['rate_limited_backoff_observed', 'provider_throttle_signal_observed'].includes(item.outcome)).length,
    corsInvestigations: allCases.filter(item => item.corsAssessment?.startsWith('browser_cors')).length };
  if (clientRevision === 'published' && registry.some(source => source.available === false)) {
    const retained = registry.filter(source => source.supported && source.available !== false).map(source => source.id);
    assert.deepEqual([...evidence.sourceVisibility.visibleIds].sort(), retained.filter(id => registry.find(item => item.id === id)?.capabilities?.includes('structure')).sort(), 'published selector must contain only available implemented sources');
    evidence.retainedSourceVerification = retained.map(id => ({ id, rendered: evidence.audits.find(source => source.id === id)?.cases.some(item => item.outcome === 'loaded_and_rendered') ?? false }));
    assert.ok(evidence.retainedSourceVerification.every(source => source.rendered), 'every retained source must load and render a real record in this final audit');
  }
  evidence.state = 'completed_observation';
  evidence.finishedAt = new Date().toISOString();
  evidence.auto51Handoff = { state: 'authorized_scope_technical_evidence_pending', specDevelopmentReady: true, requiresExplicitApproval: false,
    note: 'The current DataViewer upgrade is authorized. Source evidence and hosted acceptance remain technical gates; original CrystalDeveloper R2 work remains deferred.' };
  save();
} catch (error) {
  evidence.state = 'audit_setup_or_application_error';
  evidence.fatalError = short(`${error?.name ?? 'Error'}: ${error?.message ?? error}`, 1_200);
  evidence.finishedAt = new Date().toISOString();
  save();
  throw error;
} finally {
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
}
