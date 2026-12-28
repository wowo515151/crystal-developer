import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwnedWorkbenchRunReceipt } from '../scripts/owned-workbench-run-receipt.mjs';

const accepted = {
  sourceCommit: 'a'.repeat(40), expectedSHA: 'a'.repeat(40),
  profileSHA256: 'b'.repeat(64), expectedProfileSHA256: 'b'.repeat(64),
  probe: '12345678-1234-1234-1234-123456789abc', runId: '52317864305',
  buildManifestSHA256: 'c'.repeat(64), phaseScope: ['stock-boot', 'selection-save', 'selection-reopen'],
  resultStatus: 'passed'
};

test('receipt binds exact source, profile, probe, run, manifest and phase scope', () => {
  const receipt = createOwnedWorkbenchRunReceipt(accepted);
  assert.deepEqual(receipt, {
    schema: 'owned-workbench-run-receipt@1', sourceCommit: accepted.sourceCommit,
    profileSHA256: accepted.profileSHA256, probe: accepted.probe, runId: accepted.runId,
    buildManifestSHA256: accepted.buildManifestSHA256, phaseScope: accepted.phaseScope,
    resultStatus: 'passed'
  });
  assert.equal(Object.isFrozen(receipt), true);
  assert.equal(Object.isFrozen(receipt.phaseScope), true);
  assert.deepEqual(createOwnedWorkbenchRunReceipt({ ...accepted, phaseScope: ['static-serving'] }).phaseScope,
    ['static-serving']);
});

test('stale reviewed profile digest cannot produce a success receipt', () => {
  assert.throws(() => createOwnedWorkbenchRunReceipt({ ...accepted,
    profileSHA256: 'd'.repeat(64) }), /profile digest mismatch/u);
});

test('receipt rejects source, manifest, probe, run and result mismatches', () => {
  for (const changed of [
    { sourceCommit: 'd'.repeat(40) }, { buildManifestSHA256: 'x' },
    { probe: 'not-a-probe' }, { runId: 'not-a-run' }, { runId: '0' }, { runId: 0 },
    { runId: [] }, { runId: {} }, { resultStatus: 'failed' }
  ]) assert.throws(() => createOwnedWorkbenchRunReceipt({ ...accepted, ...changed }));
});

test('receipt rejects missing, reordered and unauthorized phases', () => {
  for (const phaseScope of [
    ['stock-boot'], ['selection-save', 'stock-boot', 'selection-reopen'],
    ['stock-boot', 'selection-save', 'selection-reopen', 'solver-run'],
    ['static-serving', 'selection-save'], []
  ]) assert.throws(() => createOwnedWorkbenchRunReceipt({ ...accepted, phaseScope }));
});
