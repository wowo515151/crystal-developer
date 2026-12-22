import type { Provenance, UnknownNumber } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';

/** Native scientific records only; public Property DTO/SDK activation is a later contract task. */
export class PropertyError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'UNSUPPORTED_CAPABILITY';
  constructor(code: PropertyError['code'], message: string) { super(message); this.name = 'PropertyError'; this.code = code; }
}
function fail(message: string): never { throw new PropertyError('VALIDATION_FAILED', message); }
function unsupported(message: string): never { throw new PropertyError('UNSUPPORTED_CAPABILITY', message); }
export interface Quantity { readonly value: number; readonly unit: string; readonly basis?: string }
type TemperatureReferenceScale = 'SI' | 'IPTS-1948';
interface UnitDefinition { readonly dimension: string; readonly scale: number; readonly offset: number; readonly basisRequired?: boolean; readonly referenceScale?: TemperatureReferenceScale }
const unit = (dimension: string, scale = 1, offset = 0, basisRequired = false): UnitDefinition => Object.freeze({ dimension, scale, offset, basisRequired });
const temperatureUnit = (dimension: 'absolute-temperature' | 'temperature-difference', referenceScale: TemperatureReferenceScale, offset = 0): UnitDefinition => Object.freeze({ dimension, scale: 1, offset, referenceScale });
/** Unit equations independently verified against NIST SI Temperature and SP330 section4, 2026-12-01.
 * https://www.nist.gov/pml/owm/si-units-temperature
 * https://www.nist.gov/pml/special-publication-330/sp-330-section-4
 * The defining eV/J factor is exact in SI; this adapter uses finite IEEE754 physical quantities.
 */
export const physicalUnits: Readonly<Record<string, UnitDefinition>> = Object.freeze({
  angstrom: unit('length', 1e-10), m: unit('length'), nm: unit('length', 1e-9), um: unit('length', 1e-6), cm: unit('length', 1e-2),
  kg: unit('mass'), g: unit('mass', 1e-3), mol: unit('amount', 1, 0, true), mmol: unit('amount', 1e-3, 0, true),
  K: temperatureUnit('absolute-temperature', 'SI'), degC: temperatureUnit('absolute-temperature', 'SI', 273.15),
  delta_K: temperatureUnit('temperature-difference', 'SI'), delta_degC: temperatureUnit('temperature-difference', 'SI'),
  // Historical coordinates only: scale/offset are within this group, never an SI correction.
  degC_IPTS1948: temperatureUnit('absolute-temperature', 'IPTS-1948'),
  delta_degC_IPTS1948: temperatureUnit('temperature-difference', 'IPTS-1948'),
  Pa: unit('pressure'), kPa: unit('pressure', 1e3), MPa: unit('pressure', 1e6), GPa: unit('pressure', 1e9),
  'kg/m3': unit('density'), 'g/cm3': unit('density', 1e3),
  J: unit('energy', 1, 0, true), eV: unit('energy', 1.602176634e-19, 0, true),
  'J/atom': unit('energy-per-atom', 1, 0, true), 'eV/atom': unit('energy-per-atom', 1.602176634e-19, 0, true),
  'S/m': unit('electrical-conductivity'), 'S/cm': unit('electrical-conductivity', 100), '(μΩ·m)−1': unit('electrical-conductivity', 1e6),
  'ohm*m': unit('electrical-resistivity'), 'ohm*cm': unit('electrical-resistivity', 1e-2), 'mOhm cm': unit('electrical-resistivity', 1e-5),
  'V/K': unit('Seebeck'), 'uV/K': unit('Seebeck', 1e-6), 'W/(m*K)': unit('thermal-conductivity'),
  Hz: unit('frequency'), kHz: unit('frequency', 1e3), '1/m3': unit('number-density'), '1/cm3': unit('number-density', 1e6),
  '1/m': unit('inverse-length'), '1/cm': unit('inverse-length', 100), '1': unit('dimensionless'),
  '1/K': unit('linear-thermal-expansion'),
});
function definition(name: unknown): UnitDefinition {
  if (typeof name !== 'string' || !Object.hasOwn(physicalUnits, name)) return unsupported('Unsupported physical unit');
  return physicalUnits[name];
}
function object(value: unknown, keys: string[], required: string[] = keys): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Expected data object');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !keys.includes(key)) || required.some(key => !Object.hasOwn(data, key))) fail('Unknown or missing field');
  return data;
}
function text(value: unknown, max = 256): asserts value is string { if (typeof value !== 'string' || !value.length || value.length > max) fail('Invalid bounded text'); }
/** Explicit placeholders remain source text, but cannot establish a known condition. */
export function knownConditionText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 &&
    !['unknown', 'unspecified', 'unresolved', 'missing', 'inapplicable'].includes(value.trim().toLowerCase());
}
function identifier(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) fail('Invalid identifier'); }
function finite(value: unknown): asserts value is number { if (typeof value !== 'number' || !Number.isFinite(value)) fail('Expected finite number'); }
function strings(value: unknown, min = 0, max = 128): asserts value is string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail('Invalid string list');
  for (const item of value) text(item, 2048);
  if (new Set(value).size !== value.length) fail('Duplicate string list entry');
}
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
function copied<T>(value: T): T { return freeze(JSON.parse(JSON.stringify(value)) as T); }
function inspect(value: unknown): void { inspectJson(value, { maxBytes: 2 * 1024 * 1024, maxNodes: 40_000, maxArrayLength: 4096, maxDepth: 20, maxProperties: 64 }); }
function quantity(value: unknown): asserts value is Quantity {
  const data = object(value, ['value', 'unit', 'basis'], ['value', 'unit']); finite(data.value);
  const def = definition(data.unit); if (data.basis !== undefined) text(data.basis);
  if (def.basisRequired && !data.basis) fail('Explicit formula/reaction/reference basis required');
  const canonical = data.value * def.scale + def.offset;
  if (!Number.isFinite(canonical)) fail('Physical conversion overflow');
  if (def.offset === 0 && data.value !== 0 && canonical === 0) fail('Physical conversion underflow');
  if (def.dimension === 'absolute-temperature' && def.referenceScale === 'SI' && canonical < 0) fail('Temperature below absolute zero');
}
/** No dimension inference, amount-basis inference, atom-to-reaction conversion or financial arithmetic. */
export function convertQuantity(value: Quantity, targetUnit: string, targetBasis?: string): Quantity {
  inspect(value); quantity(value); const from = definition(value.unit), to = definition(targetUnit);
  if (from.dimension !== to.dimension) fail('Incompatible physical dimensions');
  if (from.referenceScale !== to.referenceScale) unsupported('Temperature reference-scale conversion requires a validated correction model');
  if (targetBasis !== undefined) text(targetBasis);
  const basis = targetBasis ?? value.basis;
  if (basis !== value.basis) fail('A conversion cannot change the declared basis');
  if (value.unit === targetUnit) return freeze({ ...value });
  const numerator = value.value * from.scale + from.offset - to.offset;
  const converted = { value: numerator / to.scale, unit: targetUnit, ...(basis ? { basis } : {}) };
  if (numerator !== 0 && converted.value === 0) fail('Physical conversion underflow');
  quantity(converted); return freeze(converted);
}

export type ConditionKey = 'temperature' | 'pressure' | 'frequency' | 'carrierConcentration' | 'strain' | 'direction' | 'tensorConvention' | 'doping' | 'carrierType' | 'form' | 'measurementMethod' | 'contribution' | 'electricalBoundary';
export interface PropertyConditions {
  readonly temperature?: Quantity; readonly pressure?: Quantity; readonly frequency?: Quantity;
  readonly carrierConcentration?: Quantity; readonly strain?: Quantity;
  readonly direction?: string; readonly tensorConvention?: string; readonly doping?: string; readonly carrierType?: string;
  readonly form?: string; readonly measurementMethod?: string; readonly contribution?: string; readonly electricalBoundary?: string;
}
const conditionDimensions = { temperature: 'absolute-temperature', pressure: 'pressure', frequency: 'frequency', carrierConcentration: 'number-density', strain: 'dimensionless' } as const;
const conditionKeys: ConditionKey[] = ['temperature', 'pressure', 'frequency', 'carrierConcentration', 'strain', 'direction', 'tensorConvention', 'doping', 'carrierType', 'form', 'measurementMethod', 'contribution', 'electricalBoundary'];
const directional: ConditionKey[] = ['temperature', 'direction', 'tensorConvention', 'doping', 'carrierType', 'carrierConcentration', 'form', 'measurementMethod'];
interface PropertyDefinition { readonly dimension: string; readonly requiredConditions: readonly ConditionKey[] }
export const propertyDefinitions: Readonly<Record<string, PropertyDefinition>> = freeze<Record<string, PropertyDefinition>>({
  band_gap: { dimension: 'energy', requiredConditions: ['temperature', 'pressure', 'doping', 'form', 'measurementMethod'] },
  density: { dimension: 'density', requiredConditions: ['temperature', 'pressure', 'form'] },
  electrical_conductivity: { dimension: 'electrical-conductivity', requiredConditions: directional },
  seebeck: { dimension: 'Seebeck', requiredConditions: directional },
  zt: { dimension: 'dimensionless', requiredConditions: [...directional, 'contribution', 'electricalBoundary'] },
  thermal_conductivity: { dimension: 'thermal-conductivity', requiredConditions: ['temperature', 'direction', 'tensorConvention', 'form', 'contribution', 'measurementMethod'] },
  elastic_modulus: { dimension: 'pressure', requiredConditions: ['temperature', 'direction', 'tensorConvention', 'form', 'measurementMethod'] },
  flexural_strength: { dimension: 'pressure', requiredConditions: ['temperature', 'pressure', 'direction', 'tensorConvention', 'form', 'measurementMethod'] },
  total_porosity: { dimension: 'dimensionless', requiredConditions: ['temperature', 'pressure', 'form', 'measurementMethod'] },
  melting_temperature: { dimension: 'absolute-temperature', requiredConditions: ['pressure', 'measurementMethod'] },
  optical_absorption_coefficient: { dimension: 'inverse-length', requiredConditions: ['temperature', 'direction', 'tensorConvention', 'form', 'frequency', 'measurementMethod'] },
  linear_thermal_expansion: { dimension: 'linear-thermal-expansion', requiredConditions: ['temperature', 'direction', 'tensorConvention', 'form', 'measurementMethod'] },
});
function conditions(value: unknown): asserts value is PropertyConditions {
  const data = object(value, conditionKeys, []);
  for (const [key, item] of Object.entries(data)) {
    if (Object.hasOwn(conditionDimensions, key)) {
      quantity(item); const def = definition(item.unit);
      if (def.dimension !== conditionDimensions[key as keyof typeof conditionDimensions]) fail('Wrong condition dimension');
      if (key !== 'strain' && item.value < 0 && def.dimension !== 'absolute-temperature') fail('Negative physical condition');
    } else text(item);
  }
  if (data.direction !== undefined && data.tensorConvention === undefined) fail('Direction requires an explicit coordinate/tensor convention');
}
/** Validate a bounded condition object using the same rules as stored property records. */
export function validatePropertyConditions(value: unknown): asserts value is PropertyConditions {
  inspect(value);
  conditions(value);
}
export type PropertyValue =
  | { readonly kind: 'scalar'; readonly value: UnknownNumber }
  | { readonly kind: 'curve'; readonly axis: { readonly id: 'temperature' | 'pressure' | 'frequency' | 'photon_energy' | 'wavelength'; readonly unit: string; readonly basis?: string }; readonly samples: readonly { readonly x: number; readonly y: UnknownNumber }[]; readonly interpolation: 'none' | 'linear' }
  | { readonly kind: 'artifact'; readonly artifactId: string; readonly hash: string; readonly shape: 'tensor' | 'field'; readonly axes: readonly { readonly id: string; readonly unit: string; readonly length: number }[]; readonly componentConvention: string };
export type PropertyUncertainty =
  | { readonly kind: 'unknown'; readonly reasons: readonly string[] }
  | { readonly kind: 'reported'; readonly minus: number; readonly plus: number; readonly unit: string; readonly description: string; readonly sourceIds: readonly string[] }
  | { readonly kind: 'model_interval'; readonly lower: number; readonly upper: number; readonly unit: string; readonly modelId: string; readonly modelVersion: string; readonly inputIds: readonly string[]; readonly description: string };
export interface PropertyRecord {
  readonly id: string; readonly subject: { readonly kind: 'phase' | 'structure' | 'specimen'; readonly id: string };
  readonly propertyId: string; readonly unit: string; readonly basis?: string; readonly conditions: PropertyConditions;
  readonly method: { readonly id: string; readonly version: string }; readonly value: PropertyValue;
  readonly uncertainty: PropertyUncertainty; readonly provenance: Provenance;
  readonly applicability: { readonly requiredConditions: readonly ConditionKey[]; readonly limitations: readonly string[] };
}
export interface PropertyValidators { validateProvenance(value: unknown): value is Provenance }
function unknownNumber(value: unknown): asserts value is UnknownNumber {
  const data = object(value, ['status', 'value', 'reasons'], ['status']);
  if (data.status === 'known') { object(data, ['status', 'value']); finite(data.value); }
  else { if (!['missing', 'unknown', 'inapplicable'].includes(data.status as string)) fail('Invalid missing-value status'); object(data, ['status', 'reasons']); strings(data.reasons, 1, 64); }
}
function propertyValue(value: unknown, recordUnit: string, basis: string | undefined): asserts value is PropertyValue {
  const data = object(value, ['kind', 'value', 'axis', 'samples', 'interpolation', 'artifactId', 'hash', 'shape', 'axes', 'componentConvention'], ['kind']);
  if (data.kind === 'scalar') { object(data, ['kind', 'value']); unknownNumber(data.value); if (data.value.status === 'known') quantity({ value: data.value.value, unit: recordUnit, ...(basis ? { basis } : {}) }); }
  else if (data.kind === 'curve') {
    object(data, ['kind', 'axis', 'samples', 'interpolation']); const axis = object(data.axis, ['id', 'unit', 'basis'], ['id', 'unit']);
    const dims: Record<string, string> = { temperature: 'absolute-temperature', pressure: 'pressure', frequency: 'frequency', photon_energy: 'energy', wavelength: 'length' };
    if (typeof axis.id !== 'string' || !Object.hasOwn(dims, axis.id) || definition(axis.unit).dimension !== dims[axis.id]) fail('Invalid curve axis');
    if (axis.basis !== undefined) text(axis.basis);
    if (!['none', 'linear'].includes(data.interpolation as string) || !Array.isArray(data.samples) || data.samples.length < 2 || data.samples.length > 4096) fail('Invalid bounded curve');
    let prior = -Infinity; for (const entry of data.samples) { const sample = object(entry, ['x', 'y']); finite(sample.x); if (sample.x <= prior) fail('Curve axis must be strictly increasing'); prior = sample.x;
      if (axis.id !== 'temperature' && (sample.x < 0 || (axis.id === 'wavelength' && sample.x === 0))) fail('Curve coordinate outside supported physical domain');
      quantity({ value: sample.x, unit: axis.unit, ...(axis.basis ? { basis: axis.basis } : {}) }); unknownNumber(sample.y); if (sample.y.status === 'known') quantity({ value: sample.y.value, unit: recordUnit, ...(basis ? { basis } : {}) }); }
  } else if (data.kind === 'artifact') {
    object(data, ['kind', 'artifactId', 'hash', 'shape', 'axes', 'componentConvention']); identifier(data.artifactId); text(data.componentConvention); if (typeof data.hash !== 'string' || !/^[a-f0-9]{64}$/.test(data.hash) || !['tensor', 'field'].includes(data.shape as string)) fail('Invalid typed artifact reference');
    if (!Array.isArray(data.axes) || !data.axes.length || data.axes.length > 4) fail('Invalid artifact axes');
    const ids = new Set(); let components = 1;
    for (const entry of data.axes) { const axis = object(entry, ['id', 'unit', 'length']); text(axis.id); definition(axis.unit); finite(axis.length); if (!Number.isSafeInteger(axis.length) || axis.length < 1 || axis.length > 4096 || ids.has(axis.id)) fail('Invalid artifact axis'); ids.add(axis.id); components *= axis.length; }
    if (components > 1_000_000) throw new PropertyError('RESOURCE_LIMIT', 'Typed artifact component bound');
  } else fail('Unsupported property value shape');
}
function numericValues(value: PropertyValue): number[] { return value.kind === 'scalar' ? value.value.status === 'known' ? [value.value.value] : [] : value.kind === 'curve' ? value.samples.flatMap(s => s.y.status === 'known' ? [s.y.value] : []) : []; }
function uncertainty(value: unknown, record: PropertyRecord): asserts value is PropertyUncertainty {
  const data = object(value, ['kind', 'reasons', 'minus', 'plus', 'unit', 'description', 'sourceIds', 'lower', 'upper', 'modelId', 'modelVersion', 'inputIds'], ['kind']);
  if (data.kind === 'unknown') { object(data, ['kind', 'reasons']); strings(data.reasons, 1, 64); return; }
  text(data.description, 2048); const dimension = definition(record.unit).dimension;
  if (data.kind === 'reported') {
    object(data, ['kind', 'minus', 'plus', 'unit', 'description', 'sourceIds']); finite(data.minus); finite(data.plus); if (data.minus < 0 || data.plus < 0) fail('Negative reported uncertainty');
    const uncertaintyDefinition = definition(data.unit), uncertaintyDimension = uncertaintyDefinition.dimension;
    if (uncertaintyDimension !== (dimension === 'absolute-temperature' ? 'temperature-difference' : dimension)) fail('Uncertainty must have compatible interval units');
    if (uncertaintyDefinition.referenceScale !== definition(record.unit).referenceScale) fail('Uncertainty temperature reference scale differs from record');
    for (const amount of [data.minus, data.plus]) quantity({ value: amount, unit: data.unit, ...(record.basis ? { basis: record.basis } : {}) });
    strings(data.sourceIds, 1, 256); if (data.sourceIds.some(id => !record.provenance.sources.some(source => source.id === id))) fail('Uncertainty source is not linked provenance');
  } else if (data.kind === 'model_interval') {
    object(data, ['kind', 'lower', 'upper', 'unit', 'modelId', 'modelVersion', 'inputIds', 'description']); finite(data.lower); finite(data.upper); if (data.lower > data.upper) fail('Reversed model interval');
    if (data.unit !== record.unit) fail('Model interval must use record unit'); identifier(data.modelId); text(data.modelVersion, 128); strings(data.inputIds, 1, 10000);
    if (!['fitted_model', 'heuristic'].includes(record.provenance.origin) || data.inputIds.some(id => !record.provenance.inputIds.includes(id))) fail('Model interval requires identified derivation inputs and model origin');
    if (data.modelId !== record.method.id || data.modelVersion !== record.method.version) fail('Model interval identity differs from record method');
    const lower = data.lower, upper = data.upper;
    for (const amount of [lower, upper]) quantity({ value: amount, unit: data.unit, ...(record.basis ? { basis: record.basis } : {}) });
    if (numericValues(record.value).some(number => number < lower || number > upper)) fail('Model interval does not contain point estimate');
  } else fail('Unknown uncertainty kind; a cost scenario is not a confidence interval');
}
export function validatePropertyRecord(value: unknown, validators: PropertyValidators): PropertyRecord {
  inspect(value); const data = object(value, ['id', 'subject', 'propertyId', 'unit', 'basis', 'conditions', 'method', 'value', 'uncertainty', 'provenance', 'applicability'], ['id', 'subject', 'propertyId', 'unit', 'conditions', 'method', 'value', 'uncertainty', 'provenance', 'applicability']);
  identifier(data.id); text(data.propertyId); if (!Object.hasOwn(propertyDefinitions, data.propertyId)) unsupported('Unregistered property definition');
  const subject = object(data.subject, ['kind', 'id']); identifier(subject.id); if (!['phase', 'structure', 'specimen'].includes(subject.kind as string)) fail('Invalid property subject');
  const method = object(data.method, ['id', 'version']); identifier(method.id); text(method.version, 128);
  if (!validators.validateProvenance(data.provenance)) fail('Invalid evidence provenance');
  const provenance = data.provenance; if (method.id !== provenance.methodId || method.version !== provenance.methodVersion) fail('Method and provenance disagree');
  if (['experimental', 'first_principles', 'fitted_model'].includes(provenance.origin) && !provenance.sources.length) fail('Scientific origin requires source references');
  for (const source of provenance.sources) { if (!source.url && !source.doi) fail('Source must have URL or DOI'); if (!Number.isFinite(Date.parse(source.retrievedAt))) fail('Invalid source retrieval date'); }
  if (provenance.extraction === 'derived' && !provenance.inputIds.length) fail('Derived property requires input identities');
  if (data.basis !== undefined) text(data.basis);
  const def = definition(data.unit); if (def.dimension !== propertyDefinitions[data.propertyId].dimension) fail('Property dimension and unit disagree');
  quantity({ value: 0, unit: data.unit, ...(data.basis ? { basis: data.basis } : {}) }); conditions(data.conditions); propertyValue(data.value, data.unit as string, data.basis as string | undefined);
  if (!['seebeck','linear_thermal_expansion'].includes(data.propertyId as string) && def.dimension !== 'absolute-temperature' && numericValues(data.value).some(number => number < 0)) fail('Negative value outside supported property domain');
  const app = object(data.applicability, ['requiredConditions', 'limitations']); strings(app.requiredConditions, 0, conditionKeys.length); strings(app.limitations, 0, 128); if (app.requiredConditions.some(key => !conditionKeys.includes(key as ConditionKey))) fail('Unrecognized required condition');
  uncertainty(data.uncertainty, data as unknown as PropertyRecord); return copied(data as unknown as PropertyRecord);
}

export interface PropertyRequest {
  readonly subject: PropertyRecord['subject']; readonly propertyId: string; readonly unit: string; readonly basis?: string;
  readonly conditions: PropertyConditions;
  readonly evidence?: { readonly origins?: readonly Provenance['origin'][]; readonly reviews?: readonly Provenance['review'][]; readonly phaseMatch?: Provenance['phaseMatch'] };
}
export interface ApplicabilityDecision { readonly status: 'applicable' | 'unknown' | 'inapplicable'; readonly reasons: readonly { readonly field: string; readonly status: 'unknown' | 'inapplicable'; readonly message: string }[] }
/** Exact declared-condition matching, with 1e-10 relative/1e-12 absolute conversion tolerance only.
 * This tolerance cannot transfer temperatures, directions, processing forms, or missing evidence.
 */
export function assessPropertyApplicability(record: PropertyRecord, request: PropertyRequest, validators: PropertyValidators): ApplicabilityDecision {
  const property = validatePropertyRecord(record, validators); inspect(request);
  const query = object(request, ['subject', 'propertyId', 'unit', 'basis', 'conditions', 'evidence'], ['subject', 'propertyId', 'unit', 'conditions']);
  const subject = object(query.subject, ['kind', 'id']); identifier(subject.id); if (!['phase', 'structure', 'specimen'].includes(subject.kind as string)) fail('Invalid requested subject'); text(query.propertyId); conditions(query.conditions); definition(query.unit); if (query.basis !== undefined) text(query.basis);
  const reasons: { field: string; status: 'unknown' | 'inapplicable'; message: string }[] = [];
  const add = (field: string, message: string, status: 'unknown' | 'inapplicable' = 'unknown') => reasons.push({ field, status, message });
  if (subject.id !== property.subject.id || subject.kind !== property.subject.kind) add('subject', 'Different subject requires a separately validated transfer model and derived record');
  if (query.propertyId !== property.propertyId) add('propertyId', 'Different physical property', 'inapplicable');
  if (definition(query.unit).dimension !== definition(property.unit).dimension) add('unit', 'Incompatible dimensions', 'inapplicable');
  else if (definition(query.unit).referenceScale !== definition(property.unit).referenceScale) add('unit', 'Temperature reference scales differ; no validated correction model');
  if (query.basis !== property.basis) add('basis', 'Formula/reaction/reference basis mismatch', 'inapplicable');
  const required = new Set<ConditionKey>([...propertyDefinitions[property.propertyId].requiredConditions, ...property.applicability.requiredConditions, ...Object.keys(property.conditions) as ConditionKey[], ...Object.keys(request.conditions) as ConditionKey[]]);
  for (const key of required) {
    const actual = property.conditions[key], wanted = request.conditions[key];
    if (actual === undefined || wanted === undefined) { add('conditions.' + key, 'Condition missing on observation or requested context'); continue; }
    if (typeof actual === 'string' || typeof wanted === 'string') {
      if (!knownConditionText(actual) || !knownConditionText(wanted)) add('conditions.' + key, 'Condition is explicitly unresolved on observation or request');
      else if (actual !== wanted) add('conditions.' + key, 'Condition differs; no implicit applicability transfer');
    }
    else {
      if (actual.basis !== wanted.basis || definition(actual.unit).dimension !== definition(wanted.unit).dimension) { add('conditions.' + key, 'Condition basis/dimension differs'); continue; }
      if (definition(actual.unit).referenceScale !== definition(wanted.unit).referenceScale) { add('conditions.' + key, 'Temperature reference scales differ; no validated correction model'); continue; }
      const a = actual.value * definition(actual.unit).scale + definition(actual.unit).offset, b = wanted.value * definition(wanted.unit).scale + definition(wanted.unit).offset;
      if (Math.abs(a - b) > Math.max(1e-12, Math.max(Math.abs(a), Math.abs(b)) * 1e-10)) add('conditions.' + key, 'Condition differs beyond unit-conversion tolerance');
    }
  }
  if (property.provenance.phaseMatch !== 'exact') add('evidence.phaseMatch', 'Observation phase match is not exact', property.provenance.phaseMatch === 'incompatible' ? 'inapplicable' : 'unknown');
  if (request.evidence) {
    const evidence = object(request.evidence, ['origins', 'reviews', 'phaseMatch'], []);
    if (evidence.origins !== undefined) { strings(evidence.origins, 1, 6); if (evidence.origins.some(item => !['experimental', 'first_principles', 'fitted_model', 'heuristic', 'user_input', 'synthetic_fixture'].includes(item))) fail('Unknown requested evidence origin'); if (!evidence.origins.includes(property.provenance.origin)) add('evidence.origin', 'Evidence origin does not match requested class'); }
    if (evidence.reviews !== undefined) { strings(evidence.reviews, 1, 4); if (evidence.reviews.some(item => !['unreviewed', 'validated_schema', 'reviewed_source', 'independently_tested'].includes(item))) fail('Unknown requested review'); if (!evidence.reviews.includes(property.provenance.review)) add('evidence.review', 'Evidence review does not match requested class'); }
    if (evidence.phaseMatch !== undefined && !['exact', 'composition_only', 'unresolved', 'incompatible'].includes(evidence.phaseMatch as string)) fail('Unknown requested phase match');
    if (evidence.phaseMatch !== undefined && evidence.phaseMatch !== property.provenance.phaseMatch) add('evidence.phaseMatch', 'Requested phase match differs');
  }
  if (property.value.kind === 'scalar' && property.value.value.status !== 'known') add('value', 'Property value is ' + property.value.value.status);
  if (property.value.kind === 'curve' && !property.value.samples.some(sample => sample.y.status === 'known')) add('value', 'Curve contains no known numeric sample');
  return freeze({ status: reasons.some(r => r.status === 'inapplicable') ? 'inapplicable' : reasons.length ? 'unknown' : 'applicable', reasons });
}
/** Preserves every record; no averaging, source preference or disagreement suppression. */
export function retainPropertyObservations(values: readonly unknown[], validators: PropertyValidators): readonly PropertyRecord[] {
  inspect(values); if (!Array.isArray(values) || values.length > 1024) throw new PropertyError('RESOURCE_LIMIT', 'Observation count bound');
  const records = values.map(value => validatePropertyRecord(value, validators)); if (new Set(records.map(record => record.id)).size !== records.length) fail('Duplicate observation identity'); return freeze(records);
}
/** Scalar access never reduces a tensor/field or guesses a curve point. */
export function scalarPropertyValue(record: PropertyRecord, validators: PropertyValidators): UnknownNumber {
  const property = validatePropertyRecord(record, validators);
  return property.value.kind === 'scalar' ? property.value.value : freeze({ status: 'unknown', reasons: ['An explicit curve sample or named tensor/field reduction method is required'] });
}
