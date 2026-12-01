import { evaluateMaterialFlow, speciesAmountBasis, type MaterialFlowScenario, type MaterialFlowContext, type FlowAmount } from '../../core/src/material-flow.ts';
import { validateReaction, type ReactionContracts } from '../../core/src/reaction.ts';
import type { NativeSpecies } from '../../core/src/species.ts';
import { RationalArithmetic, type Rational } from '../../core/src/rational.ts';
import type { EconomicBatch } from './scenario.ts';
import { clone, freeze } from './scenario.ts';
import { invalid, unsupported } from './decimal.ts';
type Mutable<T> = T extends readonly (infer I)[] ? Mutable<I>[] : T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;
export interface OperationReplan {
  readonly operationId: string; readonly originalExtent: string; readonly extent: string;
  readonly originalBatchCount: string | null; readonly batchCount: string | null;
}
export interface SelectedDAGPlan { readonly flow: MaterialFlowScenario; readonly operations: readonly OperationReplan[]; readonly actualFlowEvaluations: 1; readonly diagnostics: readonly string[];
  readonly order: readonly string[]; readonly productions: readonly { readonly lotId: string; readonly speciesId: string; readonly amount: string }[];
  readonly method: 'reverse-topological-demand-sum-coproduct-max-fixed-feed-proportions' }
function ceiling(value: Rational, arithmetic: RationalArithmetic): Rational { const [n, d = '1'] = value.text.split('/'); if (n.startsWith('-')) invalid('Positive batch ratio required'); return arithmetic.signed(((BigInt(n) + BigInt(d) - 1n) / BigInt(d)).toString()); }
/** Bounded selected topology only: no OR choice, new supply, price optimization or factory scheduling.
 * Every required input scales with charged extent; coproducts share the maximum required extent.
 * Existing feed proportions are an explicit fixed-allocation constraint, revalidated against finite caps.
 * Extent relation verified against IUPAC E02283 (indexed primary definition,2026-12-01):
 * https://goldbook.iupac.org/terms/view/E02283/1000 . Demand divided by coefficient/yield
 * bounds extent; satisfying all coproduct bounds requires their maximum, not their sum.
 */
export function replanSelectedDAG(input: MaterialFlowScenario, contracts: ReactionContracts, arithmetic: RationalArithmetic, context: MaterialFlowContext, batches: readonly EconomicBatch[]): SelectedDAGPlan {
  const facts = evaluateMaterialFlow(input, contracts, arithmetic, context); // Full underlying records, never caller-authored validation status.
  const flow = clone(input) as Mutable<MaterialFlowScenario>;
  const parse = (value: string): Rational => value.includes('.') ? arithmetic.decimal(value) : arithmetic.signed(value);
  const zero = () => arithmetic.signed('0'), one = () => arithmetic.signed('1');
  const compare = (a: Rational, b: Rational): number => { const value = arithmetic.text(arithmetic.sub(a, b)); return value === '0' ? 0 : value.startsWith('-') ? -1 : 1; };
  const species = new Map(facts.records.species.map(species => [species.speciesId, species])), lots = new Map(facts.lots.map(lot => [lot.id, species.get(lot.speciesId)!]));
  const toMol = (amount: FlowAmount, material: NativeSpecies): Rational => {
    if (amount.basis !== speciesAmountBasis(material)) invalid('Backward demand species/formula basis mismatch'); const quantity = parse(amount.value); if (amount.unit === 'mol') return quantity;
    const model = facts.records.molarMasses.find(model => model.speciesId === material.speciesId && model.compositionId === material.composition.id && model.formulaBasis === material.composition.basis);
    if (!model) unsupported('Backward mass demand needs an exact species/formula-bound molar-mass model');
    if (amount.unit !== 'kg' && amount.unit !== 'g') unsupported('Unsupported backward demand unit');
    return arithmetic.div(amount.unit === 'g' ? arithmetic.div(quantity, parse('1000')) : quantity, parse(model.value));
  };
  const demands = new Map<string, Rational>(), add = (lotId: string, amount: Rational): void => { demands.set(lotId, arithmetic.add(demands.get(lotId) ?? zero(), amount)); };
  for (const target of flow.targets) for (const withdrawal of target.withdrawals) { const material = lots.get(withdrawal.lotId); if (!material) invalid('Selected target lot is missing'); add(withdrawal.lotId, toMol(withdrawal.amount, material)); }
  const records: OperationReplan[] = [], productions: { lotId: string; speciesId: string; amount: string }[] = [], diagnostics: string[] = [], batchMap = new Map(batches.map(batch => [batch.operationId, batch]));
  for (const batch of batches) if (!flow.operations.some(operation => operation.id === batch.operationId)) invalid('Batch model refers to an absent selected operation');
  for (const id of [...facts.order].reverse()) {
    const operation = flow.operations.find(operation => operation.id === id)!, step = operation.recipe.steps[0], states = new Map(operation.recipe.states.map(state => [state.id, state]));
    const old = parse(operation.extent.value), batch = batchMap.get(id); if (batch && batch.extentBasis !== operation.extent.basis) invalid('Operation batch extent basis mismatch');
    let inputCoefficients = new Map<string, Rational>(), outputCoefficients = new Map<string, Rational>();
    if (operation.reaction) {
      const validated = validateReaction(operation.reaction, contracts, arithmetic); if (validated.status !== 'nominal-exact' || !validated.record) unsupported('Cannot replan an invalid or indeterminate reaction');
      for (const term of validated.record.reactants) { if (term.kind !== 'material') unsupported('Electron flow replanning is unsupported'); inputCoefficients.set(term.species.speciesId, parse(term.coefficient)); }
      for (const term of validated.record.products) { if (term.kind !== 'material') unsupported('Electron flow replanning is unsupported'); outputCoefficients.set(term.species.speciesId, parse(term.coefficient)); }
    } else {
      if (step.inputs.length !== 1 || step.outputs.length !== 1 || states.get(step.inputs[0].stateId)?.speciesId !== states.get(step.outputs[0].stateId)?.speciesId) unsupported('Nonchemical backward projection requires one identity-preserving input/output');
      const speciesId = states.get(step.inputs[0].stateId)!.speciesId; if (!speciesId) invalid('Processing species identity is missing'); inputCoefficients.set(speciesId, one()); outputCoefficients.set(speciesId, one());
    }
    let delivered = one(); for (const role of ['conversion', 'recovery', 'acceptance'] as const) { const fraction = step.fractions[role]; if (fraction.status !== 'known' || parse(fraction.value).text === '0') unsupported('Positive known conditional fractions are required for backward production planning'); delivered = arithmetic.mul(delivered, parse(fraction.value)); }
    let extent = zero(), demanded = false;
    for (const output of operation.outputs) { const quantity = demands.get(output.lotId); if (!quantity || compare(quantity, zero()) === 0) continue; const state = states.get(output.stateId)!, coefficient = state.speciesId && outputCoefficients.get(state.speciesId); if (!coefficient) invalid('Selected output has no validated production coefficient'); const required = arithmetic.div(quantity, arithmetic.mul(coefficient, delivered)); if (compare(required, extent) > 0) extent = required; demanded = true; }
    if (!demanded) { extent = old; diagnostics.push(id + ':unrequested-selected-operation-retained-at-original-extent'); }
    const increment = batch ? parse(batch.extentIncrement) : null, originalBatchCount = increment ? ceiling(arithmetic.div(old, increment), arithmetic) : null;
    if (increment) extent = arithmetic.mul(ceiling(arithmetic.div(extent, increment), arithmetic), increment);
    operation.extent.value = arithmetic.text(extent);
    for (const output of operation.outputs) { const state = states.get(output.stateId)!, coefficient = state.speciesId && outputCoefficients.get(state.speciesId); if (!state.speciesId || !coefficient) invalid('Output production identity is missing'); productions.push({ lotId: output.lotId, speciesId: state.speciesId, amount: arithmetic.text(arithmetic.mul(arithmetic.mul(extent, coefficient), delivered)) }); }
    for (const port of step.inputs) {
      const state = states.get(port.stateId)!, material = state.speciesId && species.get(state.speciesId), coefficient = state.speciesId && inputCoefficients.get(state.speciesId); if (!material || !coefficient) invalid('Selected input has no validated species/coefficient');
      const bindings = operation.feeds.filter(feed => feed.stateId === port.stateId); if (!bindings.length) unsupported('Backward planner cannot invent a missing source binding');
      const weights = bindings.map(feed => toMol(feed.amount, material)); let total = zero(); for (const weight of weights) total = arithmetic.add(total, weight); if (compare(total, zero()) <= 0) invalid('Positive existing feed proportions required');
      const required = arithmetic.mul(extent, coefficient);
      bindings.forEach((feed, index) => { const assigned = arithmetic.mul(required, arithmetic.div(weights[index], total)); feed.amount = { value: arithmetic.text(assigned), unit: 'mol', basis: speciesAmountBasis(material) }; add(feed.lotId, assigned); });
    }
    records.push({ operationId: id, originalExtent: arithmetic.text(old), extent: arithmetic.text(extent), originalBatchCount: originalBatchCount ? arithmetic.text(originalBatchCount) : null, batchCount: increment ? arithmetic.text(ceiling(arithmetic.div(extent, increment), arithmetic)) : null });
  }
  return freeze({ flow, operations: records.reverse(), order: facts.order, productions, actualFlowEvaluations: 1, diagnostics, method: 'reverse-topological-demand-sum-coproduct-max-fixed-feed-proportions' });
}
export interface ExpandedSelectedDAG { readonly flow: MaterialFlowScenario; readonly operationGroups: Readonly<Record<string, readonly string[]>>; readonly lotGroups: Readonly<Record<string, readonly string[]>> }
/** Explicit serial batch instances keep real per-batch equipment capacity unchanged.
 * Exact material quantities are apportioned once; ordinary physical time/resource projections retain their numerical precision.
 */
export function expandSelectedBatches(input: MaterialFlowScenario, plan: SelectedDAGPlan, contracts: ReactionContracts, arithmetic: RationalArithmetic, context: MaterialFlowContext): ExpandedSelectedDAG {
  const flow = clone(input) as Mutable<MaterialFlowScenario>;
  const parse = (value: string) => value.includes('.') ? arithmetic.decimal(value) : arithmetic.signed(value), zero = () => arithmetic.signed('0');
  const compare = (a: Rational, b: Rational) => { const value = arithmetic.text(arithmetic.sub(a, b)); return value === '0' ? 0 : value.startsWith('-') ? -1 : 1; };
  const normalized = evaluateMaterialFlow(input, contracts, arithmetic, context), species = new Map(normalized.records.species.map(species => [species.speciesId, species]));
  const toMol = (amount: FlowAmount, speciesId: string): Rational => { const material = species.get(speciesId); if (!material || amount.basis !== speciesAmountBasis(material)) invalid('Batch allocation species/basis mismatch'); const quantity = parse(amount.value); if (amount.unit === 'mol') return quantity; const model = normalized.records.molarMasses.find(model => model.speciesId === speciesId && model.compositionId === material.composition.id && model.formulaBasis === material.composition.basis); if (!model) unsupported('Batch mass allocation needs an explicit matching molar mass'); return arithmetic.div(amount.unit === 'g' ? arithmetic.div(quantity, parse('1000')) : quantity, parse(model.value)); };
  const operationGroups: Record<string, string[]> = {}, lotGroups: Record<string, string[]> = {}, usedOperations = new Set(flow.operations.map(operation => operation.id)), usedLots = new Set([...flow.stocks.map(stock => stock.id), ...flow.operations.flatMap(operation => operation.outputs.map(output => output.lotId))]);
  const fresh = (prefix: string, used: Set<string>): string => { let i = 0; while (used.has(prefix + ':' + i)) { if (++i > 1024) unsupported('Batch identity collision bound'); } const id = prefix + ':' + i; used.add(id); return id; };
  type Segment = { id: string; speciesId: string; remaining: Rational };
  const segments = new Map<string, Segment[]>(), instances = new Map<string, Mutable<MaterialFlowScenario>['operations']>(); let totalOperations = 0;
  for (const [index, id] of plan.order.entries()) {
    const original = flow.operations.find(operation => operation.id === id)!; const record = plan.operations.find(operation => operation.operationId === id)!;
    const count = Number(record.batchCount ?? '1'); if (!Number.isSafeInteger(count) || count < 1 || totalOperations + count > 64) unsupported('Expanded selected batches exceed64-operation profile'); totalOperations += count;
    const copies: Mutable<MaterialFlowScenario>['operations'] = [];
    for (let batch = 0; batch < count; batch++) {
      const instance = clone(original) as Mutable<MaterialFlowScenario>['operations'][number]; instance.id = count === 1 ? original.id : fresh('economic-batch:' + index + ':' + batch, usedOperations);
      instance.extent.value = arithmetic.text(arithmetic.div(parse(original.extent.value), parse(count.toString())));
      const step = instance.recipe.steps[0]; for (const key of ['elapsedSeconds', 'activeLaborSeconds'] as const) { const quantity = step[key]; if (quantity.status === 'known') quantity.value /= count; }
      for (const resource of step.resources) if (resource.amount.status === 'known') resource.amount.value.value /= count;
      for (const [outputIndex, output] of instance.outputs.entries()) {
        const originalLot = original.outputs[outputIndex].lotId, production = plan.productions.find(production => production.lotId === originalLot); if (!production) invalid('Missing exact batch production');
        output.lotId = count === 1 ? originalLot : fresh('economic-lot:' + index + ':' + batch + ':' + outputIndex, usedLots);
        (lotGroups[originalLot] ??= []).push(output.lotId); const list = segments.get(originalLot) ?? []; list.push({ id: output.lotId, speciesId: production.speciesId, remaining: arithmetic.div(parse(production.amount), parse(count.toString())) }); segments.set(originalLot, list);
      }
      copies.push(instance);
    }
    instances.set(id, copies); operationGroups[id] = copies.map(instance => instance.id);
  }
  if (usedLots.size > 1024 || flow.stocks.length + Object.values(lotGroups).reduce((sum, group) => sum + group.length, 0) > 512) unsupported('Expanded batch lots exceed512-lot profile');
  const allocate = (oldLot: string, amount: Rational): { lotId: string; amount: string }[] => {
    const pieces = segments.get(oldLot); if (!pieces) return [{ lotId: oldLot, amount: arithmetic.text(amount) }];
    let needed = amount; const allocations: { lotId: string; amount: string }[] = [];
    for (const piece of pieces) { if (compare(needed, zero()) === 0) break; const taken = compare(needed, piece.remaining) < 0 ? needed : piece.remaining; if (compare(taken, zero()) <= 0) continue; allocations.push({ lotId: piece.id, amount: arithmetic.text(taken) }); piece.remaining = arithmetic.sub(piece.remaining, taken); needed = arithmetic.sub(needed, taken); }
    if (compare(needed, zero()) > 0) invalid('Backward planned production cannot cover selected shared demand'); return allocations;
  };
  const expanded: Mutable<MaterialFlowScenario>['operations'] = [];
  for (const id of plan.order) {
    const original = flow.operations.find(operation => operation.id === id)!, copies = instances.get(id)!, count = parse(copies.length.toString()), states = new Map(original.recipe.states.map(state => [state.id, state]));
    for (const instance of copies) {
      instance.feeds = original.feeds.flatMap(feed => { const state = states.get(feed.stateId); if (!state?.speciesId) invalid('Batch feed state identity missing'); const material = species.get(state.speciesId)!; const amount = arithmetic.div(toMol(feed.amount, state.speciesId), count); return allocate(feed.lotId, amount).map(piece => ({ stateId: feed.stateId, lotId: piece.lotId, amount: { value: piece.amount, unit: 'mol' as const, basis: speciesAmountBasis(material) } })); });
      expanded.push(instance);
    }
  }
  flow.operations = expanded;
  for (const target of flow.targets) target.withdrawals = target.withdrawals.flatMap(withdrawal => {
    const pieces = segments.get(withdrawal.lotId); if (!pieces) return [withdrawal]; const speciesId = pieces[0]?.speciesId; if (!speciesId) invalid('Batch target identity missing'); const material = species.get(speciesId)!;
    return allocate(withdrawal.lotId, toMol(withdrawal.amount, speciesId)).map(piece => ({ lotId: piece.lotId, amount: { value: piece.amount, unit: 'mol' as const, basis: speciesAmountBasis(material) } }));
  });
  return freeze({ flow, operationGroups, lotGroups });
}
