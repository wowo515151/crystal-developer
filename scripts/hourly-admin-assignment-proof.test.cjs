'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { buildHourlyAdminPlan } = require('./hourly-admin-closeout.cjs');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture() {
  const cycle = { label: '2026-12-27 05:00 ABT', nextUTC: '2026-12-27T11:00:00Z', firstSequence: 422, roleSequences: [422, 423, 424] };
  const assignment = { owner: '/root/admin06', pass: 'A56', configuredModel: 'gpt-6-luna', configuredReasoningEffort: 'medium' };
  const audit = { assignment: { ...assignment, cycle: cycle.label, actualAgentModelNotExposedByRuntime: true }, cycle };
  const auditBytes = Buffer.from(JSON.stringify(audit));
  const approval = { finalOwnerRelease: true, rolesAccepted: true, cycle: cycle.nextUTC,
    firstSequence: cycle.firstSequence, preimage: 'a'.repeat(64), auditSHA256: digest(auditBytes) };
  const approvalBytes = Buffer.from(JSON.stringify(approval));
  const proof = { approvalPath: '.runtime/root-hourly-approval-05/accepted.json', approvalBytes, approval,
    approvalSHA256: digest(approvalBytes), auditPath: '.runtime/a56-audit.json', auditBytes, audit,
    auditSHA256: digest(auditBytes), pass: assignment.pass };
  const pins = { approvalSHA256: proof.approvalSHA256, auditSHA256: proof.auditSHA256 };
  const closeoutApproval = { accepted: true, sha256: proof.approvalSHA256, cycleUTC: cycle.nextUTC,
    firstSequence: cycle.firstSequence, preimage: approval.preimage };
  return { cycle, assignment, proof, pins, closeoutApproval };
}

test('a raw Root approval and pinned audit receipt authorize a delayed owner in the plan', () => {
  const x = fixture();
  const plan = buildHourlyAdminPlan({ assignment: x.assignment, cycle: x.cycle, assignmentProof: x.proof,
    assignmentProofPins: x.pins, approval: x.closeoutApproval });
  assert.equal(plan.administrator, '/root/admin06');
  assert.equal(plan.assignmentAuthorization.pins.auditSHA256, x.pins.auditSHA256);
  assert.throws(() => buildHourlyAdminPlan({ assignment: x.assignment, cycle: x.cycle }), /administrator-owner-mismatch/);
  assert.throws(() => buildHourlyAdminPlan({ assignment: x.assignment, cycle: x.cycle, assignmentProof: x.proof,
    approval: x.closeoutApproval }), /assignment-proof-pins-missing/);
});

test('proof rejects altered raw bytes, rehashed audit substitution, wrong assignment and stale approval bindings', () => {
  const x = fixture();
  const call = (assignment=x.assignment, cycle=x.cycle, proof=x.proof, pins=x.pins, approval=x.closeoutApproval) =>
    buildHourlyAdminPlan({ assignment, cycle, assignmentProof: proof, assignmentProofPins: pins, approval });
  assert.throws(() => call(x.assignment, x.cycle, { ...x.proof, approvalBytes: Buffer.from('changed') }), /assignment-proof-approval-bytes-mismatch/);
  assert.throws(() => call(x.assignment, x.cycle, { ...x.proof, auditBytes: Buffer.from('changed') }), /assignment-proof-audit-bytes-mismatch/);
  const substitutedAudit = { ...x.proof.audit, assignment: { ...x.proof.audit.assignment, owner: '/root/admin07' } };
  const substitutedBytes = Buffer.from(JSON.stringify(substitutedAudit));
  const selfRehashed = { ...x.proof, audit: substitutedAudit, auditBytes: substitutedBytes, auditSHA256: digest(substitutedBytes) };
  assert.throws(() => call({ ...x.assignment, owner: '/root/admin07' }, x.cycle, selfRehashed), /assignment-proof-audit-bytes-mismatch/);
  assert.throws(() => call({ ...x.assignment, configuredModel: 'other' }), /assignment-proof-owner-mismatch/);
  assert.throws(() => call(x.assignment, { ...x.cycle, firstSequence: 425 }), /assignment-proof-cycle-mismatch/);
  assert.throws(() => call(x.assignment, x.cycle, x.proof, x.pins, { ...x.closeoutApproval, preimage: '0'.repeat(64) }), /assignment-proof-closeout-approval-mismatch/);
});
