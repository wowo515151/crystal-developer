import { inspectJson } from '../../contracts/src/json.ts';
import { knownConditionText } from '../../core/src/properties.ts';
import { canonical, freeze, parseJSON } from '../../imports/src/json.ts';
import { compositionDescriptorNames, compositionDescriptorProfileSHA256 } from './composition-descriptors.ts';
export { canonical, freeze };
export const modelLimits = Object.freeze({ manifestBytes: 131072, coefficientBytes: 2097152, tableBytes: 131072, features: 128, outputs: 8, batch: 16, work: 1000000, elements: 118, tableFields: 32 });
export class ModelError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'UNSUPPORTED_MODEL' | 'MODEL_NOT_ADMITTED' | 'INTEGRITY_MISMATCH'; readonly field: string;
  constructor(code: ModelError['code'], field: string) { super('Native model request rejected'); this.name = 'ModelError'; this.code = code; this.field = field; }
}
export function reject(field: string, code: ModelError['code'] = 'VALIDATION_FAILED'): never { throw new ModelError(code, field); }
export function obj(value: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('object'); const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !keys.includes(key)) || keys.some(key => !optional.includes(key) && !Object.hasOwn(data, key))) reject('fields'); return data;
}
export function txt(value: unknown, field: string, max = 160): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > max) reject(field); }
export function identifier(value: unknown): asserts value is string { txt(value, 'id'); if (!/^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/.test(value)) reject('id'); }
export function digest(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) reject('sha256'); }
export function finite(value: unknown, field = 'number'): asserts value is number { if (typeof value !== 'number' || !Number.isFinite(value)) reject(field); }
export function integer(value: unknown, min: number, max: number): asserts value is number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) reject('integer', 'RESOURCE_LIMIT'); }
export function arr(value: unknown, min: number, max: number): asserts value is unknown[] { if (!Array.isArray(value)) reject('array'); if (value.length < min || value.length > max) reject('array', 'RESOURCE_LIMIT'); }
export function uniqueTexts(value: unknown, max: number): asserts value is string[] { arr(value, 0, max); for (const item of value) txt(item, 'texts'); if (new Set(value).size !== value.length) reject('duplicate'); }
export function member<T extends string>(value: unknown, choices: readonly T[], field: string): asserts value is T { if (!choices.includes(value as T)) reject(field, 'UNSUPPORTED_MODEL'); }
export function bounded(value: unknown, bytes: number): void { inspectJson(value, { maxBytes: bytes, maxDepth: 32, maxNodes: 100000, maxArrayLength: 10000, maxProperties: 256 }); }
export function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
export function textBytes(text: string, max: number): number {
  if (typeof text !== 'string') reject('text'); if (text.length > max) reject('text', 'RESOURCE_LIMIT'); let bytes = 0;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c < 128) bytes++; else if (c < 2048) bytes += 2; else if (c >= 0xd800 && c <= 0xdbff && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; } else bytes += 3; if (bytes > max) reject('text', 'RESOURCE_LIMIT'); } return bytes;
}
export function decode(text: string, maxBytes: number): unknown {
  textBytes(text, maxBytes);
  // Reuse the first-party duplicate-key/Unicode/lexical bounds parser. Its global cap is 2MiB.
  const value = parseJSON(text); bounded(value, maxBytes); return value;
}
export const metricUnits = Object.freeze({ band_gap_fundamental: 'eV', band_gap_direct_allowed: 'eV', formation_energy: 'eV/atom', energy_above_hull: 'eV/atom', absorption: '1/m', predicted_slme: '1',
  slme: '1', seebeck: 'V/K', electrical_conductivity: 'S/m', kappa_total: 'W/(m*K)', kappa_e: 'W/(m*K)', kappa_l: 'W/(m*K)', power_factor: 'W/(m*K^2)', zt: '1', equilibrium_volume: 'angstrom^3/atom', mass_per_atom: 'kg/atom', density: 'kg/m3', bulk_modulus: 'Pa', shear_modulus: 'Pa', young_modulus: 'Pa', specific_stiffness: 'Pa*m3/kg', eqe: '1', responsivity: 'A/W', photocurrent: 'A', noise_current: 'A/sqrt(Hz)', nep: 'W/sqrt(Hz)', detectivity: 'cm*sqrt(Hz)/W' });
export type Metric = keyof typeof metricUnits;
export type Geometry = 'not_used' | 'hypothetical_unrelaxed' | 'model_relaxed' | 'dft_relaxed' | 'experimental';
export type Condition = 'temperatureK' | 'pressurePa' | 'carrierConcentrationM3' | 'photonEnergyEV' | 'thicknessM' | 'areaM2' | 'biasV' | 'bandwidthHz';
export const conditions: readonly Condition[] = ['temperatureK', 'pressurePa', 'carrierConcentrationM3', 'photonEnergyEV', 'thicknessM', 'areaM2', 'biasV', 'bandwidthHz'];
export const conditionUnits: Readonly<Record<Condition, string>> = Object.freeze({ temperatureK: 'K', pressurePa: 'Pa', carrierConcentrationM3: '1/m3', photonEnergyEV: 'eV', thicknessM: 'm', areaM2: 'm2', biasV: 'V', bandwidthHz: 'Hz' });
export const STATIC_TREATMENT = 'static-electronic-calculation-no-temperature-model' as const;
// Eligibility categories only, not source mappings or permission to admit a teacher/model.
export const staticMetrics: readonly Metric[] = Object.freeze(['band_gap_fundamental', 'formation_energy', 'energy_above_hull', 'equilibrium_volume', 'density', 'bulk_modulus', 'shear_modulus'] as const);
export const contextKeys = ['form', 'direction', 'tensorConvention', 'carrierType', 'dopingModel', 'electricalBoundary', 'measurementMethod', 'spectrumSHA256', 'averaging', 'relaxationTimeModel', 'thermodynamicTreatment',
  'energyCorrectionId', 'energyCorrectionVersion', 'competingPhaseSetId', 'competingPhaseSetVersion', 'competingPhaseSetSHA256', 'competingPhaseCoverageSHA256'] as const;
export type ContextKey = typeof contextKeys[number];
/** Labels share property-condition placeholder handling. Opaque identities retain
 * their existing checks; text is never trimmed or rewritten in stored evidence. */
export function knownModelContext(key: string, value: string): boolean {
  if (['energyCorrectionId', 'energyCorrectionVersion', 'competingPhaseSetId', 'competingPhaseSetVersion',
    'spectrumSHA256', 'competingPhaseSetSHA256', 'competingPhaseCoverageSHA256'].includes(key))
    return !['unknown', 'unspecified', 'unresolved'].includes(value.toLowerCase());
  return knownConditionText(value);
}
export interface Interval { min: number; max: number }
export function interval(value: unknown): asserts value is Interval { const data = obj(value, ['min', 'max']); finite(data.min); finite(data.max); if (data.min > data.max) reject('interval'); }
export type Feature = { id: string; kind: 'element_mean' | 'element_min' | 'element_max'; field: string; unit: string } | { id: string; kind: 'condition'; field: Condition; unit: string } | { id: string; kind: 'cell_volume'; unit: 'angstrom^3' } | { id: string; kind: 'composition_descriptor'; field: string; unit: '1' };
export interface Features { id: string; version: string; sha256: string; tableSHA256: string | null; compositionProfileSHA256?: string; specs: Feature[]; means: number[]; scales: number[]; missing: 'abstain' }
export interface ModelOutput { id: string; metric: Metric; unit: string; target: string; methodId: string; methodVersion: string; bounds: Interval; uncertainty: { kind: 'unknown'; reasons: string[] } | { kind: 'empirical-interval'; minus: number; plus: number; calibrationSHA256: string; coverage: number; scope: 'held-out-marginal' } }
export interface CompositionConstraints { requiredElements: string[]; minimumElements: number; maximumElements: number }
export interface ModelManifest {
  schemaVersion: 1; id: string; version: string; format: 'affine-f64-v1' | 'rbf-landmark-native-f64-v1'; purpose: 'synthetic-fixture' | 'candidate-prediction';
  coefficients: { sha256: string; bytes: number }; features: Features;
  domain: { elements: string[]; compositionConstraints?: CompositionConstraints; prototypeIds: string[]; subject: 'composition' | 'structure'; geometry: Geometry[]; conditionBounds: Partial<Record<Condition, Interval>>; context: Partial<Record<ContextKey, string>>; featureBounds: Interval[]; limitation: string };
  outputs: ModelOutput[];
  training: { datasets: { id: string; version: string; sha256: string; targetKind: 'computed-method-specific' | 'experimental-source-qualified' | 'synthetic-fixture'; rightsSHA256: string }[];
    split: { sha256: string; grouping: ['chemistry', 'prototype', 'near-duplicate']; partitions: { training: { sha256: string; count: number }; selection: { sha256: string; count: number }; calibration: { sha256: string; count: number }; evaluation: { sha256: string; count: number } } } };
  rights: { data: 'permitted' | 'unknown'; coefficients: 'permitted' | 'unknown'; descriptors: 'permitted' | 'unknown'; references: 'permitted' | 'unknown'; noticeSHA256: string };
  validationReceiptSHA256: string; maxBatch: number; maxWork: number;
}
export const validationRoles = ['training', 'selection', 'calibration', 'evaluation'] as const;
export type ValidationRole = typeof validationRoles[number];
export type MarginalProfile = 'chemistry-held-out-v1' | 'source-family-held-out-v1';
export interface PopulationV2 { materials: number; compositions: number; observations: number; groups: number }
export interface ValidationBindingV2 {
  profile: MarginalProfile; procedureId: string; validationPlanSHA256: string; criteriaSHA256: string; policySHA256: string;
  membershipSHA256: string; groupDefinitionsSHA256: string; targetMappingSHA256: string; sourceSHA256s: string[];
}
export interface SplitV2 extends ValidationBindingV2 { sha256: string; partitions: Record<ValidationRole, { sha256: string; population: PopulationV2 }> }
export interface EmpiricalIntervalV2 { kind: 'empirical-interval-v2'; minus: number; plus: number; calibrationSHA256: string;
  nominalCoverage: number; observedCoverage: number; minimumCoverage: number; scope: 'empirical-supported-composition' }
export interface ModelOutputV2 extends Omit<ModelOutput, 'uncertainty'> { uncertainty: { kind: 'unknown'; reasons: string[] } | EmpiricalIntervalV2 }
export interface ModelManifestV2 extends Omit<ModelManifest, 'schemaVersion' | 'training' | 'outputs'> {
  schemaVersion: 2; outputs: ModelOutputV2[]; training: { datasets: ModelManifest['training']['datasets']; split: SplitV2 };
}
export type AnyModelManifest = ModelManifest | ModelManifestV2;
export function populationV2(raw: unknown): asserts raw is PopulationV2 {
  const data = obj(raw, ['materials', 'compositions', 'observations', 'groups']);
  for (const value of Object.values(data)) integer(value, 0, 10000000);
  if ((data.compositions as number) > (data.materials as number) || (data.groups as number) > (data.materials as number)
      || (data.observations as number) < (data.materials as number)
      || data.materials === 0 && Object.values(data).some(value => value !== 0)) reject('v2.population');
}
export function validationBindingV2(raw: unknown): asserts raw is ValidationBindingV2 {
  const data = obj(raw, ['profile', 'procedureId', 'validationPlanSHA256', 'criteriaSHA256', 'policySHA256', 'membershipSHA256', 'groupDefinitionsSHA256', 'targetMappingSHA256', 'sourceSHA256s']);
  member(data.profile, ['chemistry-held-out-v1', 'source-family-held-out-v1'], 'v2.profile'); identifier(data.procedureId);
  for (const key of ['validationPlanSHA256', 'criteriaSHA256', 'policySHA256', 'membershipSHA256', 'groupDefinitionsSHA256', 'targetMappingSHA256']) digest(data[key]);
  uniqueTexts(data.sourceSHA256s, 16); if (!data.sourceSHA256s.length) reject('v2.sources'); for (const value of data.sourceSHA256s) digest(value);
}
export function splitV2Content(split: SplitV2): Omit<SplitV2, 'sha256'> { const { sha256: _sha, ...content } = split; return content; }
export function splitBindingV2(split: SplitV2): ValidationBindingV2 { const { sha256: _sha, partitions: _partitions, ...binding } = split; return binding; }
export function parseManifest(raw: ModelManifest): Readonly<ModelManifest>;
export function parseManifest(raw: ModelManifestV2): Readonly<ModelManifestV2>;
export function parseManifest(raw: unknown): Readonly<AnyModelManifest>;
export function parseManifest(raw: unknown): Readonly<AnyModelManifest> {
  bounded(raw, modelLimits.manifestBytes); const data = obj(raw, ['schemaVersion', 'id', 'version', 'format', 'purpose', 'coefficients', 'features', 'domain', 'outputs', 'training', 'rights', 'validationReceiptSHA256', 'maxBatch', 'maxWork']);
  if ((data.schemaVersion !== 1 && data.schemaVersion !== 2) || !['affine-f64-v1', 'rbf-landmark-native-f64-v1'].includes(data.format as string)) reject('schemaVersion.format', 'UNSUPPORTED_MODEL'); identifier(data.id); txt(data.version, 'version'); member(data.purpose, ['synthetic-fixture', 'candidate-prediction'], 'purpose');
  const coefficients = obj(data.coefficients, ['sha256', 'bytes']); digest(coefficients.sha256); integer(coefficients.bytes, 1, modelLimits.coefficientBytes);
  const features = obj(data.features, ['id', 'version', 'sha256', 'tableSHA256', 'compositionProfileSHA256', 'specs', 'means', 'scales', 'missing'], ['compositionProfileSHA256']); identifier(features.id); txt(features.version, 'feature.version'); digest(features.sha256); if (features.tableSHA256 !== null) digest(features.tableSHA256); if (features.missing !== 'abstain') reject('features.missing', 'UNSUPPORTED_MODEL');
  arr(features.specs, 1, modelLimits.features); const ids = new Set<string>();
  for (const raw of features.specs) { const f = obj(raw, ['id', 'kind', 'field', 'unit'], ['field']); identifier(f.id); if (ids.has(f.id)) reject('feature.id'); ids.add(f.id); txt(f.unit, 'feature.unit', 64); member(f.kind, ['element_mean', 'element_min', 'element_max', 'condition', 'cell_volume', 'composition_descriptor'], 'feature.kind');
    if (f.kind === 'cell_volume') { if (f.field !== undefined || f.unit !== 'angstrom^3') reject('feature.cellVolume'); } else { txt(f.field, 'feature.field'); if (f.kind === 'condition') member(f.field, conditions, 'feature.condition'); else if (f.kind === 'composition_descriptor') { member(f.field, compositionDescriptorNames, 'feature.compositionDescriptor'); if (f.unit !== '1') reject('feature.compositionDescriptorUnit'); } else if (features.tableSHA256 === null) reject('feature.table'); }
  }
  const compositionSpecs = (features.specs as Feature[]).filter(spec => spec.kind === 'composition_descriptor');
  if (compositionSpecs.length) {
    if (features.compositionProfileSHA256 !== compositionDescriptorProfileSHA256
        || canonical(compositionSpecs.map(spec => 'field' in spec ? spec.field : undefined)) !== canonical(compositionDescriptorNames)) reject('features.compositionDescriptorProfileOrder');
  } else if (Object.hasOwn(features, 'compositionProfileSHA256')) reject('features.unusedCompositionProfile');
  for (const name of ['means', 'scales'] as const) { arr(features[name], features.specs.length, features.specs.length); for (const value of features[name]) { finite(value); if (name === 'scales' && value <= 0) reject('features.scale'); } }
  const domain = obj(data.domain, ['elements', 'compositionConstraints', 'prototypeIds', 'subject', 'geometry', 'conditionBounds', 'context', 'featureBounds', 'limitation'], ['compositionConstraints']); uniqueTexts(domain.elements, 118); if (!(domain.elements as string[]).length || (domain.elements as string[]).some(e => !/^[A-Z][a-z]?$/.test(e))) reject('domain.elements'); uniqueTexts(domain.prototypeIds, 64); member(domain.subject, ['composition', 'structure'], 'domain.subject'); uniqueTexts(domain.geometry, 5); if (!(domain.geometry as string[]).length) reject('domain.geometry'); for (const g of domain.geometry as string[]) member(g, ['not_used', 'hypothetical_unrelaxed', 'model_relaxed', 'dft_relaxed', 'experimental'], 'domain.geometry'); txt(domain.limitation, 'domain.limitation', 2048);
  if (Object.hasOwn(domain, 'compositionConstraints')) {
    const constraints = obj(domain.compositionConstraints, ['requiredElements', 'minimumElements', 'maximumElements']);
    uniqueTexts(constraints.requiredElements, (domain.elements as string[]).length);
    integer(constraints.minimumElements, 1, (domain.elements as string[]).length);
    integer(constraints.maximumElements, 1, (domain.elements as string[]).length);
    if ((constraints.requiredElements as string[]).some(element => !(domain.elements as string[]).includes(element))
        || (constraints.requiredElements as string[]).length > constraints.minimumElements
        || constraints.minimumElements > constraints.maximumElements) reject('domain.compositionConstraints');
  }
  if (domain.subject === 'composition' && ((domain.geometry as string[]).some(g => g !== 'not_used') || features.specs.some(f => (f as Feature).kind === 'cell_volume'))) reject('domain.compositionGeometry');
  const bounds = obj(domain.conditionBounds, conditions, conditions); for (const value of Object.values(bounds)) interval(value); arr(domain.featureBounds, features.specs.length, features.specs.length); for (const value of domain.featureBounds) interval(value);
  const context = obj(domain.context, contextKeys, contextKeys); for (const [key, value] of Object.entries(context)) { txt(value, 'context', 256); if (!knownModelContext(key, value)) reject('context.unknown'); if (['spectrumSHA256', 'competingPhaseSetSHA256', 'competingPhaseCoverageSHA256'].includes(key)) digest(value); }
  if (context.thermodynamicTreatment !== undefined && context.thermodynamicTreatment !== STATIC_TREATMENT) reject('context.thermodynamicTreatment', 'UNSUPPORTED_MODEL');
  const isStatic = context.thermodynamicTreatment === STATIC_TREATMENT;
  if (data.schemaVersion === 2 && (!isStatic || domain.subject !== 'composition' || (domain.prototypeIds as string[]).length !== 0)) reject('v2.staticCompositionScope', 'UNSUPPORTED_MODEL');
  if (isStatic && (bounds.temperatureK !== undefined || (features.specs as Feature[]).some(feature => feature.kind === 'condition' && feature.field === 'temperatureK'))) reject('static.temperature');
  if (domain.subject === 'structure' && !(domain.prototypeIds as string[]).length) reject('domain.prototype');
  for (const spec of features.specs as Feature[]) if (spec.kind === 'condition' && (bounds[spec.field] === undefined || spec.unit !== conditionUnits[spec.field])) reject('feature.conditionRangeUnit');
  arr(data.outputs, 1, modelLimits.outputs); const outputIds = new Set<string>();
  for (const raw of data.outputs) { const output = obj(raw, ['id', 'metric', 'unit', 'target', 'methodId', 'methodVersion', 'bounds', 'uncertainty']); identifier(output.id); if (outputIds.has(output.id)) reject('output.id'); outputIds.add(output.id); member(output.metric, Object.keys(metricUnits) as Metric[], 'output.metric'); if (output.unit !== metricUnits[output.metric]) reject('output.unit'); txt(output.target, 'output.target', 2048); identifier(output.methodId); txt(output.methodVersion, 'method.version'); interval(output.bounds);
    if (!['formation_energy', 'seebeck'].includes(output.metric) && output.bounds.min < 0 || ['predicted_slme', 'eqe'].includes(output.metric) && output.bounds.max > 1) reject('output.physicalBounds');
    if (['density', 'equilibrium_volume', 'mass_per_atom', 'bulk_modulus', 'shear_modulus', 'young_modulus', 'specific_stiffness'].includes(output.metric) && output.bounds.min <= 0) reject('output.positiveBounds');
    if ((!isStatic && bounds.temperatureK === undefined) || context.measurementMethod === undefined || context.form === undefined) reject('output.context');
    if (isStatic && !staticMetrics.includes(output.metric)) reject('output.staticMetric', 'UNSUPPORTED_MODEL');
    if (['seebeck', 'electrical_conductivity', 'kappa_total', 'kappa_e', 'kappa_l'].includes(output.metric) && ['direction', 'tensorConvention', 'carrierType', 'dopingModel'].some(key => context[key] === undefined)) reject('output.transportContext');
    if (output.metric === 'predicted_slme' && (bounds.thicknessM === undefined || context.spectrumSHA256 === undefined || context.direction === undefined)) reject('output.slmeContext');
    if (output.metric === 'energy_above_hull') {
      if (!isStatic || context.energyCorrectionId === undefined || context.energyCorrectionVersion === undefined
          || context.competingPhaseSetId === undefined || context.competingPhaseSetVersion === undefined
          || context.competingPhaseSetSHA256 === undefined || context.competingPhaseCoverageSHA256 === undefined) reject('output.ehullReferenceContext', 'UNSUPPORTED_MODEL');
      identifier(context.energyCorrectionId); txt(context.energyCorrectionVersion, 'context.energyCorrectionVersion');
      identifier(context.competingPhaseSetId); txt(context.competingPhaseSetVersion, 'context.competingPhaseSetVersion');
    }
    const intervalFields = data.schemaVersion === 1 ? ['coverage'] : ['nominalCoverage', 'observedCoverage', 'minimumCoverage'];
    const u = obj(output.uncertainty, ['kind', 'reasons', 'minus', 'plus', 'calibrationSHA256', ...intervalFields, 'scope'], ['reasons', 'minus', 'plus', 'calibrationSHA256', ...intervalFields, 'scope']);
    if (u.kind === 'unknown') { obj(u, ['kind', 'reasons']); uniqueTexts(u.reasons, 32); if (!(u.reasons as string[]).length) reject('uncertainty.reasons'); }
    else if (data.schemaVersion === 1) { obj(u, ['kind', 'minus', 'plus', 'calibrationSHA256', 'coverage', 'scope']); if (u.kind !== 'empirical-interval' || u.scope !== 'held-out-marginal') reject('uncertainty.kind', 'UNSUPPORTED_MODEL'); finite(u.minus); finite(u.plus); finite(u.coverage); if (u.minus < 0 || u.plus < 0 || u.coverage <= 0 || u.coverage >= 1) reject('uncertainty'); digest(u.calibrationSHA256); }
    else {
      obj(u, ['kind', 'minus', 'plus', 'calibrationSHA256', 'nominalCoverage', 'observedCoverage', 'minimumCoverage', 'scope']);
      if (u.kind !== 'empirical-interval-v2' || u.scope !== 'empirical-supported-composition') reject('v2.uncertaintyScope', 'UNSUPPORTED_MODEL');
      finite(u.minus); finite(u.plus); if (u.minus < 0 || u.plus < 0) reject('v2.interval'); digest(u.calibrationSHA256);
      for (const key of ['nominalCoverage', 'observedCoverage', 'minimumCoverage']) { finite(u[key]); if ((u[key] as number) < 0 || (u[key] as number) > 1) reject('v2.coverage'); }
      if (u.nominalCoverage === 0 || u.nominalCoverage === 1 || u.minimumCoverage === 0 || (u.observedCoverage as number) < (u.minimumCoverage as number)) reject('v2.coverage');
    }
  }
  const training = obj(data.training, ['datasets', 'split']); arr(training.datasets, 1, 16); const datasets = new Set<string>(); for (const value of training.datasets) { const d = obj(value, ['id', 'version', 'sha256', 'targetKind', 'rightsSHA256']); identifier(d.id); txt(d.version, 'dataset.version'); digest(d.sha256); digest(d.rightsSHA256); member(d.targetKind, ['computed-method-specific', 'experimental-source-qualified', 'synthetic-fixture'], 'training.targetKind'); if (datasets.has(d.id + '@' + d.version)) reject('dataset.duplicate'); datasets.add(d.id + '@' + d.version); }
  if (isStatic && training.datasets.some(value => (value as ModelManifest['training']['datasets'][number]).targetKind !== (data.purpose === 'synthetic-fixture' ? 'synthetic-fixture' : 'computed-method-specific'))) reject('static.trainingTargetKind');
  if (data.schemaVersion === 1) {
    const split = obj(training.split, ['sha256', 'grouping', 'partitions']); digest(split.sha256); if (canonical(split.grouping) !== '["chemistry","prototype","near-duplicate"]') reject('split.grouping'); const partitions = obj(split.partitions, ['training', 'selection', 'calibration', 'evaluation']), hashes = new Set<string>();
    for (const raw of Object.values(partitions)) { const p = obj(raw, ['sha256', 'count']); digest(p.sha256); integer(p.count, 1, 10000000); if (hashes.has(p.sha256)) reject('split.partitionHash'); hashes.add(p.sha256); }
  } else {
    const split = obj(training.split, ['sha256', 'profile', 'procedureId', 'validationPlanSHA256', 'criteriaSHA256', 'policySHA256', 'membershipSHA256', 'groupDefinitionsSHA256', 'targetMappingSHA256', 'sourceSHA256s', 'partitions']);
    digest(split.sha256); const { sha256: _sha, partitions: _parts, ...binding } = split; validationBindingV2(binding);
    const partitions = obj(split.partitions, validationRoles), hashes = new Set<string>();
    for (const raw of Object.values(partitions)) { const p = obj(raw, ['sha256', 'population']); digest(p.sha256); populationV2(p.population); if (hashes.has(p.sha256)) reject('v2.partitionHash'); hashes.add(p.sha256); }
  }
  const rights = obj(data.rights, ['data', 'coefficients', 'descriptors', 'references', 'noticeSHA256']); for (const name of ['data', 'coefficients', 'descriptors', 'references']) member(rights[name], ['permitted', 'unknown'], 'rights'); digest(rights.noticeSHA256); digest(data.validationReceiptSHA256); integer(data.maxBatch, 1, modelLimits.batch); integer(data.maxWork, 1, modelLimits.work);
  return freeze(clone(raw as AnyModelManifest));
}
export function featureContent(features: Features): Omit<Features, 'sha256'> { const { sha256: _hash, ...content } = features; return content; }
