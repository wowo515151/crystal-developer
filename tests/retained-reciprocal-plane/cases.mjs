import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectRetainedStructure } from '../../packages/sdk/src/retained-structure-native.mjs';
import { executeRetainedReciprocalPlane } from '../../packages/sdk/src/retained-reciprocal-plane-native.mjs';
import { dispatchRetainedReciprocalPlaneAgent } from '../../packages/sdk/src/retained-reciprocal-plane-agent.mjs';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
const sha = x => createHash('sha256').update(x).digest('hex');
const command = value => JSON.stringify({ protocolVersion: 1, requestId: 'plane-test', method: 'catalogue.reciprocal-plane', arguments: [value] });
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const close = (a, b) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), 'reciprocal duality tolerance');

export async function runRetainedReciprocalPlaneCases(step) {
  const listing = await inspectRetainedStructure({ operation: 'list' });
  const id = name => {
    const matches = listing.structures.filter(x => x.structureId.endsWith(':' + name + ':structure'));
    assert.equal(matches.length, 1); return matches[0].structureId;
  };
  const selections = [['JVASP-1002',[1,0,0]],['JVASP-10076',[0,1,0]],['JVASP-1219',[1,1,1]]];
  await step('source-bound-plane-and-sdk-agent', async () => {
    for (const [name, millerIndices] of selections) {
      const request = { structureId: id(name), millerIndices };
      const response = await executeRetainedReciprocalPlane(request);
      const result = response.result, node = result.outputs[0], input = result.inputs.projection;
      assert.equal(response.operatorExecution, 'completed'); assert.equal(response.measuredPropertyInheritance, false);
      assert.equal(node.status, 'succeeded');
      assert.equal(node.receipt.method, 'first-party-cell-reciprocal-plane@1');
      assert.equal(node.receipt.projectionSHA256, input.bindingSHA256);
      assert.equal(input.bindingSHA256, sha(canonicalPackJson({ source: input.source, operatorInput: input.operatorInput, mapping: input.geometry.siteMapping })));
      const original = await inspectRetainedStructure({ operation: 'inspect', structureId: request.structureId });
      assert.equal(input.source.structureSHA256, original.structureSHA256);
      assert.deepEqual(input.source.pack, original.pack);
      const plane = node.artifact.value.plane;
      assert.deepEqual(plane.millerIndices, millerIndices);
      for (const [axis, vector] of original.structure.lattice.vectors.entries())
        close(dot(vector, plane.reciprocalVectorAngstromInv), millerIndices[axis]);
      close(plane.dSpacingAngstrom * plane.reciprocalMagnitudeAngstromInv, 1);
      assert.equal(node.artifact.sha256, sha(canonicalPackJson(node.artifact.value)));
      const agent = JSON.parse(await dispatchRetainedReciprocalPlaneAgent(command(request)));
      assert.equal(agent.ok, true); assert.deepEqual(agent.value, response);
    }
  });
  await step('unsupported-invalid-cancelled', async () => {
    await assert.rejects(executeRetainedReciprocalPlane({ structureId: id('JVASP-42723'), millerIndices: [1,0,0] }), { code: 'UNSUPPORTED_CAPABILITY' });
    await assert.rejects(executeRetainedReciprocalPlane({ structureId: 'missing', millerIndices: [1,0,0] }), { code: 'NOT_FOUND' });
    await assert.rejects(executeRetainedReciprocalPlane({ structureId: id('JVASP-1002'), millerIndices: [2,0,0] }), { code: 'VALIDATION_FAILED' });
    const abort = new AbortController(); abort.abort();
    const request = { structureId: id('JVASP-1002'), millerIndices: [1,0,0] };
    await assert.rejects(executeRetainedReciprocalPlane(request, abort.signal), { code: 'CANCELLED' });
    assert.equal(JSON.parse(await dispatchRetainedReciprocalPlaneAgent(command(request), abort.signal)).error.code, 'CANCELLED');
    assert.equal(JSON.parse(await dispatchRetainedReciprocalPlaneAgent('{}')).ok, false);
  });
  return { selected: selections.map(([name, millerIndices]) => ({ name, millerIndices })),
    requested: 3, completed: 3, relativeTolerance: 1e-9, operator: 'first-party-cell-reciprocal-plane@1' };
}
