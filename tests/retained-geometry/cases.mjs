import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { projectRetainedGeometry } from '../../packages/sdk/src/retained-geometry-native.mjs';
import { dispatchRetainedGeometryAgent } from '../../packages/sdk/src/retained-geometry-agent.mjs';
import { inspectRetainedStructure } from '../../packages/sdk/src/retained-structure-native.mjs';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
import { cartesianToFractional } from '../../packages/core/src/structures.ts';
import { validateFirstPartyCellReciprocalPlaneInput } from '../../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const command = value => JSON.stringify({ protocolVersion: 1, requestId: 'geometry-test', method: 'catalogue.geometry.project', arguments: [value] });

export async function runRetainedGeometryCases(step) {
  const listing = await inspectRetainedStructure({ operation: 'list' });
  const ids = listing.structures.map(s => s.structureId);
  const request = { structureIds: ids, millerIndices: [1, 0, 0] };
  let result;
  await step('bounded-projection-and-parity', async () => {
    assert.equal(ids.length, 28);
    result = await projectRetainedGeometry(request);
    assert.equal(result.counts.requested, 28); assert.equal(result.counts.attempted, 28);
    assert.equal(result.counts.eligible, result.counts.projected);
    assert.equal(result.entries.length, 28);
    assert.equal(result.operatorExecution, 'not-run');
    assert.equal(result.measuredPropertyInheritance, false);
    for (const name of ['JVASP-42723','JVASP-43052','JVASP-87336']) {
      const entry = result.entries.find(x => x.structureId.endsWith(':' + name + ':structure'));
      assert.equal(entry.status, 'unsupported'); assert.match(entry.reason, /1–12 sites/);
    }
    const agent = JSON.parse(await dispatchRetainedGeometryAgent(command(request)));
    assert.equal(agent.ok, true); assert.deepEqual(agent.value, result);
  });
  await step('selected-source-and-method-binding', async () => {
    for (const name of ['JVASP-1002','JVASP-10076','JVASP-1219']) {
      const entry = result.entries.find(x => x.structureId.endsWith(':' + name + ':structure'));
      assert.equal(entry.status, 'projected');
      const original = await inspectRetainedStructure({ operation: 'inspect', structureId: entry.structureId });
      assert.equal(entry.source.structureSHA256, original.structureSHA256);
      assert.deepEqual(entry.source.pack, original.pack);
      assert.deepEqual(entry.source.sources, original.sources);
      assert.equal(entry.bindingSHA256, sha(canonicalPackJson({ source: entry.source, operatorInput: entry.operatorInput, mapping: entry.geometry.siteMapping })));
      assert.deepEqual(validateFirstPartyCellReciprocalPlaneInput(entry.operatorInput), entry.operatorInput);
      assert.deepEqual(entry.operatorInput.millerIndices, [1,0,0]);
      assert.equal(entry.geometry.siteMapping.length, original.structure.sites.length);
      for (const [index, site] of entry.geometry.siteMapping.entries()) {
        assert.equal(site.sourceSiteId, original.structure.sites[index].id);
        assert.deepEqual(site.sourceFractional, original.structure.sites[index].fractional);
        const back = cartesianToFractional(original.structure.lattice, site.cartesianAngstrom);
        assert.ok(back.every((x, axis) => Math.abs(x - site.sourceFractional[axis]) < 1e-10));
      }
    }
  });
  await step('invalid-missing-cancelled', async () => {
    const missing = await projectRetainedGeometry({ structureIds: ['missing'], millerIndices: [1,0,0] });
    assert.equal(missing.entries[0].status, 'missing'); assert.equal(missing.counts.eligible, 0);
    await assert.rejects(projectRetainedGeometry({ structureIds: [ids[0],ids[0]], millerIndices: [1,0,0] }), { code: 'VALIDATION_FAILED' });
    await assert.rejects(projectRetainedGeometry({ structureIds: [ids[0]], millerIndices: [2,0,0] }), { code: 'VALIDATION_FAILED' });
    const abort = new AbortController(); abort.abort();
    await assert.rejects(projectRetainedGeometry(request, abort.signal), { code: 'CANCELLED' });
    assert.equal(JSON.parse(await dispatchRetainedGeometryAgent(command(request), abort.signal)).error.code, 'CANCELLED');
    assert.equal(JSON.parse(await dispatchRetainedGeometryAgent('{}')).ok, false);
  });
  return { counts: result.counts, selected: ['JVASP-1002','JVASP-10076','JVASP-1219'], operatorExecution: 'not-run' };
}
