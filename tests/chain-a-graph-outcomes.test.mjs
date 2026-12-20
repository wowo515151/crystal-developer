import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeChainAGraph, inspectChainAGraph, syntheticChainAGraph } from '../packages/chains/src/chain-a-graph.ts';

test('resealed graph outcomes follow the shared unsuccessful-node policy', async () => {
  const { definition, inputs } = await syntheticChainAGraph();
  const native = await executeChainAGraph(definition, inputs);
  const replace = (result, id, status, code) => {
    const index = result.results.findIndex(node => node.id === id);
    assert.notEqual(index, -1);
    result.results[index] = { id, status, code };
    result.outputs = result.definition.outputs.map(key => result.results.find(node => node.id === key));
  };
  const failedBranch = () => {
    const result = structuredClone(native);
    replace(result, 'leftProject', 'failed', 'OPERATOR_FAILED');
    replace(result, 'leftHist', 'skipped', 'DEPENDENCY_FAILED');
    replace(result, 'compare', 'skipped', 'DEPENDENCY_FAILED');
    return result;
  };
  // One failed parent and one successful parent permit a skipped join.
  const valid = failedBranch();
  assert.equal((await inspectChainAGraph(valid, definition, inputs)).trust, 'integrity-checked-untrusted');
  for (const code of ['CANCELLED','TIMED_OUT','DEPENDENCY_FAILED']) {
    const contradictory = failedBranch();
    replace(contradictory, 'leftProject', 'failed', code);
    await assert.rejects(() => inspectChainAGraph(contradictory, definition, inputs), /Invalid unsuccessful chain outcome/);
    const parentSucceeded = structuredClone(native);
    replace(parentSucceeded, 'leftHist', 'failed', code);
    replace(parentSucceeded, 'compare', 'skipped', 'DEPENDENCY_FAILED');
    await assert.rejects(() => inspectChainAGraph(parentSucceeded, definition, inputs), /Invalid unsuccessful chain outcome/);
  }
  const failedChild = failedBranch();
  replace(failedChild, 'leftHist', 'failed', 'OPERATOR_FAILED');
  await assert.rejects(() => inspectChainAGraph(failedChild, definition, inputs), /Invalid unsuccessful chain outcome/);
  const skippedWithoutFailure = structuredClone(native);
  replace(skippedWithoutFailure, 'compare', 'skipped', 'DEPENDENCY_FAILED');
  await assert.rejects(() => inspectChainAGraph(skippedWithoutFailure, definition, inputs), /Invalid unsuccessful chain outcome/);
  for (const [status, code] of [['cancelled','TIMED_OUT'],['timed-out','CANCELLED']]) {
    const wrong = structuredClone(native); replace(wrong, 'compare', status, code);
    await assert.rejects(() => inspectChainAGraph(wrong, definition, inputs), /Invalid unsuccessful chain outcome/);
  }
  for (const [status, code] of [['cancelled','CANCELLED'],['timed-out','TIMED_OUT']]) {
    const allowed = structuredClone(native); replace(allowed, 'compare', status, code);
    assert.equal((await inspectChainAGraph(allowed, definition, inputs)).trust, 'integrity-checked-untrusted');
  }
});
