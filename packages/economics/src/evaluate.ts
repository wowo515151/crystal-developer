import { inspectJson } from '../../contracts/src/json.ts';
import { evaluateMaterialFlow, speciesAmountBasis, type MaterialFlowScenario, type MaterialFlowContext, type MaterialFlowResult, type FlowStock } from '../../core/src/material-flow.ts';
import type { ReactionContracts } from '../../core/src/reaction.ts';
import type { ProcessEvidence } from '../../core/src/process.ts';
import { RationalArithmetic, type FractionConstructor, type Rational } from '../../core/src/rational.ts';
import { FinancialArithmetic, type DecimalConstructor, invalid, unsupported, decimalLexeme } from './decimal.ts';
import { clone, freeze, normalizeCostScenario, object, identifier, type CostScenario, type EconomicMoney, type EconomicRate, type ProcessCostCategory, type StockPrice, type DeepMutable as Mutable } from './scenario.ts';
import { expandSelectedBatches, replanSelectedDAG, type OperationReplan, type SelectedDAGPlan } from './replan.ts';
export type FinancialValue = { readonly status: 'known'; readonly value: string } | { readonly status: 'unknown'; readonly reasons: readonly string[] };
export interface CostEvaluation {
  readonly id: string; readonly scenarioId: string; readonly scenarioVersion: string; readonly scenarioHash: string; readonly sourceFlowHash: string; readonly contextHash: string; readonly projectedFlowHash: string; readonly flowResultHash: string; readonly compatibilityHash: string; readonly outputHash: string;
  readonly currency: string; readonly priceDate: string; readonly completeness: 'material_proxy' | 'partial_process' | 'scenario_total'; readonly financiallyRankable: boolean;
  readonly batchCost: FinancialValue; readonly costPerKgAccepted: FinancialValue; readonly acceptedMassKg: FinancialValue; readonly purchaseCashOutlay: FinancialValue;
  readonly consumedMaterialValue: FinancialValue; readonly chargedUnusedPurchaseValue: FinancialValue; readonly remainingInventoryValue: FinancialValue; readonly verifiedCredits: string;
  readonly knownSubtotal: string; readonly missing: readonly string[]; readonly excluded: readonly string[];
  readonly materials: readonly { readonly stockId: string; readonly origin: string; readonly unit: string; readonly basis: string; readonly consumedGross: string | null; readonly orderGross: string | null; readonly unusedGross: string | null; readonly valuationPolicy: string; readonly consumedValue: string | null; readonly cashOutlay: string | null; readonly unusedPolicy: string }[];
  readonly categories: readonly { readonly category: ProcessCostCategory; readonly state: string; readonly cost: string | null; readonly includedBy?: readonly string[] }[];
  readonly flow: MaterialFlowResult; readonly projectedFlow: MaterialFlowScenario; readonly actualFlowEvaluations: number;
  readonly planning: { readonly method: 'provided-source' | SelectedDAGPlan['method']; readonly operations: readonly OperationReplan[]; readonly diagnostics: readonly string[]; readonly operationGroups: Readonly<Record<string, readonly string[]>>; readonly lotGroups: Readonly<Record<string, readonly string[]>> };
  readonly assumptions: readonly string[]; readonly limitations: readonly string[];
}
function mutable<T>(value: T): Mutable<T> { return clone(value) as Mutable<T>; }
const known = (value: string): FinancialValue => ({ status: 'known', value });
const unknown = (reasons: readonly string[]): FinancialValue => ({ status: 'unknown', reasons: [...new Set(reasons)] });
export function canonicalEconomicJson(value: unknown): string { if (Array.isArray(value)) return '[' + value.map(canonicalEconomicJson).join(',') + ']'; if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalEconomicJson((value as Record<string, unknown>)[key])).join(',') + '}'; return JSON.stringify(value) as string; }
async function hash(value: unknown): Promise<string> { const bytes = new TextEncoder().encode(canonicalEconomicJson(value)); return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(byte => byte.toString(16).padStart(2, '0')).join(''); }
function ceiling(value: Rational, arithmetic: RationalArithmetic): Rational { const [n, d = '1'] = value.text.split('/'); if (n.startsWith('-')) invalid('Positive physical package count required'); return arithmetic.signed(((BigInt(n) + BigInt(d) - 1n) / BigInt(d)).toString()); }
export type EconomicVariant = { readonly id: string; readonly kind: 'price'; readonly stockId: string; readonly field: 'replacement' | 'purchase' | 'historical'; readonly value: string }
  | { readonly id: string; readonly kind: 'conversion' | 'recovery' | 'acceptance'; readonly operationId: string; readonly value: string }
  | { readonly id: string; readonly kind: 'assay'; readonly stockId: string; readonly value: string }
  | { readonly id: string; readonly kind: 'scale'; readonly value: string }
  | { readonly id: string; readonly kind: 'elapsed-seconds' | 'active-labor-seconds'; readonly operationId: string; readonly value: string };
/** Formulas follow the original scenario specification. Cost aggregation/allocation was checked
 * against https://www.acquisition.gov/far/31.201-1 and /far/31.201-4 as conceptual references only;
 * this conditional engineering estimate is not government-contract allowability or accounting advice.
 */
export class EconomicsEngine {
  #Decimal?: DecimalConstructor; #Fraction?: FractionConstructor; #contracts: ReactionContracts;
  #issued = new WeakMap<object, { readonly full: boolean; readonly value: string | null; readonly compatibility: string }>();
  constructor(contracts: ReactionContracts);
  constructor(DecimalType: DecimalConstructor, FractionType: FractionConstructor, contracts: ReactionContracts);
  constructor(first: ReactionContracts | DecimalConstructor, FractionType?: FractionConstructor, contracts?: ReactionContracts) {
    if (contracts) { this.#Decimal = first as DecimalConstructor; this.#Fraction = FractionType; this.#contracts = contracts; }
    else this.#contracts = first as ReactionContracts;
  }
  scenario(input: unknown): CostScenario { return normalizeCostScenario(input, this.#contracts, new FinancialArithmetic(this.#Decimal)); }
  evaluate(scenarioInput: unknown, flowInput: unknown, context: MaterialFlowContext): Promise<CostEvaluation> { return this.#evaluate(scenarioInput, flowInput, context, false); }
  recompute(scenarioInput: unknown, flowInput: MaterialFlowScenario, context: MaterialFlowContext): Promise<CostEvaluation> { return this.#evaluate(scenarioInput, flowInput, context, true); }
  async #evaluate(scenarioInput: unknown, flowInput: unknown, context: MaterialFlowContext, replan: boolean): Promise<CostEvaluation> {
    const money = new FinancialArithmetic(this.#Decimal), scenario = normalizeCostScenario(scenarioInput, this.#contracts, money);
    inspectJson(flowInput, { maxBytes: 16 * 1024 * 1024, maxNodes: 500000, maxArrayLength: 20000, maxDepth: 64, maxProperties: 128 });
    inspectJson({ equipment: context.equipment, molarMasses: context.molarMasses ?? [] }, { maxBytes: 4 * 1024 * 1024, maxNodes: 100000, maxArrayLength: 4096, maxDepth: 40, maxProperties: 64 });
    const sourceSnapshot = freeze(clone(flowInput as MaterialFlowScenario)); let source = mutable(sourceSnapshot);
    object(sourceSnapshot, ['id', 'stocks', 'operations', 'targets']); if (!Array.isArray(source.operations)) invalid('Selected flow operations must be an array');
    if (!(context.reactionRecords instanceof Map)) invalid('Native reaction record Map required');
    const relevantReactions = new Set(source.operations.flatMap(operation => operation && typeof operation === 'object' && operation.recipe && Array.isArray(operation.recipe.steps) ? operation.recipe.steps.flatMap(step => step && typeof step === 'object' && typeof step.reactionId === 'string' ? [step.reactionId] : []) : []));
    const contextData = { equipment: context.equipment, molarMasses: context.molarMasses ?? [], reactions: [...context.reactionRecords].filter(([id]) => relevantReactions.has(id)) };
    inspectJson(contextData, { maxBytes: 4 * 1024 * 1024, maxNodes: 100000, maxArrayLength: 4096, maxDepth: 40, maxProperties: 64 });
    const contextSnapshot = freeze(clone(contextData));
    const executionContext: MaterialFlowContext = { equipment: contextSnapshot.equipment, molarMasses: contextSnapshot.molarMasses, reactionRecords: new Map(contextSnapshot.reactions) };
    const arithmetic = new RationalArithmetic(this.#Fraction), r = (value: string) => value.includes('.') ? arithmetic.decimal(value) : arithmetic.signed(value), d = (value: string) => arithmetic.decimal(value), zero = () => r('0');
    const cmp = (a: Rational, b: Rational) => { const text = arithmetic.text(arithmetic.sub(a, b)); return text === '0' ? 0 : text.startsWith('-') ? -1 : 1; };
    const numeric = (value: Rational) => money.fromRational(arithmetic.text(value));
    let flowEvaluations = 0; const runFlow = (value: MaterialFlowScenario) => { flowEvaluations++; return evaluateMaterialFlow(value, this.#contracts, new RationalArithmetic(this.#Fraction), executionContext); };
    const missing: string[] = [], excluded: string[] = [], assumptions: string[] = [];
    let flow = runFlow(source);
    let planning: CostEvaluation['planning'] = { method: 'provided-source', operations: [], diagnostics: [], operationGroups: Object.fromEntries(source.operations.map(operation => [operation.id, [operation.id]])), lotGroups: Object.fromEntries(source.operations.flatMap(operation => operation.outputs.map(output => [output.lotId, [output.lotId]]))) };
    if (replan || scenario.batches?.length) {
      const plan = replanSelectedDAG(source, this.#contracts, new RationalArithmetic(this.#Fraction), executionContext, scenario.batches ?? []); flowEvaluations += plan.actualFlowEvaluations;
      source = mutable(plan.flow);
      for (const record of plan.operations) {
        const factor = arithmetic.div(r(record.extent), r(record.originalExtent)), batchFactor = arithmetic.div(r(record.batchCount ?? '1'), r(record.originalBatchCount ?? '1'));
        if (cmp(factor, r('1')) !== 0 || cmp(batchFactor, r('1')) !== 0) this.#scaleOperating(source.operations.find(operation => operation.id === record.operationId)!, factor, batchFactor, money, scenario);
      }
      const expanded = expandSelectedBatches(source, plan, this.#contracts, new RationalArithmetic(this.#Fraction), executionContext); flowEvaluations++;
      source = mutable(expanded.flow); planning = { method: plan.method, operations: plan.operations, diagnostics: plan.diagnostics, operationGroups: expanded.operationGroups, lotGroups: expanded.lotGroups };
      assumptions.push(...(scenario.batches ?? []).map(batch => 'discrete-batch:' + batch.operationId)); flow = runFlow(source);
    }
    const priceMap = new Map(scenario.stockPrices.map(price => [price.stockId, price]));
    const model = (stock: FlowStock) => executionContext.molarMasses?.find(model => model.speciesId === stock.species.speciesId && model.compositionId === stock.species.composition.id && model.formulaBasis === stock.species.composition.basis);
    const assay = (stock: FlowStock): Rational | null => stock.state.purity.status === 'known' ? d(stock.state.purity.value) : null;
    const matched = (stock: FlowStock, price: StockPrice | undefined): price is StockPrice => !!price && price.speciesId === stock.species.speciesId && price.compositionId === stock.species.composition.id && price.formulaBasis === stock.species.composition.basis && price.quantityBasis === speciesAmountBasis(stock.species) && stock.state.grade.status === 'known' && price.grade === stock.state.grade.value;
    const toPriced = (mol: Rational, stock: FlowStock, unit: 'kg' | 'g' | 'mol'): Rational | null => { if (unit === 'mol') return mol; const m = model(stock); if (!m) return null; const mass = arithmetic.mul(mol, d(m.value)); return unit === 'g' ? arithmetic.mul(mass, r('1000')) : mass; };
    const fromPriced = (quantity: Rational, stock: FlowStock, unit: 'kg' | 'g' | 'mol'): Rational | null => { if (unit === 'mol') return quantity; const m = model(stock); if (!m) return null; return arithmetic.div(unit === 'g' ? arithmetic.div(quantity, r('1000')) : quantity, d(m.value)); };
    const offeredMol = (stock: FlowStock): Rational | null => stock.offered.unit === 'mol-active-equivalent' ? r(stock.offered.value) : fromPriced(r(stock.offered.value), stock, stock.offered.unit);
    const grossConsumed = (stock: FlowStock, result: MaterialFlowResult, unit: 'kg' | 'g' | 'mol'): Rational | null => { const lot = result.lots.find(lot => lot.id === stock.id), a = assay(stock); if (!lot?.withdrawn || !a || cmp(a, zero()) === 0) return null; return toPriced(arithmetic.div(r(lot.withdrawn.value), a), stock, unit); };
    const orders = new Map<string, Rational>();
    for (const stock of flow.records.stocks) if (stock.origin === 'purchase') {
      if (flow.lots.find(lot => lot.id === stock.id)?.withdrawn?.value === '0') { orders.set(stock.id, zero()); source.stocks = source.stocks.filter(item => item.id !== stock.id); continue; }
      const price = priceMap.get(stock.id); if (!matched(stock, price)) { missing.push(stock.id + ':purchase-price-identity-grade-basis'); continue; }
      const required = grossConsumed(stock, flow, price.unit), capMol = offeredMol(stock), cap = capMol && toPriced(capMol, stock, price.unit);
      if (!required || !cap) { missing.push(stock.id + ':purchase-quantity-assay-or-mass-model'); continue; }
      let order = zero(); if (cmp(required, zero()) > 0) { const minimum = d(price.minimumOrder), packageSize = d(price.packageSize), quantity = cmp(required, minimum) >= 0 ? required : minimum; order = arithmetic.mul(ceiling(arithmetic.div(quantity, packageSize), arithmetic), packageSize); }
      if (cmp(order, cap) > 0) { missing.push(stock.id + ':rounded-order-exceeds-permitted-offer'); continue; }
      orders.set(stock.id, order); const replacement = source.stocks.find(item => item.id === stock.id)!;
      const bulk = fromPriced(order, stock, price.unit); if (!bulk) { missing.push(stock.id + ':order-projection-mass-model'); continue; }
      const projected = replacement.offered.unit === 'mol-active-equivalent' ? bulk : toPriced(bulk, stock, replacement.offered.unit);
      if (projected) replacement.offered.value = arithmetic.text(projected);
    }
    flow = runFlow(source); // Actual final orders/source quantities re-enter every native flow/phase/process check.
    const quote = (value: EconomicMoney, code: string, required = true): string | null => {
      if (value.status === 'unknown') { if (required) missing.push(code + ':' + value.reasons.join('|')); return null; }
      if (value.evidence.kind === 'user-assumption') assumptions.push(value.evidence.reference);
      if (value.currency === scenario.currency) return money.normalize(value.value);
      const fx = scenario.fx.find(rate => rate.from === value.currency && rate.to === scenario.currency);
      if (!fx) { if (required) missing.push(code + ':explicit-FX-missing:' + value.currency); return null; } return money.mul(value.value, fx.rate);
    };
    const valuation = (price: StockPrice, required = true): string | null => {
      const policy = price.valuation ?? scenario.inventoryValuation;
      if (policy === 'assumed-zero') { assumptions.push(price.zeroValuationRationale ?? scenario.zeroValuationRationale!); return '0'; }
      return quote(policy === 'historical' ? price.historical ?? { status: 'unknown', reasons: ['Historical acquisition valuation missing'] } : price.replacement, price.stockId + ':valuation', required);
    };
    let materialTotal = '0', cashTotal = '0', unusedCharge = '0', remainingValue = '0', materialMissing = false, cashMissing = false, remainingMissing = false;
    const materials: CostEvaluation['materials'][number][] = [];
    for (const stock of flow.records.stocks) {
      if (flow.lots.find(lot => lot.id === stock.id)?.withdrawn?.value === '0') {
        excluded.push(stock.id + ':unconsumed-stock-not-charged');
        if (stock.origin !== 'purchase') {
          const price = priceMap.get(stock.id);
          if (!matched(stock, price)) { remainingMissing = true; continue; }
          const bulk = offeredMol(stock), unused = bulk && toPriced(bulk, stock, price.unit), unitValue = valuation(price, false);
          if (unused === null || unitValue === null) remainingMissing = true;
          else remainingValue = money.add(remainingValue, money.mul(numeric(unused), unitValue));
          materials.push({ stockId: stock.id, origin: stock.origin, unit: price.unit, basis: price.quantityBasis, consumedGross: '0', orderGross: '0', unusedGross: unused ? arithmetic.text(unused) : null, valuationPolicy: price.valuation ?? scenario.inventoryValuation, consumedValue: '0', cashOutlay: '0', unusedPolicy: price.unusedPolicy });
        }
        continue;
      }
      const price = priceMap.get(stock.id); if (!matched(stock, price)) { missing.push(stock.id + ':valuation-price-identity-grade-basis'); materialMissing = true; if (stock.origin === 'purchase') cashMissing = true; continue; }
      const consumed = grossConsumed(stock, flow, price.unit), capMol = offeredMol(stock), cap = capMol && toPriced(capMol, stock, price.unit), order = stock.origin === 'purchase' ? orders.get(stock.id) ?? null : zero();
      const policy = price.valuation ?? scenario.inventoryValuation;
      const unitValue = valuation(price);
      const consumedValue = consumed && unitValue !== null ? money.mul(numeric(consumed), unitValue) : null;
      if (consumedValue === null) { materialMissing = true; missing.push(stock.id + ':consumed-value-unknown'); } else materialTotal = money.add(materialTotal, consumedValue);
      const purchaseUnit = stock.origin === 'purchase' ? quote(price.purchase, stock.id + ':purchase') : '0';
      const cash = order && purchaseUnit !== null ? money.mul(numeric(order), purchaseUnit) : null;
      if (stock.origin === 'purchase') { if (cash === null) cashMissing = true; else cashTotal = money.add(cashTotal, cash); }
      const unused = cap && consumed ? arithmetic.sub(cap, consumed) : null;
      if (unused && cmp(unused, zero()) < 0) { missing.push(stock.id + ':negative-unused-inventory'); remainingMissing = true; }
      else if (unused) {
        if (stock.origin === 'purchase' && price.unusedPolicy === 'charge-study') { if (purchaseUnit === null) missing.push(stock.id + ':charged-surplus-price-missing'); else unusedCharge = money.add(unusedCharge, money.mul(numeric(unused), purchaseUnit)); }
        else if (unitValue === null) remainingMissing = true; else remainingValue = money.add(remainingValue, money.mul(numeric(unused), unitValue));
      } else { remainingMissing = true; missing.push(stock.id + ':remaining-inventory-unknown'); }
      materials.push({ stockId: stock.id, origin: stock.origin, unit: price.unit, basis: price.quantityBasis, consumedGross: consumed ? arithmetic.text(consumed) : null, orderGross: order ? arithmetic.text(order) : null, unusedGross: unused ? arithmetic.text(unused) : null, valuationPolicy: policy, consumedValue, cashOutlay: cash, unusedPolicy: price.unusedPolicy });
    }
    const rates = scenario.categories.flatMap(category => category.status === 'rates' ? category.rates : []), operations = new Map(source.operations.map(operation => [operation.id, operation]));
    const rateOperations = (id: string) => (planning.operationGroups[id] ?? [id]).flatMap(key => operations.has(key) ? [operations.get(key)!] : []);
    const covers = (rate: EconomicRate, actualId: string) => (planning.operationGroups[rate.operationId] ?? [rate.operationId]).includes(actualId);
    const usage = (rate: EconomicRate): string | null => {
      const driver = rate.driver; if (driver.kind === 'fixed') { if (rate.scope === 'required-operation' && !rateOperations(rate.operationId).length) { missing.push(rate.id + ':operation-missing'); return null; } return money.normalize(driver.quantity); }
      const selected = rateOperations(rate.operationId); if (!selected.length) { missing.push(rate.id + ':operation-missing'); return null; }
      if (driver.kind === 'batch-count') return selected.length.toString();
      let total = '0';
      for (const operation of selected) {
        const step = operation.recipe.steps[0];
        if (driver.kind === 'elapsed-seconds' || driver.kind === 'active-labor-seconds') {
          const quantity = driver.kind === 'elapsed-seconds' ? step.elapsedSeconds : step.activeLaborSeconds;
          if (quantity.status === 'unknown') { missing.push(rate.id + ':process-time-unknown'); return null; }
          total = money.add(total, money.physical(quantity.value)); continue;
        }
        const resource = step.resources.find(resource => resource.id === driver.resourceId); if (!resource || resource.amount.status === 'unknown') { missing.push(rate.id + ':resource-unknown'); return null; }
        const quantity = resource.amount.value; if (quantity.basis !== driver.basis) { missing.push(rate.id + ':resource-basis-mismatch'); return null; }
        let number = money.physical(quantity.value);
        if (quantity.unit !== driver.unit) {
          // Exact SI scale factors in J, kg and mol. Keep the declared resource
          // basis unchanged; no mass/amount conversion is implied.
          const units: Record<string, { dimension: string; scale: string }> = {
            J: { dimension: 'energy', scale: '1' },
            eV: { dimension: 'energy', scale: '0.0000000000000000001602176634' },
            kWh: { dimension: 'energy', scale: '3600000' },
            kg: { dimension: 'mass', scale: '1' }, g: { dimension: 'mass', scale: '0.001' },
            mol: { dimension: 'amount', scale: '1' }, mmol: { dimension: 'amount', scale: '0.001' },
          };
          const from = Object.hasOwn(units, quantity.unit) ? units[quantity.unit] : undefined;
          const to = Object.hasOwn(units, driver.unit) ? units[driver.unit] : undefined;
          if (!from || !to || from.dimension !== to.dimension) { missing.push(rate.id + ':unsupported-resource-unit-conversion'); return null; }
          number = money.div(money.mul(number, from.scale), to.scale);
        }
        total = money.add(total, number);
      }
      return total;
    };
    const categories: CostEvaluation['categories'][number][] = []; let processTotal = '0', anyProcessKnown = false;
    for (const category of scenario.categories) {
      if (category.status === 'unknown') { missing.push(category.category + ':' + category.reasons.join('|')); categories.push({ category: category.category, state: 'unknown', cost: null }); }
      else if (category.status === 'not-applicable') { excluded.push(category.category + ':' + category.evidence.reference); categories.push({ category: category.category, state: 'explicit-not-applicable', cost: '0' }); }
      else if (category.status === 'included') { categories.push({ category: category.category, state: 'included-in-equipment', cost: null, includedBy: category.rateIds }); }
      else { let total = '0', complete = true; for (const rate of category.rates) { if (rate.scope === 'selected-operation' && !rateOperations(rate.operationId).length) { excluded.push(rate.id + ':selected-operation-not-selected'); continue; } const quantity = usage(rate), price = quote(rate.quote, rate.id); if (quantity === null || price === null) complete = false; else total = money.add(total, money.mul(quantity, price)); } processTotal = money.add(processTotal, total); anyProcessKnown = true; categories.push({ category: category.category, state: complete ? 'known' : 'partial', cost: complete ? total : null }); }
    }
    // Coverage is derived from actual operation time/resources, not a category label alone.
    for (const operation of source.operations) {
      const step = operation.recipe.steps[0];
      for (const [category, quantity] of [['equipment', step.elapsedSeconds], ['labor', step.activeLaborSeconds]] as const) if (quantity.status === 'unknown' || quantity.value > 0) { const plan = scenario.categories.find(plan => plan.category === category)!; const covered = plan.status === 'rates' && plan.rates.some(rate => covers(rate, operation.id)) || plan.status === 'included' && plan.rateIds.some(id => rates.some(rate => rate.id === id && covers(rate, operation.id))); if (!covered) missing.push(operation.id + ':' + category + '-usage-not-covered'); }
      for (const resource of step.resources) if (resource.amount.status === 'unknown' || resource.amount.value.value > 0) {
        const direct = rates.some(rate => covers(rate, operation.id) && rate.driver.kind === 'resource' && rate.driver.resourceId === resource.id);
        const includedEnergy = resource.kind === 'energy' && rates.some(rate => covers(rate, operation.id) && rate.includes.includes('energy'));
        if (!direct && !includedEnergy) missing.push(operation.id + ':resource-unpriced:' + resource.id);
      }
    }
    let credits = '0';
    for (const credit of scenario.credits) {
      const output = sourceSnapshot.operations.flatMap(operation => operation.outputs).find(output => output.lotId === credit.lotId), group = planning.lotGroups[credit.lotId] ?? [credit.lotId], lots = group.map(id => flow.lots.find(lot => lot.id === id)), species = flow.records.species.find(species => species.speciesId === credit.speciesId);
      if (!output || output.disposition !== 'byproduct' || lots.some(lot => !lot?.available || lot.speciesId !== credit.speciesId) || !species || credit.quantityBasis !== speciesAmountBasis(species)) { excluded.push(credit.id + ':not-unallocated-recoverable-byproduct'); continue; }
      let availableMol = zero(); for (const lot of lots) availableMol = arithmetic.add(availableMol, r(lot!.available!.value));
      const dummy: FlowStock = { id: credit.lotId, origin: 'stock', species, state: flow.records.recipes.flatMap(recipe => recipe.states).find(state => state.speciesId === species.speciesId)!, offered: { value: arithmetic.text(availableMol), unit: 'mol-active-equivalent', basis: speciesAmountBasis(species) } };
      const available = toPriced(availableMol, dummy, credit.unit); if (!available || cmp(d(credit.quantity), available) > 0) { excluded.push(credit.id + ':credit-exceeds-unallocated-material'); continue; }
      const value = quote(credit.quote, credit.id); if (value !== null) credits = money.add(credits, money.mul(credit.quantity, value));
    }
    const basisMissing: string[] = [];
    let accepted = '0'; const selectedTargets = scenario.acceptedTargetIds.map(id => { const target = flow.targets.find(target => target.id === id); if (!target?.acceptedMass) basisMissing.push(id + ':accepted-mass-unknown'); else accepted = money.add(accepted, numeric(r(target.acceptedMass.value))); return target; });
    const selectedSpecs = source.targets.filter(target => scenario.acceptedTargetIds.includes(target.id));
    // Pool only identical declared product requirements. Target identity and
    // requested quantity may differ; dimensions are keyed by their unique axis.
    const productBasis = (spec: typeof selectedSpecs[number]['spec']) => {
      const { id: _id, acceptedQuantity: _quantity, ...quality } = spec;
      const [whole, fraction = ''] = quality.minimumPurity.split('.'), significant = fraction.replace(/0+$/, '');
      return canonicalEconomicJson({ ...quality, minimumPurity: whole + (significant ? '.' + significant : ''),
        dimensions: [...quality.dimensions].sort((a, b) => a.axis < b.axis ? -1 : a.axis > b.axis ? 1 : 0) });
    };
    if (new Set(selectedSpecs.map(target => productBasis(target.spec))).size > 1) basisMissing.push('accepted-products-incompatible-basis');
    if (selectedTargets.every(target => target?.acceptedMass) && money.compare(accepted, '0') <= 0) basisMissing.push('positive-accepted-product-mass-required');
    if (materialMissing) missing.push('material-valuation-incomplete'); if (cashMissing) missing.push('purchase-cash-incomplete');
    const knownSubtotal = money.sub(money.add(money.add(materialTotal, unusedCharge), processTotal), credits), uniqueMissing = [...new Set(missing)];
    const complete = uniqueMissing.length === 0, batchCost = complete ? known(knownSubtotal) : unknown(uniqueMissing);
    const acceptedMassKg = !basisMissing.length && selectedTargets.every(target => target?.acceptedMass) && money.compare(accepted, '0') > 0
      ? known(accepted) : unknown([...basisMissing, 'Compatible actual accepted target mass required']);
    const costPerKgAccepted = batchCost.status === 'known' && acceptedMassKg.status === 'known' ? known(money.div(batchCost.value, acceptedMassKg.value)) : unknown([...basisMissing, 'Complete batch cost and compatible actual accepted mass are required']);
    const physicallyCompatible = Object.entries(flow.checks).filter(([key]) => key !== 'financialCompleteness').every(([, check]) => check.status === 'pass') && selectedTargets.every(target => target && Object.values(target.checks).every(check => check.status === 'pass'));
    const scenarioHash = await hash(scenario), sourceFlowHash = await hash(sourceSnapshot), contextHash = await hash(contextSnapshot), projectedFlowHash = await hash(source), flowResultHash = await hash(flow);
    const compatibleProducts = selectedSpecs.map(target => target.spec).map(({ id: _id, ...spec }) => spec).sort((a, b) => canonicalEconomicJson(a) < canonicalEconomicJson(b) ? -1 : canonicalEconomicJson(a) > canonicalEconomicJson(b) ? 1 : 0);
    const compatibilityHash = await hash({ currency: scenario.currency, priceDate: scenario.priceDate, location: scenario.location, production: scenario.production, products: compatibleProducts, acceptedMassKg });
    const body = { scenarioId: scenario.id, scenarioVersion: scenario.version, scenarioHash, sourceFlowHash, contextHash, projectedFlowHash, flowResultHash, compatibilityHash, currency: scenario.currency, priceDate: scenario.priceDate,
      completeness: complete ? 'scenario_total' as const : anyProcessKnown ? 'partial_process' as const : 'material_proxy' as const, financiallyRankable: complete && physicallyCompatible && acceptedMassKg.status === 'known',
      batchCost, costPerKgAccepted, acceptedMassKg, purchaseCashOutlay: cashMissing ? unknown(['Purchase quantity or price incomplete']) : known(cashTotal), consumedMaterialValue: materialMissing ? unknown(['Consumed material valuation incomplete']) : known(materialTotal),
      chargedUnusedPurchaseValue: uniqueMissing.some(reason => reason.includes('charged-surplus')) ? unknown(['Charged surplus price incomplete']) : known(unusedCharge), remainingInventoryValue: remainingMissing ? unknown(['Unused inventory valuation incomplete']) : known(remainingValue),
      verifiedCredits: credits, knownSubtotal, missing: [...uniqueMissing, ...basisMissing], excluded, materials, categories, flow, projectedFlow: source, planning, actualFlowEvaluations: flowEvaluations, assumptions: [...new Set(assumptions)],
      limitations: ['Conditional engineering scenario estimate, not a current supplier quote or proof of physical manufacturability.', 'Money uses80-digit half-even arithmetic; only explicit display calls round to currency places. Nominal physical mass/assay uncertainty remains in source flow evidence.',
        'Owned-stock valuation, consumed production cost, purchase cash, unused inventory and charged-study surplus are separate quantities.', 'Backward projection preserves selected topology/feed proportions; explicit serial batches are bounded to64 operations/512 lots. No OR discovery, supply optimization, factory scheduling or nonlinear scale-up is inferred.'] };
    const result: CostEvaluation = freeze({ ...body, id: 'cost:' + crypto.randomUUID(), outputHash: await hash(body) }); this.#issued.set(result, { full: result.financiallyRankable, value: result.costPerKgAccepted.status === 'known' ? result.costPerKgAccepted.value : null, compatibility: compatibilityHash }); return result;
  }
  #scaleOperating(operation: Mutable<MaterialFlowScenario>['operations'][number], factor: Rational, batchFactor: Rational, money: FinancialArithmetic, scenario: CostScenario): void {
    const model = scenario.operatingModels?.find(model => model.operationId === operation.id), step = operation.recipe.steps[0], multiplier = money.fromRational(factor.text), batchMultiplier = money.fromRational(batchFactor.text);
    const supportedScaling = model?.evidence.kind === 'source' && ['reviewed_source', 'independently_tested'].includes(model.evidence.provenance.review) && model.evidence.provenance.phaseMatch === 'exact';
    if (!supportedScaling && step.compatibility.status === 'supported') { step.compatibility.status = 'assumed'; step.compatibility.evidence = mutable(this.#hypothesisEvidence(step.compatibility.evidence, scenario.id)); }
    for (const [key, policy] of [['elapsedSeconds', model?.elapsed], ['activeLaborSeconds', model?.labor]] as const) {
      const value = step[key]; step[key] = policy && policy !== 'unknown' && value.status === 'known' ? { status: 'known', value: Number(money.mul(money.physical(value.value), policy === 'fixed-per-batch' ? batchMultiplier : multiplier)) } : { status: 'unknown', reasons: ['Operating time scaling model is not declared'] };
    }
    for (const resource of step.resources) {
      const policy = model?.resources.find(item => item.resourceId === resource.id)?.model;
      resource.amount = policy && policy !== 'unknown' && resource.amount.status === 'known' ? { status: 'known', value: { ...resource.amount.value, value: Number(money.mul(money.physical(resource.amount.value.value), policy === 'fixed-per-batch' ? batchMultiplier : multiplier)) } } : { status: 'unknown', reasons: ['Resource scaling model is not declared'] };
      resource.evidence = mutable(this.#hypothesisEvidence(resource.evidence, scenario.id));
    }
  }
  #hypothesisEvidence(previous: ProcessEvidence, reference: string): ProcessEvidence { return previous.status === 'unknown' ? previous : { status: 'assumption', references: [reference],
    provenance: { ...clone(previous.provenance), origin: 'user_input', extraction: 'derived', review: 'unreviewed', methodId: 'economics:scenario-variation', methodVersion: '1', inputIds: [...new Set([...previous.provenance.inputIds, reference])], limitations: [...previous.provenance.limitations, 'Hypothetical scenario variation, not new measured evidence'] }, limitations: [...previous.limitations, 'Explicit scenario assumption'] }; }
  async vary(baseScenario: unknown, flowInput: MaterialFlowScenario, context: MaterialFlowContext, variant: EconomicVariant): Promise<CostEvaluation> {
    inspectJson(variant); identifier(variant.id); decimalLexeme(variant.value);
    if (variant.kind === 'price') object(variant, ['id', 'kind', 'stockId', 'field', 'value']); else if (variant.kind === 'assay') object(variant, ['id', 'kind', 'stockId', 'value']); else if (variant.kind === 'scale') object(variant, ['id', 'kind', 'value']); else if (['conversion', 'recovery', 'acceptance', 'elapsed-seconds', 'active-labor-seconds'].includes(variant.kind)) object(variant, ['id', 'kind', 'operationId', 'value']); else invalid('Unsupported sensitivity dimension');
    inspectJson(flowInput, { maxBytes: 16 * 1024 * 1024, maxNodes: 500000, maxArrayLength: 20000, maxDepth: 64, maxProperties: 128 });
    const money = new FinancialArithmetic(this.#Decimal), base = mutable(normalizeCostScenario(baseScenario, this.#contracts, money)), flow = mutable(flowInput), arithmetic = new RationalArithmetic(this.#Fraction);
    base.id = variant.id; base.version += ':' + variant.id; base.label = 'sensitivity';
    if (variant.kind === 'price') { const price = base.stockPrices.find(price => price.stockId === variant.stockId), quote = price?.[variant.field]; if (!price || !quote || quote.status !== 'known') invalid('Selected sensitivity price is unavailable'); quote.value = variant.value; if (money.compare(variant.value, '0') === 0) quote.zeroRationale = 'Explicit zero in named sensitivity scenario'; delete quote.range; }
    else if (variant.kind === 'assay') { const stock = flow.stocks.find(stock => stock.id === variant.stockId); if (!stock || stock.state.purity.status !== 'known') invalid('Selected assay is unavailable'); stock.state.purity.value = variant.value; stock.state.purity.evidence = mutable(this.#hypothesisEvidence(stock.state.purity.evidence, variant.id)); }
    else if (variant.kind === 'scale') { const factor = arithmetic.decimal(variant.value); if (factor.text === '0') invalid('Positive scale required'); for (const target of flow.targets) { for (const withdrawal of target.withdrawals) withdrawal.amount.value = arithmetic.text(arithmetic.mul(withdrawal.amount.value.includes('.') ? arithmetic.decimal(withdrawal.amount.value) : arithmetic.signed(withdrawal.amount.value), factor)); if (target.spec.acceptedQuantity.status === 'known') target.spec.acceptedQuantity.value.value = Number(money.mul(money.physical(target.spec.acceptedQuantity.value.value), variant.value)); } }
    else { const operation = flow.operations.find(operation => operation.id === variant.operationId); if (!operation) invalid('Selected operation is unavailable'); const step = operation.recipe.steps[0];
      if (variant.kind === 'elapsed-seconds' || variant.kind === 'active-labor-seconds') { step[variant.kind === 'elapsed-seconds' ? 'elapsedSeconds' : 'activeLaborSeconds'] = { status: 'known', value: Number(variant.value) }; if (step.compatibility.status === 'supported') { step.compatibility.status = 'assumed'; step.compatibility.evidence = mutable(this.#hypothesisEvidence(step.compatibility.evidence, variant.id)); } }
      else { const fraction = step.fractions[variant.kind]; if (fraction.status !== 'known') invalid('Selected conditional fraction is unknown'); if (money.compare(variant.value, '1') > 0) invalid('Conditional fraction exceeds one'); fraction.value = variant.value; fraction.evidence = mutable(this.#hypothesisEvidence(fraction.evidence, variant.id)); }

    }
    return variant.kind === 'price' || variant.kind === 'elapsed-seconds' || variant.kind === 'active-labor-seconds' ? this.evaluate(base, flow, context) : this.recompute(base, flow, context);
  }
  rank(values: readonly CostEvaluation[]): { readonly complete: readonly CostEvaluation[]; readonly incomplete: readonly CostEvaluation[] } {
    if (values.length > 256) invalid('Financial rank count bound'); const money = new FinancialArithmetic(this.#Decimal); for (const value of values) if (!this.#issued.has(value)) invalid('Recompute persisted/caller data before financial ranking');
    const complete = values.filter(value => this.#issued.get(value)!.full); if (new Set(complete.map(value => this.#issued.get(value)!.compatibility)).size > 1) invalid('Financial ranking requires an explicit compatible currency/date/product/scale group'); complete.sort((a, b) => money.compare(this.#issued.get(a)!.value!, this.#issued.get(b)!.value!)); return freeze({ complete, incomplete: values.filter(value => !this.#issued.get(value)!.full) });
  }
  async sensitivity(base: unknown, flow: MaterialFlowScenario, context: MaterialFlowContext, variants: readonly EconomicVariant[]): Promise<readonly CostEvaluation[]> {
    inspectJson(variants); if (!variants.length || variants.length > 16 || new Set(variants.map(variant => variant.id)).size !== variants.length) invalid('One-factor sensitivity requires1..16 unique variants'); const results: CostEvaluation[] = []; for (const variant of variants) results.push(await this.vary(base, flow, context, variant)); return freeze(results);
  }
  async named(base: unknown, flow: MaterialFlowScenario, context: MaterialFlowContext): Promise<Readonly<Record<'low' | 'base' | 'high', CostEvaluation>>> {
    const normalized = this.scenario(base), results = {} as Record<'low' | 'base' | 'high', CostEvaluation>;
    for (const label of ['low', 'base', 'high'] as const) {
      const scenario = mutable(normalized); scenario.id = 'scenario:' + (await hash({ base: normalized, label })).slice(0, 32); scenario.version = normalized.version.slice(0, 120) + ':' + label; scenario.label = label;
      const replace = (quote: Mutable<EconomicMoney>) => { if (quote.status === 'known' && quote.range && label !== 'base') { quote.value = label === 'low' ? quote.range.low : quote.range.high; if (quote.value === '0') quote.zeroRationale = 'Explicit zero endpoint of user-defined scenario range'; } };
      for (const price of scenario.stockPrices) { replace(price.replacement); replace(price.purchase); if (price.historical) replace(price.historical); }
      for (const category of scenario.categories) if (category.status === 'rates') for (const rate of category.rates) replace(rate.quote); for (const credit of scenario.credits) replace(credit.quote);
      results[label] = await this.evaluate(scenario, flow, context);
    }
    return freeze(results);
  }
}
