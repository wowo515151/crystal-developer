import { inspectJson } from '../../contracts/src/json.ts';
import { immutable } from '../../core/src/composition.ts';
import { invalid, limited, type RationalArithmetic } from '../../core/src/rational.ts';
import { normalizeNativeSpecies, type NativeSpecies } from '../../core/src/species.ts';
import { canonicalReactionKey, validateReaction, type NativeReaction, type ReactionContracts } from '../../core/src/reaction.ts';
import { validateProcessRecipe, validateProcessState, type NativeRecipe, type ProcessProductState, type ProcessContracts } from '../../core/src/process.ts';
import type { FlowStock, MaterialFlowContext } from '../../core/src/material-flow.ts';

export const plannerProfile = Object.freeze({ maxSpecies: 128, maxProducers: 64, maxPurchases: 128, maxTargets: 16, maxStates: 2000, maxDepth: 32, maxRoutes: 16, maxFrontier: 2000, maxEdges: 2048, maxMilliseconds: 10000, maxBytes: 2097152 });
export const plannerMethods = Object.freeze([{ source: 'https://ocw.mit.edu/courses/6-034-artificial-intelligence-fall-2010/f0d6c16f941891b8a270b9b6f5358b98_MIT6_034F10_tutor01.pdf', method: 'Bounded best-first agenda, entire frontier sorted by explicit heuristic; no optimality/completeness guarantee under limits.' },
  { source: 'https://aima.cs.berkeley.edu/4th-ed/pdfs/newchap03.pdf', method: 'Canonical reached-state set removes identical decision states. This is equality pruning, not a proof of economic dominance or optimality.' }]);
export interface PlannerScope { readonly id: string; readonly version: string; readonly coverage: 'partial' | 'complete-within-declared-scope'; readonly references: readonly string[]; readonly limitations: readonly string[];
  readonly allowedSpeciesIds: readonly string[]; readonly allowedProducerIds: readonly string[]; readonly allowedPurchaseIds: readonly string[] }
export interface ProducerTemplate { readonly id: string; readonly recipe: NativeRecipe; readonly reaction?: NativeReaction; readonly unknownLosses: readonly string[] }
export interface PurchaseOffer { readonly id: string; readonly stock: FlowStock }
export interface PlannerCatalogue { readonly scope: PlannerScope; readonly species: readonly NativeSpecies[]; readonly producers: readonly ProducerTemplate[]; readonly purchases: readonly PurchaseOffer[] }
export interface PlannerDiagnostic { readonly code: string; readonly message: string; readonly recordId?: string }
export interface MaterialState { readonly key: string; readonly state: ProcessProductState; readonly species: NativeSpecies }
export interface IndexedProducer extends ProducerTemplate { readonly inputs: readonly MaterialState[]; readonly outputs: readonly MaterialState[]; readonly canonicalKey: string; readonly quantityStatus: 'known' | 'unknown'; readonly diagnostics: readonly PlannerDiagnostic[] }
export interface IndexedPurchase extends PurchaseOffer { readonly material: MaterialState }
export interface ProducerIndex { readonly scope: PlannerScope; readonly states: readonly MaterialState[]; readonly producers: readonly IndexedProducer[]; readonly purchases: readonly IndexedPurchase[]; readonly diagnostics: readonly PlannerDiagnostic[];
  producersFor(key: string): readonly IndexedProducer[]; consumersFor(key: string): readonly IndexedProducer[]; purchasesFor(key: string): readonly IndexedPurchase[] }
export interface IndexData { readonly contracts: ReactionContracts; readonly createArithmetic: () => RationalArithmetic; readonly context: MaterialFlowContext; readonly source: string; readonly bytes: number; readonly species: readonly NativeSpecies[] }
const nativeIndices = new WeakMap<ProducerIndex, IndexData>();
export function indexData(index: ProducerIndex): IndexData { const data = nativeIndices.get(index); if (!data) invalid('Planner index must originate from actual catalogue validation'); return data; }
export function canonical(value: unknown): string { if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'; if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key])).join(',') + '}'; return JSON.stringify(value) as string; }
export function object(value: unknown, fields: readonly string[], required: readonly string[] = fields): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Planner data object required'); const data = value as Record<string, unknown>; if (Object.keys(data).some(key => !fields.includes(key)) || required.some(key => !Object.hasOwn(data, key))) invalid('Unexpected/missing planner field'); return data; }
export function identifier(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) invalid('Invalid bounded planner identity'); }
export function array(value: unknown, max: number, min = 0): asserts value is unknown[] { if (!Array.isArray(value) || value.length < min) invalid('Planner collection required'); if (value.length > max) limited('Planner collection ceiling exceeded'); }
function texts(value: unknown, max = 128): asserts value is string[] { array(value, max); for (const text of value) if (typeof text !== 'string' || !text.length || text.length > 2048) invalid('Bounded planner reference/limitation required'); }
export function materialStateKey(state: ProcessProductState, species: NativeSpecies): string {
  const { id: _id, evidence: _evidence, purity, ...physical } = state;
  const p = purity.status === 'known' ? { status: purity.status, value: purity.value, basis: purity.basis } : purity;
  return canonical({ speciesId: species.speciesId, composition: species.composition, charge: species.charge, speciesState: species.state, phaseId: species.phaseId ?? null, physical, purity: p });
}
export function normalizePlannerStock(value: unknown, contracts: ReactionContracts, arithmetic: RationalArithmetic): FlowStock {
  inspectJson(value, { maxBytes: 524288, maxDepth: 40, maxNodes: 20000 }); const data = object(value, ['id', 'origin', 'species', 'state', 'offered', 'supply', 'moisture'], ['id', 'origin', 'species', 'state', 'offered']); identifier(data.id);
  if (!['stock', 'purchase', 'reservoir'].includes(data.origin as string)) invalid('Unknown planner stock origin');
  const pc: ProcessContracts = { validateProvenance: contracts.validateProvenance, validateReaction: value => validateReaction(value, contracts, arithmetic) };
  const species = normalizeNativeSpecies(data.species, contracts, arithmetic), state = validateProcessState(data.state, pc), offered = object(data.offered, ['value', 'unit', 'basis']);
  if (state.speciesId !== species.speciesId || state.identity.status === 'known' && (state.identity.value.compositionId !== species.composition.id || state.identity.value.phaseId !== species.phaseId)) invalid('Stock state and full species identity disagree');
  if (!['kg', 'g', 'mol-active-equivalent'].includes(offered.unit as string) || typeof offered.basis !== 'string' || offered.basis !== species.speciesId + '/' + species.composition.id + '/' + species.composition.basis) invalid('Stock needs explicit supported species/formula basis');
  const n = typeof offered.value === 'string' && offered.value.includes('.') ? arithmetic.decimal(offered.value) : arithmetic.positive(offered.value as string); if (arithmetic.isZero(n) || arithmetic.text(arithmetic.sub(arithmetic.positive('1000000000'), n)).startsWith('-')) limited('Stock amount outside positive planner profile');
  // Supply/moisture records are retained and checked again by the independent forward evaluator before any complete route.
  return immutable({ ...JSON.parse(JSON.stringify(data)), species, state } as FlowStock);
}

export function buildProducerIndex(value: unknown, contracts: ReactionContracts, createArithmetic: () => RationalArithmetic, context: MaterialFlowContext): ProducerIndex {
  const wire = inspectJson(value, { maxBytes: plannerProfile.maxBytes, maxNodes: 80000, maxDepth: 40, maxArrayLength: 2048 }); const raw = object(value, ['scope', 'species', 'producers', 'purchases']);
  const s = object(raw.scope, ['id', 'version', 'coverage', 'references', 'limitations', 'allowedSpeciesIds', 'allowedProducerIds', 'allowedPurchaseIds']); identifier(s.id); if (typeof s.version !== 'string' || !s.version.length || s.version.length > 128 || !['partial', 'complete-within-declared-scope'].includes(s.coverage as string)) invalid('Finite catalogue version/coverage required');
  for (const key of ['references', 'limitations', 'allowedSpeciesIds', 'allowedProducerIds', 'allowedPurchaseIds'] as const) texts(s[key]);
  for (const key of ['allowedSpeciesIds', 'allowedProducerIds', 'allowedPurchaseIds'] as const) { for (const id of s[key] as string[]) identifier(id); if (new Set(s[key] as string[]).size !== (s[key] as string[]).length) invalid('Duplicate scope allowlist entry'); }
  array(raw.species, 128); array(raw.producers, 64); array(raw.purchases, 128);
  const scope = immutable(JSON.parse(JSON.stringify(s)) as PlannerScope), species = new Map<string, NativeSpecies>(), states = new Map<string, MaterialState>(), diagnostics: PlannerDiagnostic[] = [], arithmetic = createArithmetic();
  for (const input of raw.species) { const record = normalizeNativeSpecies(input, contracts, arithmetic); if (species.has(record.speciesId)) invalid('Duplicate catalogue species identity'); species.set(record.speciesId, record); }
  for (const key of scope.allowedSpeciesIds) if (!species.has(key)) invalid('Allowed species absent from finite catalogue');
  const pc: ProcessContracts = { validateProvenance: contracts.validateProvenance, validateReaction: value => validateReaction(value, contracts, createArithmetic()) };
  const material = (state: ProcessProductState, register = true): MaterialState => { const full = state.speciesId && species.get(state.speciesId); if (!full) invalid('Process state lacks full catalogue species record'); if (state.identity.status === 'known' && (state.identity.value.compositionId !== full.composition.id || state.identity.value.phaseId !== full.phaseId)) invalid('Process state composition/phase differs from full species'); const key = materialStateKey(state, full), record = immutable({ key, state, species: full }); if (register) states.set(key, record); return record; };
  const producers: IndexedProducer[] = [], producerIds = new Set<string>();
  for (const input of raw.producers) {
    const p = object(input, ['id', 'recipe', 'reaction', 'unknownLosses'], ['id', 'recipe', 'unknownLosses']); identifier(p.id); if (producerIds.has(p.id)) invalid('Duplicate producer identity'); producerIds.add(p.id); texts(p.unknownLosses, 64);
    const recipe = validateProcessRecipe(p.recipe, pc); let reaction: NativeReaction | undefined, rejected = false;
    const note = (code: string, message: string) => { diagnostics.push({ code, message, recordId: p.id as string }); rejected = true; };
    if (!scope.allowedProducerIds.includes(p.id)) note('PRODUCER_DISALLOWED', 'Producer excluded by explicit scope allowlist');
    if (recipe.steps.length !== 1) note('PROFILE_UNSUPPORTED', 'Planner/flow profile requires one process step per producer');
    if (p.reaction !== undefined) { const result = validateReaction(p.reaction, contracts, createArithmetic()); if (!result.record || result.status === 'not-conserved' || result.status === 'invalid') note('REACTION_REJECTED', 'Reaction did not recompute to a conserved supported record'); reaction = result.record;
      if (reaction && (reaction.direction !== 'forward' || [...reaction.reactants, ...reaction.products].some(term => term.kind === 'electron'))) note('PROFILE_UNSUPPORTED', 'Reverse/electron producer profile is unsupported');
      for (const term of reaction ? [...reaction.reactants, ...reaction.products] : []) if (term.kind === 'material' && canonical(species.get(term.species.speciesId)) !== canonical(term.species)) invalid('Reaction full species record differs from catalogue identity');
    }
    const inputs = recipe.inputs.map(id => material(recipe.states.find(state => state.id === id)!, false)), outputs = recipe.outputs.map(id => material(recipe.states.find(state => state.id === id)!, false));
    if ([...inputs, ...outputs].some(item => !scope.allowedSpeciesIds.includes(item.species.speciesId))) note('SPECIES_DISALLOWED', 'Producer contains disallowed required species');
    const step = recipe.steps[0]; if (!step) continue;
    if (step.reactionId !== reaction?.id || !reaction && (inputs.length !== 1 || outputs.length !== 1)) note('PROFILE_UNSUPPORTED', 'Explicit reaction/process link or one-to-one nonreaction producer required');
    if (reaction && (reaction.reactants.length !== inputs.length || reaction.products.length !== outputs.length || reaction.reactants.some(term => !inputs.some(i => i.species.speciesId === (term.kind === 'material' ? term.species.speciesId : term.speciesId))) || reaction.products.some(term => !outputs.some(i => i.species.speciesId === (term.kind === 'material' ? term.species.speciesId : term.speciesId))))) note('REACTION_PORTS_MISSING', 'All AND reactants and products require distinct process ports');
    if (outputs.length > 1 && [step.fractions.recovery, step.fractions.acceptance].some(f => f.status !== 'known' || arithmetic.text(arithmetic.decimal(f.value)) !== '1')) note('PROFILE_UNSUPPORTED', 'Nonunit or unknown shared coproduct recovery/acceptance is unsupported');
    const quantityStatus = p.unknownLosses.length || ['conversion', 'recovery', 'acceptance'].some(role => step.fractions[role as 'conversion'].status !== 'known') ? 'unknown' : 'known';
    if (step.compatibility.status === 'incompatible') note('PROCESS_INCOMPATIBLE', 'Producer compatibility is explicitly incompatible');
    if (rejected) continue;
    // Rejected producers must not introduce candidate states or replace the
    // evidence of an admitted state with the same physical key.
    for (const item of [...inputs, ...outputs]) states.set(item.key, item);
    const canonicalKey = canonical({ reaction: reaction ? canonicalReactionKey(reaction, createArithmetic()) : null, inputs: inputs.map(i => i.key).sort(), outputs: outputs.map(i => i.key).sort(), operation: step.operation, fractions: step.fractions, equipment: step.equipment.classId, conditions: step.conditions, resources: step.resources });
    producers.push(immutable({ id: p.id, recipe, ...(reaction ? { reaction } : {}), unknownLosses: [...p.unknownLosses] as string[], inputs, outputs, canonicalKey, quantityStatus, diagnostics: [] } as IndexedProducer));
  }
  for (const key of scope.allowedProducerIds) if (!producerIds.has(key)) invalid('Allowed producer absent from catalogue');
  const purchases: IndexedPurchase[] = [], purchaseIds = new Set<string>(), offerLotIds = new Set<string>();
  for (const input of raw.purchases) { const p = object(input, ['id', 'stock']); identifier(p.id); if (purchaseIds.has(p.id)) invalid('Duplicate purchase identity'); purchaseIds.add(p.id); const stock = normalizePlannerStock(p.stock, contracts, createArithmetic());
    if (offerLotIds.has(stock.id)) invalid('One physical purchase lot cannot be duplicated under multiple offers'); offerLotIds.add(stock.id);
    const full = species.get(stock.species.speciesId); if (!full || canonical(full) !== canonical(stock.species)) invalid('Purchase full species record differs from catalogue');
    if (!scope.allowedPurchaseIds.includes(p.id) || !scope.allowedSpeciesIds.includes(stock.species.speciesId)) { diagnostics.push({ code: 'PURCHASE_DISALLOWED', message: 'Offer excluded by explicit scope allowlist', recordId: p.id }); continue; }
    if (stock.origin !== 'purchase' && stock.origin !== 'reservoir') invalid('Catalogue offer must explicitly be a purchase/reservoir'); purchases.push(immutable({ id: p.id, stock, material: material(stock.state) })); }
  for (const key of scope.allowedPurchaseIds) if (!purchaseIds.has(key)) invalid('Allowed purchase absent from catalogue');
  producers.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0); purchases.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const keyed = <T>(items: readonly T[], keys: (item: T) => readonly string[]) => { const map = new Map<string, readonly T[]>(); for (const item of items) for (const key of new Set(keys(item))) map.set(key, Object.freeze([...(map.get(key) ?? []), item])); return map; };
  const producerMap = keyed(producers, p => p.outputs.map(o => o.key)), consumerMap = keyed(producers, p => p.inputs.map(i => i.key)), purchaseMap = keyed(purchases, p => [p.material.key]);
  const index: ProducerIndex = immutable({ scope, states: [...states.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0), producers, purchases, diagnostics,
    producersFor: (key: string) => producerMap.get(key) ?? Object.freeze([]), consumersFor: (key: string) => consumerMap.get(key) ?? Object.freeze([]), purchasesFor: (key: string) => purchaseMap.get(key) ?? Object.freeze([]) });
  nativeIndices.set(index, Object.freeze({ contracts, createArithmetic, context, source: canonical(value), bytes: wire.bytes, species: Object.freeze([...species.values()]) })); return index;
}
