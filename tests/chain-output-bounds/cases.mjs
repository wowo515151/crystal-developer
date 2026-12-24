import assert from 'node:assert/strict';
import { executePlannedChain } from '../../packages/chains/src/chain-executor.ts';
import { inspectRetainedStructure } from '../../packages/sdk/src/retained-structure-native.mjs';
import { executeRetainedReciprocalPlane } from '../../packages/sdk/src/retained-reciprocal-plane-native.mjs';

export async function runChainOutputBoundsCases(step) {
  const bounds = { maxArtifactBytes: 128, maxTotalArtifactBytes: 192, maxArtifactDepth: 10 };
  const nodes = ['cycle','large','invalid','good','child'].map(id => ({ id, operator: 'authored', parameters: {},
    binding: id === 'child' ? { node: 'cycle', port: 'result' } : { input: 'input' } }));
  const plan = { definition: { schemaVersion: 1, id: 'outputBounds', nodes, outputs: nodes.map(n => n.id),
    limits: { maxNodes: nodes.length, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } },
    inputs: { input: 1 }, order: nodes.map(n => n.id), definitionSHA256: '0'.repeat(64), inputsSHA256: '1'.repeat(64) };
  await step('authored-invalid-and-independent-branches', async () => {
    const cycle = {}; cycle.self = cycle;
    const result = await executePlannedChain(plan, async node => ({
      value: node.id === 'cycle' ? cycle : node.id === 'large' ? 'x'.repeat(256) : node.id === 'invalid' ? NaN : 'ok', receipt: {}
    }), undefined, undefined, bounds);
    assert.deepEqual(result.results.map(n => [n.status, n.code]), [
      ['failed','SERIALIZATION_INVALID'], ['failed','RESOURCE_LIMIT'], ['failed','SERIALIZATION_INVALID'],
      ['succeeded',undefined], ['skipped','DEPENDENCY_FAILED']
    ]);
    for (const n of result.results.filter(n => n.status !== 'succeeded')) assert.equal(n.artifact, undefined);
  });
  await step('total-budget-and-cancellation', async () => {
    const total = await executePlannedChain({ ...plan, definition: { ...plan.definition, nodes: nodes.slice(0, 2), outputs: ['cycle','large'] },
      order: ['cycle','large'] }, async () => ({ value: 'x'.repeat(100), receipt: {} }), undefined, undefined, bounds);
    assert.deepEqual(total.results.map(n => [n.status, n.code]), [['succeeded',undefined],['failed','RESOURCE_LIMIT']]);
    const controller = new AbortController();
    const cancelled = await executePlannedChain(plan, async () => { controller.abort(); return { value: 'late', receipt: {} }; },
      controller.signal, undefined, bounds);
    assert.ok(cancelled.results.every(n => n.status === 'cancelled' && !n.artifact));
  });
  await step('retained-plane-current-output', async () => {
    const listing = await inspectRetainedStructure({ operation: 'list' });
    const matches = listing.structures.filter(x => x.structureId.endsWith(':JVASP-1002:structure'));
    assert.equal(matches.length, 1);
    const response = await executeRetainedReciprocalPlane({ structureId: matches[0].structureId, millerIndices: [1,0,0] });
    assert.equal(response.operatorExecution, 'completed');
    assert.equal(response.result.schemaVersion, 1);
    assert.equal(response.result.outputs[0].status, 'succeeded');
    assert.equal(response.result.outputs[0].receipt.method, 'first-party-cell-reciprocal-plane@1');
    assert.equal(response.measuredPropertyInheritance, false);
  });
  return { authoredResourceCases: 2, retainedPlaneCases: 1, physicalAdmission: 'none' };
}
