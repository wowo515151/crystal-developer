import assert from 'node:assert/strict';
import { runNegativeDiscoveryExample } from './examples/generated-discovery-negatives.mjs';

const phases = new Set(['SELECTION','CAMPAIGN','RESUME','FAULT','SCREEN','AGENT','SAVE','INSPECT',
  'ACCOUNTING','DECISIONS','PARITY','CUSTODY','AUTHORITY']);
let phase = 'BOOTSTRAP';
const mark = value => { if (!phases.has(value)) throw Error('Unknown phase'); phase = value; };
try {
  const r = await runNegativeDiscoveryExample(mark);
  mark('ACCOUNTING');
  assert.equal(r.before.accounting.requested, 5);
  assert.equal(r.before.accounting.pending, 1);
  assert.equal(r.before.accounting.failed, 1);
  assert.equal(r.after.accounting.complete, 4);
  assert.equal(r.after.accounting.failed, 1);
  assert.equal(r.after.rows[0].status, 'complete');
  assert.equal(r.after.rows[0].reason, 'UNVISITED_site-budget');
  assert.equal(r.after.rows[0].proposal.batch.candidates.length, 0);
  assert.equal(r.after.rows[0].proposal.batch.accounting.unvisitedTuples, 2);
  assert.equal(r.after.rows[1].status, 'failed');
  assert.equal(r.after.rows[1].reason, 'SELECTION_OR_GENERATION_UNAVAILABLE');
  assert.equal(r.after.rows[1].proposal, null);
  mark('FAULT');
  assert.equal(r.injected, 1);
  assert.equal(r.faultEvidence.accounting.failed, 1);
  assert.equal(r.faultEvidence.rows[0].status, 'failed');
  assert.equal(r.faultEvidence.rows[0].reason, 'SELECTION_OR_GENERATION_UNAVAILABLE');
  assert.equal(r.faultEvidence.rows[0].proposal, null);
  assert.equal(r.recoveryEvidence.accounting.complete, 1);
  assert.equal(r.recoveryEvidence.rows[0].status, 'complete');
  assert.ok(r.recoveryEvidence.rows[0].proposal.batch.candidates.length > 0);
  assert.equal(r.after.rows[0].status, 'complete');
  assert.equal(r.after.rows[0].proposal.batch.candidates.length, 0);
  mark('DECISIONS');
  assert.equal(r.after.rows[2], r.before.rows[2]);
  assert.ok(r.after.rows[2].decisions.some(d => d.outcome === 'missing-evidence'));
  assert.ok(r.after.rows[3].decisions.some(d => d.outcome === 'duplicate'));
  assert.ok(r.after.rows[4].decisions.some(d => d.outcome === 'missing-evidence'));
  mark('PARITY');
  assert.equal(r.agentScreen.ok, true);
  assert.deepEqual(r.agentScreen.value, r.screen);
  assert.equal(r.agentRejected.error.code, 'VALIDATION_FAILED');
  assert.equal(r.agentCancelled.error.code, 'CANCELLED');
  mark('CUSTODY');
  assert.equal(r.first.accepted, 'unsaved-memory');
  assert.equal(r.second.accepted, 'unsaved-memory');
  assert.equal(r.inspection.evidence.entries[1].record.parent.sha256, r.first.recordSHA256);
  assert.deepEqual(r.inspection.evidence.entries[1].record.evidence, r.after);
  mark('AUTHORITY');
  assert.equal(r.inspection.authority, 'none');
  assert.equal(r.inspection.executed, false);
  assert.deepEqual(r.agentPackage.value, r.inspection);
  await assert.rejects(() => r.host.resume(r.inspection.evidence.entries[0].record.evidence, r.request),
    { code: 'NATIVE_HANDLE_REQUIRED' });
  await assert.rejects(() => r.host.resume(structuredClone(r.partial), r.request), { code: 'NATIVE_HANDLE_REQUIRED' });
  console.log('NEGATIVE_EXERCISE_PASSED');
} catch {
  console.log('NEGATIVE_PHASE_' + phase + '_FAILED');
  process.exitCode = 1;
}
