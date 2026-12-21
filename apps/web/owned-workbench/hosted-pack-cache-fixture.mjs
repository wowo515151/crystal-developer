import { IndexedDBPackCache } from '../../../packages/data/src/cache.ts';
import { PackLoader, canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { NativeIndexedDbProjectBackend } from '../../../packages/projects/src/native-indexeddb.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../../packages/projects/src/owned-project-contracts.ts';

const check = (condition, code) => { if (!condition) throw Error(code); };
const encode = text => new TextEncoder().encode(text);
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice().buffer)),
  byte => byte.toString(16).padStart(2, '0')).join('');
const hashText = text => hash(encode(text));
const canonical = value => encode(canonicalPackJson(value));
let stage = 'fixture';

async function run() {
  const records = [{ id: 'fixture:row', value: '123.00000000000000000001' }];
  const shardBytes = canonical(records), shardHash = await hash(shardBytes);
  const source = { id: 'fixture:source', version: '1', sha256: await hashText('authored source'),
    url: 'https://example.org/fixture', license: 'CC0-1.0', licenseURL: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Hand-authored synthetic fixture' };
  const resources = new Map(), pointers = [];
  for (const version of ['v1','v2']) {
    const baseURL = 'https://fixture.invalid/packs/' + version + '/';
    const manifest = { schema: 1, id: 'fixture:pack', version, label: 'Synthetic cache fixture', content: 'synthetic',
      recordSchema: 'fixture:1', sources: [source], chemicalSystems: [], coverage: ['One synthetic row'],
      limitations: ['No scientific admission'], planningDomains: [],
      shards: [{ id: 'fixture:shard', path: 'shard.json', sha256: shardHash, bytes: shardBytes.length,
        compressedBytes: null, records: 1, kind: 'index', elements: [], propertyIds: [], sourceIds: [source.id] }] };
    const bytes = canonical(manifest);
    resources.set(baseURL + 'manifest.json', bytes); resources.set(baseURL + 'shard.json', shardBytes);
    pointers.push({ baseURL, manifestPath: 'manifest.json', manifestSHA256: await hash(bytes), id: manifest.id, version });
  }
  const calls = [], keys = [];
  let cache = await IndexedDBPackCache.open();
  const loader = () => new PackLoader({
    sha256: hash,
    cache: { get: key => { keys.push(key); return cache.get(key); }, put: (key, bytes) => cache.put(key, bytes),
      remove: key => cache.remove(key) },
    fetch: async (url, bound) => {
      calls.push(url); const bytes = resources.get(url);
      check(bytes && bytes.length <= bound, 'FIXTURE_RESOURCE');
      return { status: 200, url, bytes: bytes.slice() };
    },
    validateRecord: (kind, record, content, sourceIds) => {
      check(kind === 'index' && content === 'synthetic' && sourceIds.length === 1 && sourceIds[0] === source.id &&
        Object.keys(record).sort().join(',') === 'id,value' && record.id === records[0].id && record.value === records[0].value,
      'FIXTURE_RECORD');
    },
  });
  async function load(index) {
    const instance = loader(), manifest = await instance.manifest(pointers[index]);
    const shard = await instance.shard(manifest.value, 'fixture:shard');
    check(shard.value[0].value === records[0].value, 'VALUE_BINDING');
    return { manifestCache: manifest.cache, shardCache: shard.cache, warnings: [...manifest.warnings, ...shard.warnings] };
  }
  stage = 'cold'; await cache.clear();
  const cold = await load(0);
  check(cold.manifestCache === 'stored' && cold.shardCache === 'stored' && calls.length === 2, 'COLD');
  stage = 'project-save';
  const projectName = 'crystal-project-test-pack-cache';
  let backend = new NativeIndexedDbProjectBackend(projectName);
  const services = { hash: hashText, timestamp: () => new Date().toISOString() };
  let store = createOwnedProjectStore(backend, services);
  const sourceText = '// authored cache preservation fixture\n';
  const doc = { source: { documentId: 'document:pack-cache', revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hashText('{}') },
    packs: [{ id: pointers[0].id, version: pointers[0].version, manifestSHA256: pointers[0].manifestSHA256 }],
    priceOverrides: {}, authoredRecords: [], preferences: {} };
  await store.create('project:pack-cache', 'Synthetic cache fixture', doc);
  const revised = structuredClone(doc); revised.source.revision = 2;
  revised.source.source += '// revision two\n'; revised.source.hash = await hashText(revised.source.source);
  await store.save('project:pack-cache', 1, revised);
  const before = await store.export('project:pack-cache'), beforeHash = await hashText(before);
  await backend.close(); cache.close();
  stage = 'warm'; cache = await IndexedDBPackCache.open();
  const warm = await load(0);
  check(warm.manifestCache === 'hit' && warm.shardCache === 'hit' && calls.length === 2, 'WARM');
  stage = 'version'; const other = await load(1);
  check(other.manifestCache === 'stored' && other.shardCache === 'stored' && calls.length === 4, 'VERSION');
  const shardKeys = [...new Set(keys.filter(key => key.includes(':shard:')))];
  check(shardKeys.length === 2 && shardKeys.every(key => key.endsWith(':' + shardHash)) &&
    pointers.every(p => shardKeys.some(key => key.includes(':' + p.manifestSHA256 + ':'))), 'VERSION_KEYS');
  // Deliberately corrupt a cache entry, then verify refetch from the fixture transport.
  stage = 'corrupt-cache'; await cache.put(shardKeys[0], encode('[]'));
  const repaired = await load(0);
  check(repaired.warnings.includes('Corrupt cached shard discarded') && calls.length === 5 &&
    repaired.shardCache === 'stored', 'CORRUPT_CACHE');
  stage = 'clear'; await cache.clear();
  check((await Promise.all(shardKeys.map(key => cache.get(key)))).every(value => value === undefined), 'CLEAR');
  cache.close();
  backend = new NativeIndexedDbProjectBackend(projectName);
  try {
    stage = 'project-reopen'; store = createOwnedProjectStore(backend, services);
    const reopened = await store.open('project:pack-cache'), after = await store.export('project:pack-cache');
    check(after === before && reopened.project.revision === 2 &&
      reopened.project.revisions[0].document.source.source === sourceText &&
      reopened.project.revisions[1].document.source.hash === revised.source.hash, 'PROJECT_PRESERVED');
    stage = 'after-clear'; cache = await IndexedDBPackCache.open();
    const afterClear = await load(0);
    check(afterClear.manifestCache === 'stored' && afterClear.shardCache === 'stored' && calls.length === 7, 'REFETCH');
    return { ok: true, transport: 'in-memory synthetic', storage: 'actual IndexedDB',
      manifestSHA256: pointers.map(p => p.manifestSHA256), shardSHA256: shardHash,
      cold, warm, other, repaired, afterClear, versionSeparated: true, fetchCount: calls.length,
      projectRevision: reopened.project.revision, sourceSHA256: revised.source.hash,
      projectSHA256: beforeHash, projectPreserved: true, sourceHistoryPreserved: true };
  } finally { await backend.close(); cache.close(); }
}

try {
  const result = await run();
  await fetch('/__pack_cache_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(result) });
} catch {
  await fetch('/__pack_cache_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: false, stage }) });
}
