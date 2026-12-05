import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import worker, { assertLeaseSignalActive, createExpiringLeasePool } from '../dataviewer/server/iochem-spatial.mjs';
import { iochemSpatialFields } from '../dataviewer/clients/iochem-spatial.mjs';
import { resolveQuery, resultScore } from '../dataviewer/clients/query.mjs';
import { iochemExportSourceMetadata } from '../scripts/iochem-export-evidence.mjs';
import { loadOrbitalField } from '../dataviewer/orbitals/library.mjs';

const ORIGIN = 'https://wowo515151.github.io';
const API = 'https://iochem-bd.bsc.es/browse/server/api';
const API_PATH = '/browse/server/api';
const ITEM = '000010270';
// This harness UUID is synthetic; the two embedded bitstream rows below are copied from the retained real ORIGINAL-bundle HAL response.
const ITEM_UUID = '5cddc6ea-9f58-4e5b-b98b-08a39f07d368';
const BUNDLE_UUID = '3750d3c0-0012-46d3-8770-1457884d9ccc';
const OUTPUT_UUID = 'fba39b63-b000-4fca-b141-6dbb4bc6ce6a';
const DENSITY_UUID = '870788fa-6055-4ecc-b24d-bee1b36e7b0e';

test('ioChem export metadata is read from the actual field-level bundle shape', () => {
  const orbital = { schema: 'crystal-developer.volume-field.v1', dataset: { source: { id: ITEM, entryUuid: ITEM_UUID } },
    field: { id: 'source-mo-57', quantity: 'orbital', evaluator: { sourceIndex: 57 } }, originalText: 'CUBE orbital field' };
  assert.deepEqual(iochemExportSourceMetadata(orbital), { quantity: 'orbital', sourceSampling: null, sourceDownload: null });

  const sourceSampling = { sourceDimensions: [153, 143, 105], displayDimensions: [77, 72, 53], displayedVoxelCount: 293832, scalarValuesUnchanged: true };
  const sourceDownload = { itemId: ITEM, entryUuid: ITEM_UUID, compressedSHA256: 'a'.repeat(64), providerChecksumVerified: true,
    sourceUrl: 'https://iochem-bd.bsc.es/browse/handle/100/7732' };
  const density = { schema: 'crystal-developer.volume-field.v1', dataset: { source: { id: ITEM, entryUuid: ITEM_UUID } },
    field: { id: 'source-density-grid', quantity: 'electron-density', sourceSampling, sourceDownload }, originalText: 'CUBE density field' };
  assert.deepEqual(iochemExportSourceMetadata(density), { quantity: 'electron-density', sourceSampling, sourceDownload });
  assert.throws(() => iochemExportSourceMetadata({ ...density, field: { ...density.field, sourceSampling: undefined } }), /must retain its source sampling/u);
  assert.throws(() => iochemExportSourceMetadata({ ...orbital, field: { ...orbital.field, sourceSampling } }), /cannot claim density sampling/u);
});

const checksumDigest = async (algorithm, data) => {
  if (String(algorithm).toUpperCase() === 'MD5') return createHash('md5').update(Buffer.from(data)).digest().buffer.slice(0);
  return webcrypto.subtle.digest(algorithm, data);
};

const bitstreams = [
  { name: '000010270-Density.cube.gz', uuid: DENSITY_UUID, sizeBytes: 10314028,
    checkSum: { checkSumAlgorithm: 'MD5', value: '51c52feded28ccc6e0fc42feb8fc2ec9' },
    _links: { content: { href: `${API}/core/bitstreams/${DENSITY_UUID}/content` } } },
  { name: '000010270.out.gz', uuid: OUTPUT_UUID, sizeBytes: 717603,
    checkSum: { checkSumAlgorithm: 'MD5', value: 'f662bfa21f1092d2e7d32986af7667b2' },
    _links: { content: { href: `${API}/core/bitstreams/${OUTPUT_UUID}/content` } } },
];
const item = { uuid: ITEM_UUID, name: ITEM, handle: '100/7732', inArchive: true, metadata: {
  'dc.title': [{ value: 'PubChem entry 000010270' }], 'cml.formula.generic': [{ value: 'C15H24' }],
  'dc.relation.ispartof': [{ value: '10.19061/iochem-bd-6-3' }],
} };
const itemEnvelope = { _embedded: { indexableObject: item } };
const liveSearchFixture = JSON.parse(await readFile(fileURLToPath(new URL('./fixtures/iochem-search-result-C15H24.json', import.meta.url)), 'utf8'));

class FakeLeaseClock {
  time = 1_000;
  nextId = 1;
  timers = new Map();
  now = () => this.time;
  schedule = (callback, delay) => { const id = this.nextId++; this.timers.set(id, { callback, at: this.time + delay }); return id; };
  cancel = id => this.timers.delete(id);
  jumpWithoutCallbacks(ms) { this.time += ms; }
  advanceRunningCallbacks(ms) {
    const target = this.time + ms;
    for (;;) {
      const due = [...this.timers.entries()].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      this.timers.delete(id);
      this.time = timer.at;
      timer.callback();
    }
    this.time = target;
  }
}

test('expired owner leases abort abandoned fetches, recover after grace, and cannot release a newer owner', async () => {
  const clock = new FakeLeaseClock();
  const pool = createExpiringLeasePool({ limit: 1, deadlineMs: 12_000, cleanupGraceMs: 2_000,
    now: clock.now, schedule: clock.schedule, cancel: clock.cancel });
  const abandoned = pool.acquire();
  assert.ok(abandoned);
  let fetchAbortObserved = false;
  // This stand-in models an execution context that disappears before fetch's
  // promise settles; only its signal listener remains observable.
  const neverSettlingFetch = new Promise(() => abandoned.signal.addEventListener('abort', () => { fetchAbortObserved = true; }, { once: true }));
  void neverSettlingFetch;
  assert.equal(pool.acquire(), null, 'an unexpired request retains its slot');
  clock.jumpWithoutCallbacks(12_000); // Simulate a suspended isolate that did not run the deadline callback.
  assert.throws(() => abandoned.assertActive(), { name: 'AbortError' }, 'a resumed owner must enforce its own deadline even without a timer callback');
  assert.equal(fetchAbortObserved, true, 'resumption aborts the old fetch signal');
  assert.equal(pool.acquire(), null, 'the cleanup grace still protects an immediately overlapping request');
  clock.jumpWithoutCallbacks(2_000);
  const current = pool.acquire();
  assert.ok(current, 'the first request after deadline plus grace sweeps and recovers the stale slot');
  assert.equal(pool.activeCount, 1);
  abandoned.release();
  assert.equal(pool.activeCount, 1, 'a late old finally cannot clear the newer owner\'s token');
  current.release();
  assert.equal(pool.activeCount, 0);
});

test('lease pools preserve configured concurrency and parent-abort cleanup without counter underflow', () => {
  const clock = new FakeLeaseClock();
  const pool = createExpiringLeasePool({ limit: 4, deadlineMs: 12_000, cleanupGraceMs: 2_000,
    now: clock.now, schedule: clock.schedule, cancel: clock.cancel });
  const owners = Array.from({ length: 4 }, () => pool.acquire());
  assert.ok(owners.every(Boolean));
  assert.equal(pool.acquire(), null, 'the existing four-request upstream ceiling remains enforced');
  owners[1].abort();
  assert.equal(owners[1].signal.aborted, true);
  clock.jumpWithoutCallbacks(2_000);
  const replacement = pool.acquire();
  assert.ok(replacement, 'parent abort cleanup is reclaimed after the bounded grace');
  owners[1].release();
  assert.equal(pool.activeCount, 4, 'old owner cleanup cannot decrement a replacement or another request');
  for (const owner of owners) owner.release();
  assert.equal(pool.activeCount, 1);
  replacement.release();
  assert.equal(pool.activeCount, 0);
});

test('deadline aborts work and its cleanup grace frees the slot when timers run normally', () => {
  const clock = new FakeLeaseClock();
  const pool = createExpiringLeasePool({ limit: 1, deadlineMs: 48_000, cleanupGraceMs: 2_000,
    now: clock.now, schedule: clock.schedule, cancel: clock.cancel });
  const owner = pool.acquire();
  assert.ok(owner);
  clock.advanceRunningCallbacks(48_000);
  assert.equal(owner.signal.aborted, true, 'the whole-transfer deadline aborts the operation signal');
  assert.equal(pool.activeCount, 1, 'cleanup holds the lease only through its bounded grace');
  clock.advanceRunningCallbacks(2_000);
  assert.equal(pool.activeCount, 0);
  assert.ok(pool.acquire(), 'the expired operation no longer blocks a later transfer');
});

test('an expired parent transfer signal blocks admission of a fresh child request', () => {
  const clock = new FakeLeaseClock();
  const fileLease = createExpiringLeasePool({ limit: 1, deadlineMs: 48_000, cleanupGraceMs: 2_000,
    now: clock.now, schedule: clock.schedule, cancel: clock.cancel });
  const upstreamLease = createExpiringLeasePool({ limit: 4, deadlineMs: 12_000, cleanupGraceMs: 2_000,
    now: clock.now, schedule: clock.schedule, cancel: clock.cancel });
  const parent = fileLease.acquire();
  assert.ok(parent);
  clock.jumpWithoutCallbacks(48_001); // Whole-file timer callback is intentionally absent.
  assert.throws(() => assertLeaseSignalActive(parent.signal), { name: 'AbortError' });
  assert.equal(parent.signal.aborted, true);
  let child = null;
  try { assertLeaseSignalActive(parent.signal); child = upstreamLease.acquire(); } catch (error) { assert.equal(error.name, 'AbortError'); }
  assert.equal(child, null, 'an expired file parent cannot start another four-of-four child API stage');
  assert.equal(upstreamLease.activeCount, 0);
});

function responseJson(body) { return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/hal+json; charset=UTF-8' } }); }

function installUpstream(contentBytes, { alterBitstreamLink = false, itemRights = null, searchRights = null, searchEnvelope = null } = {}) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url: url.href, init });
    if (url.pathname === `${API_PATH}/discover/search/objects`) {
      const fixture = structuredClone(searchEnvelope || { _embedded: { searchResult: {
        _embedded: { objects: [{ _embedded: { indexableObject: item } }] }, page: { totalElements: 623 },
      } } });
      if (searchRights) fixture._embedded.searchResult._embedded.objects[0]._embedded.indexableObject.metadata['dc.rights'] = [{ value: searchRights }];
      return responseJson(fixture);
    }
    if (url.pathname === `${API_PATH}/core/items/${ITEM_UUID}`) {
      const fixture = structuredClone(itemEnvelope);
      if (itemRights) fixture._embedded.indexableObject.metadata['dc.rights'] = [{ value: itemRights }];
      return responseJson(fixture);
    }
    if (url.pathname === `${API_PATH}/core/items/${ITEM_UUID}/bundles`) return responseJson({ _embedded: { bundles: [{
      uuid: BUNDLE_UUID, name: 'ORIGINAL', _links: { bitstreams: { href: `${API_PATH}/core/bundles/${BUNDLE_UUID}/bitstreams` } },
    }] } });
    if (url.pathname === `${API_PATH}/core/bundles/${BUNDLE_UUID}/bitstreams`) {
      const rows = structuredClone(bitstreams);
      if (alterBitstreamLink) rows.find(row => row.uuid === OUTPUT_UUID)._links.content.href = 'https://example.invalid/content';
      return responseJson({ _embedded: { bitstreams: rows } });
    }
    if (url.pathname === `${API_PATH}/core/bitstreams/${OUTPUT_UUID}/content`) return new Response(contentBytes, {
      status: 200, headers: { 'content-type': 'application/gzip', 'content-length': String(contentBytes.byteLength) },
    });
    return new Response('missing fixture route', { status: 404 });
  };
  return calls;
}

async function call(path, { origin = ORIGIN } = {}) {
  return worker.fetch(new Request(`https://worker.test/v1/iochem${path}`, { method: 'GET', headers: origin ? { origin } : {} }));
}

test('real HAL bitstream schema yields exact source sizes, nested MD5 values, and safe links', async () => {
  const gzip = await readFile(fileURLToPath(new URL('../electronic-pipeline/fixtures/iochem-bd/000010270.out.gz', import.meta.url)));
  installUpstream(gzip);
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: { digest: checksumDigest } } });
  const response = await call(`/item/${ITEM_UUID}`);
  assert.equal(response.status, 200, await response.clone().text());
  const metadata = await response.json();
  assert.equal(metadata.itemId, ITEM);
  assert.equal(metadata.formula, 'C15H24');
  const output = metadata.fields.find(field => field.key === 'gaussian-output');
  const density = metadata.fields.find(field => field.key === 'density-cube');
  assert.deepEqual([output.bytes, output.checksumAlgorithm, output.checksum, output.bitstreamId],
    [717603, 'MD5', 'f662bfa21f1092d2e7d32986af7667b2', OUTPUT_UUID]);
  assert.deepEqual([density.bytes, density.checksumAlgorithm, density.checksum, density.bitstreamId],
    [10314028, 'MD5', '51c52feded28ccc6e0fc42feb8fc2ec9', DENSITY_UUID]);
  assert.equal(output.contentPath, `${API_PATH}/core/bitstreams/${OUTPUT_UUID}/content`);
});

test('density export preserves compressed source bytes and the same verified ioChem item ID', async () => {
  const itemId = '000010270'; const uuid = '2f7d144a-a938-44f2-9bd5-92d71c239782';
  const sourceCube = [
    'Electron density from Total SCF Density', 'fixture CUBE',
    '1 0 0 0', '1 1 0 0', '1 0 1 0', '1 0 0 1', '6 0 0 0 0', '0.5',
  ].join('\n') + '\n';
  const compressed = gzipSync(Buffer.from(sourceCube, 'ascii'));
  const fileHash = createHash('sha256').update(compressed).digest('hex');
  const providerChecksum = 'a'.repeat(32);
  const field = { id: 'source-density-grid', quantity: 'electron-density', units: 'electron/bohr^3',
    remoteSource: { kind: 'iochem-cube-gzip', itemUuid: uuid, itemId, expectedBytes: compressed.byteLength,
      sourceFileName: `${itemId}-Density.cube.gz`, providerChecksum, providerChecksumAlgorithm: 'MD5' } };
  const dataset = { id: `iochem-${uuid}`, providerId: 'iochem-bd-molecular-electronics', fields: [field],
    source: { id: itemId, entryUuid: uuid, url: 'https://iochem-bd.bsc.es/browse/handle/100/7732',
      metadataUrl: 'https://iochem-bd.bsc.es/browse/handle/100/7732' } };
  const previousCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  try {
    const fetchImpl = async url => {
      assert.equal(new URL(url).pathname, `/v1/iochem/item/${uuid}/field/density-cube`);
      return new Response(compressed, { status: 200, headers: {
        'content-type': 'application/gzip', 'content-length': String(compressed.byteLength),
        'x-iochem-entry-uuid': uuid, 'x-iochem-field-key': 'density-cube', 'x-iochem-file-sha256': fileHash,
        'x-iochem-provider-checksum': providerChecksum, 'x-iochem-provider-checksum-verified': 'true',
      } });
    };
    const loaded = await loadOrbitalField(dataset, field, { fetchImpl });
    assert.equal(loaded.sourceDownload.itemId, itemId);
    assert.equal(loaded.sourceDownload.entryUuid, uuid);
    assert.equal(loaded.sourceDownload.compressedBytes, compressed.byteLength);
    assert.equal(loaded.sourceDownload.compressedSHA256, fileHash);
    assert.equal(loaded.sourceDownload.providerChecksum, providerChecksum);
    assert.equal(loaded.sourceSampling.sourceFileName, `${itemId}-Density.cube.gz`);
    const mismatched = { ...field, remoteSource: { ...field.remoteSource, itemId: '000000001' } };
    await assert.rejects(() => loadOrbitalField(dataset, mismatched, { fetchImpl }), /Choose a field belonging to the selected calculation/u);
  } finally {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: previousCrypto });
  }
});

test('field loading retries only the exact bounded-transfer busy response and remains cancellable', async () => {
  const itemId = '000010270'; const uuid = '2f7d144a-a938-44f2-9bd5-92d71c239782';
  const sourceCube = ['Electron density from Total SCF Density', 'fixture CUBE', '1 0 0 0', '1 1 0 0',
    '1 0 1 0', '1 0 0 1', '6 0 0 0 0', '0.5'].join('\n') + '\n';
  const compressed = gzipSync(Buffer.from(sourceCube, 'ascii'));
  const fileHash = createHash('sha256').update(compressed).digest('hex'); const providerChecksum = 'b'.repeat(32);
  const field = { id: 'source-density-grid', quantity: 'electron-density',
    remoteSource: { kind: 'iochem-cube-gzip', itemUuid: uuid, itemId, expectedBytes: compressed.byteLength,
      sourceFileName: `${itemId}-Density.cube.gz`, providerChecksum, providerChecksumAlgorithm: 'MD5' } };
  const dataset = { id: `iochem-${uuid}`, providerId: 'iochem-bd-molecular-electronics', fields: [field],
    source: { id: itemId, entryUuid: uuid } };
  const busyText = 'Another bounded ioChem-BD source file is being checked; retry after it completes.';
  const busyBody = JSON.stringify({ error: busyText });
  const busyResponse = () => new Response(busyBody, { status: 503,
    headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(busyBody)) } });
  const successResponse = () => new Response(compressed, { status: 200, headers: {
    'content-type': 'application/gzip', 'content-length': String(compressed.byteLength),
    'x-iochem-entry-uuid': uuid, 'x-iochem-field-key': 'density-cube', 'x-iochem-file-sha256': fileHash,
    'x-iochem-provider-checksum': providerChecksum, 'x-iochem-provider-checksum-verified': 'true',
  } });
  const previousCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  try {
    let calls = 0;
    const fetchImpl = async () => (++calls === 1 ? busyResponse() : successResponse());
    const loaded = await iochemSpatialFields.loadField(field, dataset, { fetchImpl });
    assert.equal(calls, 2);
    assert.equal(loaded.itemId, itemId);
    assert.equal(loaded.compressedBytes, compressed.byteLength);
    assert.equal(loaded.sourceHash, fileHash);

    calls = 0;
    const unrelatedBody = JSON.stringify({ error: 'Provider unavailable.' });
    const unrelated503 = async () => { calls += 1; return new Response(unrelatedBody, {
      status: 503, headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(unrelatedBody)) } }); };
    await assert.rejects(() => iochemSpatialFields.loadField(field, dataset, { fetchImpl: unrelated503 }), /Provider unavailable/u);
    assert.equal(calls, 1, 'other 503 responses must not be retried');

    calls = 0;
    let oversizedPulls = 0;
    const oversizedUnrelated503 = async () => {
      calls += 1;
      const body = new ReadableStream({
        pull(controller) {
          oversizedPulls += 1;
          controller.enqueue(new Uint8Array(513));
          if (oversizedPulls >= 6) controller.close();
        },
      }, { highWaterMark: 0 });
      return new Response(body, { status: 503, headers: { 'content-type': 'application/json' } });
    };
    const oversizedOutcome = await Promise.race([
      iochemSpatialFields.loadField(field, dataset, { fetchImpl: oversizedUnrelated503 }).then(
        () => ({ error: null }), error => ({ error: error?.message || String(error) })),
      new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 1000)),
    ]);
    assert.equal(oversizedOutcome.timedOut, undefined, 'discarding an oversized cloned 503 body must not wait on its original stream');
    assert.match(oversizedOutcome.error, /ioChem-BD returned HTTP 503/u);
    assert.ok(oversizedPulls < 6, 'oversized non-success bodies must be abandoned after the bounded error prefix');
    assert.equal(calls, 1, 'oversized unrelated responses must not be retried');

    calls = 0;
    const controller = new AbortController();
    const pending = iochemSpatialFields.loadField(field, dataset, { fetchImpl: async () => { calls += 1; return busyResponse(); }, signal: controller.signal });
    setTimeout(() => controller.abort(), 25);
    await assert.rejects(() => pending, error => error?.name === 'AbortError');
    assert.equal(calls, 1, 'a cancelled wait must not issue another transfer request');
  } finally { Object.defineProperty(globalThis, 'crypto', { configurable: true, value: previousCrypto }); }
});

test('formula discovery uses the indexed collection query and reports source count', async () => {
  const calls = installUpstream(new Uint8Array(), { searchEnvelope: liveSearchFixture.searchEnvelope });
  const response = await call('/search?q=C15H24&mode=formula');
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json();
  assert.equal(result.totalSourceHits, 623);
  assert.equal(result.results[0].id, '0133a9f5-d908-42c9-a480-2fb19a8d10dc');
  assert.equal(result.results[0].metadata.formula, 'C15H24');
  assert.equal(result.results[0].metadata.sourceMolecularOrbitalsFlag, 'false');
  assert.equal(result.results[0].metadata.matchedBy, 'ioChem-BD indexed cml.formula.generic field');
  assert.match(new URL(calls[0].url).searchParams.get('query'), /cml\.formula\.generic:"C15H24" AND dc\.relation\.ispartof:10\.19061\/iochem-bd-6-3/u);
});

test('numeric item-ID search is exact and rejects a mismatched title result', async () => {
  installUpstream(new Uint8Array());
  const intent = resolveQuery('id:000010270');
  const fetchImpl = (url, init = {}) => worker.fetch(new Request(url, { ...init, headers: { ...(init.headers || {}), origin: ORIGIN } }));
  const rows = await iochemSpatialFields.search(intent, { fetchImpl });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].metadata.itemId, '000010270');
  assert.equal(resultScore(rows[0], intent), 1000);
  assert.equal(resultScore({ ...rows[0], metadata: { ...rows[0].metadata, searchedIdentifier: '000099999' } }, intent), 0);
});

test('default browser fetch is invoked with its global receiver', async () => {
  const originalFetch = globalThis.fetch;
  let receiver = null;
  globalThis.fetch = function (input) {
    receiver = this;
    assert.match(String(input), /\/v1\/iochem\/search\?/u);
    return Promise.resolve(responseJson({ schema: 'crystal-developer.iochem-search.v1', results: [], totalSourceHits: 0 }));
  };
  try {
    const rows = await iochemSpatialFields.search({ intent: 'formula', formula: { molecularFormula: 'C15H24' }, text: 'C15H24' });
    assert.deepEqual(rows, []);
    assert.equal(receiver, globalThis);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('default browser fetch stays bound during exact item metadata and MO selection', async () => {
  const gzip = await readFile(fileURLToPath(new URL('../electronic-pipeline/fixtures/iochem-bd/000010270.out.gz', import.meta.url)));
  const originalFetch = globalThis.fetch;
  const originalCrypto = globalThis.crypto;
  installUpstream(gzip);
  const workerUpstreamFetch = globalThis.fetch;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: { digest: checksumDigest } } });
  const browserFetch = function (input, init = {}) {
    assert.equal(this, globalThis);
    const saved = globalThis.fetch;
    globalThis.fetch = workerUpstreamFetch;
    const result = worker.fetch(new Request(input, { ...init, headers: { ...(init.headers || {}), origin: ORIGIN } }));
    return result.finally(() => { globalThis.fetch = saved; });
  };
  globalThis.fetch = browserFetch;
  try {
    const loaded = await iochemSpatialFields.load(ITEM_UUID, { summary: { metadata: {} } });
    assert.equal(loaded.metadata.itemId, ITEM);
    assert.equal(loaded.data.split(/\r?\n/u)[0], '39');
    assert.equal(loaded.orbitalDataset.fields.length, 199);
  } finally {
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: originalCrypto });
  }
});

test('visible exact formula selection loads and parses the selected record stored MO file', async () => {
  const gzip = await readFile(fileURLToPath(new URL('../electronic-pipeline/fixtures/iochem-bd/000010270.out.gz', import.meta.url)));
  installUpstream(gzip);
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: { digest: checksumDigest } } });
  const fetchImpl = (url, init = {}) => worker.fetch(new Request(url, { ...init, headers: { ...(init.headers || {}), origin: ORIGIN } }));
  const intent = { intent: 'formula', formula: { molecularFormula: 'C15H24' }, text: 'C15H24' };
  const results = await iochemSpatialFields.search(intent, { fetchImpl });
  assert.equal(results.length, 1);
  assert.equal(results[0].metadata.entryUuid, ITEM_UUID);
  assert.equal(results[0].metadata.sourceFormula, 'C15H24');
  const loaded = await iochemSpatialFields.load(results[0].id, { fetchImpl, summary: results[0] });
  assert.equal(loaded.orbitalDataset.providerId, 'iochem-bd-molecular-electronics');
  assert.equal(loaded.orbitalDataset.source.sourceOutputSHA256, '78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf');
  assert.equal(loaded.orbitalDataset.fields.filter(field => field.quantity === 'orbital').length, 198);
  assert.equal(loaded.orbitalDataset.fields.find(field => field.evaluator?.sourceIndex === 57)?.occupancyMarker, 'O');
  assert.equal(loaded.orbitalDataset.fields.find(field => field.evaluator?.sourceIndex === 58)?.occupancyMarker, 'V');
  assert.equal(loaded.volume.fieldId, loaded.orbitalDataset.defaultFieldId);
  assert.equal(loaded.orbitalDataset.fields.find(field => field.quantity === 'electron-density').remoteSource.itemUuid, ITEM_UUID);
});

test('selected output is fetched only from the exact ORIGINAL bitstream and checked against provider MD5', async () => {
  const gzip = await readFile(fileURLToPath(new URL('../electronic-pipeline/fixtures/iochem-bd/000010270.out.gz', import.meta.url)));
  const calls = installUpstream(gzip);
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: { digest: checksumDigest } } });
  const response = await call(`/item/${ITEM_UUID}/field/gaussian-output`);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get('x-iochem-provider-checksum-verified'), 'true');
  assert.equal(response.headers.get('x-iochem-file-sha256'), '78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf');
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(response.headers.get('access-control-expose-headers'), /X-Iochem-File-Sha256/u);
  const paths = calls.map(call => new URL(call.url).pathname);
  assert.equal(paths.filter(path => path.endsWith('/content')).length, 1);
  assert.equal(paths.at(-1), `${API_PATH}/core/bitstreams/${OUTPUT_UUID}/content`);
  assert.equal(Buffer.compare(Buffer.from(await response.arrayBuffer()), gzip), 0);
});

test('untrusted origins and content links are rejected', async () => {
  installUpstream(new Uint8Array(), { alterBitstreamLink: true });
  const denied = await call(`/item/${ITEM_UUID}`, { origin: 'https://example.invalid' });
  assert.equal(denied.status, 403);
  const unsafe = await call(`/item/${ITEM_UUID}/field/gaussian-output`);
  assert.equal(unsafe.status, 502);
  assert.match((await unsafe.json()).error, /exact selected source file/u);
});

test('manual UUID lookup cannot expose an item with an incompatible rights override', async () => {
  installUpstream(new Uint8Array(), { itemRights: 'CC BY-NC 4.0' });
  const response = await call(`/item/${ITEM_UUID}`);
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /outside the verified CC BY 4\.0 collection scope/u);
});

test('search results with an incompatible item-rights override are filtered before display', async () => {
  installUpstream(new Uint8Array(), { searchRights: 'CC BY-NC 4.0' });
  const response = await call('/search?q=C15H24&mode=formula');
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.totalSourceHits, 623);
  assert.equal(result.results.length, 0);
});

test('malformed formula queries fail before making an upstream request', async () => {
  const calls = installUpstream(new Uint8Array());
  const response = await call('/search?q=C15H24%22%20OR%20%2A&mode=formula');
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});
