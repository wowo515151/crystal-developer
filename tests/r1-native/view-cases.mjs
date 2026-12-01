import assert from 'node:assert/strict';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { processEvidence } from '../process/fixtures.ts';
import { defaultRunBudget } from '../../packages/runner/src/run-controller.ts';

/** Native fixture setup can seed large tables; the public inline contract remains capped at100 rows. */
export async function runDurableViewCases({ validators, fixture, makeRun, check, copy }) {
  const backend = new MemoryArtifactBackend();
  const createStore = () => new ArtifactStore({ projectId: 'project:durable-view', backend, validators,
    authorizeSelection: () => true });
  const store = createStore();
  const run = makeRun(fixture, { store });
  const provenance = copy(processEvidence.provenance);
  const values = Array.from({ length: 151 }, (_, index) => ({
    id: 'row:durable:' + String(index).padStart(3, '0'),
    cost: { perKgAccepted: { status: 'known', value: '35.00000000000000000000000000000000000001', unit: 'CAD/kg_accepted' } },
    properties: { zt: index % 2 ? { status: 'unknown', reasons: ['Deliberately absent synthetic value'] } : { status: 'known', value: index / 100 } },
    provenance: copy(provenance),
  }));
  const expected = copy(values);
  const seed = store.openRun({ runId: 'run:durable-seed', source: run.source, provenance });
  const collection = seed.createCollection(values);
  const original = await seed.outputTable({ name: 'seed-full-table', data: collection });
  await seed.finish('succeeded');
  const data = await run.invoke('results.openArtifact', [{ artifactId: original.id,
    expectedHash: original.hash, rowType: 'generic' }]);
  const descriptor = async (currentStore, view) => currentStore.read(
    await currentStore.select(view.descriptorArtifactId), { offset: 0, limit: 1 }).rows[0].value;
  let table, scatter, line, highlight, output;

  await check('durable-view-full-table-beyond-preview-matches-output-hash-and-provenance', async () => {
    output = await run.invoke('output.table', [{ name: 'exact-full-output', data }]);
    table = await run.invoke('view.table', [{ id: 'view:durable-table', data }]);
    const projected = await descriptor(store, table);
    assert.deepEqual(projected.dataArtifact, { id: original.id, hash: original.hash, rowType: 'generic', count: 151 });
    assert.equal(projected.dataArtifact.hash, output.hash);
    assert.equal(projected.preview.rows.length, 100);
    assert.equal(projected.preview.total, 151);
    assert.equal(projected.preview.truncated, true);
    const backing = await store.select(projected.dataArtifact.id);
    assert.deepEqual(store.inspect(backing).summary.provenance, provenance);
    assert.deepEqual(store.inspect(backing).source, run.source);
    assert.deepEqual(store.read(backing, { offset: 0, limit: 151 }).rows, expected);
    values[150].cost.perKgAccepted.value = '999';
    assert.equal(store.read(backing, { offset: 150, limit: 1 }).rows[0].cost.perKgAccepted.value,
      '35.00000000000000000000000000000000000001');
  });
  await check('durable-plots-reuse-table-and-retain-highlight-ids-beyond-preview', async () => {
    const selected = await run.invoke('results.select', [{ data, fields: ['id'],
      filters: [{ field: 'id', operator: 'eq', value: expected[150].id }], unknown: 'separate', limit: 10 }]);
    highlight = selected.matches;
    scatter = await run.invoke('view.scatter', [{ id: 'view:durable-scatter', data, highlight,
      x: 'cost.perKgAccepted', y: 'properties.zt' }]);
    line = await run.invoke('view.line', [{ id: 'view:durable-line', data, highlight,
      x: 'cost.perKgAccepted', y: 'properties.zt' }]);
    for (const view of [scatter, line]) {
      const projected = await descriptor(store, view);
      assert.deepEqual(projected.dataArtifact, { id: original.id, hash: output.hash, rowType: 'generic', count: 151 });
      assert.deepEqual(projected.highlightIds, [expected[150].id]);
      assert.equal(projected.points.length, 151);
      assert.equal(projected.points[150].x, expected[150].cost.perKgAccepted.value);
      assert.equal(projected.points[1].y, null);
    }
    // Unknown/nonmember highlight identity cannot become a persisted marker.
    const outsideOutput = await run.invoke('output.table', [{ name: 'outside-highlight', data: { rows: [{ id: 'row:outside' }] } }]);
    const outside = await run.invoke('results.openArtifact', [{ artifactId: outsideOutput.id,
      expectedHash: outsideOutput.hash, rowType: 'generic' }]);
    const rejected = await run.response('view.scatter', [{ id: 'view:outside', data, highlight: outside,
      x: 'cost.perKgAccepted', y: 'properties.zt' }]);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, 'VALIDATION_FAILED');
  });
  await check('native-view-collection-cache-reuses-prior-explicit-output-table', async () => {
    const selected = await run.invoke('results.select', [{ data, fields: ['id', 'provenance'], filters: [], unknown: 'separate', limit: 151 }]);
    const exported = await run.invoke('output.table', [{ name: 'projected-source-output', data: selected.matches }]);
    for (const id of ['view:cache-a', 'view:cache-b']) {
      const view = await run.invoke('view.table', [{ id, data: selected.matches }]);
      const projected = await descriptor(store, view);
      assert.deepEqual(projected.dataArtifact, { id: exported.id, hash: exported.hash, rowType: 'generic', count: 151 });
    }
    const fresh = await run.invoke('results.select', [{ data, fields: ['id'], filters: [], unknown: 'separate', limit: 2 }]);
    const first = await run.invoke('view.table', [{ id: 'view:before-named-output', data: fresh.matches }]);
    const firstDescriptor = await descriptor(store, first);
    const named = await run.invoke('output.table', [{ name: 'must-retain-explicit-name', data: fresh.matches }]);
    assert.equal(named.name, 'must-retain-explicit-name');
    assert.notEqual(named.id, firstDescriptor.dataArtifact.id);
    assert.equal(named.hash, firstDescriptor.dataArtifact.hash);
    const again = await run.invoke('view.table', [{ id: 'view:after-named-output', data: fresh.matches }]);
    assert.deepEqual((await descriptor(store, again)).dataArtifact, firstDescriptor.dataArtifact);
  });
  await check('durable-view-store-reload-after-run-close-retains-all-rows-and-identities', async () => {
    await run.native.finish('succeeded');
    const reloaded = createStore();
    for (const view of [table, scatter, line]) {
      const projected = await descriptor(reloaded, view);
      const selection = await reloaded.select(projected.dataArtifact.id);
      const metadata = reloaded.inspect(selection);
      assert.equal(metadata.summary.hash, projected.dataArtifact.hash);
      assert.equal(metadata.rowType, projected.dataArtifact.rowType);
      const all = [];
      for (let offset = 0; offset < projected.dataArtifact.count; offset += 50) {
        const page = reloaded.read(selection, { offset, limit: 50 });
        assert.equal(page.total, 151);
        all.push(...page.rows);
      }
      assert.deepEqual(all, expected);
      assert.equal(all[150].id, expected[150].id);
      if (view !== table) assert.deepEqual(projected.highlightIds, [all[150].id]);
    }
    const denied = await run.response('results.page', [data, { offset: 100, limit: 51 }]);
    assert.equal(denied.ok, false);
  });
  await check('inline-table-view-uses-same-durable-table-format', async () => {
    const inline = makeRun(fixture, { store });
    const view = await inline.invoke('view.table', [{ id: 'view:inline-durable', data: { rows: [{ id: 'inline:1', exact: '1.00000000000000000001' }] } }]);
    const projected = await descriptor(store, view);
    assert.equal(projected.dataArtifact.rowType, 'generic');
    assert.equal(projected.dataArtifact.count, 1);
    await inline.native.finish('succeeded');
    const reloaded = createStore();
    const selection = await reloaded.select(projected.dataArtifact.id);
    assert.deepEqual(reloaded.read(selection, { offset: 0, limit: 1 }).rows, [{ id: 'inline:1', exact: '1.00000000000000000001' }]);
  });
  await check('durable-view-backing-tables-retain-native-artifact-quotas', async () => {
    const constrained = makeRun(fixture, { budget: { ...defaultRunBudget, artifactBytes: 1 } });
    const result = await constrained.response('view.table', [{ id: 'view:quota', data: { rows: [{ id: 'quota:1' }] } }]);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'RESOURCE_LIMIT');
    assert.deepEqual(constrained.native.views(), []);
    assert.deepEqual(await constrained.native.finish('succeeded'), []);
  });
}
