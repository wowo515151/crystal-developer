import type { Provenance } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { convertQuantity, physicalUnits, type Quantity, type PropertyConditions } from './properties.ts';
import type { ReactionValidation } from './reaction.ts';

/** Native process metadata and compatibility checks, not executable synthesis instructions. */
export class ProcessError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'UNSUPPORTED_CAPABILITY';
  constructor(code: ProcessError['code'], message: string) { super(message); this.name = 'ProcessError'; this.code = code; }
}
function invalid(message: string): never { throw new ProcessError('VALIDATION_FAILED', message); }
function unsupported(message: string): never { throw new ProcessError('UNSUPPORTED_CAPABILITY', message); }
export type ProcessKnowledge<T> = { readonly status: 'known'; readonly value: T } | { readonly status: 'unknown'; readonly reasons: readonly string[] };
export type KnownProcessQuantity = ProcessKnowledge<Quantity>;
export interface QuantityInterval { readonly lower: Quantity; readonly upper: Quantity }
export type ProcessEvidence = { readonly status: 'unknown'; readonly reasons: readonly string[] }
  | { readonly status: 'assumption' | 'supported-model' | 'experimental'; readonly references: readonly string[]; readonly provenance: Provenance; readonly limitations: readonly string[] };
export const conditionalFractionBasis = Object.freeze({
  conversion: 'converted-active-reactant/active-reactant-input', recovery: 'isolated-target/converted-target',
  acceptance: 'accepted-product/recovered-product', purity: 'active-species/offered-material',
});
export type FractionRole = keyof typeof conditionalFractionBasis;
export type ProcessFraction = { readonly status: 'known'; readonly value: string; readonly basis: string; readonly evidence: ProcessEvidence } | { readonly status: 'unknown'; readonly reasons: readonly string[] };
export interface ProcessDimension { readonly axis: string; readonly range: QuantityInterval }
export interface ProcessProductState {
  readonly id: string; readonly speciesId?: string;
  readonly identity: ProcessKnowledge<{ readonly compositionId: string; readonly phaseId?: string }>;
  readonly form: ProcessKnowledge<string>; readonly grade: ProcessKnowledge<string>;
  readonly dimensions: ProcessKnowledge<readonly ProcessDimension[]>; readonly purity: ProcessFraction;
  readonly propertyConditions: PropertyConditions; readonly evidence: ProcessEvidence;
}
export interface NativeProductSpec {
  readonly id: string; readonly target: { readonly compositionId: string; readonly phaseId?: string; readonly phaseMatchPolicy: 'exact' | 'composition_only' };
  readonly form: ProcessKnowledge<string>; readonly grade: ProcessKnowledge<string>; readonly dimensions: readonly ProcessDimension[];
  readonly minimumPurity: string; readonly acceptedQuantity: KnownProcessQuantity; readonly propertyConditions: PropertyConditions;
}
export interface ProcessPort { readonly stateId: string; readonly amount: KnownProcessQuantity }
export interface ProcessConditions { readonly temperature?: QuantityInterval; readonly pressure?: QuantityInterval; readonly atmosphere: ProcessKnowledge<string> }
export interface ProcessCompatibility { readonly status: 'supported' | 'assumed' | 'unknown' | 'incompatible'; readonly evidence: ProcessEvidence; readonly limitations: readonly string[] }
export interface NativeProcessStep {
  readonly id: string; readonly operation: 'preparation' | 'mixing' | 'chemical-conversion' | 'thermal-treatment' | 'isolation' | 'purification' | 'growth' | 'densification' | 'cutting' | 'polishing' | 'quality-assessment';
  readonly inputs: readonly ProcessPort[]; readonly outputs: readonly ProcessPort[];
  readonly reactionId?: string; readonly reservoirSpeciesIds: readonly string[];
  readonly equipment: { readonly classId: string; readonly capacity: ProcessKnowledge<QuantityInterval> };
  readonly batchLoad: KnownProcessQuantity; readonly conditions: ProcessConditions;
  readonly elapsedSeconds: ProcessKnowledge<number>; readonly activeLaborSeconds: ProcessKnowledge<number>;
  readonly resources: readonly { readonly id: string; readonly kind: 'energy' | 'gas' | 'solvent' | 'water' | 'consumable' | 'waste'; readonly amount: KnownProcessQuantity; readonly evidence: ProcessEvidence }[];
  readonly fractions: Readonly<Record<FractionRole, ProcessFraction>>; readonly compatibility: ProcessCompatibility;
}
export interface NativeRecipe { readonly id: string; readonly states: readonly ProcessProductState[]; readonly inputs: readonly string[]; readonly outputs: readonly string[]; readonly steps: readonly NativeProcessStep[]; readonly evidence: ProcessEvidence }
/** These functions are bound by trusted native host code, never read from recipe/guest JSON. */
export interface ProcessContracts { validateProvenance(value: unknown): boolean; validateReaction(record: unknown): ReactionValidation }
export interface ProcessEquipment { readonly classId: string; readonly capacity: ProcessKnowledge<QuantityInterval>; readonly temperature?: QuantityInterval; readonly pressure?: QuantityInterval; readonly atmospheres: ProcessKnowledge<readonly string[]>; readonly evidence: ProcessEvidence }
export interface ProcessContext { readonly equipment: ProcessKnowledge<readonly ProcessEquipment[]>; readonly reactionRecords: ReadonlyMap<string, unknown> }
export interface ProcessCheck { readonly status: 'pass' | 'fail' | 'unknown'; readonly reasons: readonly { readonly code: string; readonly message: string; readonly stepId?: string }[] }
export interface ProcessAssessment { readonly checks: Readonly<Record<'dependency' | 'reaction' | 'phase' | 'form' | 'grade' | 'dimensions' | 'conditions' | 'equipment' | 'capacity' | 'productQuality' | 'acceptedQuantity', ProcessCheck>>; readonly outputStateId: string; readonly assumptions: readonly string[]; readonly limitations: readonly string[] }

function object(value: unknown, keys: readonly string[], required: readonly string[] = keys): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Expected process data object'); const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !keys.includes(key)) || required.some(key => !Object.hasOwn(data, key))) invalid('Unknown or missing process field'); return data;
}
function text(value: unknown, max = 256): asserts value is string { if (typeof value !== 'string' || !value.length || value.length > max) invalid('Invalid bounded process text'); }
function id(value: unknown): asserts value is string { text(value, 160); if (!/^[A-Za-z0-9][A-Za-z0-9_.:@-]*$/.test(value)) invalid('Invalid process identity'); }
function strings(value: unknown, min = 0, max = 128): asserts value is string[] { if (!Array.isArray(value) || value.length < min || value.length > max) invalid('Invalid bounded string list'); for (const item of value) text(item, 2048); if (new Set(value).size !== value.length) invalid('Duplicate string entry'); }
function array(value: unknown, min: number, max: number): asserts value is unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) throw new ProcessError('RESOURCE_LIMIT', 'Bounded process collection required'); }
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
function copy<T>(value: T): T { return freeze(JSON.parse(JSON.stringify(value)) as T); }
function inspect(value: unknown): void { inspectJson(value, { maxBytes: 2 * 1024 * 1024, maxNodes: 80_000, maxArrayLength: 4096, maxDepth: 32, maxProperties: 64 }); }
function known<T>(value: unknown, validate: (value: unknown) => void): asserts value is ProcessKnowledge<T> {
  const data = object(value, ['status', 'value', 'reasons'], ['status']);
  if (data.status === 'known') { object(data, ['status', 'value']); validate(data.value); }
  else if (data.status === 'unknown') { object(data, ['status', 'reasons']); strings(data.reasons, 1, 64); }
  else invalid('Unknown process knowledge status');
}
function nonnegative(value: unknown): asserts value is number { if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e15) invalid('Finite nonnegative bounded physical value required'); }
/** Validate the exact decimal representation used for conditional process fractions. */
export function validateConditionalFractionText(value: unknown): asserts value is string { if (typeof value !== 'string' || value.length > 42 || !/^(?:0(?:\.[0-9]{1,39})?|1(?:\.0{1,39})?)$/.test(value)) invalid('Conditional fraction must be a decimal string from zero through one'); }
/** Exact entered decimal comparison; finite physical conversion tolerance is not a purity relaxation. */
function compareFraction(a: string, b: string): number { const [ai, af = ''] = a.split('.'), [bi, bf = ''] = b.split('.'), scale = Math.max(af.length, bf.length); const left = BigInt(ai + af.padEnd(scale, '0')), right = BigInt(bi + bf.padEnd(scale, '0')); return left < right ? -1 : left > right ? 1 : 0; }
function physical(value: unknown, allowed?: readonly string[]): asserts value is Quantity {
  const data = object(value, ['value', 'unit', 'basis']); text(data.unit); text(data.basis);
  if (!Object.hasOwn(physicalUnits, data.unit)) unsupported('Unsupported process physical unit');
  if (physicalUnits[data.unit].dimension === 'absolute-temperature') { if (typeof data.value !== 'number' || !Number.isFinite(data.value) || Math.abs(data.value) > 1e15) invalid('Invalid bounded temperature'); } else nonnegative(data.value);
  if (allowed && !allowed.includes(physicalUnits[data.unit].dimension)) unsupported('Unsupported process quantity dimension');
  convertQuantity(value as Quantity, data.unit);
}
function amount(value: unknown): asserts value is KnownProcessQuantity { known<Quantity>(value, item => physical(item, ['mass', 'amount'])); }
function interval(value: unknown, dimension: 'absolute-temperature' | 'pressure' | 'length' | 'load'): asserts value is QuantityInterval {
  const data = object(value, ['lower', 'upper']), dimensions = dimension === 'load' ? ['mass', 'amount'] : [dimension];
  physical(data.lower, dimensions); physical(data.upper, dimensions);
  if (data.lower.basis !== data.upper.basis || physicalUnits[data.lower.unit].dimension !== physicalUnits[data.upper.unit].dimension) invalid('Interval basis/dimension mismatch');
  if (convertQuantity(data.lower, data.upper.unit).value > data.upper.value) invalid('Reversed process interval');
}
function evidence(value: unknown, contracts: ProcessContracts): asserts value is ProcessEvidence {
  const data = object(value, ['status', 'reasons', 'references', 'provenance', 'limitations'], ['status']);
  if (data.status === 'unknown') { object(data, ['status', 'reasons']); strings(data.reasons, 1, 64); return; }
  object(data, ['status', 'references', 'provenance', 'limitations']); if (!['assumption', 'supported-model', 'experimental'].includes(data.status as string)) invalid('Invalid process evidence class');
  strings(data.references, 1, 128); strings(data.limitations); if (!contracts.validateProvenance(data.provenance)) invalid('Process provenance schema rejected');
  const provenance = data.provenance as Provenance;
  if (data.status === 'experimental' && (provenance.origin !== 'experimental' || !['reviewed_source', 'independently_tested'].includes(provenance.review))) invalid('Experimental process evidence requires reviewed experimental provenance');
  if (data.status === 'supported-model' && !['reviewed_source', 'independently_tested'].includes(provenance.review)) invalid('Supported process model requires reviewed provenance');
  if (data.status !== 'assumption' && !provenance.sources.length) invalid('Supported/experimental process evidence needs source references');
  if (data.status !== 'assumption' && data.references.some(reference => !provenance.sources.some(source => reference === source.id || reference === source.url || reference === source.doi) && !provenance.inputIds.includes(reference))) invalid('Unresolved process evidence reference');
}
function fraction(value: unknown, role: FractionRole, contracts: ProcessContracts): asserts value is ProcessFraction {
  const data = object(value, ['status', 'value', 'basis', 'evidence', 'reasons'], ['status']);
  if (data.status === 'unknown') { object(data, ['status', 'reasons']); strings(data.reasons, 1, 64); return; }
  object(data, ['status', 'value', 'basis', 'evidence']); if (data.status !== 'known') invalid('Invalid conditional fraction status'); validateConditionalFractionText(data.value);
  if (data.basis !== conditionalFractionBasis[role]) invalid('Conditional fraction definition/basis mismatch'); evidence(data.evidence, contracts);
}
function dimensions(value: unknown): asserts value is ProcessDimension[] {
  array(value, 0, 4); const seen = new Set<string>(); for (const item of value) { const data = object(item, ['axis', 'range']); text(data.axis, 64); if (seen.has(data.axis)) invalid('Duplicate product dimension axis'); seen.add(data.axis); interval(data.range, 'length'); }
}
function propertyConditions(value: unknown): asserts value is PropertyConditions {
  const numeric: Record<string, string> = { temperature: 'absolute-temperature', pressure: 'pressure', frequency: 'frequency', carrierConcentration: 'number-density', strain: 'dimensionless' };
  const data = object(value, [...Object.keys(numeric), 'direction', 'tensorConvention', 'doping', 'carrierType', 'form', 'measurementMethod', 'contribution', 'electricalBoundary'], []);
  for (const [key, item] of Object.entries(data)) {
    if (Object.hasOwn(numeric, key)) { const q = object(item, ['value', 'unit', 'basis'], ['value', 'unit']); text(q.unit); if (!Object.hasOwn(physicalUnits, q.unit) || physicalUnits[q.unit].dimension !== numeric[key]) invalid('Invalid property context dimension'); if (typeof q.value !== 'number' || !Number.isFinite(q.value) || Math.abs(q.value) > 1e15 || !['temperature', 'strain'].includes(key) && q.value < 0) invalid('Invalid physical property condition'); convertQuantity(item as Quantity, q.unit); }
    else text(item);
  }
  if (data.direction !== undefined && data.tensorConvention === undefined) invalid('Property direction needs an explicit convention');
}
function processConditions(value: unknown): asserts value is ProcessConditions {
  const data = object(value, ['temperature', 'pressure', 'atmosphere'], ['atmosphere']);
  if (data.temperature !== undefined) interval(data.temperature, 'absolute-temperature'); if (data.pressure !== undefined) interval(data.pressure, 'pressure'); known<string>(data.atmosphere, text);
}
export function validateProductSpec(value: unknown): NativeProductSpec {
  inspect(value); const data = object(value, ['id', 'target', 'form', 'grade', 'dimensions', 'minimumPurity', 'acceptedQuantity', 'propertyConditions']); id(data.id);
  const target = object(data.target, ['compositionId', 'phaseId', 'phaseMatchPolicy'], ['compositionId', 'phaseMatchPolicy']); id(target.compositionId); if (target.phaseId !== undefined) id(target.phaseId);
  if (!['exact', 'composition_only'].includes(target.phaseMatchPolicy as string) || target.phaseMatchPolicy === 'exact' && target.phaseId === undefined) invalid('Exact product specification requires phase identity');
  known<string>(data.form, text); known<string>(data.grade, text); dimensions(data.dimensions); validateConditionalFractionText(data.minimumPurity); amount(data.acceptedQuantity); propertyConditions(data.propertyConditions);
  if (data.acceptedQuantity.status === 'known' && data.acceptedQuantity.value.value <= 0) invalid('Accepted product quantity must be positive'); return copy(data as unknown as NativeProductSpec);
}
function state(value: unknown, contracts: ProcessContracts): asserts value is ProcessProductState {
  const data = object(value, ['id', 'speciesId', 'identity', 'form', 'grade', 'dimensions', 'purity', 'propertyConditions', 'evidence'], ['id', 'identity', 'form', 'grade', 'dimensions', 'purity', 'propertyConditions', 'evidence']); id(data.id); if (data.speciesId !== undefined) id(data.speciesId);
  known(data.identity, value => { const identity = object(value, ['compositionId', 'phaseId'], ['compositionId']); id(identity.compositionId); if (identity.phaseId !== undefined) id(identity.phaseId); });
  known<string>(data.form, text); known<string>(data.grade, text); known<ProcessDimension[]>(data.dimensions, dimensions); fraction(data.purity, 'purity', contracts); propertyConditions(data.propertyConditions); evidence(data.evidence, contracts);
}
export function validateProcessState(value: unknown, contracts: ProcessContracts): ProcessProductState { inspect(value); state(value, contracts); return copy(value); }
function ports(value: unknown): asserts value is ProcessPort[] { array(value, 1, 64); const seen = new Set<string>(); for (const item of value) { const port = object(item, ['stateId', 'amount']); id(port.stateId); if (seen.has(port.stateId)) invalid('Duplicate process port'); seen.add(port.stateId); amount(port.amount); } }
function step(value: unknown, contracts: ProcessContracts): asserts value is NativeProcessStep {
  const data = object(value, ['id', 'operation', 'inputs', 'outputs', 'reactionId', 'reservoirSpeciesIds', 'equipment', 'batchLoad', 'conditions', 'elapsedSeconds', 'activeLaborSeconds', 'resources', 'fractions', 'compatibility'], ['id', 'operation', 'inputs', 'outputs', 'reservoirSpeciesIds', 'equipment', 'batchLoad', 'conditions', 'elapsedSeconds', 'activeLaborSeconds', 'resources', 'fractions', 'compatibility']); id(data.id);
  if (!['preparation', 'mixing', 'chemical-conversion', 'thermal-treatment', 'isolation', 'purification', 'growth', 'densification', 'cutting', 'polishing', 'quality-assessment'].includes(data.operation as string)) unsupported('Unsupported process operation');
  ports(data.inputs); ports(data.outputs); if (data.reactionId !== undefined) id(data.reactionId); if (data.operation === 'chemical-conversion' && data.reactionId === undefined) invalid('Chemical conversion needs an explicit reaction link'); strings(data.reservoirSpeciesIds, 0, 64); for (const item of data.reservoirSpeciesIds) id(item);
  const equipment = object(data.equipment, ['classId', 'capacity']); id(equipment.classId); known<QuantityInterval>(equipment.capacity, item => interval(item, 'load')); amount(data.batchLoad); processConditions(data.conditions);
  known<number>(data.elapsedSeconds, nonnegative); known<number>(data.activeLaborSeconds, nonnegative);
  array(data.resources, 0, 64); const resources = new Set<string>(); for (const item of data.resources) { const resource = object(item, ['id', 'kind', 'amount', 'evidence']); id(resource.id); if (resources.has(resource.id)) invalid('Duplicate resource identity'); resources.add(resource.id); if (!['energy', 'gas', 'solvent', 'water', 'consumable', 'waste'].includes(resource.kind as string)) invalid('Invalid process resource kind'); known<Quantity>(resource.amount, value => physical(value, resource.kind === 'energy' ? ['energy'] : ['mass', 'amount'])); evidence(resource.evidence, contracts); }
  const fractions = object(data.fractions, Object.keys(conditionalFractionBasis)); for (const role of Object.keys(conditionalFractionBasis) as FractionRole[]) fraction(fractions[role], role, contracts);
  const compatibility = object(data.compatibility, ['status', 'evidence', 'limitations']); if (!['supported', 'assumed', 'unknown', 'incompatible'].includes(compatibility.status as string)) invalid('Invalid process compatibility'); evidence(compatibility.evidence, contracts); strings(compatibility.limitations);
  if (compatibility.status === 'supported' && !['supported-model', 'experimental'].includes(compatibility.evidence.status)) invalid('Supported compatibility requires explicit supporting evidence');
  if (compatibility.status === 'assumed' && compatibility.evidence.status !== 'assumption') invalid('Assumed compatibility needs an assumption label');
}
export function validateProcessStep(value: unknown, contracts: ProcessContracts): NativeProcessStep { inspect(value); step(value, contracts); return copy(value); }
export function validateProcessRecipe(value: unknown, contracts: ProcessContracts): NativeRecipe {
  inspect(value); const data = object(value, ['id', 'states', 'inputs', 'outputs', 'steps', 'evidence']); id(data.id); array(data.states, 1, 256); array(data.steps, 1, 64); strings(data.inputs, 1, 64); strings(data.outputs, 1, 64); evidence(data.evidence, contracts);
  const states = new Map<string, ProcessProductState>(); for (const item of data.states) { state(item, contracts); if (states.has(item.id)) invalid('Duplicate product state identity'); states.set(item.id, item); }
  for (const item of [...data.inputs, ...data.outputs]) { id(item); if (!states.has(item)) invalid('Unresolved recipe boundary state'); }
  const supplied = new Set(data.inputs), stepIds = new Set<string>();
  for (const item of data.steps) { step(item, contracts); if (stepIds.has(item.id)) invalid('Duplicate process step identity'); stepIds.add(item.id);
    for (const input of item.inputs) { if (!states.has(input.stateId)) invalid('Unresolved input state'); if (!supplied.has(input.stateId)) invalid('Process dependency is not supplied in sequence'); }
    for (const output of item.outputs) { if (!states.has(output.stateId)) invalid('Unresolved output state'); if (supplied.has(output.stateId)) unsupported('R1 recycle/reused output-state loops are unsupported'); supplied.add(output.stateId); }
  }
  if (data.outputs.some(output => !supplied.has(output))) invalid('Recipe output is not supplied'); return copy(data as unknown as NativeRecipe);
}

function equipment(value: unknown, contracts: ProcessContracts): asserts value is ProcessEquipment {
  const data = object(value, ['classId', 'capacity', 'temperature', 'pressure', 'atmospheres', 'evidence'], ['classId', 'capacity', 'atmospheres', 'evidence']); id(data.classId); known<QuantityInterval>(data.capacity, item => interval(item, 'load')); if (data.temperature !== undefined) interval(data.temperature, 'absolute-temperature'); if (data.pressure !== undefined) interval(data.pressure, 'pressure'); known<string[]>(data.atmospheres, value => strings(value, 1, 32)); evidence(data.evidence, contracts);
}
const tolerance = (a: number, b: number): number => Math.max(1e-12, Math.max(Math.abs(a), Math.abs(b)) * 1e-10);
function within(inner: QuantityInterval, outer: QuantityInterval): boolean | undefined {
  try { if (inner.lower.basis !== outer.lower.basis) return undefined; const low = convertQuantity(inner.lower, outer.lower.unit).value, high = convertQuantity(inner.upper, outer.upper.unit).value; return low + tolerance(low, outer.lower.value) >= outer.lower.value && high - tolerance(high, outer.upper.value) <= outer.upper.value; } catch { return undefined; }
}
function loadWithin(load: Quantity, capacity: QuantityInterval): boolean | undefined { return within({ lower: load, upper: load }, capacity); }
/** A stock lot must match the declared input state; this is not an evidence-free transfer model. */
export function matchProcessState(actualInput: unknown, expectedInput: unknown, contracts: ProcessContracts): ProcessCheck {
  const actual = validateProcessState(actualInput, contracts), expected = validateProcessState(expectedInput, contracts);
  const reasons: { code: string; message: string }[] = []; let status: 'pass' | 'fail' | 'unknown' = 'pass';
  const add = (level: 'fail' | 'unknown', code: string, message: string) => { if (status !== 'fail') status = level; reasons.push({ code, message }); };
  if (!actual.speciesId || !expected.speciesId) add('unknown', 'SPECIES_UNKNOWN', 'Lot/input species identity is missing'); else if (actual.speciesId !== expected.speciesId) add('fail', 'SPECIES_MISMATCH', 'Lot species differs from required input');
  if (actual.identity.status === 'unknown' || expected.identity.status === 'unknown') add('unknown', 'PHASE_UNKNOWN', 'Lot/input composition or phase identity is unknown');
  else { if (actual.identity.value.compositionId !== expected.identity.value.compositionId) add('fail', 'COMPOSITION_MISMATCH', 'Lot/input composition differs'); if (!actual.identity.value.phaseId || !expected.identity.value.phaseId) add('unknown', 'PHASE_UNKNOWN', 'Exact lot/input phase identity is missing'); else if (actual.identity.value.phaseId !== expected.identity.value.phaseId) add('fail', 'POLYMORPH_MISMATCH', 'Lot/input phase differs'); }
  for (const key of ['form', 'grade'] as const) { const a = actual[key], b = expected[key]; if (a.status === 'unknown' || b.status === 'unknown') add('unknown', 'INPUT_' + key.toUpperCase() + '_UNKNOWN', 'Lot/input ' + key + ' is unknown'); else if (a.value !== b.value) add('fail', 'INPUT_' + key.toUpperCase() + '_MISMATCH', 'Lot/input ' + key + ' differs'); }
  if (actual.purity.status === 'unknown' || expected.purity.status === 'unknown') add('unknown', 'PURITY_UNKNOWN', 'Lot/input assay is unknown'); else if (compareFraction(actual.purity.value, expected.purity.value) !== 0) add('fail', 'ASSAY_BASIS_MISMATCH', 'Lot/input active assay differs; quantities need explicit reevaluation');
  else if (actual.purity.evidence.status === 'assumption' || actual.purity.evidence.status === 'unknown') add('unknown', 'ASSAY_EVIDENCE_UNKNOWN', 'Lot assay is assumed or lacks supporting evidence');
  if (actual.evidence.status === 'unknown' || actual.evidence.status === 'assumption') add('unknown', 'STATE_EVIDENCE_UNKNOWN', 'Lot state is assumed or lacks supporting evidence');
  else if (actual.evidence.provenance.phaseMatch !== 'exact') add(actual.evidence.provenance.phaseMatch === 'incompatible' ? 'fail' : 'unknown', 'STATE_PHASE_MATCH_UNKNOWN', 'Lot evidence does not establish exact phase matching');
  if (expected.dimensions.status === 'unknown' || actual.dimensions.status === 'unknown') add('unknown', 'DIMENSIONS_UNKNOWN', 'Lot/input dimension envelope is unknown');
  else for (const required of expected.dimensions.value) { const observed = actual.dimensions.value.find(dimension => dimension.axis === required.axis); if (!observed) add('unknown', 'DIMENSION_MISSING', 'Required input dimension is absent'); else { const fits = within(observed.range, required.range); if (fits === undefined) add('unknown', 'DIMENSION_BASIS', 'Dimension bases/units cannot be compared'); else if (!fits) add('fail', 'DIMENSION_MISMATCH', 'Lot dimensions do not fit the required interval'); } }
  for (const key of new Set([...Object.keys(actual.propertyConditions), ...Object.keys(expected.propertyConditions)])) {
    const a = actual.propertyConditions[key as keyof PropertyConditions], b = expected.propertyConditions[key as keyof PropertyConditions];
    if (a === undefined || b === undefined) add('unknown', 'PROPERTY_CONTEXT_MISSING', 'Lot/input context missing: ' + key);
    else if (typeof a === 'string' || typeof b === 'string') { if (a !== b) add('fail', 'PROPERTY_CONTEXT_MISMATCH', 'Lot/input context differs: ' + key); }
    else { try { const converted = convertQuantity(a, b.unit, b.basis); if (Math.abs(converted.value - b.value) > tolerance(converted.value, b.value)) add('fail', 'PROPERTY_CONTEXT_MISMATCH', 'Lot/input context differs: ' + key); } catch { add('unknown', 'PROPERTY_CONTEXT_BASIS', 'Lot/input context units or basis differ: ' + key); } }
  }
  return freeze({ status, reasons });
}
export function assessRecipeProduct(recipeInput: unknown, specInput: unknown, outputStateId: string, context: ProcessContext, contracts: ProcessContracts): ProcessAssessment {
  const recipe = validateProcessRecipe(recipeInput, contracts), spec = validateProductSpec(specInput); id(outputStateId); if (!recipe.outputs.includes(outputStateId)) invalid('Selected product is not a recipe output');
  inspect(context.equipment); known<ProcessEquipment[]>(context.equipment, value => { array(value, 0, 64); for (const item of value) equipment(item, contracts); const classes = value.map(item => (item as ProcessEquipment).classId); if (new Set(classes).size !== classes.length) invalid('Duplicate equipment class'); });
  const checks: Record<keyof ProcessAssessment['checks'], { status: 'pass' | 'fail' | 'unknown'; reasons: { code: string; message: string; stepId?: string }[] }> = Object.fromEntries(['dependency', 'reaction', 'phase', 'form', 'grade', 'dimensions', 'conditions', 'equipment', 'capacity', 'productQuality', 'acceptedQuantity'].map(key => [key, { status: 'pass', reasons: [] }])) as never;
  const add = (key: keyof typeof checks, status: 'fail' | 'unknown', code: string, message: string, stepId?: string) => { const check = checks[key]; if (check.status !== 'fail') check.status = status; check.reasons.push({ code, message, ...(stepId ? { stepId } : {}) }); };
  const assumptions: string[] = [], states = new Map(recipe.states.map(state => [state.id, state])), output = states.get(outputStateId)!;
  if (output.evidence.status === 'unknown' || output.evidence.status === 'assumption') add('productQuality', 'unknown', 'PRODUCT_EVIDENCE_UNKNOWN', 'Output product state is assumed or lacks supporting evidence');
  if (output.identity.status === 'unknown') add('phase', 'unknown', 'PHASE_UNKNOWN', 'Output phase/composition identity is unknown');
  else { if (output.identity.value.compositionId !== spec.target.compositionId) add('phase', 'fail', 'COMPOSITION_MISMATCH', 'Output composition identity differs'); if (spec.target.phaseMatchPolicy === 'exact') { if (!output.identity.value.phaseId) add('phase', 'unknown', 'PHASE_UNKNOWN', 'Exact phase match cannot be established'); else if (output.identity.value.phaseId !== spec.target.phaseId) add('phase', 'fail', 'POLYMORPH_MISMATCH', 'Output phase differs from the exact requested polymorph'); } }
  for (const key of ['form', 'grade'] as const) { if (output[key].status === 'unknown' || spec[key].status === 'unknown') add(key, 'unknown', 'PRODUCT_STATE_UNKNOWN', 'Output or requested ' + key + ' is unknown'); else if (output[key].value !== spec[key].value) add(key, 'fail', 'PRODUCT_STATE_MISMATCH', 'Output ' + key + ' differs'); }
  for (const requested of spec.dimensions) { if (output.dimensions.status === 'unknown') add('dimensions', 'unknown', 'DIMENSIONS_UNKNOWN', 'Output dimensions are unknown'); else { const actual = output.dimensions.value.find(dimension => dimension.axis === requested.axis); if (!actual) add('dimensions', 'unknown', 'DIMENSION_MISSING', 'Required dimension is missing'); else { const fit = within(actual.range, requested.range); if (fit === undefined) add('dimensions', 'unknown', 'DIMENSION_BASIS', 'Dimension units or basis cannot be compared'); else if (!fit) add('dimensions', 'fail', 'DIMENSION_MISMATCH', 'Output dimension interval is not contained in the requirement'); } } }
  if (output.purity.status === 'unknown') add('productQuality', 'unknown', 'PURITY_UNKNOWN', 'Output active-species purity is unknown'); else { if (compareFraction(output.purity.value, spec.minimumPurity) < 0) add('productQuality', 'fail', 'PURITY_TOO_LOW', 'Declared output purity is below the product requirement'); if (output.purity.evidence.status === 'assumption' || output.purity.evidence.status === 'unknown') add('productQuality', 'unknown', 'PURITY_EVIDENCE_UNKNOWN', 'Output purity is assumed or lacks supporting evidence'); }
  for (const [key, requested] of Object.entries(spec.propertyConditions)) { const actual = output.propertyConditions[key as keyof PropertyConditions]; if (actual === undefined) add('conditions', 'unknown', 'PROPERTY_CONTEXT_MISSING', 'Requested property condition missing: ' + key); else if (typeof requested === 'string' || typeof actual === 'string') { if (requested !== actual) add('conditions', 'unknown', 'PROPERTY_CONTEXT_MISMATCH', 'Property context differs: ' + key); } else { try { const comparable = convertQuantity(actual, requested.unit, requested.basis); if (Math.abs(comparable.value - requested.value) > tolerance(comparable.value, requested.value)) add('conditions', 'unknown', 'PROPERTY_CONTEXT_MISMATCH', 'Property context differs: ' + key); } catch { add('conditions', 'unknown', 'PROPERTY_CONTEXT_BASIS', 'Property context basis/units cannot be compared: ' + key); } } }
  for (const step of recipe.steps) {
    if (step.compatibility.status === 'incompatible') add('conditions', 'fail', 'PROCESS_INCOMPATIBLE', 'Selected process compatibility is explicitly incompatible', step.id);
    else if (step.compatibility.status !== 'supported') { add('conditions', 'unknown', 'PROCESS_COMPATIBILITY_UNKNOWN', 'Process suitability is assumed or unknown; operation name is not proof', step.id); if (step.compatibility.status === 'assumed') assumptions.push(step.id + ':compatibility'); }
    else if (step.compatibility.evidence.status !== 'unknown' && step.compatibility.evidence.provenance.phaseMatch !== 'exact') add('conditions', step.compatibility.evidence.provenance.phaseMatch === 'incompatible' ? 'fail' : 'unknown', 'PROCESS_PHASE_MATCH_UNKNOWN', 'Supporting process evidence does not establish exact phase matching', step.id);
    for (const role of Object.keys(conditionalFractionBasis) as FractionRole[]) { const fraction = step.fractions[role]; if (fraction.status === 'unknown') add('productQuality', 'unknown', 'CONDITIONAL_FRACTION_UNKNOWN', 'Conditional ' + role + ' is unknown', step.id); else { if (fraction.evidence.status === 'assumption') assumptions.push(step.id + ':' + role); if (fraction.evidence.status === 'assumption' || fraction.evidence.status === 'unknown') add('productQuality', 'unknown', 'CONDITIONAL_FRACTION_ASSUMED', 'Conditional ' + role + ' has no confirmed process evidence', step.id); if (fraction.value === '0' || /^0\.0+$/.test(fraction.value)) if (role === 'acceptance' || role === 'recovery' || role === 'conversion' && step.operation === 'chemical-conversion') add('productQuality', 'fail', 'ZERO_PRODUCT_FRACTION', 'Declared conditional fraction produces no accepted target', step.id); } }
    const inputStates = step.inputs.map(port => states.get(port.stateId)!), outputStates = step.outputs.map(port => states.get(port.stateId)!);
    if (!step.reactionId) for (const after of outputStates) {
      if (after.identity.status === 'unknown' || inputStates.some(before => before.identity.status === 'unknown')) add('reaction', 'unknown', 'STATE_IDENTITY_UNKNOWN', 'Input/output identity cannot establish a nonchemical process transition', step.id);
      else {
        const targetIdentity = after.identity.value;
        const compositionInputs = inputStates.filter(before => before.identity.status === 'known' && before.identity.value.compositionId === targetIdentity.compositionId);
        if (!compositionInputs.length) add('reaction', 'fail', 'UNLINKED_COMPOSITION_CHANGE', 'A composition change requires an explicit validated reaction', step.id);
        else if (!compositionInputs.some(before => before.identity.status === 'known' && before.identity.value.phaseId === targetIdentity.phaseId) && !['growth', 'thermal-treatment'].includes(step.operation)) add('reaction', 'fail', 'UNSUPPORTED_PHASE_TRANSFORMATION', 'Phase changes need an explicit compatible phase-transition process', step.id);
      }
    }
    for (const after of outputStates) if (after.form.status === 'known' && after.form.value === 'single-crystal') {
      const crystals = inputStates.filter(before => before.form.status === 'known' && before.form.value === 'single-crystal');
      const identified = (state: ProcessProductState) => !!state.speciesId && state.identity.status === 'known' && !!state.identity.value.phaseId &&
        state.evidence.status !== 'unknown' && state.evidence.status !== 'assumption' && state.evidence.provenance.phaseMatch === 'exact';
      const afterIdentity = after.identity.status === 'known' ? after.identity.value : undefined;
      const preserved = identified(after) && !!afterIdentity && crystals.some(before =>
        identified(before) && before.speciesId === after.speciesId && before.identity.status === 'known' &&
        before.identity.value.compositionId === afterIdentity.compositionId && before.identity.value.phaseId === afterIdentity.phaseId);
      if (preserved) continue;
      if (step.operation !== 'growth') {
        if (crystals.length && (!identified(after) || crystals.some(before => !identified(before))))
          add('form', 'unknown', 'CRYSTAL_IDENTITY_UNKNOWN', 'Single-crystal identity preservation cannot be established', step.id);
        else add('form', 'fail', 'GROWTH_STEP_MISSING', 'New single-crystal form requires an explicit growth transition', step.id);
      } else if (step.compatibility.status !== 'supported') add('form', 'unknown', 'GROWTH_COMPATIBILITY_UNKNOWN', 'Single-crystal growth compatibility is assumed or unknown', step.id);
    }
    if (step.reactionId) {
      const raw = context.reactionRecords.get(step.reactionId); if (raw === undefined) add('reaction', 'unknown', 'REACTION_RECORD_MISSING', 'Linked full reaction record is unavailable', step.id);
      else { const validated = contracts.validateReaction(raw); if (validated.status !== 'nominal-exact' || !validated.record || validated.record.id !== step.reactionId) add('reaction', validated.status === 'indeterminate' || validated.status === 'unsupported' ? 'unknown' : 'fail', 'REACTION_NOT_VALIDATED', 'Linked full reaction did not recompute to nominal exact conservation', step.id);
        else { const incoming = new Set([...inputStates.flatMap(state => state.speciesId ? [state.speciesId] : []), ...step.reservoirSpeciesIds]), outgoing = new Set([...outputStates.flatMap(state => state.speciesId ? [state.speciesId] : []), ...step.reservoirSpeciesIds]);
          for (const [side, available, sideStates] of [[validated.record.reactants, incoming, inputStates], [validated.record.products, outgoing, outputStates]] as const) for (const term of side) {
            const speciesId = term.kind === 'material' ? term.species.speciesId : term.speciesId;
            if (!available.has(speciesId)) add('reaction', 'fail', 'REQUIRED_REACTION_SPECIES_MISSING', 'Required linked reaction species missing from process ports/reservoirs: ' + speciesId, step.id);
            if (term.kind === 'material') for (const product of sideStates.filter(state => state.speciesId === speciesId)) {
              if (product.identity.status === 'unknown') add('reaction', 'unknown', 'REACTION_STATE_IDENTITY_UNKNOWN', 'Process species identity is not established', step.id);
              else if (product.identity.value.compositionId !== term.species.composition.id || product.identity.value.phaseId !== term.species.phaseId) add('reaction', 'fail', 'REACTION_STATE_IDENTITY_MISMATCH', 'Process state composition/phase differs from the recomputed reaction species', step.id);
            }
            if (term.supply?.availability !== undefined && term.supply.availability !== 'available') add('reaction', term.supply.availability === 'unavailable' ? 'fail' : 'unknown', 'RESERVOIR_SUPPLY_UNRESOLVED', 'Linked environmental supply is not available', step.id);
          }
        }
      }
    }
    const machine = context.equipment.status === 'known' ? context.equipment.value.find(equipment => equipment.classId === step.equipment.classId) : undefined;
    if (!machine) add('equipment', context.equipment.status === 'known' ? 'fail' : 'unknown', 'EQUIPMENT_NOT_AVAILABLE', 'Required equipment class is unavailable or unknown', step.id);
    else {
      if (machine.evidence.status === 'unknown' || machine.evidence.status === 'assumption') add('equipment', 'unknown', 'EQUIPMENT_EVIDENCE_UNKNOWN', 'Equipment capability is assumed or unknown', step.id);
      for (const key of ['temperature', 'pressure'] as const) if (step.conditions[key]) { if (!machine[key]) add('conditions', 'unknown', 'EQUIPMENT_CONDITION_UNKNOWN', 'Equipment condition envelope is unknown', step.id); else { const fits = within(step.conditions[key]!, machine[key]!); if (fits === undefined) add('conditions', 'unknown', 'CONDITION_BASIS_UNKNOWN', 'Condition intervals cannot be compared', step.id); else if (!fits) add('conditions', 'fail', 'CONDITION_OUTSIDE_EQUIPMENT', 'Requested process interval exceeds equipment envelope', step.id); } }
      if (step.conditions.atmosphere.status === 'unknown' || machine.atmospheres.status === 'unknown') add('conditions', 'unknown', 'ATMOSPHERE_UNKNOWN', 'Process or equipment atmosphere is unknown', step.id); else if (!machine.atmospheres.value.includes(step.conditions.atmosphere.value)) add('conditions', 'fail', 'ATMOSPHERE_INCOMPATIBLE', 'Declared equipment does not support the selected atmosphere', step.id);
    }
    for (const capacity of [step.equipment.capacity, machine?.capacity]) { if (!capacity || capacity.status === 'unknown' || step.batchLoad.status === 'unknown') add('capacity', 'unknown', 'CAPACITY_UNKNOWN', 'Batch load or capacity is unknown', step.id); else { const fits = loadWithin(step.batchLoad.value, capacity.value); if (fits === undefined) add('capacity', 'unknown', 'CAPACITY_BASIS_UNKNOWN', 'Batch/capacity unit or material basis differs', step.id); else if (!fits) add('capacity', 'fail', 'CAPACITY_EXCEEDED', 'Batch load is outside the declared capacity interval', step.id); } }
  }
  const outputPort = recipe.steps.flatMap(step => step.outputs).find(port => port.stateId === outputStateId);
  if (!outputPort || outputPort.amount.status === 'unknown' || spec.acceptedQuantity.status === 'unknown') add('acceptedQuantity', 'unknown', 'ACCEPTED_QUANTITY_UNKNOWN', 'Declared output or requested amount is unknown');
  else {
    try { const available = convertQuantity(outputPort.amount.value, spec.acceptedQuantity.value.unit, spec.acceptedQuantity.value.basis); if (available.value + tolerance(available.value, spec.acceptedQuantity.value.value) < spec.acceptedQuantity.value.value) add('acceptedQuantity', 'fail', 'DECLARED_QUANTITY_TOO_SMALL', 'Declared output quantity is below requested accepted amount'); }
    catch { add('acceptedQuantity', 'unknown', 'ACCEPTED_BASIS_UNKNOWN', 'Output/requested quantity bases cannot be compared'); }
    add('acceptedQuantity', 'unknown', 'FLOW_EVALUATION_REQUIRED', 'Port quantity is a declaration; independent conversion/recovery/acceptance/loss evaluation is required');
  }
  return freeze({ checks, outputStateId, assumptions, limitations: ['No single feasible flag: physical compatibility, exact reaction validation and independent material/financial accounting are separate.', 'Accepted amounts, batch rounding, impurity/unreacted/rejected/byproduct/waste streams and shared inventory require CD029 forward evaluation.', 'A supported metadata record is conditional on its stated evidence; this module supplies no executable synthesis procedure or safety assessment.'] });
}
