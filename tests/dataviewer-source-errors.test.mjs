import test from 'node:test';
import assert from 'node:assert/strict';
import { boundedFetch, DataSourceError } from '../dataviewer/clients/http.mjs';
import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import * as pubchem from '../dataviewer/clients/pubchem.mjs';
import { searchDatabases } from '../dataviewer/clients/index.mjs';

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

test('PubChem 3D SDF 404 is reported as a missing conformer, not a source outage', async () => {
  await assert.rejects(pubchem.load('962', { fetchImpl: async () => response(404) }), (error) => {
    assert.equal(error.status, 404);
    assert.equal(error.kind, 'missing-conformer');
    assert.match(error.message, /3D conformer unavailable for CID 962/u);
    return true;
  });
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
