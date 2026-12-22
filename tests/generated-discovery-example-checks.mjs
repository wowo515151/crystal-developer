import { runBoundDiscoveryExample } from '../scripts/examples/generated-discovery-bound.mjs';
import assert from 'node:assert/strict';
import { runGeneratedDiscoveryExample } from '../scripts/examples/generated-discovery-native.mjs';

// Shared by the public example test and the fixed-phase hosted diagnostic.
export async function checkGeneratedDiscoveryExample(mark = () => {}) {
  const { before, after, first, second, inspection, response } = await runGeneratedDiscoveryExample(mark);
  mark('ACCOUNTING');
  assert.equal(before.accounting.pending, 2);
  assert.equal(after.accounting.complete, 4);
  assert.equal(after.scope, 'hypothetical-unqualified');
  mark('DECISIONS');
  assert.ok(after.rows.slice(0, 3).every(row => row.decisions.some(d => d.outcome === 'missing-evidence')));
  assert.ok(after.rows[3].decisions.some(d => d.outcome === 'duplicate'));
  mark('CUSTODY');
  assert.equal(first.accepted, 'unsaved-memory');
  assert.equal(second.accepted, 'unsaved-memory');
  assert.equal(inspection.authority, 'none');
  assert.equal(inspection.executed, false);
  assert.equal(inspection.evidence.entries[1].record.parent.sha256, first.recordSHA256);
  mark('AGENT_RESULT');
  assert.equal(response.ok, true);
  assert.deepEqual(response.value, inspection);
}

export async function checkBoundDiscoveryExample(mark = () => {}) {
  const r = await runBoundDiscoveryExample(mark);
  mark('BOUND_ASSERTIONS');
  assert.equal(r.before.accounting.complete, 3);
  assert.equal(r.before.accounting.pending, 1);
  assert.equal(r.after.accounting.complete, 4);
  assert.equal(r.after.scope, 'hypothetical-unqualified');
  for (let i = 0; i < 3; i++) assert.equal(r.after.rows[i], r.before.rows[i]);
  assert.equal(r.after.rows[0].decisions.find(d => d.pv).pv.assessment.outputs.bandgap.reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(r.after.rows[1].decisions.find(d => d.te).te.assessment.models[0].outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  const ceramic = r.after.rows[2].decisions.find(d => d.ceramic).ceramic.assessment;
  assert.equal(ceramic.models[0].outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(ceramic.models[1].densityAveraging, 'not-applicable');
  assert.equal(ceramic.elasticity.values.youngModulus.status, 'unknown');
  assert.equal(ceramic.scientificAdmission, false);
  assert.ok(r.after.rows[3].decisions.some(d => d.outcome === 'duplicate'));
  assert.equal(r.first.accepted, 'unsaved-memory');
  assert.equal(r.second.accepted, 'unsaved-memory');
  assert.equal(r.inspection.evidence.entries[1].record.parent.sha256, r.first.recordSHA256);
  assert.equal(r.inspection.authority, 'none');
  assert.equal(r.inspection.executed, false);
  assert.equal(r.response.ok, true);
  assert.deepEqual(r.response.value, r.inspection);
  await assert.rejects(() => r.host.resume(structuredClone(r.partial), r.request), { code: 'NATIVE_HANDLE_REQUIRED' });
}
