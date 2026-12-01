import { IndexedDBPackCache } from '../../packages/data/src/cache.ts';
import { IndexedDbArtifactBackend } from '../../packages/artifacts/src/indexeddb.ts';
import { ArtifactStore, type Validators } from '../../packages/artifacts/src/store.ts';
import { artifactSource, artifactProvenance } from '../artifacts/fixtures.ts';

/** Actual browser database boundaries, synthetic artifact and disposable catalogue bytes. */
export async function runPackCacheProbe(validators: Validators) {
  const sourceText = 'const retainedStudy = "survives catalogue cache eviction";\n';
  const sourceHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sourceText)))).map(x => x.toString(16).padStart(2, '0')).join('');
  const savedSource = { ...artifactSource, source: sourceText, hash: sourceHash };
  const database = 'crystal-pack-artifact-proof-' + crypto.randomUUID(), firstBackend = new IndexedDbArtifactBackend(database);
  const firstStore = new ArtifactStore({ projectId: 'pack-cache-proof', backend: firstBackend, validators, authorizeSelection: () => true });
  const run = firstStore.openRun({ runId: 'pack-cache:before', source: savedSource, provenance: artifactProvenance });
  const collection = run.createCollection([{ id: 'synthetic:saved', decimal: '123.00000000000000000001', unknown: { status: 'unknown', reason: 'synthetic' } }]);
  const summary = await run.outputTable({ name: 'Synthetic cache-eviction preservation proof', data: collection });
  await run.finish('cancelled'); await firstBackend.close();
  const bytes = new TextEncoder().encode('[{"id":"synthetic:cache"}]'), hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
  const key = 'crystal-pack:v1:shard:' + 'a'.repeat(64) + ':' + hash;
  const firstCache = await IndexedDBPackCache.open(); await firstCache.clear(); await firstCache.put(key, bytes); firstCache.close();
  const reopenedCache = await IndexedDBPackCache.open();
  const reopenedBytes = await reopenedCache.get(key); const reopenedText = reopenedBytes && new TextDecoder().decode(reopenedBytes);
  let invalidKeyRejected = false; try { await reopenedCache.put('crystal-user-artifacts-v1', bytes); } catch { invalidKeyRejected = true; }
  await reopenedCache.clear(); const evicted = await reopenedCache.get(key); reopenedCache.close();
  let closedRejected = false; try { await reopenedCache.get(key); } catch { closedRejected = true; }
  const secondBackend = new IndexedDbArtifactBackend(database);
  try {
    const store = new ArtifactStore({ projectId: 'pack-cache-proof', backend: secondBackend, validators, authorizeSelection: () => true });
    const selection = await store.select(summary.id), metadata = store.inspect(selection);
    const next = store.openRun({ runId: 'pack-cache:after', source: { ...savedSource, revision: 2 }, provenance: artifactProvenance });
    const rebound = next.rebind(selection), page = next.page(rebound, { offset: 0, limit: 1 }); await next.finish('succeeded');
    return { cacheDatabase: IndexedDBPackCache.databaseName, artifactDatabaseDistinct: database !== IndexedDBPackCache.databaseName,
      cacheReopenedText: reopenedText, cacheEvicted: evicted === undefined, invalidKeyRejected, closedRejected,
      artifactSummary: metadata.summary, source: metadata.source, page, artifactHashPreserved: metadata.summary.hash === summary.hash,
      limitations: ['Actual Chromium IndexedDB close/reopen and cache-only clear; no forced real browser quota exhaustion, cache eviction by OS, full project-manager reload or deployed fetch claim.'] };
  } finally { await secondBackend.close(); }
}
