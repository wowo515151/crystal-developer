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
