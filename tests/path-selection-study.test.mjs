import assert from 'node:assert/strict';
import test from 'node:test';
import { explainPathPointChange, loadPathSelectionStudy, runPathPointRecovery }
  from '../examples/path-selection-study.mjs';

test('line path point edits retain endpoint occurrences, source maps and independent Energy', async () => {
  const study = await loadPathSelectionStudy();
  const { firstOccurrence, secondOccurrence, middlePoint } = study.requests;
  assert.equal(study.sourceLineage.sampling, 'line');
  assert.deepEqual(study.sourceLineage.sourcePointIndices, [12, 13, 58]);
  assert.deepEqual(study.sourceLineage.repeatedEndpoint,
    { firstLocalIndex: 0, lastLocalIndex: 2, firstSourceIndex: 12, lastSourceIndex: 58 });

  const endpoint = await explainPathPointChange(firstOccurrence, secondOccurrence);
  assert.deepEqual(endpoint.previous.sourcePosition,
    { spin: 'nonpolarized', bandIndex: 14, kIndex: 12, siteIndex: 9, orbitalIndex: 3 });
  assert.deepEqual(endpoint.next.sourcePosition,
    { spin: 'nonpolarized', bandIndex: 14, kIndex: 58, siteIndex: 9, orbitalIndex: 3 });
  assert.deepEqual(endpoint.previous.kFractional, endpoint.next.kFractional);
  assert.deepEqual(endpoint.invalidatedNodeIds, ['Projection', 'Pair']);
  assert.deepEqual(endpoint.preservedNodeIds, ['Energy']);

  const middle = await explainPathPointChange(middlePoint, secondOccurrence);
  assert.notDeepEqual(middle.previous.kFractional, middle.next.kFractional);
  assert.equal(middle.previous.sourcePosition.kIndex, 13);
  assert.equal(middle.next.sourcePosition.kIndex, 58);
  assert.deepEqual(middle.invalidatedNodeIds, ['Projection', 'Pair']);
  assert.deepEqual(middle.preservedNodeIds, ['Energy']);
});

test('path comparison rejects different export bytes and repeated identical point selections', async () => {
  const study = await loadPathSelectionStudy();
  const { firstOccurrence, secondOccurrence, middlePoint } = study.requests;
  const differentExport = structuredClone(secondOccurrence);
  differentExport.sourceText += '\n';
  differentExport.expected.exportSHA256 = (await import('node:crypto')).createHash('sha256')
    .update(differentExport.sourceText).digest('hex');
  await assert.rejects(() => explainPathPointChange(firstOccurrence, differentExport),
    error => error.code === 'STALE_SELECTION');
  await assert.rejects(() => explainPathPointChange(middlePoint, structuredClone(middlePoint)),
    error => error.code === 'STALE_SELECTION');
});

test('checkpointed path recovery reuses verified Energy, rejects stale custody, and matches a clean run', async () => {
  const study = await loadPathSelectionStudy();
  const run = await runPathPointRecovery(study.requests.firstOccurrence,
    study.requests.secondOccurrence, study.requests.firstOccurrence);
  assert.deepEqual(run.reused, ['Energy']);
  assert.deepEqual(run.dispatched, ['Projection', 'Pair']);
  assert.equal(run.outputParity, true);
  assert.equal(run.resultParity, true);
  const planned = await explainPathPointChange(study.requests.firstOccurrence,study.requests.secondOccurrence);
  assert.equal(run.recovery.settlement.record.binding.definitionSHA256, planned.definitionSHA256);
  const pair = run.recovery.settlement.outputs.find(row => row.id === 'Pair').artifact.value;
  assert.equal(pair.projection.energyEV, pair.energy.energyEV);
  assert.deepEqual(pair.projection.kFractional, pair.energy.kFractional);
  assert.equal(pair.energyAgreement, null);
  assert.equal(pair.reason, 'DIFFERENT_OCCURRENCE');
  assert.equal(run.staleReceiptCode, 'STALE_CHECKPOINT');
  assert.deepEqual(run.revoked, { reused: [], energyStatus: 'failed', pairStatus: 'skipped' });
});
