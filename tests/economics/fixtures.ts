import type { CostScenario, EconomicMoney, EconomicEvidence, EconomicCategory } from '../../packages/economics/src/scenario.ts';
import { processCostCategories } from '../../packages/economics/src/scenario.ts';
import type { MaterialFlowScenario, MaterialFlowContext } from '../../packages/core/src/material-flow.ts';
import { speciesAmountBasis } from '../../packages/core/src/material-flow.ts';
import { scenario, massContext, h2, o2, species, operation, stock, target, molarMass, fraction } from '../material-flow/fixtures.ts';
import { reaction } from '../reactions/fixtures.ts';
import { processEvidence } from '../process/fixtures.ts';
type Mutable<T> = T extends readonly (infer I)[] ? Mutable<I>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export const clone = <T>(value: T): Mutable<T> => JSON.parse(JSON.stringify(value)) as Mutable<T>;
export const userEvidence: Extract<EconomicEvidence, { kind: 'user-assumption' }> = { kind: 'user-assumption', reference: 'fixture:assumption', rationale: 'Hand-authored synthetic numerical conformance values; not a current supplier quotation' };
export function quote(value: string, currency = 'CAD'): Mutable<Exclude<EconomicMoney, { status: 'unknown' }>> { return { status: 'known', value, currency, evidence: clone(userEvidence), ...(value === '0' ? { zeroRationale: 'Explicit synthetic zero fee' } : {}) }; }
export function flowFixture(): Mutable<MaterialFlowScenario> { const flow = clone(scenario()); for (const stock of flow.stocks) stock.offered.value = '10'; return flow; }
export function contextFixture(flow: MaterialFlowScenario): MaterialFlowContext {
  const context = massContext(flow.operations), capacity = flow.operations[0].recipe.steps[0].equipment.capacity;
  return { ...context, equipment: { status: 'known', value: [{ classId: 'equipment:fixture', capacity, atmospheres: { status: 'known', value: ['synthetic'] }, evidence: processEvidence }] } };
}
export function costScenario(): Mutable<CostScenario> {
  const categories: Mutable<EconomicCategory>[] = processCostCategories.map(category => ({ category, status: 'not-applicable', evidence: clone(userEvidence) }));
  categories[categories.findIndex(category => category.category === 'equipment')] = { category: 'equipment', status: 'rates', rates: [{ id: 'rate:equipment', operationId: 'make', quote: quote('0.1'), driver: { kind: 'elapsed-seconds' }, includes: [] }] };
  categories[categories.findIndex(category => category.category === 'labor')] = { category: 'labor', status: 'rates', rates: [{ id: 'rate:labor', operationId: 'make', quote: quote('1'), driver: { kind: 'active-labor-seconds' }, includes: [] }] };
  categories[categories.findIndex(category => category.category === 'overhead')] = { category: 'overhead', status: 'rates', rates: [{ id: 'rate:overhead', operationId: 'batch', quote: quote('10'), driver: { kind: 'fixed', quantity: '1', basis: 'selected-batch' }, includes: [] }] };
  return { id: 'cost-scenario:base', version: '1', label: 'base', currency: 'CAD', priceDate: '2026-11-30', location: { status: 'known', value: 'Synthetic scenario location, not a vendor market' }, acceptedTargetIds: ['target:water'], inventoryValuation: 'replacement',
    stockPrices: [h2, o2].map((species, index) => ({ stockId: 'stock:' + species.speciesId, speciesId: species.speciesId, compositionId: species.composition.id, formulaBasis: species.composition.basis, grade: 'fixture-grade', unit: 'mol', quantityBasis: speciesAmountBasis(species), replacement: quote(index ? '3' : '2'), historical: quote('1'), purchase: quote(index ? '3' : '2'), packageSize: '1', minimumOrder: index ? '1' : '5', unusedPolicy: 'carry-recoverable', unusedRationale: 'Explicit nominal unused input stock carried at selected inventory valuation' })),
    categories, credits: [], fx: [], production: { scaleBasis: 'Actual selected finite flow/accepted target withdrawals', annualOutput: null, annualUnit: 'kg_accepted/year', utilization: null, evidence: clone(userEvidence) },
    operatingModels: [{ operationId: 'make', elapsed: 'fixed-per-batch', labor: 'linear-with-extent', resources: [], evidence: clone(userEvidence) }] };
}
/** Independent two-stage example: A->B->C, each nominal conversion1/2.
 * Target1 requires downstream extent2 and upstream extent4. All masses/prices are synthetic.
 */
export function twoStageFixture(): { flow: Mutable<MaterialFlowScenario>; context: MaterialFlowContext; scenario: Mutable<CostScenario> } {
  const a = species('stage-a', { H: '1' }), b = species('stage-b', { H: '1' }), c = species('stage-c', { H: '1' });
  const first = reaction([{ kind: 'material', species: a, coefficient: '1' }], [{ kind: 'material', species: b, coefficient: '1' }], { id: 'reaction:upstream', phaseSpecificity: 'explicit' });
  const second = reaction([{ kind: 'material', species: b, coefficient: '1' }], [{ kind: 'material', species: c, coefficient: '1' }], { id: 'reaction:downstream', phaseSpecificity: 'explicit' });
  const upstream = clone(operation('upstream', [a], [b], first)), downstream = clone(operation('downstream', [b], [c], second));
  downstream.feeds[0].lotId = upstream.outputs[0].lotId;
  const flow: Mutable<MaterialFlowScenario> = { id: 'flow:two-stage', stocks: [clone(stock(a, '20'))], operations: [upstream, downstream], targets: [clone(target('target:c', c, downstream.outputs[0].lotId, 1))] };
  for (const [index, op] of flow.operations.entries()) { const step = op.recipe.steps[0]; step.fractions.conversion = clone(fraction('0.5', 'conversion')); step.elapsedSeconds = { status: 'known', value: index ? 20 : 10 }; step.activeLaborSeconds = { status: 'known', value: index ? 2 : 1 }; step.equipment.classId = 'equipment:' + op.id; if (step.equipment.capacity.status === 'known') step.equipment.capacity.value.upper.value = 1; }
  const context: MaterialFlowContext = { reactionRecords: new Map([[first.id, first], [second.id, second]]), molarMasses: [molarMass(a, '1'), molarMass(b, '1'), molarMass(c, '1')],
    equipment: { status: 'known', value: flow.operations.map(op => ({ classId: op.recipe.steps[0].equipment.classId, capacity: clone(op.recipe.steps[0].equipment.capacity), atmospheres: { status: 'known', value: ['synthetic'] }, evidence: processEvidence })) } };
  const economic = costScenario(); economic.id = 'cost-scenario:two-stage'; economic.acceptedTargetIds = ['target:c']; economic.stockPrices = [{ ...economic.stockPrices[0], stockId: 'stock:stage-a', speciesId: a.speciesId, compositionId: a.composition.id, formulaBasis: a.composition.basis, quantityBasis: speciesAmountBasis(a), minimumOrder: '1' }];
  economic.categories = economic.categories.map((category): Mutable<EconomicCategory> => category.category === 'equipment' || category.category === 'labor' ? { category: category.category, status: 'rates', rates: flow.operations.map(op => ({ id: 'rate:' + category.category + ':' + op.id, operationId: op.id, quote: quote('1'), driver: { kind: category.category === 'equipment' ? 'elapsed-seconds' : 'active-labor-seconds' }, includes: [] })) } : category);
  const overhead = economic.categories.find(category => category.category === 'overhead'); if (overhead?.status === 'rates') overhead.rates[0].quote = quote('3');
  economic.operatingModels = flow.operations.map(op => ({ operationId: op.id, elapsed: 'fixed-per-batch', labor: 'linear-with-extent', resources: [], evidence: clone(userEvidence) }));
  economic.batches = flow.operations.map(op => ({ operationId: op.id, extentIncrement: '1', extentBasis: op.extent.basis, evidence: clone(userEvidence) }));
  return { flow, context, scenario: economic };
}
