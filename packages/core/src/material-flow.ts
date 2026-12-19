import { inspectJson } from '../../contracts/src/json.ts';
import type { Provenance } from '../../contracts/generated/dtos.js';
import { immutable } from './composition.ts';
import { invalid, limited, type Rational, type RationalArithmetic } from './rational.ts';
import { normalizeNativeSpecies, type NativeSpecies } from './species.ts';
import { validateReaction, type NativeReaction, type ReactionContracts, type ReactionTerm } from './reaction.ts';
import { assessRecipeProduct, matchProcessState, ProcessError, validateProcessRecipe, validateProcessState, validateProductSpec,
  type NativeRecipe, type NativeProductSpec, type ProcessProductState, type ProcessContext, type ProcessCheck, type ProcessContracts } from './process.ts';

export const materialFlowProfile = Object.freeze({ maxOperations: 64, maxLots: 512, maxTargets: 64, maxBindings: 64, maxAmount: '1000000000', maxMassKg: '1000000000000', minKgPerMol: '0.000000000001', maxKgPerMol: '1000000', unit: 'mol' });
export const materialFlowMethods = Object.freeze([{ id: 'stoichiometric-extent', source: 'https://goldbook.iupac.org/terms/view/E02283',
  verification: 'IUPAC dxi=dnB/nuB: each declared coefficient times charged extent times conversion; unreacted is charged minus converted.' },
{ id: 'conditional-partition', source: 'https://goldbook.iupac.org/terms/view/A00297',
  verification: 'Specified species entities only. Recovery partitions formed product; acceptance partitions recovered product. These are explicit scenario definitions, not empirical yield inference.' },
{ id: 'declared-molar-mass', source: 'https://goldbook.iupac.org/terms/view/12214',
  verification: 'IUPAC molar mass is mass divided by amount: m=nM and n=m/M. M is supplied per exact species/composition/formula basis; no atomic constants are inferred.' }]);
export type FlowStatus = 'pass' | 'fail' | 'unknown';
export type FlowCheckName = 'balance' | 'charge' | 'nominalMass' | 'dependency' | 'inventory' | 'phase' | 'process' | 'productQuality' | 'financialCompleteness';
export interface FlowAmount { readonly value: string; readonly unit: 'mol' | 'kg' | 'g'; readonly basis: string }
export interface FlowMassAmount { readonly value: string; readonly unit: 'kg'; readonly basis: string }
export interface FlowMolarMass { readonly speciesId: string; readonly compositionId: string; readonly formulaBasis: string; readonly value: string; readonly unit: 'kg/mol';
  readonly kind: 'synthetic-nominal' | 'source-nominal' | 'user-assumption'; readonly provenance: Provenance; readonly references: readonly string[];
  readonly uncertainty: { readonly status: 'not-quantified'; readonly reason: string } | { readonly status: 'interval'; readonly lower: string; readonly upper: string } }
export interface MaterialFlowContext extends ProcessContext { readonly molarMasses?: readonly FlowMolarMass[] }
/** Bulk uses measured/declared kg/g or an explicit active-formula-equivalent offer; unidentified impurity has no invented molar amount. */
export interface FlowStock { readonly id: string; readonly origin: 'stock' | 'purchase' | 'reservoir'; readonly species: NativeSpecies; readonly state: ProcessProductState;
  readonly offered: { readonly value: string; readonly unit: 'mol-active-equivalent' | 'kg' | 'g'; readonly basis: string }; readonly supply?: { readonly conditionRef: string; readonly evidenceRef: string };
  readonly moisture?: { readonly status: 'unknown'; readonly reason: string } | { readonly status: 'known'; readonly value: string; readonly basis: 'water-mass/offered-wet-mass'; readonly includedInAssay: true } }
export interface FlowFeed { readonly stateId: string; readonly lotId: string; readonly amount: FlowAmount }
export interface FlowOutput { readonly stateId: string; readonly lotId: string; readonly disposition: 'inventory' | 'byproduct' | 'waste' }
export interface FlowOperation { readonly id: string; readonly recipe: NativeRecipe; readonly reaction?: NativeReaction;
  readonly extent: { readonly value: string; readonly unit: 'mol-reaction'; readonly basis: string };
  readonly feeds: readonly FlowFeed[]; readonly outputs: readonly FlowOutput[]; readonly unknownLosses: readonly string[] }
export interface FlowTarget { readonly id: string; readonly spec: NativeProductSpec; readonly withdrawals: readonly { readonly lotId: string; readonly amount: FlowAmount }[] }
export interface MaterialFlowScenario { readonly id: string; readonly stocks: readonly FlowStock[]; readonly operations: readonly FlowOperation[]; readonly targets: readonly FlowTarget[] }
export interface FlowStream { readonly id: string; readonly operationId?: string; readonly speciesId: string; readonly category: 'offered' | 'inactive-unknown' | 'unknown-loss' | 'charged' | 'unreacted' | 'formed' | 'lost' | 'rejected' | 'inventory' | 'byproduct' | 'waste' | 'target'; readonly amount: FlowAmount | null; readonly mass: FlowMassAmount | null; readonly reason?: string }
export interface MaterialFlowResult { readonly scenarioId: string; readonly order: readonly string[]; readonly checks: Readonly<Record<FlowCheckName, ProcessCheck>>;
  readonly massBalances: readonly { readonly operationId: string; readonly chargedKg: string | null; readonly accountedKg: string | null; readonly residualKg: string | null }[];
  readonly records: { readonly species: readonly NativeSpecies[]; readonly recipes: readonly NativeRecipe[]; readonly reactions: readonly NativeReaction[]; readonly stocks: readonly FlowStock[]; readonly molarMasses: readonly FlowMolarMass[] };
  readonly streams: readonly FlowStream[]; readonly lots: readonly { readonly id: string; readonly speciesId: string; readonly available: FlowAmount | null; readonly withdrawn: FlowAmount | null; readonly availableMass: FlowMassAmount | null; readonly withdrawnMass: FlowMassAmount | null }[];
  readonly targets: readonly { readonly id: string; readonly requested: FlowAmount | null; readonly allocated: FlowAmount | null; readonly requestedMass: FlowMassAmount | null; readonly acceptedMass: FlowMassAmount | null; readonly checks: Readonly<Record<'inventory' | 'phase' | 'productQuality' | 'process', ProcessCheck>> }[];
  readonly credits: readonly never[]; readonly limitations: readonly string[] }

function object(value: unknown, keys: readonly string[], required: readonly string[] = keys): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Flow data object required'); const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !keys.includes(key)) || required.some(key => !Object.hasOwn(data, key))) invalid('Unknown or missing flow field'); return data;
}
function id(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) invalid('Invalid flow identity'); }
function list(value: unknown, max: number, min = 0): asserts value is unknown[] { if (!Array.isArray(value) || value.length < min) invalid('Flow list required'); if (value.length > max) limited('Flow collection bound exceeded'); }
function decimalNumber(value: number): string {
  const [mantissa, exponent] = String(value).split('e'); if (exponent === undefined) return mantissa;
  const [whole, part = ''] = mantissa.split('.'), digits = whole + part, point = whole.length + Number(exponent);
  if (point < -39 || point > 40) limited('Declared numeric target exceeds exact decimal profile');
  return point <= 0 ? '0.' + '0'.repeat(-point) + digits : point >= digits.length ? digits + '0'.repeat(point - digits.length) : digits.slice(0, point) + '.' + digits.slice(point);
}
export function speciesAmountBasis(species: NativeSpecies): string { return species.speciesId + '/' + species.composition.id + '/' + species.composition.basis; }
const termId = (term: ReactionTerm) => term.kind === 'material' ? term.species.speciesId : term.speciesId;
function canonical(value: unknown): string { if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'; if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key])).join(',') + '}'; return JSON.stringify(value) as string; }

/** Independent forward evaluation of one selected finite DAG. No search, automatic purchase, credit, or status-flag authority. */
export function evaluateMaterialFlow(value: unknown, contracts: ReactionContracts, arithmetic: RationalArithmetic, context: MaterialFlowContext): MaterialFlowResult {
  inspectJson(value, { maxBytes: 2 * 1024 * 1024, maxNodes: 80_000, maxArrayLength: 2048, maxDepth: 40, maxProperties: 64 });
  const raw = object(value, ['id', 'stocks', 'operations', 'targets']); id(raw.id); list(raw.stocks, 512); list(raw.operations, 64); list(raw.targets, 64, 1);
  const zero = () => arithmetic.signed('0'), one = () => arithmetic.positive('1');
  const compare = (a: Rational, b: Rational) => { const text = arithmetic.text(arithmetic.sub(a, b)); return text === '0' ? 0 : text.startsWith('-') ? -1 : 1; };
  const parse = (text: unknown) => typeof text === 'string' && text.includes('.') ? arithmetic.decimal(text) : arithmetic.signed(text as string);
  const bounded = (text: unknown, positive = true) => { const amount = parse(text), sign = compare(amount, zero()); if (sign < 0 || positive && sign === 0) invalid('Flow quantity must be positive (or a computed nonnegative remainder)'); if (compare(amount, arithmetic.positive(materialFlowProfile.maxAmount)) > 0) limited('Flow amount scale exceeded'); return amount; };
  const cap = (n: Rational): Rational => { bounded(arithmetic.text(n), false); return n; };
  type MutableCheck = { status: FlowStatus; reasons: { code: string; message: string; stepId?: string }[] };
  const newCheck = (): MutableCheck => ({ status: 'pass', reasons: [] });
  const checks: Record<FlowCheckName, MutableCheck> = { balance: newCheck(), charge: newCheck(), nominalMass: newCheck(), dependency: newCheck(), inventory: newCheck(), phase: newCheck(), process: newCheck(), productQuality: newCheck(), financialCompleteness: newCheck() };
  const add = (name: FlowCheckName, status: 'fail' | 'unknown', code: string, message: string, stepId?: string) => { const check = checks[name]; if (check.status !== 'fail') check.status = status; check.reasons.push({ code, message, ...(stepId ? { stepId } : {}) }); };
  const merge = (name: FlowCheckName, check: ProcessCheck, stepId?: string) => { if (check.status !== 'pass') for (const reason of check.reasons) add(name, check.status, reason.code, reason.message, stepId); };
  const pc: ProcessContracts = { validateProvenance: value => contracts.validateProvenance(value), validateReaction: value => validateReaction(value, contracts, arithmetic) };
  inspectJson(context.molarMasses ?? [], { maxBytes: 524288, maxNodes: 20000, maxDepth: 32, maxArrayLength: 512 });
  list(context.molarMasses ?? [], 512);
  const models = new Map<string, { record: FlowMolarMass; value: Rational }>();
  const modelKey = (speciesId: string, compositionId: string, formulaBasis: string) => canonical([speciesId, compositionId, formulaBasis]);
  for (const input of context.molarMasses ?? []) {
    const m = object(input, ['speciesId', 'compositionId', 'formulaBasis', 'value', 'unit', 'kind', 'provenance', 'references', 'uncertainty']); id(m.speciesId); id(m.compositionId);
    if (typeof m.formulaBasis !== 'string' || !m.formulaBasis.length || m.formulaBasis.length > 256 || m.unit !== 'kg/mol' || !['synthetic-nominal', 'source-nominal', 'user-assumption'].includes(m.kind as string)) invalid('Explicit species/formula-bound kg/mol model required');
    if (!contracts.validateProvenance(m.provenance)) invalid('Molar-mass provenance rejected'); list(m.references, 64, 1); for (const ref of m.references) if (typeof ref !== 'string' || !ref.length || ref.length > 2048) invalid('Molar-mass source/assumption reference required');
    const nominal = arithmetic.decimal(m.value as string); if (compare(nominal, arithmetic.decimal(materialFlowProfile.minKgPerMol)) < 0 || compare(nominal, arithmetic.decimal(materialFlowProfile.maxKgPerMol)) > 0) limited('Molar-mass model outside positive bounded profile');
    const uncertainty = object(m.uncertainty, ['status', 'reason', 'lower', 'upper'], ['status']);
    if (uncertainty.status === 'not-quantified') { object(uncertainty, ['status', 'reason']); if (typeof uncertainty.reason !== 'string' || !uncertainty.reason.length || uncertainty.reason.length > 2048) invalid('Mass uncertainty must stay explicitly declared'); }
    else if (uncertainty.status === 'interval') { object(uncertainty, ['status', 'lower', 'upper']); const lower = arithmetic.decimal(uncertainty.lower as string), upper = arithmetic.decimal(uncertainty.upper as string); if (compare(lower, zero()) <= 0 || compare(lower, nominal) > 0 || compare(upper, nominal) < 0 || compare(upper, arithmetic.decimal(materialFlowProfile.maxKgPerMol)) > 0) invalid('Mass uncertainty interval must be positive, bounded and contain nominal value'); }
    else invalid('Unknown molar-mass uncertainty model');
    const key = modelKey(m.speciesId, m.compositionId, m.formulaBasis); if (models.has(key)) invalid('Duplicate/conflicting molar-mass model'); models.set(key, { record: JSON.parse(JSON.stringify(input)) as FlowMolarMass, value: nominal });
  }
  const model = (s: NativeSpecies) => models.get(modelKey(s.speciesId, s.composition.id, s.composition.basis));
  const mass = (n: Rational | null, s: NativeSpecies): FlowMassAmount | null => { const m = model(s); if (n === null || !m) { add('nominalMass', 'unknown', 'MASS_MODEL_OR_AMOUNT_MISSING', 'Nominal physical mass needs a matching declared species/formula kg/mol model and amount'); return null; } const kg = arithmetic.mul(n, m.value); if (compare(kg, arithmetic.positive(materialFlowProfile.maxMassKg)) > 0) limited('Nominal mass scale exceeded'); return { value: arithmetic.text(kg), unit: 'kg', basis: speciesAmountBasis(s) }; };
  const toMol = (q: { value: string; unit: string; basis: string }, s: NativeSpecies): Rational | null => { if (q.basis !== speciesAmountBasis(s)) invalid('Species/formula quantity basis mismatch'); const n = bounded(q.value); if (q.unit === 'mol' || q.unit === 'mol-active-equivalent') return n; if (q.unit !== 'kg' && q.unit !== 'g') invalid('Unsupported material quantity unit'); const m = model(s); if (!m) { add('nominalMass', 'unknown', 'MOLAR_MASS_MISSING', 'No matching declared kg/mol model; mass-to-amount conversion not inferred'); return null; } return cap(arithmetic.div(q.unit === 'g' ? arithmetic.div(n, arithmetic.positive('1000')) : n, m.value)); };
  const streams: FlowStream[] = [], massBalances: MaterialFlowResult['massBalances'][number][] = [];
  type Lot = { id: string; species: NativeSpecies; state: ProcessProductState; amount: Rational | null; withdrawn: Rational; unknownWithdrawal?: boolean; owner?: string; origin?: FlowStock['origin']; supply?: FlowStock['supply']; disposition: FlowOutput['disposition'] };
  const stockRecords: FlowStock[] = [];
  const lots = new Map<string, Lot>(), identities = new Map<string, string>(), materials = new Map<string, NativeSpecies>();
  const species = (input: unknown) => { const result = normalizeNativeSpecies(input, contracts, arithmetic), key = canonical(result), old = identities.get(result.speciesId); if (old !== undefined && old !== key) invalid('Conflicting species identity across flow'); identities.set(result.speciesId, key); materials.set(result.speciesId, result); return result; };
  const verifyState = (state: ProcessProductState, material: NativeSpecies) => { if (state.speciesId !== material.speciesId) invalid('State species identity mismatch'); if (state.identity.status === 'known' && (state.identity.value.compositionId !== material.composition.id || state.identity.value.phaseId !== material.phaseId)) invalid('State composition/phase conflicts with species'); };
  const amount = (n: Rational | null, material: NativeSpecies): FlowAmount | null => n === null ? null : { value: arithmetic.text(n), unit: 'mol', basis: speciesAmountBasis(material) };
  const stream = (key: string, material: NativeSpecies, category: FlowStream['category'], n: Rational | null, operationId?: string, declaredMass?: FlowMassAmount | null) => { streams.push({ id: key, speciesId: material.speciesId, category, amount: amount(n, material), mass: declaredMass === undefined ? mass(n, material) : declaredMass, ...(operationId ? { operationId } : {}), ...(n === null ? { reason: 'Quantity unresolved from missing input, assay, mass model or conditional fraction.' } : {}) }); };
  const fraction = (f: NativeRecipe['steps'][number]['fractions']['conversion']) => f.status === 'unknown' ? null : arithmetic.decimal(f.value);
  for (const input of raw.stocks) {
    const s = object(input, ['id', 'origin', 'species', 'state', 'offered', 'supply', 'moisture'], ['id', 'origin', 'species', 'state', 'offered']); id(s.id); if (lots.has(s.id)) invalid('Duplicate stock/output lot'); if (!['stock', 'purchase', 'reservoir'].includes(s.origin as string)) invalid('Invalid lot origin');
    const material = species(s.species), state = validateProcessState(s.state, pc); verifyState(state, material); const offered = object(s.offered, ['value', 'unit', 'basis']);
    if (!['mol-active-equivalent', 'kg', 'g'].includes(offered.unit as string) || offered.basis !== speciesAmountBasis(material)) invalid('Unsupported offered unit or species/formula basis'); const bulk = toMol(offered as unknown as FlowStock['offered'], material), assay = fraction(state.purity), active = assay === null || bulk === null ? null : arithmetic.mul(bulk, assay);
    if (s.moisture !== undefined) { const moisture = object(s.moisture, ['status', 'value', 'basis', 'includedInAssay', 'reason'], ['status']);
      if (moisture.status === 'unknown') { object(moisture, ['status', 'reason']); if (typeof moisture.reason !== 'string' || !moisture.reason.length || moisture.reason.length > 2048) invalid('Unknown moisture requires a reason'); add('balance', 'unknown', 'MOISTURE_UNKNOWN', 'Moisture composition split is unknown; total-offer assay is not multiplied again'); }
      else if (moisture.status === 'known') { object(moisture, ['status', 'value', 'basis', 'includedInAssay']); if (!['kg', 'g'].includes(offered.unit as string) || moisture.basis !== 'water-mass/offered-wet-mass' || moisture.includedInAssay !== true) invalid('Moisture requires explicit wet mass basis included in total-offer assay'); const water = arithmetic.decimal(moisture.value as string); if (compare(water, one()) > 0 || assay !== null && compare(arithmetic.add(water, assay), one()) > 0) invalid('Moisture plus active assay exceeds offered mass'); }
      else invalid('Unknown moisture metadata'); }
    if (s.supply !== undefined) { const supply = object(s.supply, ['conditionRef', 'evidenceRef']); id(supply.conditionRef); if (typeof supply.evidenceRef !== 'string' || !supply.evidenceRef.length || supply.evidenceRef.length > 2048) invalid('Invalid reservoir supply reference'); }
    lots.set(s.id, { id: s.id, species: material, state, amount: active, withdrawn: zero(), origin: s.origin as FlowStock['origin'], ...(s.supply ? { supply: s.supply as FlowStock['supply'] } : {}), disposition: 'inventory' });
    stockRecords.push({ ...JSON.parse(JSON.stringify(s)), species: material, state } as FlowStock);
    const grossKg = offered.unit === 'kg' ? bounded(offered.value) : offered.unit === 'g' ? arithmetic.div(bounded(offered.value), arithmetic.positive('1000')) : null;
    const impure = assay === null || compare(assay, one()) < 0;
    const grossMass: FlowMassAmount | null | undefined = grossKg === null ? impure ? null : undefined : { value: arithmetic.text(grossKg), unit: 'kg', basis: speciesAmountBasis(material) };
    stream(s.id + ':offered', material, 'offered', bulk, undefined, grossMass); if (impure) { streams.push({ id: s.id + ':inactive', speciesId: 'unknown', category: 'inactive-unknown', amount: null, mass: assay === null || grossKg === null ? null : { value: arithmetic.text(arithmetic.mul(grossKg, arithmetic.sub(one(), assay))), unit: 'kg', basis: 'unidentified-impurity:' + s.id }, reason: 'Offered minus active assay has unspecified impurity composition; mol-active-equivalent offers do not establish gross impurity mass.' }); add('balance', 'unknown', 'IMPURITY_COMPOSITION_UNKNOWN', 'Full purchased-material elemental balance is not known.'); if (grossKg === null || assay === null) add('nominalMass', 'unknown', 'BULK_IMPURITY_MASS_UNKNOWN', 'Unassayed or nonmass impurity offer does not establish full bulk nominal mass'); }
  }
  type Operation = { record: FlowOperation; recipe: NativeRecipe; reaction?: NativeReaction; extent: Rational; outputs: Map<string, FlowOutput>; feeds: FlowFeed[] };
  const operations = new Map<string, Operation>(), owners = new Map<string, string>();
  for (const input of raw.operations) {
    const op = object(input, ['id', 'recipe', 'reaction', 'extent', 'feeds', 'outputs', 'unknownLosses'], ['id', 'recipe', 'extent', 'feeds', 'outputs', 'unknownLosses']); id(op.id); if (operations.has(op.id)) invalid('Duplicate operation identity');
    const recipe = validateProcessRecipe(op.recipe, pc); if (recipe.steps.length !== 1) invalid('Flow profile requires exactly one process step per operation'); const step = recipe.steps[0];
    // A shared nonunity fraction cannot be assigned to each coproduct. Unknown fractions
    // remain unknown in the existing nullable ledger; they do not authorize allocation.
    if (step.outputs.length > 1 && [step.fractions.recovery, step.fractions.acceptance].some(f => f.status === 'known' && compare(arithmetic.decimal(f.value), one()) !== 0))
      throw new ProcessError('UNSUPPORTED_CAPABILITY', 'Known nonunity multi-output recovery/acceptance requires explicit per-output scope; this profile supports only shared unity or unknown fractions');
    let reaction: NativeReaction | undefined;
    if (op.reaction !== undefined) { const result = validateReaction(op.reaction, contracts, arithmetic); if (!result.record) invalid('Malformed selected reaction'); reaction = result.record;
      if (reaction.direction !== 'forward') invalid('Reverse/recycle flow profile unsupported'); if (reaction.id !== step.reactionId) invalid('Reaction/process link mismatch');
      if (result.status === 'not-conserved') add('balance', 'fail', 'REACTION_NOT_CONSERVED', 'Selected reaction has nonzero exact residuals', op.id);
      else if (result.status !== 'nominal-exact') add('balance', 'unknown', 'REACTION_INDETERMINATE', 'Selected reaction has uncertain composition or charge', op.id);
      if (!result.conservation?.chargeKnown) add('charge', 'unknown', 'CHARGE_UNKNOWN', 'Charge is not explicitly known', op.id);
      else if (result.conservation.rows.includes('charge') && result.conservation.residuals[result.conservation.rows.indexOf('charge')] !== '0') add('charge', 'fail', 'CHARGE_NOT_CONSERVED', 'Exact charge residual is nonzero', op.id);
      if ([...reaction.reactants, ...reaction.products].some(term => term.kind === 'electron')) invalid('Electron quantity ledger is outside this material-only profile; no implicit electrode supply');
      for (const term of [...reaction.reactants, ...reaction.products]) if (term.kind === 'material') species(term.species);
    } else if (step.reactionId || step.inputs.length !== 1 || step.outputs.length !== 1) invalid('Nonreaction flow supports one-to-one material processing only');
    const extent = object(op.extent, ['value', 'unit', 'basis']); if (extent.unit !== 'mol-reaction' || extent.basis !== (reaction?.basis ?? 'processing:' + recipe.id)) invalid('Explicit reaction/processing extent basis mismatch');
    list(op.feeds, 64, 1); list(op.outputs, 64, 1); list(op.unknownLosses, 64); for (const reason of op.unknownLosses) if (typeof reason !== 'string' || !reason.length || reason.length > 2048) invalid('Unknown loss requires bounded reason');
    const outputs = new Map<string, FlowOutput>(); for (const output of op.outputs) { const out = object(output, ['stateId', 'lotId', 'disposition']); id(out.stateId); id(out.lotId); if (!recipe.outputs.includes(out.stateId) || outputs.has(out.stateId) || owners.has(out.lotId) || lots.has(out.lotId)) invalid('Duplicate or unresolved output lot/state'); if (!['inventory', 'byproduct', 'waste'].includes(out.disposition as string)) invalid('Invalid output disposition'); outputs.set(out.stateId, out as unknown as FlowOutput); owners.set(out.lotId, op.id); }
    if (owners.size + lots.size > materialFlowProfile.maxLots) limited('Total stock/intermediate lot bound exceeded');
    if (outputs.size !== recipe.outputs.length || step.outputs.length !== outputs.size || step.inputs.length !== recipe.inputs.length) invalid('Every boundary/process port must be represented once');
    const feeds: FlowFeed[] = []; for (const feed of op.feeds) { const f = object(feed, ['stateId', 'lotId', 'amount']); id(f.stateId); id(f.lotId); if (!recipe.inputs.includes(f.stateId)) invalid('Unresolved feed state'); const a = object(f.amount, ['value', 'unit', 'basis']); bounded(a.value); if (!['mol', 'kg', 'g'].includes(a.unit as string) || typeof a.basis !== 'string' || !a.basis.length || a.basis.length > 1024) invalid('Malformed feed unit/basis'); feeds.push(f as unknown as FlowFeed); }
    operations.set(op.id, { record: op as unknown as FlowOperation, recipe, reaction, extent: bounded(extent.value), outputs, feeds });
  }
  // Stable Kahn order over actual source-lot dependencies, including declarations later in the input list.
  const deps = new Map<string, Set<string>>(); for (const [key, op] of operations) deps.set(key, new Set(op.feeds.flatMap(feed => owners.has(feed.lotId) ? [owners.get(feed.lotId)!] : [])));
  const order: string[] = []; while (order.length < operations.size) { const next = [...operations.keys()].find(key => !order.includes(key) && [...deps.get(key)!].every(parent => order.includes(parent))); if (!next) invalid('R1 source-less cycles/recycle loops are unsupported'); order.push(next); }
  const take = (lot: Lot, request: FlowAmount, stepId: string): boolean => { const n = toMol(request, lot.species); if (n === null) lot.unknownWithdrawal = true; else lot.withdrawn = cap(arithmetic.add(lot.withdrawn, n)); if (n === null || lot.unknownWithdrawal || lot.amount === null) { add('inventory', 'unknown', 'INVENTORY_AMOUNT_UNKNOWN', 'Unresolved mass model or inventory cannot establish supplied demand', stepId); return false; } if (compare(lot.withdrawn, lot.amount) > 0) { add('inventory', 'fail', 'INVENTORY_OVERDRAWN', 'Shared lot withdrawals exceed amount available once', stepId); return false; } if (lot.disposition === 'waste') { add('inventory', 'fail', 'WASTE_NOT_AVAILABLE', 'Waste cannot supply a material demand', stepId); return false; } return true; };
  const stateMatch = (actual: ProcessProductState, expected: ProcessProductState, key: string) => { const checked = matchProcessState(actual, expected, pc); if (checked.status !== 'pass') for (const reason of checked.reasons) add(/PHASE|COMPOSITION|SPECIES/.test(reason.code) ? 'phase' : 'productQuality', checked.status, reason.code, reason.message, key); return checked.status === 'pass'; };
  const reactionRecords = new Map<string, unknown>(); for (const op of operations.values()) if (op.reaction) { const old = reactionRecords.get(op.reaction.id); if (old && canonical(old) !== canonical(op.reaction)) invalid('Conflicting selected reaction records'); reactionRecords.set(op.reaction.id, op.reaction); }
  const processContext: ProcessContext = { equipment: context.equipment, reactionRecords };
  const emitted = new Map<string, { recipe: NativeRecipe; output: string }>();
  for (const key of order) {
    const op = operations.get(key)!, step = op.recipe.steps[0], states = new Map(op.recipe.states.map(state => [state.id, state])); let known = true;
    const conversion = fraction(step.fractions.conversion), recovery = fraction(step.fractions.recovery), acceptance = fraction(step.fractions.acceptance);
    if (op.record.unknownLosses.length) { add('balance', 'unknown', 'LOSS_COMPOSITION_UNKNOWN', op.record.unknownLosses.join('; '), key); add('nominalMass', 'unknown', 'LOSS_AMOUNT_UNKNOWN', 'Unspecified process losses prevent nominal mass closure', key); known = false; for (const [index, reason] of op.record.unknownLosses.entries()) streams.push({ id: key + ':unknown-loss:' + index, operationId: key, speciesId: 'unknown', category: 'unknown-loss', amount: null, mass: null, reason }); }
    const inputTerms = op.reaction?.reactants;
    if (inputTerms && inputTerms.length !== step.inputs.length || op.reaction && op.reaction.products.length !== step.outputs.length) invalid('Every material reaction term must have exactly one process port');
    if (op.reaction) for (const [terms, ports] of [[op.reaction.reactants, step.inputs], [op.reaction.products, step.outputs]] as const) { const actual = ports.map(port => states.get(port.stateId)?.speciesId); if (new Set(actual).size !== actual.length || terms.some(term => !actual.includes(termId(term)))) invalid('Reaction/process species ports must correspond one-to-one'); }
    const materialFor = (state: ProcessProductState, side: 'reactants' | 'products') => { if (op.reaction) { const term = op.reaction[side].find(term => termId(term) === state.speciesId); if (!term || term.kind !== 'material') invalid('Process port does not match reaction species'); verifyState(state, term.species); return { species: term.species, coefficient: arithmetic.positive(term.coefficient), supply: term.supply }; } const source = op.feeds.map(feed => lots.get(feed.lotId)).find(lot => lot?.species.speciesId === state.speciesId); if (!source) return undefined; verifyState(state, source.species); return { species: source.species, coefficient: one(), supply: undefined }; };
    let totalCharged = zero(), chargedMass = zero(), terminalMass = zero(), chargedMassKnown = true, massKnown = true, inputsKnown = true;
    const chargePorts: { stateId: string; species: NativeSpecies; required: Rational }[] = [];
    const unresolvedInput = () => { known = false; inputsKnown = false; chargedMassKnown = false; massKnown = false; };
    for (const port of step.inputs) {
      const state = states.get(port.stateId)!, term = materialFor(state, 'reactants'), feeds = op.feeds.filter(feed => feed.stateId === port.stateId); let supplied = zero(), suppliedUnknown = false; const required = term ? cap(arithmetic.mul(op.extent, term.coefficient)) : null;
      if (!feeds.length || !term) { add('dependency', 'fail', 'REQUIRED_INPUT_MISSING', 'Every AND input must be supplied', key); unresolvedInput(); }
      for (const feed of feeds) { const lot = lots.get(feed.lotId); if (!lot) { add('dependency', 'fail', 'LOT_NOT_SUPPLIED', 'Selected feed lot does not exist', key); unresolvedInput(); continue; } if (!stateMatch(lot.state, state, key)) unresolvedInput(); if (!term || canonical(lot.species) !== canonical(term.species)) { add('phase', 'fail', 'SPECIES_MISMATCH', 'Feed species/formula/phase differs', key); unresolvedInput(); }
        const n = toMol(feed.amount, lot.species); if (n === null) suppliedUnknown = true; else supplied = cap(arithmetic.add(supplied, n)); if (!take(lot, feed.amount, key)) unresolvedInput();
        if (term?.supply) { if (lot.origin !== 'reservoir' || lot.supply?.conditionRef !== term.supply.conditionRef || lot.supply?.evidenceRef !== term.supply.evidenceRef) { add('dependency', 'fail', 'RESERVOIR_NOT_SUPPLIED', 'Reservoir quantity requires linked explicit supply', key); unresolvedInput(); } if (term.supply.availability !== 'available') { add('dependency', term.supply.availability === 'unavailable' ? 'fail' : 'unknown', 'RESERVOIR_UNRESOLVED', 'Reservoir availability unresolved', key); unresolvedInput(); } }
      }
      if (required && !suppliedUnknown && compare(supplied, required) !== 0) { add('inventory', 'fail', 'STOICHIOMETRIC_FEED_MISMATCH', 'Charged feed must equal extent times coefficient exactly', key); unresolvedInput(); }
      if (term && required) chargePorts.push({ stateId: state.id, species: term.species, required });
    }
    // All AND inputs must be established before any actual charge or unreacted
    // stream is reported. Port order must not change the evidence available.
    for (const { stateId, species, required } of chargePorts) {
      totalCharged = cap(arithmetic.add(totalCharged, required));
      const chargedAmount = inputsKnown ? required : null;
      const unreacted = !inputsKnown || conversion === null ? null : arithmetic.mul(required, arithmetic.sub(one(), conversion));
      stream(key + ':charged:' + stateId, species, 'charged', chargedAmount, key);
      stream(key + ':unreacted:' + stateId, species, 'unreacted', unreacted, key);
      const charged = mass(chargedAmount, species), left = mass(unreacted, species);
      if (charged === null) chargedMassKnown = false; else chargedMass = arithmetic.add(chargedMass, arithmetic.signed(charged.value));
      if (left === null) massKnown = false; else terminalMass = arithmetic.add(terminalMass, arithmetic.signed(left.value));
    }
    const dynamic = JSON.parse(JSON.stringify(op.recipe)) as NativeRecipe;
    const physical = (n: Rational | null, basis: string) => n === null ? { status: 'unknown' as const, reasons: ['Independent flow amount unknown'] } : { status: 'known' as const, value: { value: Number(arithmetic.text(n).split('/')[0]) / Number(arithmetic.text(n).split('/')[1] ?? '1'), unit: 'mol', basis } };
    const batchBasis = 'charged:' + op.recipe.id;
    (dynamic.steps[0] as { batchLoad: typeof step.batchLoad }).batchLoad = physical(inputsKnown ? totalCharged : null, batchBasis);
    const loadUnit = step.batchLoad.status === 'known' ? step.batchLoad.value.unit : step.equipment.capacity.status === 'known' ? step.equipment.capacity.value.lower.unit : 'mol';
    if (loadUnit === 'kg' || loadUnit === 'g') (dynamic.steps[0] as { batchLoad: typeof step.batchLoad }).batchLoad = chargedMassKnown ? { status: 'known', value: { value: Number(arithmetic.text(chargedMass).split('/')[0]) / Number(arithmetic.text(chargedMass).split('/')[1] ?? '1') * (loadUnit === 'g' ? 1000 : 1), unit: loadUnit, basis: batchBasis } } : physical(null, batchBasis);
    for (const port of step.outputs) {
      const state = states.get(port.stateId)!, term = materialFor(state, 'products'); if (!term) invalid('Nonreaction output must preserve explicit species identity'); const output = op.outputs.get(state.id)!;
      const formed = known && conversion !== null ? cap(arithmetic.mul(arithmetic.mul(op.extent, term.coefficient), conversion)) : null;
      const recovered = formed !== null && recovery !== null ? arithmetic.mul(formed, recovery) : null, accepted = recovered !== null && acceptance !== null ? arithmetic.mul(recovered, acceptance) : null;
      const lost = formed !== null && recovered !== null ? arithmetic.sub(formed, recovered) : null, rejected = recovered !== null && accepted !== null ? arithmetic.sub(recovered, accepted) : null;
      for (const part of [lost, rejected, accepted]) { const physicalMass = mass(part, term.species); if (physicalMass === null) massKnown = false; else terminalMass = arithmetic.add(terminalMass, arithmetic.signed(physicalMass.value)); }
      if (formed === null || recovered === null || accepted === null) { add('balance', 'unknown', 'FLOW_AMOUNT_UNKNOWN', 'Conditional fractions or supplied inputs leave material amounts unknown', key); add('productQuality', 'unknown', 'ACCEPTED_AMOUNT_UNKNOWN', 'No known accepted amount may be claimed', key); }
      for (const [category, n] of [['formed', formed], ['lost', lost], ['rejected', rejected], [output.disposition, accepted]] as const) stream(output.lotId + ':' + category, term.species, category, n, key);
      lots.set(output.lotId, { id: output.lotId, species: term.species, state, amount: accepted, withdrawn: zero(), owner: key, disposition: output.disposition });
      const outPort = dynamic.steps[0].outputs.find(item => item.stateId === state.id)!; (outPort as { amount: typeof port.amount }).amount = physical(accepted, speciesAmountBasis(term.species));
      emitted.set(output.lotId, { recipe: dynamic, output: state.id });
    }
    massKnown = massKnown && chargedMassKnown && known;
    massBalances.push({ operationId: key, chargedKg: chargedMassKnown ? arithmetic.text(chargedMass) : null, accountedKg: massKnown ? arithmetic.text(terminalMass) : null, residualKg: massKnown ? arithmetic.text(arithmetic.sub(terminalMass, chargedMass)) : null });
    if (!massKnown) add('nominalMass', 'unknown', 'NOMINAL_MASS_CLOSURE_UNKNOWN', 'Missing mass/flow inputs prevent declared nominal operation closure', key);
    else if (compare(chargedMass, terminalMass) !== 0) add('nominalMass', 'fail', 'DECLARED_MASS_NOT_CLOSED', 'Declared nominal kg/mol values give nonzero process mass residual: ' + arithmetic.text(arithmetic.sub(terminalMass, chargedMass)) + ' kg', key);
    // Validate real process/equipment constraints with independently recomputed batch load, not caller amount flags.
    for (const output of op.outputs.values()) {
      const state = states.get(output.stateId)!, lot = lots.get(output.lotId)!;
      const spec: NativeProductSpec = { id: 'flow-assessment', target: { compositionId: lot.species.composition.id, ...(lot.species.phaseId ? { phaseId: lot.species.phaseId } : {}), phaseMatchPolicy: lot.species.phaseId ? 'exact' : 'composition_only' }, form: state.form, grade: state.grade, dimensions: [], minimumPurity: '0', acceptedQuantity: physical(null, speciesAmountBasis(lot.species)), propertyConditions: state.propertyConditions };
      const assessed = assessRecipeProduct(dynamic, spec, output.stateId, processContext, pc); merge('phase', assessed.checks.phase, key); for (const name of ['form', 'grade', 'dimensions', 'productQuality'] as const) merge('productQuality', assessed.checks[name], key); for (const name of ['reaction', 'conditions', 'equipment', 'capacity'] as const) merge('process', assessed.checks[name], key);
    }
  }
  const targets: MaterialFlowResult['targets'][number][] = [];
  for (const input of raw.targets) {
    const t = object(input, ['id', 'spec', 'withdrawals']); id(t.id); if (targets.some(target => target.id === t.id)) invalid('Duplicate flow target'); const spec = validateProductSpec(t.spec); list(t.withdrawals, 64);
    const targetId = t.id;
    const local: Record<'inventory' | 'phase' | 'productQuality' | 'process', ProcessCheck> = { inventory: newCheck(), phase: newCheck(), productQuality: newCheck(), process: newCheck() };
    const localAdd = (name: keyof typeof local, status: 'fail' | 'unknown', code: string, message: string) => { const old = local[name]; local[name] = { status: old.status === 'fail' ? 'fail' : status, reasons: [...old.reasons, { code, message }] }; add(name, status, code, message, targetId); };
    let total = zero(), targetSpecies: NativeSpecies | undefined, quantified = true;
    for (const withdrawal of t.withdrawals) { const w = object(withdrawal, ['lotId', 'amount']); id(w.lotId); const a = object(w.amount, ['value', 'unit', 'basis']); bounded(a.value); const lot = lots.get(w.lotId); if (!lot) { localAdd('inventory', 'fail', 'TARGET_LOT_MISSING', 'Target material lot is missing'); quantified = false; continue; } if (targetSpecies && canonical(targetSpecies) !== canonical(lot.species)) invalid('A target cannot sum different species/formula bases'); targetSpecies = lot.species; if (!take(lot, a as unknown as FlowAmount, t.id)) { quantified = false; localAdd('inventory', lot.amount === null || lot.unknownWithdrawal ? 'unknown' : 'fail', 'TARGET_NOT_SUPPLIED', 'Target demand is not established by available inventory'); } const n = toMol(a as unknown as FlowAmount, lot.species); if (n === null) quantified = false; else total = cap(arithmetic.add(total, n));
      const source = emitted.get(lot.id); if (!source) { for (const name of ['process', 'phase', 'productQuality'] as const) localAdd(name, 'unknown', 'STOCK_PRODUCT_ASSESSMENT_UNSUPPORTED', 'Direct stock target process/phase/quality assessment is not inferred'); continue; }
      const assessment = assessRecipeProduct(source.recipe, spec, source.output, processContext, pc);
      for (const name of ['phase', 'productQuality'] as const) if (assessment.checks[name].status !== 'pass') for (const reason of assessment.checks[name].reasons) localAdd(name, assessment.checks[name].status, reason.code, reason.message);
      for (const name of ['form', 'grade', 'dimensions'] as const) if (assessment.checks[name].status !== 'pass') for (const reason of assessment.checks[name].reasons) localAdd('productQuality', assessment.checks[name].status, reason.code, reason.message);
      for (const name of ['conditions', 'equipment', 'capacity', 'reaction'] as const) if (assessment.checks[name].status !== 'pass') for (const reason of assessment.checks[name].reasons) localAdd('process', assessment.checks[name].status, reason.code, reason.message);
    }
    let requested: FlowAmount | null = null, requestedMol: Rational | null = null;
    if (spec.acceptedQuantity.status === 'known' && targetSpecies) { const q = spec.acceptedQuantity.value; if (typeof q.basis !== 'string') invalid('Target quantity requires explicit species/formula basis'); requestedMol = toMol({ value: decimalNumber(q.value), unit: q.unit, basis: q.basis }, targetSpecies); requested = amount(requestedMol, targetSpecies); if (requestedMol === null) localAdd('inventory', 'unknown', 'TARGET_MASS_MODEL_MISSING', 'Requested mass cannot be converted without matching declared model'); else if (quantified && compare(total, requestedMol) !== 0) localAdd('inventory', 'fail', 'TARGET_AMOUNT_MISMATCH', 'Explicit allocations must equal requested accepted quantity'); }
    else localAdd('inventory', 'unknown', 'TARGET_AMOUNT_UNKNOWN', 'Requested quantity or material identity is unknown');
    targets.push({ id: t.id, requested, allocated: quantified && targetSpecies ? amount(total, targetSpecies) : null, requestedMass: targetSpecies ? mass(requestedMol, targetSpecies) : null, acceptedMass: targetSpecies ? mass(quantified ? total : null, targetSpecies) : null, checks: local }); if (targetSpecies) stream(t.id + ':target', targetSpecies, 'target', quantified ? total : null);
  }
  add('financialCompleteness', 'unknown', 'FINANCIAL_EVALUATOR_REQUIRED', 'Prices, owned-stock valuation, utilities, MOQ cash and coproduct credits are not evaluated; no zero cost or credit is inferred.');
  const remaining = (lot: Lot) => lot.amount === null || lot.unknownWithdrawal ? null : compare(lot.withdrawn, lot.amount) <= 0 ? arithmetic.sub(lot.amount, lot.withdrawn) : zero();
  return immutable({ scenarioId: raw.id, order, checks, massBalances, records: { species: [...materials.values()], recipes: [...operations.values()].map(op => op.recipe), reactions: [...operations.values()].flatMap(op => op.reaction ? [op.reaction] : []), stocks: stockRecords, molarMasses: [...models.values()].map(m => m.record) }, streams, lots: [...lots.values()].map(lot => ({ id: lot.id, speciesId: lot.species.speciesId, available: amount(remaining(lot), lot.species), withdrawn: amount(lot.unknownWithdrawal ? null : lot.withdrawn, lot.species), availableMass: mass(remaining(lot), lot.species), withdrawnMass: mass(lot.unknownWithdrawal ? null : lot.withdrawn, lot.species) })), targets, credits: [],
    limitations: ['Selected finite acyclic topology only; no route search, recycle, automatic purchases or money/credit evaluation.', 'One validated process step per operation; canonical mol formula-entity ledger with explicitly supplied species/formula-bound kg/mol models for kg/g. Electron ledgers unsupported.', 'Declared nominal mass closure is separate from atom/charge exactness and measured accuracy; model uncertainty/provenance is retained, not propagated as invented statistical confidence.', 'Offered mass assay is on total offered material; moisture is not multiplied a second time. Unidentified impurity is not assigned an invented composition.', 'Exact nominal rational ledger; physical uncertainty/evidence remains declared in source records. Process capacity uses bounded Number projection and the process module numerical tolerance.', 'Unreacted/lost/rejected streams are terminal reported material, not automatically reusable inventory; only explicit accepted output lots supply downstream operations.', 'Strict input state equality; no grade/phase/form relaxation or undocumented state conversion.'] });
}
