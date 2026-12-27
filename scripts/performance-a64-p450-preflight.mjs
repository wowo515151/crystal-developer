import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { reserveManagedHandoff } from './prepare-managed-handoff.mjs';

const A64 = Object.freeze({
  readbackPath: '.runtime/goal-20261227-1300-abt-admin-a64-install-v1/readback.json',
  readbackSHA256: '66eeaabc1058f6587f99878d0fa5ed8a91a5759b70dcc25d78c02c263d03342b',
  statePath: 'management/state.json',
  stateSHA256: '43963d93be274b4e0fe9fab9cbde1ab159ba040b15bdf3e939317d3d675e7ed0',
  a63Path: '.runtime/goal-20261227-1200-abt-admin-a63-install-v1/readback.json',
  a63SHA256: 'c612659c201da7f3903531f03764f20d7836b5c631d9b21d57450a51ed7ae71b',
  a63CloseoutSHA256: '9a997ec34fdef3fc4dfda385f9ef18ad6b43631e114a266fe84d1f5098159257',
  approvalSHA256: '24ce19e0d43c14a040c6f7b94f2625628f988103f8370ce6ea069d5de248b37d',
  a63SnapshotPath: '.runtime/a63-p447-authenticated-preflight-20261227-v1/state.json.gz',
  a63SnapshotSHA256: '88237b8eb4b22f6da2f937cef8397cad686d3343aff203c4dc92da9451a47917',
  p447Path: '.runtime/performance-13-20261227-v1/receipt.json',
  p447SHA256: 'aafbefb120bfbef6e84775c16ce56b47297beb8b3efaf155d24440bf67d63452',
  p447ReadbackSHA256: 'aeb4958678efcccbbae340583b5dc6c0bdca003dbf96963fe48711ce35afc99d',
  cycle: '2026-12-27 14:00 ABT',
  cycleUTC: '2026-12-27T20:00:00Z'
});

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (root, path, expected) => {
  const bytes = readFileSync(join(root, path));
  const sha256 = hash(bytes);
  if (expected !== undefined) assert.equal(sha256, expected, 'Pinned evidence mismatch: ' + path);
  return { path, sha256, bytes, data: path.endsWith('.json') ? JSON.parse(bytes) : null };
};

/** Authenticate the installed A64 -> P447 context, before any P450 review input exists. */
export function verifyA64P450Preflight(root) {
  const a64 = read(root, A64.readbackPath, A64.readbackSHA256);
  const state = read(root, A64.statePath, A64.stateSHA256);
  const a63 = read(root, A64.a63Path, A64.a63SHA256);
  const a63Closeout = read(root, a64.data.predecessorCloseoutPath, A64.a63CloseoutSHA256);
  const approval = read(root, a64.data.approvalPath, A64.approvalSHA256);
  const a63Snapshot = read(root, A64.a63SnapshotPath, A64.a63SnapshotSHA256);
  const p447 = read(root, A64.p447Path, A64.p447SHA256);
  const p447Readback = read(root, '.runtime/performance-13-20261227-v1/readback.json', A64.p447ReadbackSHA256);

  assert.equal(a64.data.state, 'installed-and-readback-verified');
  assert.equal(a64.data.cycle, '2026-12-27 13:00 ABT');
  assert.equal(a64.data.statePath, A64.statePath);
  assert.equal(a64.data.installedStateSHA256, state.sha256);
  assert.equal(a64.data.predecessorPath, a63.path);
  assert.equal(a64.data.predecessorSHA256, a63.sha256);
  assert.equal(a64.data.predecessorCloseoutPath, a63Closeout.path);
  assert.equal(a64.data.predecessorCloseoutSHA256, a63Closeout.sha256);
  assert.equal(a64.data.statePreimageSHA256, a63.data.installedStateSHA256);
  assert.equal(a64.data.approvalSHA256, approval.sha256);
  assert.equal(approval.data.finalOwnerRelease, true);
  assert.equal(approval.data.rolesAccepted, true);

  const previousState = JSON.parse(gunzipSync(a63Snapshot.bytes));
  assert.equal(hash(gunzipSync(a63Snapshot.bytes)), a63.data.installedStateSHA256);
  assert.equal(previousState.next_role_sequence, 446);
  assert.equal(previousState.hourly_admin_latest.cycle, '2026-12-27 12:00 ABT');

  assert.equal(p447.data.sequence, 447);
  assert.equal(p447.data.cycle, '2026-12-27 13:00 ABT');
  assert.equal(p447Readback.data.accountUsageComparison.sequence, 447);
  assert.equal(p447Readback.data.receiptPath, p447.path);
  assert.equal(p447Readback.data.receiptSHA256, p447.sha256);
  assert.equal(a64.data.usageSampleSource, p447.path);
  assert.equal(a64.data.usageSampleSHA256, p447.sha256);

  const latest = state.data.hourly_admin_latest;
  assert.equal(latest.cycle, '2026-12-27 13:00 ABT');
  assert.equal(latest.closeout, a64.data.closeoutPath);
  assert.equal(latest.statePath, A64.statePath);
  assert.equal(state.data.next_hourly_review_utc, A64.cycleUTC);
  assert.equal(state.data.next_role_sequence, 449);
  assert.deepEqual(latest.nextCycle.orderedRoleSequences, [449, 450, 451]);
  assert.equal(latest.nextCycle.nextUTC, A64.cycleUTC);
  assert.equal(latest.nextCycle.comparePerformanceSequence, 447);
  assert.equal(state.data.hourly_admin_history.length, a64.data.historyRows);
  assert.deepEqual(latest.roles.map(row => row.sequence), [446, 447, 448]);
  const priorRole = latest.roles.find(row => row.role === 'Performance');
  assert.equal(priorRole.sequence, 447);
  assert.equal(priorRole.receiptPath, p447.path);
  assert.equal(priorRole.receiptSHA256, p447.sha256);
  assert.equal(priorRole.readbackPath, p447Readback.path);
  assert.equal(priorRole.readbackSHA256, p447Readback.sha256);

  return Object.freeze({ status: 'A64-P447-authenticated; inert-until-C449', cycle: A64.cycle,
    cycleUTC: A64.cycleUTC, expectedRoleSequence: 450, requiredPriorConformanceSequence: 449,
    comparePerformanceSequence: 447,
    evidence: Object.freeze({ a64: { path: a64.path, sha256: a64.sha256 }, state: { path: state.path, sha256: state.sha256 },
      a63: { path: a63.path, sha256: a63.sha256 }, a63Closeout: { path: a63Closeout.path, sha256: a63Closeout.sha256 },
      a63Snapshot: { path: a63Snapshot.path, sha256: a63Snapshot.sha256, uncompressedSHA256: a63.data.installedStateSHA256 },
      approval: { path: approval.path, sha256: approval.sha256 }, p447: { path: p447.path, sha256: p447.sha256 },
      p447Readback: { path: p447Readback.path, sha256: p447Readback.sha256 } }),
    usageObservationPerformed: false, roleInstalled: false, futureEvidenceCreated: false });
}

/** Call only after authentic C449 artifacts are installed; existing shared validation remains authoritative. */
export function bindP450FromActualC449(root, cycleInputs) {
  const preflight = verifyA64P450Preflight(root);
  const require = createRequire(import.meta.url);
  const context = require('../../scripts/performance-context.cjs').performanceContext(root, preflight.cycle, cycleInputs);
  assert.equal(context.sequence, preflight.expectedRoleSequence);
  assert.equal(context.previousPerformance.path, preflight.evidence.p447.path);
  assert.equal(context.previousPerformance.sha256, preflight.evidence.p447.sha256);
  return context;
}

/** Reserve first, then preserve the verified current state bytes and inert draft. */
export function prepareA64P450Handoff(root, name = 'a64-p450-authenticated-preflight-20261227-v1') {
  const verified = verifyA64P450Preflight(root);
  const stateBytes = readFileSync(join(root, A64.statePath));
  assert.equal(hash(stateBytes), verified.evidence.state.sha256, 'State changed after authenticated preflight');
  const handoff = reserveManagedHandoff(root, name);
  const snapshot = gzipSync(stateBytes, { level: 9, mtime: 0 });
  const draft = { schema: 1, status: 'inert-awaiting-authentic-C449', purpose: 'Authenticated A64 -> P450 Performance context; no usage observation or P450 reservation.',
    cycle: verified.cycle, cycleUTC: verified.cycleUTC, nextRoleSequence: 449, targetPerformanceSequence: 450,
    comparePerformanceSequence: verified.comparePerformanceSequence, evidence: verified.evidence,
    stateSnapshot: { path: 'state.json.gz', compressedSHA256: hash(snapshot), uncompressedSHA256: verified.evidence.state.sha256 },
    nextAction: 'After C449 is installed, call bindP450FromActualC449(root, cycleInputs) using exact C449 receipt/readback/publication input digests.',
    limitations: ['C449 has not been verified by this preflight.', 'P450 review, account observation and role installation have not occurred.'] };
  handoff.writeNew('state.json.gz', snapshot);
  handoff.writeNew('draft.json', JSON.stringify(draft, null, 2) + '\n');
  return Object.freeze({ directory: handoff.directory, draft, snapshotBytes: snapshot.length });
}
