import type { Element, Provenance } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { immutable } from '../../core/src/composition.ts';
import { RationalArithmetic, type FractionConstructor } from '../../core/src/rational.ts';
import { normalizeNativeSpecies, type NativeSpecies } from '../../core/src/species.ts';
import { balanceReaction, canonicalReactionKey, validateReaction, type NativeReaction, type ReactionConditions, type ReactionTerm, type ReactionContracts } from '../../core/src/reaction.ts';
import { assessRecipeProduct, validateProcessRecipe, type NativeRecipe, type NativeProductSpec, type NativeProcessStep, type ProcessAssessment, type ProcessContracts, type ProcessEvidence } from '../../core/src/process.ts';
import { speciesAmountBasis, type FlowStock } from '../../core/src/material-flow.ts';
import { indexData, type ProducerIndex } from '../../planner/src/index.ts';
import { planRoutes, type PlannerResult, type PlannerServices } from '../../planner/src/search.ts';
import { assertNativeProposalBatch, proposalCanonical, type CandidateProposal, type ProposalAuthority, type ProposalBatch, type ProposalHash } from './proposals.ts';

export const terminalHypothesisMethod = 'reviewed-terminal-choices-exact-balance-v1';
export const phaseResolvedTerminalMethod = 'reviewed-phase-resolved-terminal-exact-balance-v2';
export const terminalHypothesisProfile = Object.freeze({ maxCandidates: 8, maxTemplates: 8, maxChoices: 4, maxTerms: 16, maxRecipeSteps: 8,
  maxRecipeStates: 64, packBytes: 1048576, requestBytes: 262144, maxAttempts: 64, maxHypotheses: 16, maxSiteVisits: 16384,
  maxBalanceOperations: 1280000, maxOperationsPerAttempt: 20000, maxRouteCalls: 16, maxRouteTargets: 32 });
export interface TerminalAnalog { id: string; evidenceKind: 'synthetic-fixture' | 'imported-published'; sourceIds: string[]; applicability: string; limitations: string[] }
export interface TerminalChoice { id: string; reactants: ReactionTerm[]; coproducts: ReactionTerm[]; recipe: NativeRecipe;
  targetSpeciesId: string; conversionStepId: string; targetOutputStateId: string; requiredOperations: NativeProcessStep['operation'][];
  phaseBinding?: { conversionProduct: NativeSpecies; transferStepIds: string[] } }
export interface TerminalTemplate { id: string; domain: { elements: Element[]; parentFamilies: string[] }; analogs: TerminalAnalog[];
  targetCharge: string; conditions: ReactionConditions; provenance: Provenance; choices: TerminalChoice[] }
export interface TerminalTemplatePack { schema: 1 | 2; id: string; version: string; templates: TerminalTemplate[] }
export interface TerminalPackPin { sha256: string; kind: 'synthetic-fixture' | 'native-reviewed-template-pack' }
export interface AdmittedTerminalPack { readonly sha256: string; readonly packId: string }
export interface TerminalBudget { maxAttempts: number; maxHypotheses: number; maxSiteVisits: number; maxBalanceOperations: number; maxRouteCalls: number; maxRouteTargets: number }
export interface TerminalRequest { id: string; candidateIds: string[]; templateIds: string[]; requiredForm: 'powder' | 'film' | 'single-crystal' | 'dense-ceramic'; inventory: FlowStock[]; budget: TerminalBudget }
interface NativePack { owner: TerminalHypothesisAuthority; pack: TerminalTemplatePack; pin: TerminalPackPin }
const packs = new WeakMap<object, NativePack>();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export class TerminalHypothesisError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'TEMPLATE_NOT_ADMITTED';
  constructor(code: TerminalHypothesisError['code']) { super(code); this.code = code; this.name = 'TerminalHypothesisError'; }
}
function check(value: unknown, code: TerminalHypothesisError['code'] = 'VALIDATION_FAILED'): asserts value { if (!value) throw new TerminalHypothesisError(code); }
function id(value: unknown): asserts value is string { check(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)); }
function text(value: unknown) { check(typeof value === 'string' && value.length > 0 && value.length <= 2048); }
function keys(value: unknown, fields: string[]) { check(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === fields.sort().join(',')); }
function list(value: unknown, min: number, max: number): asserts value is unknown[] { check(Array.isArray(value) && value.length >= min); check(value.length <= max, 'RESOURCE_LIMIT'); }
function ids(value: string[], min: number, max: number) { list(value, min, max); value.forEach(id); check(new Set(value).size === value.length); }
function digest(value: unknown): asserts value is string { check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)); }
const unknown = () => ({ status: 'unknown' as const, reasons: ['Not established for this generated candidate.'] });
const known = <T>(value: T) => ({ status: 'known' as const, value });
const termId = (term: ReactionTerm) => term.kind === 'material' ? term.species.speciesId : term.speciesId;
const sorted = <T extends { id: string }>(values: T[]) => [...values].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** Check placeholder identities before substitution can erase a conflicting phase. */
function validateTargetBinding(choice: TerminalChoice, schema: 1 | 2, contracts: ReactionContracts, arithmetic: RationalArithmetic, charge: string) {
  const states = new Map(choice.recipe.states.map(state => [state.id, state]));
  const conversion = choice.recipe.steps.find(step => step.id === choice.conversionStepId)!;
  const targetStates = choice.recipe.states.filter(state => state.speciesId === choice.targetSpeciesId);
  const sameIdentity = (a: typeof targetStates[number], b: typeof targetStates[number]) =>
    a.identity.status === 'known' && b.identity.status === 'known' && a.identity.value.compositionId === b.identity.value.compositionId && a.identity.value.phaseId === b.identity.value.phaseId;
  check(targetStates.length > 0 && targetStates.every(state => sameIdentity(state, targetStates[0])));
  if (schema === 1) return;
  const binding = choice.phaseBinding; check(binding); keys(binding, ['conversionProduct', 'transferStepIds']);
  const product = normalizeNativeSpecies(binding.conversionProduct, contracts, arithmetic);
  check(product.speciesId !== choice.targetSpeciesId && product.phaseId === undefined && product.charge.status === 'known' && product.charge.value === charge);
  ids(binding.transferStepIds, 1, terminalHypothesisProfile.maxRecipeSteps);
  check(!binding.transferStepIds.includes(choice.conversionStepId));
  const productStates = choice.recipe.states.filter(state => state.speciesId === product.speciesId);
  check(productStates.length > 0 && productStates.every(state => state.identity.status === 'known' && state.identity.value.compositionId === product.composition.id && state.identity.value.phaseId === undefined));
  check(targetStates[0].identity.status === 'known' && targetStates[0].identity.value.compositionId === product.composition.id && !!targetStates[0].identity.value.phaseId);
  const starts = conversion.outputs.map(port => states.get(port.stateId)!).filter(state => state.speciesId === product.speciesId);
  check(starts.length === 1 && !conversion.outputs.some(port => states.get(port.stateId)?.speciesId === choice.targetSpeciesId));
  let current = starts[0].id;
  for (const stepId of binding.transferStepIds) {
    const step = choice.recipe.steps.find(item => item.id === stepId);
    check(step && !step.reactionId && step.inputs.length === 1 && step.outputs.length === 1 && step.inputs[0].stateId === current);
    const before = states.get(current)!, after = states.get(step.outputs[0].stateId)!;
    check([product.speciesId, choice.targetSpeciesId].includes(after.speciesId ?? '') && before.identity.status === 'known' && after.identity.status === 'known');
    check(before.identity.value.compositionId === after.identity.value.compositionId);
    if (before.identity.value.phaseId !== after.identity.value.phaseId) check(step.operation === 'growth' || step.operation === 'thermal-treatment');
    current = after.id;
  }
  check(current === choice.targetOutputStateId && states.get(current)?.speciesId === choice.targetSpeciesId);
  check(!choice.reactants.concat(choice.coproducts).some(term => termId(term) === product.speciesId));
  // Every occurrence of these placeholders must be on the declared conversion-to-output chain.
  const pathStates = new Set([starts[0].id, ...binding.transferStepIds.map(id => choice.recipe.steps.find(step => step.id === id)!.outputs[0].stateId)]);
  check([...productStates, ...targetStates].every(state => pathStates.has(state.id)));
  check(choice.recipe.inputs.every(id => !pathStates.has(id)) && choice.recipe.outputs.filter(id => pathStates.has(id)).every(id => id === current));
  check(choice.recipe.steps.every(step =>
    step.reservoirSpeciesIds.every(id => id !== product.speciesId && id !== choice.targetSpeciesId) &&
    step.inputs.every(port => !pathStates.has(port.stateId) || binding.transferStepIds.includes(step.id))));
}
export interface TerminalHypothesis {
  id: string; candidateId: string; templateId: string; choiceId: string; equivalentChoiceIds: string[]; templatePackSHA256: string; templatePackKind: TerminalPackPin['kind'];
  evidenceKind: 'generated-hypothesis'; analogs: TerminalAnalog[]; applicability: { elements: Element[]; parentFamily: string; status: 'within-declared-template-domain'; candidateValidation: 'not-evaluated' };
  phaseBinding?: { method: typeof phaseResolvedTerminalMethod; conversionSpeciesId: string; finalSpeciesId: string; transferStepIds: string[]; status: 'conditional-template-binding' };
  reaction: NativeReaction; conservation: NonNullable<ReturnType<typeof validateReaction>['conservation']>; recipe: NativeRecipe; processAssessment: ProcessAssessment;
  requiredOperationCheck: { missing: NativeProcessStep['operation'][]; required: NativeProcessStep['operation'][] };
  conditionsStatus: 'inferred-from-template'; classification: 'incomplete';
  precursorConnection: { status: 'searched' | 'unsupported-exact-demand' | 'missing-species-or-state' | 'budget-not-evaluated';
    scope: 'independent-precursor-routes-without-joint-stock-allocation'; exactDemands: { speciesId: string; coefficient: string }[]; result: PlannerResult | null };
  unresolved: { kinetics: 'unknown'; phaseSelectivity: 'unknown'; formationEnergy: 'unknown'; stability: 'unknown'; growthConditions: 'unknown'; manufacturingYield: 'unknown'; thermodynamics: 'not-evaluated'; completeCandidateRoute: 'not-established' };
}
export interface TerminalDecision { candidateId: string; templateId: string; choiceId: string;
  disposition: 'retained' | 'outside-domain' | 'balance-ambiguous' | 'balance-sign-incompatible' | 'balance-unsupported' | 'balance-invalid' | 'duplicate' | 'cancelled';
  hypothesisId?: string; duplicateOf?: string; diagnosticCodes?: string[] }
/** Native host owns immutable pins and services. This prepares hypotheses, never producer eligibility. */
export class TerminalHypothesisAuthority {
  #pins: TerminalPackPin[]; #contracts: ReactionContracts; #Fraction: FractionConstructor | undefined; #hash: ProposalHash;
  constructor(pins: readonly TerminalPackPin[], services: { contracts: ReactionContracts; Fraction: FractionConstructor | undefined; hash: ProposalHash }) {
    inspectJson(pins, { maxBytes: 16384, maxNodes: 512, maxDepth: 4, maxArrayLength: 64 }); list(pins, 0, 64);
    for (const pin of pins) { keys(pin, ['sha256', 'kind']); digest(pin.sha256); check(pin.kind === 'synthetic-fixture' || pin.kind === 'native-reviewed-template-pack'); }
    check(new Set(pins.map(pin => pin.sha256)).size === pins.length);
    check(typeof services.hash === 'function' && Object.hasOwn(services, 'Fraction') && (services.Fraction === undefined || typeof services.Fraction === 'function') && typeof services.contracts.validateComposition === 'function' && typeof services.contracts.validateProvenance === 'function');
    check(services.contracts.elements.length === 118 && new Set(services.contracts.elements).size === 118);
    this.#pins = immutable(clone([...pins])); this.#contracts = { ...services.contracts, elements: immutable([...services.contracts.elements]) }; this.#Fraction = services.Fraction; this.#hash = services.hash;
  }
  #math(maxOperations = 20000) { return new RationalArithmetic(this.#Fraction, { maxOperations }); }
  #processContracts(): ProcessContracts { return { validateProvenance: this.#contracts.validateProvenance, validateReaction: record => validateReaction(record, this.#contracts, this.#math()) }; }
  async #sha(value: unknown) { const result = await this.#hash(proposalCanonical(value)); digest(result); return result; }
  async admit(input: TerminalTemplatePack): Promise<AdmittedTerminalPack> {
    inspectJson(input, { maxBytes: terminalHypothesisProfile.packBytes, maxNodes: 50000, maxDepth: 40, maxArrayLength: 1024 });
    const pack = clone(input), sha256 = await this.#sha(pack), pin = this.#pins.find(item => item.sha256 === sha256); check(pin, 'TEMPLATE_NOT_ADMITTED');
    keys(pack, ['schema', 'id', 'version', 'templates']); check(pack.schema === 1 || pack.schema === 2); id(pack.id); id(pack.version); list(pack.templates, 1, 8);
    const allIds = new Set<string>();
    for (const template of pack.templates) {
      keys(template, ['id', 'domain', 'analogs', 'targetCharge', 'conditions', 'provenance', 'choices']); id(template.id); check(!allIds.has(template.id)); allIds.add(template.id);
      keys(template.domain, ['elements', 'parentFamilies']); ids(template.domain.parentFamilies, 1, 16); list(template.domain.elements, 1, 118);
      check(template.domain.elements.every(element => this.#contracts.elements.includes(element)) && new Set(template.domain.elements).size === template.domain.elements.length);
      check(this.#contracts.validateProvenance(template.provenance)); this.#math().signed(template.targetCharge); check(/^(?:0|-?[1-9][0-9]{0,3})$/.test(template.targetCharge));
      list(template.analogs, 1, 16); const analogIds = new Set<string>();
      for (const analog of template.analogs) { keys(analog, ['id', 'evidenceKind', 'sourceIds', 'applicability', 'limitations']); id(analog.id); check(!analogIds.has(analog.id)); analogIds.add(analog.id);
        check(analog.evidenceKind === 'synthetic-fixture' || analog.evidenceKind === 'imported-published'); if (pin.kind === 'synthetic-fixture') check(analog.evidenceKind === 'synthetic-fixture');
        ids(analog.sourceIds, 1, 16); text(analog.applicability); list(analog.limitations, 1, 16); analog.limitations.forEach(text); }
      list(template.choices, 1, 4); const choiceIds = new Set<string>();
      for (const choice of template.choices) {
        keys(choice, ['id', 'reactants', 'coproducts', 'recipe', 'targetSpeciesId', 'conversionStepId', 'targetOutputStateId', 'requiredOperations', ...(pack.schema === 2 ? ['phaseBinding'] : [])]); id(choice.id); check(!choiceIds.has(choice.id)); choiceIds.add(choice.id);
        id(choice.targetSpeciesId); id(choice.conversionStepId); id(choice.targetOutputStateId); list(choice.reactants, 1, 8); list(choice.coproducts, 0, 7);
        check(choice.reactants.length + choice.coproducts.length + 1 <= terminalHypothesisProfile.maxTerms, 'RESOURCE_LIMIT');
        const speciesIds = new Set<string>();
        for (const term of [...choice.reactants, ...choice.coproducts]) { check(term.kind === 'material'); normalizeNativeSpecies(term.species, this.#contracts, this.#math()); this.#math().positive(term.coefficient);
          check(!speciesIds.has(term.species.speciesId) && term.species.speciesId !== choice.targetSpeciesId); speciesIds.add(term.species.speciesId); }
        check(choice.recipe.steps.length <= 8 && choice.recipe.states.length <= 64, 'RESOURCE_LIMIT'); validateProcessRecipe(choice.recipe, this.#processContracts());
        const conversion = choice.recipe.steps.find(step => step.id === choice.conversionStepId);
        check(conversion?.operation === 'chemical-conversion' && !!conversion.reactionId && choice.recipe.steps.filter(step => !!step.reactionId).length === 1);
        check(choice.recipe.outputs.includes(choice.targetOutputStateId) && choice.recipe.states.find(state => state.id === choice.targetOutputStateId)?.speciesId === choice.targetSpeciesId);
        validateTargetBinding(choice, pack.schema, this.#contracts, this.#math(), template.targetCharge);
        const conversionSpeciesId = pack.schema === 2 ? choice.phaseBinding!.conversionProduct.speciesId : choice.targetSpeciesId;
        check(!speciesIds.has(conversionSpeciesId));
        for (const state of choice.recipe.states) check(state.speciesId === choice.targetSpeciesId || state.speciesId === conversionSpeciesId || !!state.speciesId && speciesIds.has(state.speciesId));
        const states = new Map(choice.recipe.states.map(state => [state.id, state]));
        for (const [requiredIds, ports] of [[choice.reactants.map(termId), conversion.inputs], [[conversionSpeciesId, ...choice.coproducts.map(termId)], conversion.outputs]] as const) {
          const available = [...ports.map(port => states.get(port.stateId)?.speciesId), ...conversion.reservoirSpeciesIds];
          check(requiredIds.every(id => available.includes(id)));
        }
        list(choice.requiredOperations, 0, 8); check(new Set(choice.requiredOperations).size === choice.requiredOperations.length);
        check(choice.requiredOperations.every(operation => ['preparation', 'mixing', 'chemical-conversion', 'thermal-treatment', 'isolation', 'purification', 'growth', 'densification', 'cutting', 'polishing', 'quality-assessment'].includes(operation)));
      }
    }
    const token = immutable({ sha256, packId: pack.id }); packs.set(token, { owner: this, pack: immutable(pack), pin: immutable(clone(pin)) }); return token;
  }
  #recipe(choice: TerminalChoice, target: NativeSpecies, reaction: NativeReaction, provenance: Provenance, conversionProduct?: NativeSpecies): NativeRecipe {
    const evidence: ProcessEvidence = { status: 'assumption', references: reaction.evidence.references, provenance, limitations: ['Template transfer to candidate is unvalidated.'] };
    const recipe: NativeRecipe = { ...clone(choice.recipe), id: reaction.id.replace(':reaction:', ':recipe:'), evidence,
      states: choice.recipe.states.map(state => ({ ...clone(state), ...(state.speciesId === choice.targetSpeciesId ? { speciesId: target.speciesId, identity: known({ compositionId: target.composition.id, phaseId: target.phaseId }) } : {}),
        ...(conversionProduct && state.speciesId === choice.phaseBinding?.conversionProduct.speciesId ? { speciesId: conversionProduct.speciesId, identity: known({ compositionId: conversionProduct.composition.id }) } : {}),
        evidence, purity: unknown(), grade: unknown(), dimensions: unknown(), propertyConditions: {} })),
      steps: choice.recipe.steps.map(step => ({ ...clone(step), ...(step.id === choice.conversionStepId ? { reactionId: reaction.id } : {}),
        reservoirSpeciesIds: step.reservoirSpeciesIds.map(id => id === choice.targetSpeciesId ? target.speciesId : id),
        inputs: step.inputs.map(port => ({ stateId: port.stateId, amount: unknown() })), outputs: step.outputs.map(port => ({ stateId: port.stateId, amount: unknown() })),
        equipment: { classId: step.equipment.classId, capacity: unknown() }, batchLoad: unknown(), elapsedSeconds: unknown(), activeLaborSeconds: unknown(),
        resources: step.resources.map(resource => ({ ...clone(resource), amount: unknown(), evidence })),
        fractions: { conversion: unknown(), recovery: unknown(), acceptance: unknown(), purity: unknown() }, compatibility: { status: 'unknown', evidence, limitations: ['Candidate process compatibility is not established.'] } })) };
    return validateProcessRecipe(recipe, this.#processContracts());
  }
  async generate(proposalAuthority: ProposalAuthority, batch: ProposalBatch, token: AdmittedTerminalPack, index: ProducerIndex, input: TerminalRequest,
    services: Pick<PlannerServices, 'now' | 'yieldControl' | 'signal'>) {
    assertNativeProposalBatch(proposalAuthority, batch); const data = indexData(index), native = token && packs.get(token); check(native && native.owner === this, 'TEMPLATE_NOT_ADMITTED');
    inspectJson(input, { maxBytes: terminalHypothesisProfile.requestBytes, maxNodes: 20000, maxDepth: 40, maxArrayLength: 1024 }); const request = clone(input);
    keys(request, ['id', 'candidateIds', 'templateIds', 'requiredForm', 'inventory', 'budget']); id(request.id); ids(request.candidateIds, 1, 8); ids(request.templateIds, 1, 8); list(request.inventory, 0, 128);
    check(['powder', 'film', 'single-crystal', 'dense-ceramic'].includes(request.requiredForm)); keys(request.budget, ['maxAttempts', 'maxHypotheses', 'maxSiteVisits', 'maxBalanceOperations', 'maxRouteCalls', 'maxRouteTargets']);
    for (const key of Object.keys(request.budget) as (keyof TerminalBudget)[]) check(Number.isSafeInteger(request.budget[key]) && request.budget[key] >= 1 && request.budget[key] <= terminalHypothesisProfile[key], 'RESOURCE_LIMIT');
    const candidates = [...batch.candidates].filter(candidate => request.candidateIds.includes(candidate.id)).sort((a, b) => a.id < b.id ? -1 : 1), templates = sorted(native.pack.templates.filter(template => request.templateIds.includes(template.id)));
    check(candidates.length === request.candidateIds.length && templates.length === request.templateIds.length);
    const total = candidates.length * templates.reduce((count, template) => count + template.choices.length, 0), hypotheses: TerminalHypothesis[] = [], decisions: TerminalDecision[] = [], seen = new Map<string, string>();
    const accounting = { visited: 0, unvisited: total, retained: 0, outsideDomain: 0, balanceRejected: 0, duplicates: 0, cancelledAttempts: 0, siteVisits: 0, balanceOperations: 0, routeCalls: 0, routeTargets: 0, stop: 'complete' };
    const stopped = () => services.signal?.aborted === true;
    outer: for (const candidate of candidates) for (const template of templates) for (const choice of sorted(template.choices)) {
      if (stopped()) { accounting.stop = 'cancelled'; break outer; }
      for (const [value, limit, reason] of [[accounting.visited, request.budget.maxAttempts, 'attempt-budget'], [accounting.retained, request.budget.maxHypotheses, 'hypothesis-budget'],
        [accounting.balanceOperations, request.budget.maxBalanceOperations, 'balance-budget']] as const) if (value >= limit) { accounting.stop = reason; break outer; }
      // Domain rejection is a bounded metadata check; do it before reserving
      // candidate site visits so an out-of-domain row cannot be hidden by site budget.
      if (!template.domain.parentFamilies.includes(candidate.generation.parent.family) || candidate.composition.elements.some(entry => !template.domain.elements.includes(entry.element))) {
        accounting.visited++; accounting.unvisited--;
        decisions.push({ candidateId: candidate.id, templateId: template.id, choiceId: choice.id, disposition: 'outside-domain' });
        accounting.outsideDomain++; continue;
      }
      if (candidate.structure.sites.length > request.budget.maxSiteVisits - accounting.siteVisits) { accounting.stop = 'site-budget'; break outer; }
      await services.yieldControl(); if (stopped()) { accounting.stop = 'cancelled'; break outer; }
      accounting.visited++; accounting.unvisited--; accounting.siteVisits += candidate.structure.sites.length;
      const decision: TerminalDecision = { candidateId: candidate.id, templateId: template.id, choiceId: choice.id, disposition: 'cancelled' };
      const cancelled = () => { if (!stopped()) return false; decisions.push(decision); accounting.cancelledAttempts++; accounting.stop = 'cancelled'; return true; };
      const method = native.pack.schema === 2 ? phaseResolvedTerminalMethod : terminalHypothesisMethod;
      const references = [...new Set(template.analogs.flatMap(analog => analog.sourceIds))], provenance: Provenance = { ...clone(template.provenance), origin: 'heuristic', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
        methodId: method, methodVersion: native.pack.schema === 2 ? '2' : '1', inputIds: [native.pack.id, template.id, choice.id, ...template.analogs.map(analog => analog.id), candidate.id, candidate.generation.parent.structureId],
        limitations: ['Generated terminal hypothesis; balance and analog transfer establish no candidate synthesis, selectivity, kinetics, stability, growth or yield.'] };
      const target: NativeSpecies = { speciesId: 'terminal:target:' + candidate.id.slice('candidate:'.length), composition: candidate.composition, phaseId: candidate.phase.id,
        state: { status: 'unknown', reason: 'Hypothetical unrelaxed candidate; state and selective formation unresolved.' }, charge: { status: 'known', value: template.targetCharge }, role: 'material' };
      const conversionProduct: NativeSpecies | undefined = native.pack.schema === 2 ? {
        ...clone(choice.phaseBinding!.conversionProduct), composition: candidate.composition,
        speciesId: 'terminal:conversion:' + await this.#sha({ method, candidateId: candidate.id, pack: token.sha256, product: choice.phaseBinding!.conversionProduct }),
      } : undefined;
      if (cancelled()) break outer;
      const arithmetic = this.#math(Math.min(20000, request.budget.maxBalanceOperations - accounting.balanceOperations));
      // The net reaction product is the exact selected candidate phase. For schema 2,
      // the conversion intermediate remains phase-unresolved in the recipe and is
      // connected to this candidate only by the validated transfer path below.
      const reactionInput: NativeReaction = { id: 'terminal:pending', basis: 'explicit candidate ordered-cell equation extent', reactants: clone(choice.reactants), products: [{ kind: 'material', species: target, coefficient: '1' }, ...clone(choice.coproducts)],
        direction: 'forward', reverse: { status: 'not-authorized' }, conditions: template.conditions, evidence: { references, provenance }, phaseSpecificity: 'unresolved' };
      const balanced = balanceReaction(reactionInput, this.#contracts, arithmetic); accounting.balanceOperations += arithmetic.operations;
      if (balanced.status !== 'balanced' || !balanced.record || !balanced.validation?.conservation) {
        decision.disposition = ('balance-' + balanced.status) as TerminalDecision['disposition']; decision.diagnosticCodes = balanced.diagnostics.map(diagnostic => diagnostic.code); accounting.balanceRejected++; decisions.push(decision);
        // The reaction service reports both numeric bounds and operation exhaustion
        // as RESOURCE_LIMIT. Only the latter stops the bounded traversal.
        if (balanced.diagnostics.some(diagnostic => diagnostic.code === 'RESOURCE_LIMIT' && diagnostic.message === 'Arithmetic operation budget exceeded')) {
          accounting.stop = 'balance-budget'; break outer;
        }
        continue;
      }
      const duplicateRecord: NativeReaction = { ...balanced.record, evidence: { ...balanced.record.evidence,
        provenance: { ...balanced.record.evidence.provenance, inputIds: balanced.record.evidence.provenance.inputIds.filter(id => id !== choice.id) } } };
      const reactionKey = proposalCanonical({ candidateId: candidate.id, templateId: template.id,
        reaction: canonicalReactionKey(duplicateRecord, this.#math()), recipe: choice.recipe, requestedForm: request.requiredForm,
        targetSpeciesId: choice.targetSpeciesId, conversionStepId: choice.conversionStepId,
        targetOutputStateId: choice.targetOutputStateId, requiredOperations: [...choice.requiredOperations].sort() });
      if (seen.has(reactionKey)) { decision.disposition = 'duplicate'; decision.duplicateOf = seen.get(reactionKey)!;
        const prior = hypotheses.find(hypothesis => hypothesis.id === decision.duplicateOf); check(prior); prior.equivalentChoiceIds.push(choice.id);
        accounting.duplicates++; decisions.push(decision); continue; }
      const hash = await this.#sha({ method, requestId: request.id, candidateId: candidate.id, templatePack: token.sha256, templateId: template.id, choiceId: choice.id, reaction: balanced.record });
      if (cancelled()) break outer;
      const hypothesisId = 'terminal:hypothesis:' + hash, reaction: NativeReaction = { ...balanced.record, id: 'terminal:reaction:' + hash }, recipe = this.#recipe(choice, target, reaction, provenance, conversionProduct);
      const spec: NativeProductSpec = { id: 'terminal:spec:' + hash, target: { compositionId: candidate.composition.id, phaseId: candidate.phase.id, phaseMatchPolicy: 'exact' },
        form: known(request.requiredForm), grade: unknown(), dimensions: [], minimumPurity: '1', acceptedQuantity: unknown(), propertyConditions: {} };
      const processAssessment = assessRecipeProduct(recipe, spec, choice.targetOutputStateId, { equipment: { status: 'unknown', reasons: ['No candidate equipment verification.'] }, reactionRecords: new Map([[reaction.id, reaction]]) }, this.#processContracts());
      const required: NativeProcessStep['operation'][] = [...new Set([...choice.requiredOperations, ...(request.requiredForm === 'film' || request.requiredForm === 'single-crystal' ? ['growth' as const] : request.requiredForm === 'dense-ceramic' ? ['densification' as const] : [])])];
      const missing = required.filter(operation => !recipe.steps.some(step => step.operation === operation));
      const connection: TerminalHypothesis['precursorConnection'] = { status: 'budget-not-evaluated', scope: 'independent-precursor-routes-without-joint-stock-allocation', exactDemands: reaction.reactants.map(term => ({ speciesId: termId(term), coefficient: term.coefficient })), result: null };
      const targets: { id: string; spec: NativeProductSpec }[] = [];
      for (const [i, term] of reaction.reactants.entries()) {
        if (term.kind !== 'material' || proposalCanonical(data.species.find(species => species.speciesId === term.species.speciesId)) !== proposalCanonical(term.species)) { connection.status = 'missing-species-or-state'; break; }
        const state = choice.recipe.states.find(state => state.speciesId === term.species.speciesId && choice.recipe.inputs.includes(state.id));
        if (!state || state.identity.status !== 'known' || state.identity.value.compositionId !== term.species.composition.id || state.identity.value.phaseId !== term.species.phaseId) { connection.status = 'missing-species-or-state'; break; }
        const [numerator, denominator = '1'] = term.coefficient.split('/'), amount = Number(numerator) / Number(denominator), decimal = String(amount);
        if (!(amount > 0 && amount <= 1000000000) || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(decimal)) { connection.status = 'unsupported-exact-demand'; break; }
        const exact = this.#math(); if (exact.text(exact.decimal(decimal)) !== term.coefficient) { connection.status = 'unsupported-exact-demand'; break; }
        targets.push({ id: 'terminal:precursor:' + i, spec: { id: 'terminal:precursor-spec:' + i, target: { compositionId: term.species.composition.id, ...(term.species.phaseId ? { phaseId: term.species.phaseId } : {}), phaseMatchPolicy: term.species.phaseId ? 'exact' : 'composition_only' },
          form: state.form, grade: state.grade, dimensions: state.dimensions.status === 'known' ? state.dimensions.value : [], minimumPurity: state.purity.status === 'known' ? state.purity.value : '1',
          acceptedQuantity: known({ value: amount, unit: 'mol', basis: speciesAmountBasis(term.species) }), propertyConditions: state.propertyConditions } });
      }
      if (targets.length === reaction.reactants.length && accounting.routeCalls < request.budget.maxRouteCalls && targets.length <= request.budget.maxRouteTargets - accounting.routeTargets) {
        accounting.routeCalls++; accounting.routeTargets += targets.length;
        connection.result = await planRoutes(index, { id: 'terminal:planning:' + hash, targets, inventory: request.inventory, unknownPolicy: 'keep', limits: { maxStates: 32, maxDepth: 8, maxRoutes: 2, maxFrontier: 64, maxEdges: 128, maxMilliseconds: 1000, maxBytes: 2097152 } },
          { ...services, createArithmetic: data.createArithmetic, context: data.context, digest: this.#hash }); connection.status = 'searched';
      }
      if (cancelled()) break outer;
      const hypothesis: TerminalHypothesis = { id: hypothesisId, candidateId: candidate.id, templateId: template.id, choiceId: choice.id, equivalentChoiceIds: [choice.id], templatePackSHA256: token.sha256, templatePackKind: native.pin.kind, evidenceKind: 'generated-hypothesis', analogs: clone(template.analogs),
        ...(conversionProduct ? { phaseBinding: { method: phaseResolvedTerminalMethod, conversionSpeciesId: conversionProduct.speciesId, finalSpeciesId: target.speciesId, transferStepIds: clone(choice.phaseBinding!.transferStepIds), status: 'conditional-template-binding' as const } } : {}),
        applicability: { elements: candidate.composition.elements.map(entry => entry.element), parentFamily: candidate.generation.parent.family, status: 'within-declared-template-domain', candidateValidation: 'not-evaluated' },
        reaction, conservation: balanced.validation.conservation, recipe, processAssessment, requiredOperationCheck: { missing, required }, conditionsStatus: 'inferred-from-template', classification: 'incomplete', precursorConnection: connection,
        unresolved: { kinetics: 'unknown', phaseSelectivity: 'unknown', formationEnergy: 'unknown', stability: 'unknown', growthConditions: 'unknown', manufacturingYield: 'unknown', thermodynamics: 'not-evaluated', completeCandidateRoute: 'not-established' } };
      hypotheses.push(hypothesis); seen.set(reactionKey, hypothesisId); accounting.retained++; decision.disposition = 'retained'; decision.hypothesisId = hypothesisId; decisions.push(decision);
    }
    check(accounting.visited === decisions.length && accounting.visited + accounting.unvisited === total && accounting.visited === accounting.retained + accounting.outsideDomain + accounting.balanceRejected + accounting.duplicates + accounting.cancelledAttempts);
    return immutable({ schema: native.pack.schema, method: native.pack.schema === 2 ? phaseResolvedTerminalMethod : terminalHypothesisMethod, batch, templatePack: native.pack, templatePackSHA256: token.sha256, templatePackKind: native.pin.kind,
      request, catalogueScope: index.scope, hypotheses, decisions, accounting,
      limitations: ['Generated hypotheses only; no producer/catalogue/SDK activation, joint precursor stock allocation, complete candidate route, model support, stability, energy, selectivity, kinetics, growth or yield proof.'] });
  }
}
