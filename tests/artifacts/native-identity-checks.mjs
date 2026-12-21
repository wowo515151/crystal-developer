import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { artifactSource, artifactProvenance } from './fixtures.ts';

/** Independent stored-byte checks over actual native selections. */
export async function checkStoredIdentity(validators, record) {
  const backend = new MemoryArtifactBackend();
  const store = new ArtifactStore({ projectId: 'project:identity', backend, validators,
    authorizeSelection: metadata => metadata.summary.runId === 'run:origin' });
  const first = store.openRun({ runId: 'run:origin', source: artifactSource, provenance: artifactProvenance });
  const sourceRows = [{ exact: '-35.0000000000000000000000001', condition: { value: 700, unit: 'K' }, unknown: { status: 'unknown' } }];
  const ref = first.createCollection(sourceRows);
  const output = await first.outputTable({ name: 'identity table', data: ref });
  const completed = await first.finish('succeeded');
  assert.equal(completed[0].status, 'complete');
  const key = store.key(output.id), original = await backend.get(key), stored = JSON.parse(original);
  // The persisted record is canonical JSON. Hash its payload independently.
  const digest = createHash('sha256').update(JSON.stringify(stored.payload), 'utf8').digest('hex');
  assert.equal(digest, output.hash);
  record('independent-persisted-payload-digest');
  const selection = await store.select(output.id);
  const next = store.openRun({ runId: 'run:consumer', source: { ...artifactSource, revision: 2 }, provenance: artifactProvenance });
  const rebound = next.rebind(selection), binding = next.binding(rebound);
  assert.equal(binding.hash, digest); assert.deepEqual(binding.source, artifactSource);
  assert.deepEqual(binding.provenance, artifactProvenance);
  assert.deepEqual(next.page(rebound, { offset: 0, limit: 1 }).rows, sourceRows);
  assert.throws(() => next.page(ref, { offset: 0, limit: 1 }), e => e.code === 'HANDLE_INVALID');
  assert.throws(() => next.rebind({ ...selection }), e => e.code === 'HANDLE_INVALID');
  const foreign = new ArtifactStore({ projectId: 'project:identity', backend, validators, authorizeSelection: () => true });
  assert.throws(() => foreign.inspect(selection), e => e.code === 'HANDLE_INVALID');
  record('fresh-rebind-source-provenance-and-store-ownership');
  for (const mutate of [
    value => { value.payload.source.revision++; },
    value => { value.payload.provenance.methodVersion = '2'; value.summary.provenance.methodVersion = '2'; },
    value => { value.payload.value[0].exact = '-36'; }
  ]) {
    const changed = JSON.parse(original); mutate(changed);
    await backend.put([{ key, text: JSON.stringify(changed) }]);
    await assert.rejects(() => store.select(output.id), e => e.code === 'VALIDATION_FAILED');
  }
  await backend.put([{ key, text: original }]);
  assert.equal(store.inspect(await store.select(output.id)).summary.hash, digest);
  await next.finish('succeeded');
  assert.throws(() => next.page(rebound, { offset: 0, limit: 1 }), e => e.code === 'CANCELLED');
  record('stored-source-provenance-and-value-tamper-rejected');
}
