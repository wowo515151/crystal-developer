import test, { beforeEach, afterEach, mock } from 'node:test';

// Advance the provider clock between independent fixtures. Within each test,
// shared pacing and backoff still use the real elapsed time.
const realNow = Date.now.bind(Date);
let fixtureOffset = 0;
beforeEach(() => { fixtureOffset += 120_000; mock.method(Date, 'now', () => realNow() + fixtureOffset); });
afterEach(() => mock.restoreAll());
import assert from 'node:assert/strict';
import { boundedFetch, DataSourceError } from '../dataviewer/clients/http.mjs';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import * as pubchem from '../dataviewer/clients/pubchem.mjs';
import { searchDatabases } from '../dataviewer/clients/index.mjs';
import { createBrowserResourceDiagnostics, sanitizeDiagnosticUrl } from '../scripts/browser-resource-diagnostics.mjs';

function fakePage() {
  const listeners = new Map();
  return {
    on(name, callback) {
      const callbacks = listeners.get(name) ?? [];
      callbacks.push(callback);
      listeners.set(name, callbacks);
      return this;
    },
    emit(name, value) { for (const callback of listeners.get(name) ?? []) callback(value); },
  };
}

test('browser resource diagnostic URLs discard credentials, query, fragment, and external paths', () => {
  assert.deepEqual(sanitizeDiagnosticUrl('https://user:secret@wowo515151.github.io/crystal-developer/assets/app.js?token=hidden#fragment',
    'https://wowo515151.github.io'), { scope: 'same-origin', pathname: '/crystal-developer/assets/app.js', pathnameTruncated: false });
  assert.deepEqual(sanitizeDiagnosticUrl('https://user:secret@cdn.example/private/module.js?key=hidden#fragment',
    'https://wowo515151.github.io'), { scope: 'external-origin', origin: 'https://cdn.example' });
  for (const value of ['data:text/plain,private-content', 'blob:https://wowo515151.github.io/private-id', 'file:///private/path']) {
    const safe = sanitizeDiagnosticUrl(value, 'https://wowo515151.github.io');
    assert.equal(safe.scope, 'opaque');
    assert.doesNotMatch(JSON.stringify(safe), /private-content|private-id|private\/path/u);
  }
  assert.deepEqual(sanitizeDiagnosticUrl('not a URL', 'https://wowo515151.github.io'), { scope: 'opaque', value: 'opaque:invalid-url' });
});

test('browser resource diagnostics retain every event kind through a request-failure burst', () => {
  const diagnostics = createBrowserResourceDiagnostics({ baseUrl: 'https://wowo515151.github.io/crystal-developer/', maxSamplesPerKind: 2 });
  const page = fakePage();
  const phase = diagnostics.attachPage(page);
  phase.setPhase('desktop');
  page.emit('response', { status: () => 404, url: () => 'https://wowo515151.github.io/crystal-developer/missing.json?token=hidden' });
  phase.setPhase('live-sources');
  for (let index = 0; index < 5; index++) {
    page.emit('requestfailed', { url: () => `https://cdn.example/private-${index}.js?secret=hidden`, failure: () => ({ errorText: 'net::ERR_ABORTED private text' }) });
  }
  phase.setPhase('workbench');
  page.emit('console', { type: () => 'error', location: () => ({ url: 'https://wowo515151.github.io/crystal-developer/workbench.mjs?private=hidden', lineNumber: 4, columnNumber: 9 }) });

  const result = diagnostics.snapshot();
  assert.deepEqual(result.counts, { httpErrors: 1, requestFailures: 5, consoleErrors: 1 });
  assert.equal(result.sampleLimitPerKind, 2);
  assert.equal(result.maximumSampleRecords, 6);
  assert.equal(result.samples.length, 4);
  assert.deepEqual(result.sampleOverflow, { httpErrors: 0, requestFailures: 3, consoleErrors: 0 });
  assert.equal(result.sampleOverflowTotal, 3);
  assert.equal(result.attachedPageCount, 1);
  assert.deepEqual(result.eventScope, { resourceDiagnostics: 'all-attached-pages', legacyConsoleErrors: 'desktop-page-only',
    requestFailureAndHttpErrorEventsMayReferToTheSameRequest: true });
  assert.equal(result.samples[0].phaseAtObservation, 'desktop');
  assert.equal(result.samples[0].url.pathname, '/crystal-developer/missing.json');
  assert.equal(result.samples[1].phaseAtObservation, 'live-sources');
  assert.deepEqual(result.samples[1].url, { scope: 'external-origin', origin: 'https://cdn.example' });
  assert.equal(result.samples[1].failureCategory, 'aborted');
  assert.ok(result.samples.some(item => item.type === 'console-error-location' && item.phaseAtObservation === 'workbench'));
  assert.doesNotMatch(JSON.stringify(result), /token=hidden|secret=hidden|private text|private=hidden/u);
  assert.throws(() => createBrowserResourceDiagnostics({ baseUrl: 'file:///tmp/page', maxSamplesPerKind: 1 }), /HTTP or HTTPS/u);
  assert.throws(() => createBrowserResourceDiagnostics({ baseUrl: 'https://example.test', maxSamplesPerKind: 17 }), /maxSamplesPerKind/u);
});

const response = (status, headers = {}) => new Response('', { status, headers });
const rejectHttp = (status, headers = {}, source = 'probe') => boundedFetch('https://data.example/endpoint', {
  source, allowedOrigins: ['https://data.example'], fetchImpl: async () => response(status, headers),
});

test('partial multi-source failure preserves rate-limit details for UI guidance', async () => {
  const results = await searchDatabases('Si', { sourceIds: ['optimade-alexandria', 'optimade-nomad'], fetchImpl: async url =>
    String(url).includes('alexandria') ? response(429, { 'retry-after': '45' })
      : new Response(JSON.stringify({ data: [] }), { headers: { 'content-type': 'application/json' } }),
  });
  assert.equal(results.errors.length, 1);
  assert.equal(results.errors[0].source, 'optimade-alexandria');
  assert.equal(results.errors[0].kind, 'rate-limit');
  assert.equal(results.errors[0].status, 429);
  assert.equal(results.errors[0].retryAfterMs, 45_000);
});

test('PubChem optional property enrichment does not hide a provider backoff response', async () => {
  let calls = 0;
  await assert.rejects(pubchem.search('water', { fetchImpl: async () => ++calls === 1
    ? new Response(JSON.stringify({ IdentifierList: { CID: [962] } }))
    : response(429, { 'retry-after': '12' }),
  }), error => error.kind === 'rate-limit' && error.retryAfterMs === 12_000);
  assert.equal(calls, 2);
});

test('429 rate limit carries valid Retry-After seconds and rate metadata', async () => {
  let calls = 0;
  await assert.rejects(boundedFetch('https://data.example/endpoint', {
    source: 'probe', allowedOrigins: ['https://data.example'],
    fetchImpl: async () => { calls++; return response(429, { 'retry-after': '7', 'ratelimit-limit': '100', 'ratelimit-remaining': '0' }); },
  }), (error) => {
    assert.ok(error instanceof DataSourceError);
    assert.equal(error.status, 429);
    assert.equal(error.kind, 'rate-limit');
    assert.equal(error.retryAfterMs, 7000);
    assert.equal(error.rateLimit.limit, 100);
    assert.equal(error.rateLimit.remaining, 0);
    assert.match(error.message, /rate limit reached.*retry after 7 seconds/u);
    return true;
  });
  assert.equal(calls, 1, 'a rate-limit response is reported without an automatic retry');
});

test('Retry-After accepts HTTP dates and rejects malformed values without a fabricated delay', async () => {
  const futureDate = new Date(Date.now() + 60_000).toUTCString();
  await assert.rejects(rejectHttp(429, { 'retry-after': futureDate }), (error) => {
    assert.equal(error.kind, 'rate-limit');
    assert.ok(error.retryAfterMs >= 58_000 && error.retryAfterMs <= 60_000);
    return true;
  });
  await assert.rejects(rejectHttp(429, { 'retry-after': 'tomorrow', 'ratelimit-reset': '-4' }), (error) => {
    assert.equal(error.kind, 'rate-limit');
    assert.equal(error.retryAfterMs, null);
    assert.match(error.message, /rate limit reached/u);
    return true;
  });
});

test('503 is temporary unless PubChem throttling headers specifically mark the requester blocked', async () => {
  await assert.rejects(rejectHttp(503, { 'retry-after': '3' }), (error) => {
    assert.equal(error.status, 503);
    assert.equal(error.kind, 'temporarily-unavailable');
    assert.equal(error.retryAfterMs, 3000);
    assert.match(error.message, /service temporarily unavailable/u);
    return true;
  });
  await assert.rejects(rejectHttp(503, {
    'x-throttling-control': 'Request Count status: Black (100%), Request Time status: Green (0%), Service status: Green (10%)',
  }, 'pubchem'), (error) => {
    assert.equal(error.kind, 'rate-limit');
    assert.equal(error.status, 503);
    assert.match(error.message, /rate limit reached/u);
    return true;
  });
});

test('authentication, access denial, and missing records have distinct error kinds', async () => {
  const expected = [[401, 'authentication', /authentication required/u], [403, 'access-denied', /access denied/u], [404, 'not-found', /record or endpoint not found/u]];
  for (const [status, kind, message] of expected) await assert.rejects(rejectHttp(status), (error) => {
    assert.equal(error.status, status);
    assert.equal(error.kind, kind);
    assert.match(error.message, message);
    if (status === 403) assert.doesNotMatch(error.message, /API key|key required/iu);
    return true;
  });
});

test('PubChem 3D miss uses the same CID 2D depiction once and marks its geometry nonphysical', async () => {
  const requests = [];
  const depiction = 'Zinc oxide 2D\nPubChem\n\n  2  1  0  0  0  0            999 V2000\n    0.0000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n    1.2000    0.0000    0.0000 Zn  0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0  0  0  0\nM  END\n$$$$\n';
  const loaded = await pubchem.load('3007857', { fetchImpl: async (url) => {
    requests.push(url);
    return requests.length === 1 ? response(404) : new Response(depiction, { headers: { 'content-type': 'chemical/x-mdl-sdfile' } });
  } });
  assert.equal(requests.length, 2);
  assert.match(requests[0], /cid\/3007857\/SDF\?record_type=3d$/u);
  assert.match(requests[1], /cid\/3007857\/SDF\?record_type=2d$/u);
  assert.equal(loaded.id, '3007857');
  assert.equal(loaded.source, 'pubchem');
  assert.equal(loaded.metadata.geometryDimension, 2);
  assert.equal(loaded.metadata.geometryType, 'PubChem 2D structure depiction');
  assert.match(loaded.metadata.coordinateUnits, /not physical 3D distances/u);
  assert.match(loaded.sourceUrl, /compound\/3007857$/u);
  assert.equal(loaded.data, depiction);
});

test('PubChem handles an explicit PUGREST.NotFound body as missing 3D and keeps the 2D fallback on the same CID', async () => {
  const requested = [];
  const loaded = await pubchem.load('3007857', { fetchImpl: async (url) => {
    requested.push(url);
    return requested.length === 1 ? new Response('PUGREST.NotFound') : new Response('ZnO 2D SDF');
  } });
  assert.equal(requested.length, 2);
  assert.equal(loaded.id, '3007857');
  assert.equal(loaded.metadata.geometryDimension, 2);
  assert.match(requested[1], /record_type=2d$/u);
});

test('PubChem does not fall back from 3D to 2D on an ambiguous network failure', async () => {
  let calls = 0;
  await assert.rejects(pubchem.load('3007857', { fetchImpl: async () => { calls++; throw new TypeError('Failed to fetch'); } }), error => {
    assert.equal(error.kind, 'network');
    assert.match(error.message, /connectivity and browser CORS causes cannot be distinguished/u);
    return true;
  });
  assert.equal(calls, 1);
});

test('PubChem 404 carrying Retry-After does not bypass the provider backoff with a 2D request', async () => {
  let calls = 0;
  await assert.rejects(pubchem.load('3007857', { fetchImpl: async () => { calls++; return response(404, { 'retry-after': '17' }); } }), error => {
    assert.equal(error.status, 404);
    assert.equal(error.retryAfterMs, 17_000);
    return true;
  });
  assert.equal(calls, 1, 'a 404 with provider backoff metadata must not trigger a second representation request');
});

test('PubChem does not make a 2D fallback request after throttling', async () => {
  let calls = 0;
  await assert.rejects(pubchem.load('3007857', { fetchImpl: async () => { calls++; return response(429, { 'retry-after': '17' }); } }), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.kind, 'rate-limit');
    assert.equal(error.retryAfterMs, 17_000);
    return true;
  });
  assert.equal(calls, 1, 'a throttle response must not trigger a second representation request');
});

test('PubChem 2D miss stays a visible missing-representation error for the same CID', async () => {
  let calls = 0;
  await assert.rejects(pubchem.load('962', { fetchImpl: async () => { calls++; return response(404); } }), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.kind, 'missing-conformer');
    assert.match(error.message, /3D conformer unavailable for CID 962/u);
    assert.match(error.message, /no retrievable 2D SDF record/u);
    return true;
  });
  assert.equal(calls, 2, 'only one 3D attempt and one same-CID 2D fallback are made');
});

test('generic network failures remain unclassified as rate limits and disclose uncertainty', async () => {
  await assert.rejects(boundedFetch('https://data.example/endpoint', {
    source: 'probe', allowedOrigins: ['https://data.example'], fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
  }), (error) => {
    assert.equal(error.kind, 'network');
    assert.equal(error.status, undefined);
    assert.equal(error.retryAfterMs, null);
    assert.match(error.message, /connectivity and browser CORS causes cannot be distinguished/u);
    return true;
  });
});

test('formula and identifier lookups omit unneeded optional space-group fields', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-mp']);
  let requested;
  await client.search('SiO2', { fetchImpl: async (url) => { requested = new URL(url); return new Response('{"data":[]}'); } });
  assert.doesNotMatch(requested.searchParams.get('response_fields'), /space_group_it_number/u);
  assert.doesNotMatch(requested.searchParams.get('response_fields'), /species_at_sites|cartesian_site_positions/u);
  await client.search('2244', { fetchImpl: async (url) => { requested = new URL(url); return new Response('{"data":[]}'); } });
  assert.doesNotMatch(requested.searchParams.get('response_fields'), /space_group_it_number/u);
});

test('NOMAD client retains the official OPTIMADE base path and appends one API version segment', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  let requested;
  await client.search('SiO2', { fetchImpl: async (url) => { requested = new URL(url); return new Response('{"data":[]}'); } });
  assert.equal(requested.origin, 'https://nomad-lab.eu');
  assert.equal(requested.pathname, '/prod/v1/optimade/v1/structures');
});

test('phase lookup requests Alexandria declared space-group extension only for phase identity', async () => {
  const client = createOptimadeClient(optimadeProviders['optimade-alexandria']);
  let requested;
  await client.search('diamond', { fetchImpl: async (url) => { requested = new URL(url); return new Response('{"data":[]}'); } });
  assert.match(requested.searchParams.get('filter'), /_alexandria_space_group=227/u);
  assert.match(requested.searchParams.get('response_fields'), /_alexandria_space_group/u);
  assert.doesNotMatch(requested.searchParams.get('response_fields'), /space_group_it_number/u);
});
