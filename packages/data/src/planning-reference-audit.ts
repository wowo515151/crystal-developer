import type { Provenance } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import { validateReaction, type NativeReaction } from '../../core/src/reaction.ts';
import type { NativeSpecies } from '../../core/src/species.ts';
import {
  assessRecipeProduct, conditionalFractionBasis, validateProcessRecipe, validateProductSpec,
  type FractionRole, type ProcessContracts, type ProcessEvidence, type ProcessFraction, type ProcessProductState,
} from '../../core/src/process.ts';
import {
  evaluateMaterialFlow, speciesAmountBasis, type FlowFeed, type FlowStock, type MaterialFlowContext, type MaterialFlowResult, type MaterialFlowScenario,
} from '../../core/src/material-flow.ts';
import { FinancialArithmetic, type DecimalConstructor } from '../../economics/src/decimal.ts';
import { EconomicsEngine, type CostEvaluation } from '../../economics/src/evaluate.ts';
import { processCostCategories, type CostScenario, type StockPrice } from '../../economics/src/scenario.ts';
import { readLiteratureReference, type AdoptedLiteraturePin, type LiteratureContracts, type NativeLiteratureReference } from './literature-reference.ts';
import assumptions from '../../../reference-pipeline/planning-assumptions.json' with { type: 'json' };
import adoptedHP from '../../../literature-pipeline/adopted-pin.json' with { type: 'json' };

export type PlanningAuditVariant = 'nominal' | 'unknown-fractions' | 'unknown-assay' | 'missing-product-mass-model';
export interface PlanningAuditServices {
  readonly contracts: LiteratureContracts;
  readonly createArithmetic: () => RationalArithmetic;
  readonly Decimal?: DecimalConstructor;
  readonly createEconomics: () => EconomicsEngine;
}
export interface PlanningReferenceInputs {
  readonly variant: PlanningAuditVariant;
  readonly source: NativeLiteratureReference;
  readonly assumptions: typeof assumptions;
  readonly flow: MaterialFlowScenario;
  readonly context: MaterialFlowContext;
  readonly scenario: CostScenario;
  readonly assessment: ReturnType<typeof assessRecipeProduct>;
}
export interface PlanningReferenceAudit {
  readonly kind: 'assumption-qualified-nominal-reference-audit';
  readonly inputs: PlanningReferenceInputs;
  readonly nominalFlow: MaterialFlowResult;
  readonly cost: CostEvaluation;
  readonly independent: { readonly nominalProductKg: string; readonly rawPurchaseCAD: string };
  readonly limitations: readonly string[];
}
export class PlanningReferenceError extends Error {
  readonly code = 'DATA_CORRUPT';
  constructor() { super('Reviewed planning reference binding failed'); this.name = 'PlanningReferenceError'; }
}
function fail(): never { throw new PlanningReferenceError(); }
function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const data = value as Record<string, unknown>;
    return '{' + Object.keys(data).sort().map(key => JSON.stringify(key) + ':' + canonical(data[key])).join(',') + '}';
  }
  return JSON.stringify(value) as string;
}
function inspect(value: unknown): void {
  inspectJson(value, { maxBytes: 262144, maxNodes: 20000, maxDepth: 40, maxArrayLength: 512, maxProperties: 64 });
}
function unknown(reason: string) { return { status: 'unknown' as const, reasons: [reason] }; }
function known<T>(value: T) { return { status: 'known' as const, value }; }

/** Bounded audit profile, not a recipe generator, supplier quotation or physical feasibility claim. */
export function buildPlanningReferenceInputs(
  sourceRecord: unknown, hpPin: AdoptedLiteraturePin, assumptionInput: unknown,
  services: PlanningAuditServices, variant: PlanningAuditVariant = 'nominal',
): PlanningReferenceInputs {
  inspect(sourceRecord); inspect(hpPin); inspect(assumptionInput);
  if (canonical(hpPin) !== canonical(adoptedHP) || canonical(assumptionInput) !== canonical(assumptions)) fail();
  if (!['nominal', 'unknown-fractions', 'unknown-assay', 'missing-product-mass-model'].includes(variant)) fail();
  const source = readLiteratureReference(sourceRecord, hpPin, services.contracts, services.createArithmetic);
  if (source.record.id !== assumptions.sourceReference) fail();
  const prefix = assumptions.id;
  const provenance: Provenance = {
    origin: 'user_input', extraction: 'derived', review: 'unreviewed', phaseMatch: 'unresolved',
    sources: copy(source.record.provenance.sources), methodId: prefix + ':conditional-bookkeeping', methodVersion: assumptions.version,
    inputIds: [prefix, source.record.id, source.reaction.id],
    limitations: [...assumptions.limits, 'All yields, assays, prices, grades, mass models and purchase/package policy here are assumptions, not claims of the cited HP source.'],
  };
  const evidence: ProcessEvidence = {
    status: 'assumption', references: [prefix], provenance,
    limitations: ['Nominal accounting assumptions only; no accepted product quality, output phase, equipment qualification or physical realization is established.'],
  };
  const fraction = (role: FractionRole): ProcessFraction => role === 'purity' || variant === 'unknown-fractions'
    ? unknown('No source-established conditional fraction or chemical product assay.')
    : { status: 'known', value: assumptions.fractions[role], basis: conditionalFractionBasis[role], evidence };
  const sourceTerms = [...source.reaction.reactants, ...source.reaction.products];
  if (sourceTerms.length !== 3 || sourceTerms.some(term => term.kind !== 'material')) fail();
  const species: NativeSpecies[] = sourceTerms.map((term, index) => {
    if (term.kind !== 'material' || term.coefficient !== '1') return fail();
    return {
      speciesId: prefix + ':species:' + index, composition: copy(term.species.composition),
      state: copy(term.species.state), charge: copy(term.species.charge), role: 'material',
    };
  });
  const reaction: NativeReaction = {
    ...copy(source.reaction), id: prefix + ':reaction',
    reactants: species.slice(0, 2).map(value => ({ kind: 'material' as const, species: value, coefficient: '1' })),
    products: [{ kind: 'material', species: species[2], coefficient: '1' }],
    conditions: { ...copy(source.reaction.conditions), id: prefix + ':nominal-condition-context' },
    phaseSpecificity: 'unresolved', evidence: { references: [prefix, source.record.id], provenance },
  };
  const balance = validateReaction(reaction, services.contracts, services.createArithmetic());
  if (balance.status !== 'nominal-exact' || !balance.record || reaction.basis !== assumptions.extent.basis) fail();
  const pc: ProcessContracts = {
    validateProvenance: services.contracts.validateProvenance,
    validateReaction: value => validateReaction(value, services.contracts, services.createArithmetic()),
  };
  const states: ProcessProductState[] = species.map((value, index): ProcessProductState => ({
    id: prefix + ':state:' + index, speciesId: value.speciesId, identity: known({ compositionId: value.composition.id }),
    form: index < 2 ? known('powder') : unknown('Output form is not inferred for the assumed nominal batch.'),
    grade: index < 2 ? known(assumptions.grade) : unknown('No accepted product grade established.'),
    dimensions: unknown('No assumed or source-complete product dimensions.'),
    purity: index < 2 && variant !== 'unknown-assay'
      ? { status: 'known', value: assumptions.inputAssay.value, basis: conditionalFractionBasis.purity, evidence }
      : unknown('Supplier assay basis and chemical product purity are not established by source facts.'),
    propertyConditions: {}, evidence,
  }));
  const sourceStep = source.recipe.steps[0];
  const recipe = validateProcessRecipe({
    id: prefix + ':recipe', states, inputs: states.slice(0, 2).map(state => state.id), outputs: [states[2].id], evidence,
    steps: [{
      ...copy(sourceStep), id: prefix + ':step', reactionId: balance.record.id,
      inputs: states.slice(0, 2).map(state => ({ stateId: state.id, amount: unknown('Independent flow ledger specifies assumed feed; source batch quantity remains unknown.') })),
      outputs: [{ stateId: states[2].id, amount: unknown('Nominal inventory does not establish an accepted measured product.') }],
      resources: sourceStep.resources.map((resource, index) => ({ ...copy(resource), id: prefix + ':resource:' + index })),
      fractions: { conversion: fraction('conversion'), recovery: fraction('recovery'), acceptance: fraction('acceptance'), purity: fraction('purity') },
      compatibility: { status: 'assumed', evidence, limitations: ['This nominal boundary does not establish source history, final phase/form or feasible full process.'] },
    }],
  }, pc);
  const targetId = prefix + ':unallocated-target';
  const target = validateProductSpec({ ...copy(source.desiredProduct), id: prefix + ':desired-product' });
  const flow: MaterialFlowScenario = {
    id: prefix + ':flow:' + variant,
    stocks: species.slice(0, 2).map((value, index): FlowStock => ({
      id: prefix + ':stock:' + index, origin: 'purchase', species: value, state: states[index],
      offered: { value: assumptions.molarMasses[index].value, unit: 'kg', basis: speciesAmountBasis(value) },
    })),
    operations: [{
      id: prefix + ':operation', recipe, reaction: balance.record,
      extent: { value: assumptions.extent.value, unit: 'mol-reaction', basis: assumptions.extent.basis },
      feeds: species.slice(0, 2).map((value, index): FlowFeed => ({
        stateId: states[index].id, lotId: prefix + ':stock:' + index,
        amount: { value: '1', unit: 'mol', basis: speciesAmountBasis(value) },
      })),
      outputs: [{ stateId: states[2].id, lotId: prefix + ':nominal-output', disposition: 'inventory' }], unknownLosses: [],
    }],
    targets: [{ id: targetId, spec: target, withdrawals: [] }],
  };
  const context: MaterialFlowContext = {
    equipment: copy(source.context.equipment), reactionRecords: new Map([[balance.record.id, balance.record]]),
    molarMasses: species.flatMap((value, index) => variant === 'missing-product-mass-model' && index === 2 ? [] : [{
      speciesId: value.speciesId, compositionId: value.composition.id, formulaBasis: value.composition.basis,
      value: assumptions.molarMasses[index].value, unit: 'kg/mol' as const, kind: 'user-assumption' as const,
      provenance, references: [prefix], uncertainty: { status: 'not-quantified' as const, reason: 'Declared nominal mass assumption, not an atomic-weight determination or measured uncertainty.' },
    }]),
  };
  const economicEvidence = { kind: 'user-assumption' as const, reference: prefix, rationale: assumptions.prices.scope };
  const scenario: CostScenario = {
    id: prefix + ':cost-scenario', version: assumptions.version, label: 'base', currency: assumptions.prices.currency, priceDate: assumptions.prices.date,
    location: unknown('No location/market selected.'), acceptedTargetIds: [targetId], inventoryValuation: 'replacement',
    stockPrices: species.slice(0, 2).map((value, index): StockPrice => {
      const quote = { status: 'known' as const, value: assumptions.prices.items[index].value, currency: assumptions.prices.currency, evidence: economicEvidence };
      return {
        stockId: prefix + ':stock:' + index, speciesId: value.speciesId, compositionId: value.composition.id,
        formulaBasis: value.composition.basis, grade: assumptions.grade, unit: 'kg', quantityBasis: speciesAmountBasis(value),
        replacement: quote, purchase: quote, packageSize: assumptions.molarMasses[index].value,
        minimumOrder: assumptions.packages.minimumOrderKg, unusedPolicy: 'carry-recoverable', unusedRationale: assumptions.packages.rationale,
      };
    }),
    categories: processCostCategories.map(category => ({ category, status: 'unknown', reasons: ['No source-supported or separately assumed process rate/quantity.'] })),
    credits: [], fx: [], production: {
      scaleBasis: 'One assumed nominal formula-entity mole; no accepted mass allocation', annualOutput: null,
      annualUnit: 'kg_accepted/year', utilization: null, evidence: economicEvidence,
    },
  };
  const assessment = assessRecipeProduct(recipe, target, states[2].id, context, pc);
  freeze(flow); freeze(context.equipment); freeze(context.molarMasses); freeze(scenario);
  return Object.freeze({ variant, source, assumptions: freeze(copy(assumptions)), flow, context: Object.freeze(context), scenario, assessment });
}

/** Recomputes actual source binding, exact native flow and actual cost engine for every call. */
export async function runPlanningReferenceAudit(
  sourceRecord: unknown, hpPin: AdoptedLiteraturePin, assumptionInput: unknown,
  services: PlanningAuditServices, variant: PlanningAuditVariant = 'nominal',
): Promise<PlanningReferenceAudit> {
  const inputs = buildPlanningReferenceInputs(sourceRecord, hpPin, assumptionInput, services, variant);
  const nominalFlow = evaluateMaterialFlow(inputs.flow, services.contracts, services.createArithmetic(), inputs.context);
  const cost = await services.createEconomics().evaluate(inputs.scenario, inputs.flow, inputs.context);
  const decimal = new FinancialArithmetic(services.Decimal);
  // Independent literal calculation does not read the flow result or quote projection.
  const independent = {
    nominalProductKg: decimal.add('0.040304', '0.101960077'),
    rawPurchaseCAD: decimal.add(decimal.mul('0.040304', '10'), decimal.mul('0.101960077', '5')),
  };
  if (cost.financiallyRankable || cost.acceptedMassKg.status !== 'unknown' || cost.costPerKgAccepted.status !== 'unknown'
    || inputs.flow.targets.some(target => target.withdrawals.length !== 0)) fail();
  return freeze({
    kind: 'assumption-qualified-nominal-reference-audit', inputs, nominalFlow, cost, independent,
    limitations: [
      ...assumptions.limits,
      'Known raw feed value/purchase cash is a subtotal under assumptions; all fourteen process categories remain unknown.',
      'Conditional acceptance fraction is an accounting partition; no withdrawal, chemical quality, accepted mass or financial rankability is inferred.',
      'Source HP1 specimen mass, dwell and density are not scaled to this nominal batch. No catalogue, pack, public SDK or producer registration occurs here.',
    ],
  });
}
