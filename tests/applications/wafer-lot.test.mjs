import assert from 'node:assert/strict';
import test from 'node:test';
import { waferLotBlocker } from '../../packages/applications/src/wafer-lot.ts';

// A synthetic gate fixture, never passed off as issued economics evidence.
function fixture() {
  const declaration = { lotId: 'out', grade: 'G2', priceDate: '2026-01-01', routeOperationIds: ['cut', 'qa'],
    evaluationId: 'batch:7', inspectionRef: 'inspection:7', inspectedPieces: '12', acceptedPieces: '10',
    rejectedPieces: '2', openReworkPieces: '0' };
  const accepted = { value: '10', unit: 'piece', basis: 'accepted-target:W',
    evidence: { status: 'experimental', references: ['inspection:7'] } };
  const spec = { form: { status: 'known', value: 'wafer' }, grade: { status: 'known', value: 'G2' } };
  const target = { id: 'W', spec, withdrawals: [{ lotId: 'out' }] };
  const terminal = { id: 'qa', recipe: { steps: [{ operation: 'quality-assessment' }] },
    outputs: [{ lotId: 'out', disposition: 'inventory' }], feeds: [{ lotId: 'rough' }] };
  const nativeLot = { id: 'out', available: { value: '0' }, withdrawn: { value: '2/3' } };
  const reject = { id: 'out:rejected', operationId: 'qa', category: 'rejected', amount: { value: '1/7' } };
  const result = { id: 'W', acceptedMass: { value: '1/5' } };
  const evaluation = { id: 'batch:7', priceDate: '2026-01-01', completeness: 'scenario_total', financiallyRankable: true,
    projectedFlow: { targets: [target], operations: [{ id: 'cut', outputs: [{ lotId: 'rough' }], feeds: [] }, terminal] },
    flow: { targets: [result], lots: [nativeLot], streams: [reject] } };
  return { declaration, accepted, evaluation, target, terminal, nativeLot, reject, result };
}
const check = f => waferLotBlocker(f.declaration, f.evaluation, 'W', ['qa', 'cut'], f.accepted);
test('single-lot declared closure is independent of route set ordering', () => {
  const f = fixture();
  assert.equal(check(f), undefined);
  f.reject.amount.value = '0'; f.declaration.rejectedPieces = '0'; f.declaration.inspectedPieces = '10';
  assert.equal(check(f), undefined);
});
const conflicts = {
  'wrong lot': f => f.declaration.lotId = 'near',
  'wrong grade': f => f.declaration.grade = 'G1',
  'missing grade': f => f.target.spec.grade.status = 'unknown',
  'different form': f => f.target.spec.form.value = 'ingot',
  'stale date': f => f.declaration.priceDate = '2024-01-01',
  'old evaluation': f => f.declaration.evaluationId = 'batch:6',
  'repeated operation': f => f.declaration.routeOperationIds = ['cut', 'cut'],
  'partial lineage': f => f.declaration.routeOperationIds.pop(),
  'wrong terminal': f => f.terminal.recipe.steps[0].operation = 'cutting',
  'terminal reused': f => f.terminal.feeds[0].lotId = 'out',
  'co-product': f => f.terminal.outputs.push({ lotId: 'extra' }),
  'waste': f => f.terminal.outputs[0].disposition = 'waste',
  'partial process': f => f.evaluation.completeness = 'partial_process',
  'unrankable': f => f.evaluation.financiallyRankable = false,
  'multiple withdrawals': f => f.target.withdrawals.push({ lotId: 'out' }),
  'partial lot': f => f.nativeLot.available.value = '1/3',
  'unspent': f => f.nativeLot.withdrawn.value = '0',
  'all rejected': f => { f.declaration.acceptedPieces = '0'; f.declaration.rejectedPieces = '12'; f.accepted.value = '0'; },
  'no mass': f => f.result.acceptedMass = null,
  'wrong accepted quantity': f => f.accepted.value = '12',
  'reference mismatch': f => f.declaration.inspectionRef = 'inspection:9',
  'unreviewed count': f => f.accepted.evidence.status = 'assumption',
  'wrong basis': f => f.accepted.basis = 'accepted-target:B',
  'wrong unit': f => f.accepted.unit = 'kg',
  'unknown rework': f => delete f.declaration.openReworkPieces,
  'open rework': f => f.declaration.openReworkPieces = '1',
  'unbalanced counts': f => f.declaration.inspectedPieces = '13',
  'unknown rejection': f => f.reject.amount = null,
  'invented acceptance': f => f.reject.amount.value = '0',
  'invalid pieces': f => f.declaration.rejectedPieces = '-1',
  'noncanonical count': f => f.declaration.acceptedPieces = '010',
  'forged device price': f => f.declaration.costPerWatt = '0.01',
  'unbounded integer': f => f.declaration.inspectedPieces = '1'.repeat(41)
};
for (const [name, mutate] of Object.entries(conflicts)) test(name, () => {
  const f = fixture(); mutate(f); assert.match(check(f), /^WAFER_/);
});
