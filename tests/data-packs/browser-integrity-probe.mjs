import { config } from '/probe-config.mjs';
import * as validators from '../../packages/contracts/generated/validators.mjs';
import { PackLoader, fetchPackResource } from '../../packages/data/src/pack.ts';
import { IndexedDBPackCache } from '../../packages/data/src/cache.ts';
import { ArtifactStore } from '../../packages/artifacts/src/store.ts';
import { IndexedDbArtifactBackend } from '../../packages/artifacts/src/indexeddb.ts';

if (!/^crystal-test-pack-integrity-[a-f0-9-]{36}$/.test(config.database)) throw Error('Invalid test namespace');
// Forward to the actual browser factory, changing only the fixed cache database name.
const factory = { open(name, version) {
  if (name !== IndexedDBPackCache.databaseName || version !== 1) throw Error('Unexpected cache database');
  return indexedDB.open(config.database + '-cache', version);
} };
const hash = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(x => x.toString(16).padStart(2, '0')).join('');
const check = (condition, message) => { if (!condition) throw Error(message); };
async function run() {
  const backend = new IndexedDbArtifactBackend(config.database + '-artifacts');
  let cache = await IndexedDBPackCache.open(factory);
  try {
    const sourceText = '// Synthetic retained source, independent of catalogue cache.\n';
    const source = { documentId: 'document:pack-proof', revision: 1, source: sourceText,
      hash: await hash(new TextEncoder().encode(sourceText)) };
    const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'unreviewed',
      phaseMatch: 'unresolved', sources: [], methodId: 'probe:pack', methodVersion: '1',
      inputIds: [], limitations: ['Synthetic storage proof only.'] };
    const store = new ArtifactStore({ projectId: 'project:pack-proof', backend, validators,
      authorizeSelection: () => true, id: () => 'artifact:pack-proof' });
    const artifactRun = store.openRun({ runId: 'run:pack-proof', source, provenance });
    const summary = await artifactRun.commit({ kind: 'json', name: 'Synthetic retained evidence',
      value: { value: '123.00000000000000000001', uncertainty: null } });
    await artifactRun.finish('failed');
    const original = await backend.get(store.key(summary.id));
    const calls = [];
    const services = { allowLoopbackTestOrigin: true, cache, sha256: hash,
      fetch: async (url, bound, signal) => { calls.push(url); return fetchPackResource(url, bound, signal); },
      validateRecord(kind, row, content, sources) {
        check(kind === 'index' && content === 'synthetic' && sources.length === 1 && sources[0] === 'source:fixture'
          && Object.keys(row).sort().join(',') === 'id,value' && typeof row.id === 'string' && typeof row.value === 'number',
        'Synthetic record schema rejected');
      } };
    let loader = new PackLoader(services);
    const manifest = await loader.manifest(config.pointer), shard = await loader.shard(manifest.value, 'shard:available');
    check(manifest.cache === 'stored' && shard.cache === 'stored' && calls.length === 2, 'Initial verified fetch failed');
    cache.close(); cache = await IndexedDBPackCache.open(factory);
    loader = new PackLoader({ ...services, cache });
    const reopened = await loader.manifest(config.pointer), hit = await loader.shard(reopened.value, 'shard:available');
    check(reopened.cache === 'hit' && hit.cache === 'hit' && calls.length === 2, 'Reopened cache did not hit');
    const manifestKey = 'crystal-pack:v1:manifest:' + config.pointer.manifestSHA256;
    const shardKey = 'crystal-pack:v1:shard:' + config.pointer.manifestSHA256 + ':' + reopened.value.shards[0].sha256;
    await cache.put(manifestKey, new TextEncoder().encode('corrupt'));
    await cache.put(shardKey, new TextEncoder().encode('corrupt'));
    const recovered = await loader.manifest(config.pointer), recoveredShard = await loader.shard(recovered.value, 'shard:available');
    check(recovered.cache === 'stored' && recoveredShard.cache === 'stored' && calls.length === 4
      && recovered.warnings.includes('Corrupt cached shard discarded') && recoveredShard.warnings.includes('Corrupt cached shard discarded'),
      'Corrupt cached resources were not verified and recovered');
    let missingCode;
    try { await loader.shard(recovered.value, 'shard:missing'); } catch (error) { missingCode = error.code; }
    check(missingCode === 'COVERAGE_UNAVAILABLE', 'Missing shard did not retain explicit coverage failure');
    check(await backend.get(store.key(summary.id)) === original, 'Retained artifact bytes changed');
    const selected = await store.select(summary.id), metadata = store.inspect(selected);
    check(metadata.summary.hash === summary.hash && metadata.source.hash === source.hash, 'Source or artifact identity changed');
    return { ok: true, phase: 'pack-integrity-verified', database: config.database, manifestSHA256: config.pointer.manifestSHA256,
      shardSHA256: recovered.value.shards[0].sha256, artifactSHA256: summary.hash, sourceSHA256: source.hash,
      cacheReopened: true, corruptManifestAndShardRecovered: true, missingShard: missingCode,
      artifactBytesUnchanged: true, fetchedResources: calls.length, sourceHashes: config.sourceHashes, servedHashes: config.servedHashes };
  } finally { cache.close(); await backend.close(); }
}
const result = document.getElementById('result');
document.getElementById('check').addEventListener('click', async () => {
  try { result.textContent = JSON.stringify(await run(), null, 2); }
  catch (error) { result.textContent = JSON.stringify({ ok: false, error: String(error?.message ?? error), code: error?.code }, null, 2); }
});
