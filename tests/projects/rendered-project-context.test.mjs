import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isRenderedProjectCurrent } from '../../apps/headless/src/project-caller-context.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';

test('rendered project context rejects stale and different callers before a CAS save', async () => {
  const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
  const source = 'Inert source';
  const inputs = {};
  const doc = { source: { documentId: 'doc:context', revision: 1, source, hash: sha(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: sha(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: async text => sha(text), timestamp: () => '2026-12-17T00:00:00.000Z' });
  await store.create('project:context', 'Context check', doc);
  await store.save('project:context', 1, { ...doc, preferences: { view: 'table' } });
  const active = (await store.open('project:context')).project;
  for (const [id, revision] of [['project:context', 1], ['project:other', 2], ['project:context', undefined], ['project:context', 2.5]]) {
    assert.equal(isRenderedProjectCurrent(id, revision, active.id, active.revision), false);
  }
  assert.equal(isRenderedProjectCurrent(active.id, active.revision, active.id, active.revision), true);
  await assert.rejects(store.save(active.id, 1, doc), error => error.code === 'REVISION_CONFLICT');
  assert.equal((await store.open(active.id)).project.revision, 2);
  await store.save(active.id, active.revision, doc);
  assert.equal((await store.open(active.id)).project.revision, 3);
});
