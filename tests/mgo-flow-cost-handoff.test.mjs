import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMgoFlowCostHandoff } from '../apps/headless/src/mgo-flow-cost-handoff.ts';
import { buildMgoCostWorksheet, mgoCostCategories, mgoRouteReferenceId } from '../packages/data/src/mgo-process-reference.ts';
import { FinancialArithmetic } from '../packages/economics/src/decimal.ts';

// Synthetic ledger readback only. This does not run a flow, solver or cost model.
const assessed = {
  projectId:'project:synthetic', revision:1,
  record:{id:'flow:synthetic', bindingSHA256:'a'.repeat(64), routeReference:{id:mgoRouteReferenceId, bindingSHA256:'b'.repeat(64)}},
  result:{flow:{targets:[{id:'target:synthetic', acceptedMass:{value:'1', unit:'kg', basis:'synthetic'},
    checks:{inventory:{status:'pass'}, phase:{status:'unknown'}, productQuality:{status:'unknown'}, process:{status:'unknown'}}}]}}
};

test('modeled allocation and user worksheet never establish measured cost', () => {
  const money = new FinancialArithmetic();
  const worksheet = buildMgoCostWorksheet({ currency:null, priceDate:null, location:null,
    batchCostAssumptions:Object.fromEntries(mgoCostCategories.map(key => [key, null])) }, 1, 'Synthetic empty assumptions', money);
  const result = describeMgoFlowCostHandoff(assessed, [worksheet], money);
  assert.equal(result.worksheetId, worksheet.id);
  assert.equal(result.modeledAllocation.value, '1');
  assert.equal(result.measuredAcceptedMass, null);
  assert.equal(result.costPerAcceptedKg, null);
  assert.equal(result.financiallyRankable, false);
  assert.ok(result.missing.includes('flow-productQuality'));
  assert.ok(result.missing.includes('measured-accepted-mass-and-grade'));
});

test('invalid worksheet history remains unbound', () => {
  const result = describeMgoFlowCostHandoff(assessed, [{kind:'mgo-process-cost-worksheet', routeReferenceId:mgoRouteReferenceId}], new FinancialArithmetic());
  assert.equal(result.worksheetId, null);
  assert.ok(result.missing.includes('invalid-worksheet-history'));
});
