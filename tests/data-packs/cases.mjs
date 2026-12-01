import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PackLoader, PackError, canonicalPackJson, validatePackManifest, fetchPackResource } from '../../packages/data/src/pack.ts';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => new TextEncoder().encode(canonicalPackJson(value));
const clone = value => JSON.parse(JSON.stringify(value));
export async function runPackCases(observe) {
  const check = async (name, action) => { const details = await action(); observe({ name, state: 'passed', ...(details ? { details } : {}) }); };
  const fixture = () => {
    const records = [{ id: 'synthetic:row1', value: 7 }, { id: 'synthetic:row2', value: 9 }], bytes = encode(records);
    const manifest = { schema: 1, id: 'pack:synthetic', version: '1', label: 'Synthetic algorithm fixture', content: 'synthetic', recordSchema: 'fixture:1',
      sources: [{ id: 'source:fixture', version: '1', sha256: sha(bytes), url: 'https://example.org/fixtures', license: 'MIT', licenseURL: 'https://example.org/license', attribution: 'Hand-authored synthetic fixture' }],
      chemicalSystems: ['H-O'], coverage: ['Synthetic values only'], limitations: ['No measured properties'], planningDomains: [],
      shards: [{ id: 'shard:1', path: 'shards/fixture.json', sha256: sha(bytes), bytes: bytes.length, compressedBytes: null, records: 2, kind: 'index', elements: ['H', 'O'], propertyIds: [], sourceIds: ['source:fixture'] }] };
    const manifestBytes = encode(manifest), pointer = { baseURL: 'https://example.org/packs/1/', manifestPath: 'manifest.json', manifestSHA256: sha(manifestBytes), id: manifest.id, version: manifest.version };
    const cache = new Map(), calls = [], requests = new Map([[pointer.baseURL + pointer.manifestPath, manifestBytes], [pointer.baseURL + manifest.shards[0].path, bytes]]);
    const services = { sha256: async bytes => sha(bytes), cache: { get: async key => cache.get(key)?.slice(), put: async (key, bytes) => { cache.set(key, bytes.slice()); }, remove: async key => { cache.delete(key); } },
      fetch: async (url, maxBytes) => { calls.push(url); const body = requests.get(url); if (!body) return { status: 404, url, bytes: new Uint8Array() }; assert.ok(body.length <= maxBytes); return { status: 200, url, bytes: body.slice() }; },
      validateRecord: (kind, record, content, sourceIds) => { assert.equal(kind, 'index'); assert.equal(content, 'synthetic'); assert.deepEqual(sourceIds, ['source:fixture']); assert.deepEqual(Object.keys(record).sort(), ['id', 'value']); assert.equal(typeof record.value, 'number'); } };
    return { records, bytes, manifest, manifestBytes, pointer, cache, calls, requests, services, loader: new PackLoader(services) };
  };
  await check('canonical-manifest-and-shard-source-rights-binding', async () => { const f = fixture(), loaded = await f.loader.manifest(f.pointer), shard = await f.loader.shard(loaded.value, 'shard:1'); assert.deepEqual(shard.value, f.records); assert.equal(Object.isFrozen(shard.value[0]), true); assert.equal(shard.cache, 'stored'); return { records: shard.value.length, manifestSHA256: f.pointer.manifestSHA256, shardSHA256: f.manifest.shards[0].sha256 }; });
  await check('verified-cache-hit-does-not-fetch-again', async () => { const f = fixture(), m = (await f.loader.manifest(f.pointer)).value; await f.loader.shard(m, 'shard:1'); const loaded = await f.loader.shard(m, 'shard:1'); assert.equal(loaded.cache, 'hit'); assert.equal(f.calls.length, 2); });
  await check('corrupt-cache-is-discarded-and-refetched', async () => { const f = fixture(), m = (await f.loader.manifest(f.pointer)).value; await f.loader.shard(m, 'shard:1'); const key = [...f.cache.keys()].find(key => key.includes(':shard:')); f.cache.set(key, encode([{ id: 'bad' }])); const loaded = await f.loader.shard(m, 'shard:1'); assert.equal(loaded.cache, 'stored'); assert.ok(loaded.warnings.includes('Corrupt cached shard discarded')); assert.equal(f.calls.length, 3); });
  await check('quota-or-read-failure-keeps-verified-data-usable', async () => { const f = fixture(); f.services.cache = { get: async () => { throw Error('blocked'); }, put: async () => { throw Error('quota'); }, remove: async () => {} }; const loader = new PackLoader(f.services), m = await loader.manifest(f.pointer); assert.equal(m.cache, 'unavailable'); assert.equal(m.warnings.length, 2); assert.equal((await loader.shard(m.value, 'shard:1')).value.length, 2); });
  await check('mixed-version-bytes-fail-hash-before-record-validation', async () => { const f = fixture(); let recordsValidated = 0; f.services.validateRecord = () => { recordsValidated++; }; f.requests.set(f.pointer.baseURL + f.manifest.shards[0].path, encode([{ id: 'other:row', value: 8 }])); const m = (await f.loader.manifest(f.pointer)).value; await assert.rejects(() => f.loader.shard(m, 'shard:1'), error => error.code === 'DATA_CORRUPT'); assert.equal(recordsValidated, 0); });
  await check('missing-shards-are-coverage-errors', async () => { const f = fixture(), m = (await f.loader.manifest(f.pointer)).value; f.requests.delete(f.pointer.baseURL + f.manifest.shards[0].path); await assert.rejects(() => f.loader.shard(m, 'shard:1'), error => error.code === 'COVERAGE_UNAVAILABLE'); await assert.rejects(() => f.loader.shard(m, 'undeclared'), error => error.code === 'COVERAGE_UNAVAILABLE'); });
  await check('stream-limit-remains-distinct-from-missing-coverage', async () => { const f = fixture(); f.services.fetch = async () => { throw new PackError('RESOURCE_LIMIT', 'Fixture decoded-byte limit'); }; await assert.rejects(() => f.loader.manifest(f.pointer), error => error.code === 'RESOURCE_LIMIT'); });
  await check('forged-manifest-cannot-authorize-requests', async () => { const f = fixture(); await assert.rejects(() => f.loader.shard(f.manifest, 'shard:1')); assert.equal(f.calls.length, 0); });
  await check('pointer-hash-and-identity-must-match', async () => { const f = fixture(); await assert.rejects(() => f.loader.manifest({ ...f.pointer, id: 'other:pack' })); await assert.rejects(() => f.loader.manifest({ ...f.pointer, manifestSHA256: '0'.repeat(64) })); });
  await check('unsafe-paths-redirects-userinfo-and-cross-origin-rejected', async () => { const f = fixture(); for (const path of ['../bad.json', '/root.json', 'https://evil.example/a.json', 'shards/%2e%2e/a.json', 'a.json?x=1', 'a\\b.json']) { const m = clone(f.manifest); m.shards[0].path = path; assert.throws(() => validatePackManifest(m)); } await assert.rejects(() => f.loader.manifest({ ...f.pointer, baseURL: 'https://u:p@example.org/packs/' })); f.services.fetch = async (url, bound) => ({ status: 200, url: 'https://other.example/manifest.json', bytes: f.manifestBytes }); await assert.rejects(() => f.loader.manifest(f.pointer), error => error.code === 'COVERAGE_UNAVAILABLE'); });
  await check('unknown-source-and-duplicate-shard-identities-refused', () => { const f = fixture(), unknown = clone(f.manifest); unknown.shards[0].sourceIds = ['source:unknown']; assert.throws(() => validatePackManifest(unknown)); const duplicate = clone(f.manifest); duplicate.shards.push(clone(duplicate.shards[0])); assert.throws(() => validatePackManifest(duplicate)); });
  await check('manifest-bound-and-unsupported-schema-refused', () => { const f = fixture(), oversized = clone(f.manifest); oversized.shards[0].bytes = 2097153; assert.throws(() => validatePackManifest(oversized)); const version = clone(f.manifest); version.schema = 2; assert.throws(() => validatePackManifest(version)); });
  await check('accessors-never-executed-by-manifest-validation', () => { let reads = 0; assert.throws(() => validatePackManifest(Object.defineProperty({}, 'schema', { enumerable: true, get() { reads++; return 1; } }))); assert.equal(reads, 0); });
  await check('duplicate-json-keys-rejected-by-canonical-boundary', async () => { const f = fixture(), text = canonicalPackJson(f.manifest).replace('"schema":1', '"schema":1,"schema":1'), bytes = new TextEncoder().encode(text); f.requests.set(f.pointer.baseURL + f.pointer.manifestPath, bytes); await assert.rejects(() => f.loader.manifest({ ...f.pointer, manifestSHA256: sha(bytes) }), error => error.code === 'DATA_CORRUPT'); });
  await check('cancellation-preserves-explicit-outcome', async () => { const f = fixture(), controller = new AbortController(); controller.abort(); await assert.rejects(() => f.loader.manifest(f.pointer, controller.signal), error => error.code === 'CANCELLED'); assert.equal(f.calls.length, 0); });
  await check('manifest-pointer-snapshotted-before-await', async () => { const f = fixture(), before = clone(f.pointer); f.services.sha256 = async bytes => { f.pointer.id = 'mutated'; f.pointer.baseURL = 'https://other.example/'; return sha(bytes); }; const m = (await f.loader.manifest(f.pointer)).value; assert.equal(m.id, before.id); await f.loader.shard(m, 'shard:1'); assert.ok(f.calls.every(url => url.startsWith(before.baseURL))); });
  await check('shard-record-schema-validator-is-required', async () => { const f = fixture(); f.services.validateRecord = () => { throw new PackError('DATA_CORRUPT', 'Fixture schema rejected'); }; const m = (await f.loader.manifest(f.pointer)).value; await assert.rejects(() => f.loader.shard(m, 'shard:1')); });
  await check('cache-eviction-refetches-without-touching-saved-projects', async () => { const f = fixture(), projects = new Map([['project:1', { source: 'preserved' }]]), m = (await f.loader.manifest(f.pointer)).value; await f.loader.shard(m, 'shard:1'); f.cache.clear(); assert.equal((await f.loader.shard(m, 'shard:1')).value.length, 2); assert.deepEqual(projects.get('project:1'), { source: 'preserved' }); });
  await check('decoded-stream-bound-aborts-before-unbounded-buffer', async () => { const original = globalThis.fetch; let cancelled = false; globalThis.fetch = async () => ({ ok: true, status: 200, url: 'https://example.org/x.json', body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(17)); }, cancel() { cancelled = true; } }) }); try { await assert.rejects(() => fetchPackResource('https://example.org/x.json', 16), error => error.code === 'RESOURCE_LIMIT'); assert.equal(cancelled, true); } finally { globalThis.fetch = original; } });
  await check('default-http-loopback-pointer-denied-before-fetch', async () => {
    for (const origin of ['http://localhost:4189', 'http://127.0.0.1:4189', 'http://[::1]:4189']) {
      const f = fixture(); await assert.rejects(() => f.loader.manifest({ ...f.pointer, baseURL: origin + '/packs/1/' }), error => error.code === 'DATA_CORRUPT'); assert.equal(f.calls.length, 0);
    }
  });
  await check('explicit-native-loopback-pointer-and-shard-use-unchanged-http-identities', async () => {
    for (const origin of ['http://localhost:4189', 'http://127.0.0.1:4189', 'http://[::1]:4189']) {
      const f = fixture(), baseURL = origin + '/packs/1/';
      f.requests.set(baseURL + 'manifest.json', f.manifestBytes); f.requests.set(baseURL + f.manifest.shards[0].path, f.bytes);
      const loader = new PackLoader({ ...f.services, allowLoopbackTestOrigin: true });
      const manifest = await loader.manifest({ ...f.pointer, baseURL }), loaded = await loader.shard(manifest.value, 'shard:1');
      assert.deepEqual(loaded.value, f.records); assert.deepEqual(f.calls, [baseURL + 'manifest.json', baseURL + f.manifest.shards[0].path]);
      const defaultLoader = new PackLoader(f.services); await assert.rejects(() => defaultLoader.shard(manifest.value, 'shard:1'), error => error.code === 'DATA_CORRUPT'); assert.equal(f.calls.length, 2);
    }
  });
  await check('explicit-loopback-never-admits-remote-http-normalization-or-pointer-secrets', async () => {
    for (const baseURL of ['http://example.org/packs/1/', 'http://127.0.0.2/packs/1/', 'http://localhost.evil.invalid/packs/1/',
      'http://127.1/packs/1/', 'http://LOCALHOST/packs/1/', 'http://user@localhost/packs/1/', 'http://localhost/packs/1/?secret=not-sent', 'http://localhost/packs/1/#fragment']) {
      const f = fixture(), loader = new PackLoader({ ...f.services, allowLoopbackTestOrigin: true });
      await assert.rejects(() => loader.manifest({ ...f.pointer, baseURL }), error => error.code === 'DATA_CORRUPT'); assert.equal(f.calls.length, 0);
    }
    const f = fixture(), services = { ...f.services }, loader = new PackLoader(services); services.allowLoopbackTestOrigin = true;
    await assert.rejects(() => loader.manifest({ ...f.pointer, baseURL: 'http://localhost/packs/1/' }), error => error.code === 'DATA_CORRUPT');
  });
  await check('loopback-fixture-option-does-not-relax-source-or-license-https', async () => {
    for (const field of ['url', 'licenseURL']) {
      const f = fixture(), manifest = clone(f.manifest); manifest.sources[0][field] = 'http://localhost/source';
      const bytes = encode(manifest), baseURL = 'http://localhost:4189/packs/1/'; f.requests.set(baseURL + 'manifest.json', bytes);
      const loader = new PackLoader({ ...f.services, allowLoopbackTestOrigin: true });
      await assert.rejects(() => loader.manifest({ ...f.pointer, baseURL, manifestSHA256: sha(bytes) }), error => error.code === 'DATA_CORRUPT');
      assert.deepEqual(f.calls, [baseURL + 'manifest.json']);
    }
  });
}
