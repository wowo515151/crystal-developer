import { inspectJson } from '../../contracts/src/json.ts';
import { assessPropertyApplicability, convertQuantity, knownConditionText, validatePropertyConditions, validatePropertyRecord,
  type PropertyConditions, type PropertyRecord, type PropertyValidators, type Quantity } from '../../core/src/properties.ts';

type Status = 'pass' | 'fail' | 'unknown';
type Interval = readonly [number, number];
interface Gate { readonly status: Status; readonly reasons: readonly string[]; readonly nominal: number | null; readonly bounds: Interval | null }
interface Metric { readonly conditions: PropertyConditions; readonly evidence: PropertyRecord | null }
export interface StructuralCeramicRequest {
  readonly schemaVersion: 1; readonly subject: PropertyRecord['subject'];
  readonly context: { readonly temperature: Quantity; readonly pressure: Quantity; readonly form: string; readonly direction: string; readonly tensorConvention: string };
  readonly strength: Metric; readonly porosity: Metric; readonly modulus: Metric; readonly density: Metric;
  readonly limits: { readonly minFlexuralStrength: Quantity; readonly maxTotalPorosity: Quantity; readonly minSpecificStiffness: number };
  readonly uncertaintyPolicy: 'nominal' | 'require-bounds';
}
function fail(field: string): never { throw Object.assign(Error('Structural ceramic screen rejected: ' + field), { code: 'VALIDATION_FAILED' }); }
function object(value: unknown, keys: readonly string[]): asserts value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      !keys.every(key => Object.hasOwn(value, key))) fail('fields');
}
function numeric(value: unknown, positive = false): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || (positive ? value <= 0 : value < 0)) fail('number');
}
function quantity(value: Quantity, unit: string, positive = false): number {
  object(value, ['value','unit']); numeric(value.value, positive);
  const n = convertQuantity(value, unit); if (n.basis) fail('basis'); numeric(n.value, positive); return n.value;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child); Object.freeze(value);
  } return value;
}
function same(a: Quantity | string | undefined, b: Quantity | string | undefined): boolean {
  if (typeof a === 'string' || typeof b === 'string') return typeof a === 'string' && a === b && knownConditionText(a);
  if (!a || !b || a.basis !== b.basis) return false;
  try { const n = convertQuantity(a, b.unit).value; return Math.abs(n - b.value) <= Math.max(1e-12, Math.abs(b.value) * 1e-10); } catch { return false; }
}
function interval(record: PropertyRecord, unit: string): Interval | null {
  const u = record.uncertainty;
  if (u.kind === 'unknown' || record.value.kind !== 'scalar' || record.value.value.status !== 'known') return null;
  if (u.kind === 'model_interval') return [convertQuantity({ value: u.lower, unit: u.unit }, unit).value,
    convertQuantity({ value: u.upper, unit: u.unit }, unit).value];
  const center = convertQuantity({ value: record.value.value.value, unit: record.unit }, u.unit).value;
  return [convertQuantity({ value: center - u.minus, unit: u.unit }, unit).value,
    convertQuantity({ value: center + u.plus, unit: u.unit }, unit).value];
}
const unknown = (...reasons: string[]): Gate => ({ status: 'unknown', reasons, nominal: null, bounds: null });
/** Conditional screen of declared, same-specimen evidence. No strength is inferred from stiffness. */
export function assessStructuralCeramic(raw: unknown, validators: PropertyValidators) {
  inspectJson(raw, { maxBytes: 128 * 1024, maxDepth: 24, maxNodes: 4096, maxArrayLength: 128, maxProperties: 64 });
  const input = freeze(JSON.parse(JSON.stringify(raw))) as StructuralCeramicRequest;
  object(input, ['schemaVersion','subject','context','strength','porosity','modulus','density','limits','uncertaintyPolicy']);
  if (input.schemaVersion !== 1 || !['nominal','require-bounds'].includes(input.uncertaintyPolicy)) fail('version or uncertainty policy');
  object(input.subject, ['kind','id']);
  if (input.subject.kind !== 'specimen' || typeof input.subject.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(input.subject.id)) fail('specimen');
  const c = input.context;
  object(c, ['temperature','pressure','form','direction','tensorConvention']);
  validatePropertyConditions(c);
  for (const key of ['form','direction','tensorConvention'] as const) if (!knownConditionText(c[key])) fail('context');
  object(input.limits, ['minFlexuralStrength','maxTotalPorosity','minSpecificStiffness']);
  const minStrength = quantity(input.limits.minFlexuralStrength, 'Pa', true);
  const maxPorosity = quantity(input.limits.maxTotalPorosity, '1'); if (maxPorosity > 1) fail('porosity limit');
  const minSpecific = input.limits.minSpecificStiffness; numeric(minSpecific, true);
  const evaluate = (metric: Metric, propertyId: string, unit: string, directional: boolean): Gate => {
    object(metric, ['conditions','evidence']); validatePropertyConditions(metric.conditions);
    const keys = directional ? ['temperature','pressure','form','direction','tensorConvention','measurementMethod'] :
      ['temperature','pressure','form','measurementMethod'];
    if (Object.keys(metric.conditions).some(key => !keys.includes(key))) return unknown('UNSUPPORTED_CONDITION');
    const common = directional ? ['temperature','pressure','form','direction','tensorConvention'] : ['temperature','pressure','form'];
    for (const key of common as (keyof PropertyConditions)[]) if (!same(c[key as keyof typeof c], metric.conditions[key])) return unknown('OPERATING_CONTEXT_MISMATCH');
    if (!knownConditionText(metric.conditions.measurementMethod)) return unknown('MEASUREMENT_METHOD_REQUIRED');
    if (metric.evidence === null) return unknown('EVIDENCE_MISSING');
    const record = validatePropertyRecord(metric.evidence, validators);
    if (!record.provenance.sources.length) return unknown('SOURCE_REFERENCE_REQUIRED');
    const decision = assessPropertyApplicability(record, { subject: input.subject, propertyId, unit, conditions: metric.conditions,
      evidence: { origins: ['experimental','first_principles','fitted_model','synthetic_fixture'], reviews: ['reviewed_source','independently_tested'], phaseMatch: 'exact' } }, validators);
    if (decision.status !== 'applicable') return unknown(...decision.reasons.map(r => r.field + ': ' + r.message));
    if (record.value.kind !== 'scalar' || record.value.value.status !== 'known') return unknown('KNOWN_SCALAR_REQUIRED');
    const nominal = convertQuantity({ value: record.value.value.value, unit: record.unit, ...(record.basis ? { basis: record.basis } : {}) }, unit);
    if (nominal.basis) return unknown('UNSUPPORTED_BASIS');
    const bounds = interval(record, unit);
    const inDomain = (v: number) => Number.isFinite(v) && (propertyId === 'total_porosity' ? v >= 0 && v <= 1 : v > 0);
    if (!inDomain(nominal.value) || bounds && (!inDomain(bounds[0]) || !inDomain(bounds[1]) || bounds[0] > bounds[1])) return unknown('PROPERTY_OUTSIDE_DOMAIN');
    if (input.uncertaintyPolicy === 'require-bounds' && !bounds) return { ...unknown('UNCERTAINTY_BOUNDS_MISSING'), nominal: nominal.value };
    return { status: 'unknown', reasons: [], nominal: nominal.value, bounds };
  };
  const strength = evaluate(input.strength, 'flexural_strength', 'Pa', true);
  const porosity = evaluate(input.porosity, 'total_porosity', '1', false);
  const modulus = evaluate(input.modulus, 'elastic_modulus', 'Pa', true);
  const density = evaluate(input.density, 'density', 'kg/m3', false);
  const threshold = (gate: Gate, limit: number, minimum: boolean): Gate => {
    if (gate.nominal === null || gate.reasons.length) return gate;
    const [low, high] = input.uncertaintyPolicy === 'require-bounds' ? gate.bounds! : [gate.nominal, gate.nominal];
    const status: Status = minimum ? low >= limit ? 'pass' : high < limit ? 'fail' : 'unknown' :
      high <= limit ? 'pass' : low > limit ? 'fail' : 'unknown';
    return { ...gate, status, reasons: status === 'unknown' ? ['BOUNDS_CROSS_LIMIT'] : [] };
  };
  const strengthGate = threshold(strength, minStrength, true), porosityGate = threshold(porosity, maxPorosity, false);
  let specific: Gate = unknown('COMPATIBLE_MODULUS_AND_DENSITY_REQUIRED');
  if (modulus.nominal !== null && density.nominal !== null && !modulus.reasons.length && !density.reasons.length) {
    const value = modulus.nominal / density.nominal;
    const bounds: Interval | null = modulus.bounds && density.bounds ? [modulus.bounds[0] / density.bounds[1], modulus.bounds[1] / density.bounds[0]] : null;
    if (!Number.isFinite(value) || value <= 0 || bounds && bounds.some(v => !Number.isFinite(v) || v <= 0)) fail('specific stiffness overflow');
    specific = threshold({ status: 'unknown', reasons: [], nominal: value, bounds }, minSpecific, true);
  }
  const statuses = [strengthGate.status, porosityGate.status, specific.status];
  return freeze({ schemaVersion: 1 as const, method: 'declared-structural-ceramic-screen-v1' as const, input,
    status: statuses.includes('fail') ? 'fail' as const : statuses.includes('unknown') ? 'unknown' as const : 'pass' as const,
    strength: strengthGate, porosity: porosityGate, modulus, density, specificStiffness: { ...specific, unit: 'Pa/(kg/m3)' },
    qualification: false, evidence: 'conditional-declared-inputs-unverified' as const,
    limitations: ['No strength is inferred from stiffness.', 'No porosity correction or ideal-crystal-to-product transfer is applied.',
      'Specific stiffness is E/rho for matched declared specimen conditions; intervals use conservative endpoints without covariance.',
      'A pass is conditional on supplied evidence and limits, not material, process, or device qualification.'] });
}
