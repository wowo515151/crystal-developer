import { inspectJson } from '../../contracts/src/json.ts';
import { assessPropertyApplicability, convertQuantity, validatePropertyConditions, validatePropertyRecord,
  type PropertyConditions, type PropertyRecord, type PropertyValidators, type Quantity } from '../../core/src/properties.ts';

/** A conditional scalar screen. All limits and evidence are supplied by the caller. */
export const thermalSubstrateGates = Object.freeze(['breakdown', 'loss', 'strength', 'expansion', 'durability'] as const);
type AdditionalGate = typeof thermalSubstrateGates[number];
type GateStatus = 'pass' | 'fail' | 'unknown';
export class ThermalSubstrateError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'NUMERIC_RANGE';
  constructor(code: ThermalSubstrateError['code'], field: string) {
    super(`Thermal substrate input rejected: ${field}`); this.name = 'ThermalSubstrateError'; this.code = code;
  }
}
function reject(field: string, code: ThermalSubstrateError['code'] = 'VALIDATION_FAILED'): never { throw new ThermalSubstrateError(code, field); }
function object(value: unknown, fields: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('object');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !fields.includes(key)) || fields.some(key => !optional.includes(key) && !Object.hasOwn(data, key))) reject('fields');
  return data;
}
function finite(value: unknown, field: string, positive = false): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || (positive ? value <= 0 : value < 0)) reject(field, 'NUMERIC_RANGE');
}
function text(value: unknown): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > 160) reject('text'); }
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function quantity(raw: unknown, unit: string, positive = false): Quantity {
  const data = object(raw, ['value', 'unit', 'basis'], ['basis']); finite(data.value, 'quantity.value', positive);
  if (data.basis !== undefined) reject('quantity.basis');
  return convertQuantity(data as unknown as Quantity, unit);
}
function equalCondition(left: string | Quantity | undefined, right: string | Quantity | undefined): boolean {
  if (left === undefined || right === undefined) return false;
  if (typeof left === 'string' || typeof right === 'string') return typeof left === 'string' && left === right;
  try {
    const converted = convertQuantity(left, right.unit, right.basis);
    if (converted.basis !== right.basis) return false;
    return left.unit === right.unit ? converted.value === right.value :
      Math.abs(converted.value - right.value) <= Math.max(1e-12, Math.abs(right.value) * 1e-10);
  } catch { return false; }
}
function commonMatches(common: PropertyConditions, specific: PropertyConditions): boolean {
  return (Object.keys(common) as (keyof PropertyConditions)[]).every(key => equalCondition(common[key], specific[key]));
}
function bounds(record: PropertyRecord, unit: string): readonly [number, number] | null {
  if (record.value.kind !== 'scalar' || record.value.value.status !== 'known') return null;
  const value = record.value.value.value, uncertainty = record.uncertainty;
  if (uncertainty.kind === 'unknown') return null;
  if (uncertainty.kind === 'reported') {
    const center = convertQuantity({ value, unit: record.unit }, uncertainty.unit).value;
    const low = convertQuantity({ value: center - uncertainty.minus, unit: uncertainty.unit }, unit).value;
    const high = convertQuantity({ value: center + uncertainty.plus, unit: uncertainty.unit }, unit).value;
    return [low, high];
  }
  return [convertQuantity({ value: uncertainty.lower, unit: uncertainty.unit }, unit).value,
    convertQuantity({ value: uncertainty.upper, unit: uncertainty.unit }, unit).value];
}
export interface ThermalSubstrateRequest {
  readonly schemaVersion: 1;
  readonly subject: PropertyRecord['subject'];
  readonly conditions: PropertyConditions;
  readonly thermal: { readonly conditions: PropertyConditions; readonly minimum: Quantity; readonly evidence: PropertyRecord | null };
  readonly insulation: { readonly conditions: PropertyConditions; readonly maximum: Quantity; readonly evidence: PropertyRecord | null };
  readonly uncertaintyPolicy: 'nominal' | 'require-bounds';
  readonly additionalRequiredGates: readonly AdditionalGate[];
  readonly geometry: null | { readonly subject: PropertyRecord['subject']; readonly form: string; readonly direction: string;
    readonly thickness: Quantity; readonly area: { readonly value: number; readonly unit: 'm2' | 'cm2' | 'mm2' } };
}
interface GateResult { readonly status: GateStatus; readonly reasons: readonly string[]; readonly nominal: Quantity | null; readonly bounds: readonly [number, number] | null }

/** Uses the existing property validator and applicability service. No curve or tensor reduction is performed. */
export function assessThermalSubstrate(raw: unknown, validators: PropertyValidators) {
  inspectJson(raw, { maxBytes: 128 * 1024, maxDepth: 24, maxNodes: 4096, maxArrayLength: 128, maxProperties: 64 });
  const input = freeze(JSON.parse(JSON.stringify(raw))) as ThermalSubstrateRequest;
  object(input, ['schemaVersion', 'subject', 'conditions', 'thermal', 'insulation', 'uncertaintyPolicy', 'additionalRequiredGates', 'geometry']);
  if (input.schemaVersion !== 1 || !['nominal', 'require-bounds'].includes(input.uncertaintyPolicy)) reject('version or uncertainty policy');
  object(input.subject, ['kind', 'id']); text(input.subject.id);
  if (input.subject.kind !== 'specimen') reject('specimen subject required');
  validatePropertyConditions(input.conditions);
  for (const key of ['temperature', 'direction', 'tensorConvention', 'form'] as const) if (!input.conditions[key]) reject('common conditions');
  object(input.thermal, ['conditions', 'minimum', 'evidence']); object(input.insulation, ['conditions', 'maximum', 'evidence']);
  validatePropertyConditions(input.thermal.conditions); validatePropertyConditions(input.insulation.conditions);
  const minimum = quantity(input.thermal.minimum, 'W/(m*K)', true), maximum = quantity(input.insulation.maximum, 'S/m');
  if (!Array.isArray(input.additionalRequiredGates) || input.additionalRequiredGates.length > thermalSubstrateGates.length ||
      new Set(input.additionalRequiredGates).size !== input.additionalRequiredGates.length ||
      input.additionalRequiredGates.some(gate => !thermalSubstrateGates.includes(gate))) reject('additional gates');
  const evaluate = (evidence: PropertyRecord | null, conditions: PropertyConditions, propertyId: string, limit: Quantity, minimumGate: boolean): GateResult => {
    const unknown = (...reasons: string[]): GateResult => ({ status: 'unknown', reasons, nominal: null, bounds: null });
    if (evidence === null) return unknown('EVIDENCE_MISSING');
    const record = validatePropertyRecord(evidence, validators);
    if (!commonMatches(input.conditions, conditions)) return unknown('OPERATING_CONTEXT_MISMATCH');
    if (propertyId === 'thermal_conductivity' && conditions.contribution !== 'total') return unknown('TOTAL_CONDUCTIVITY_REQUIRED');
    if (propertyId === 'electrical_conductivity' && !conditions.electricalBoundary) return unknown('ELECTRICAL_BOUNDARY_REQUIRED');
    const decision = assessPropertyApplicability(record, { subject: input.subject, propertyId, unit: limit.unit, conditions }, validators);
    if (decision.status !== 'applicable') return unknown(...decision.reasons.map(reason => `${reason.field}: ${reason.message}`));
    if (record.value.kind !== 'scalar' || record.value.value.status !== 'known') return unknown('KNOWN_SCALAR_REQUIRED');
    const nominal = convertQuantity({ value: record.value.value.value, unit: record.unit, ...(record.basis ? { basis: record.basis } : {}) }, limit.unit);
    if (nominal.basis) return unknown('UNSUPPORTED_PROPERTY_BASIS');
    if (minimumGate && nominal.value <= 0) return unknown('POSITIVE_CONDUCTIVITY_REQUIRED');
    const interval = bounds(record, limit.unit);
    let status: GateStatus;
    if (input.uncertaintyPolicy === 'require-bounds' && !interval) return { status: 'unknown', reasons: ['UNCERTAINTY_BOUNDS_MISSING'], nominal, bounds: null };
    const [low, high] = input.uncertaintyPolicy === 'require-bounds' ? interval! : [nominal.value, nominal.value];
    status = minimumGate ? low >= limit.value ? 'pass' : high < limit.value ? 'fail' : 'unknown'
      : high <= limit.value ? 'pass' : low > limit.value ? 'fail' : 'unknown';
    return { status, reasons: status === 'unknown' ? ['BOUNDS_CROSS_LIMIT'] : [], nominal, bounds: interval };
  };
  const thermal = evaluate(input.thermal.evidence, input.thermal.conditions, 'thermal_conductivity', minimum, true);
  const insulation = evaluate(input.insulation.evidence, input.insulation.conditions, 'electrical_conductivity', maximum, false);
  const additional = input.additionalRequiredGates.map(kind => ({ kind, status: 'unknown' as const, reasons: ['NO_SUPPORTED_EVIDENCE_PATH'] }));
  let resistance: { status: 'known' | 'unknown'; value: number | null; unit: 'K/W'; reasons: string[] } =
    { status: 'unknown', value: null, unit: 'K/W', reasons: ['GEOMETRY_NOT_DECLARED'] };
  if (input.geometry !== null) {
    const geometry = input.geometry;
    object(geometry, ['subject', 'form', 'direction', 'thickness', 'area']); object(geometry.subject, ['kind', 'id']);
    if (!['phase', 'structure', 'specimen'].includes(geometry.subject.kind)) reject('geometry subject');
    text(geometry.subject.id); text(geometry.form); text(geometry.direction);
    const thickness = quantity(geometry.thickness, 'm', true);
    object(geometry.area, ['value', 'unit']); finite(geometry.area.value, 'area', true);
    const scales = { m2: 1, cm2: 1e-4, mm2: 1e-6 };
    if (!Object.hasOwn(scales, geometry.area.unit)) reject('area unit');
    const area = geometry.area.value * scales[geometry.area.unit]; finite(area, 'area conversion', true);
    if (geometry.subject.kind !== input.subject.kind || geometry.subject.id !== input.subject.id || geometry.form !== input.conditions.form || geometry.direction !== input.conditions.direction)
      resistance = { status: 'unknown', value: null, unit: 'K/W', reasons: ['GEOMETRY_CONTEXT_MISMATCH'] };
    else if (!thermal.nominal) resistance = { status: 'unknown', value: null, unit: 'K/W', reasons: ['COMPATIBLE_TOTAL_CONDUCTIVITY_REQUIRED'] };
    else {
      const denominator = thermal.nominal.value * area; finite(denominator, 'thermal denominator', true);
      const value = thickness.value / denominator; finite(value, 'thermal resistance', true);
      resistance = { status: 'known', value, unit: 'K/W', reasons: [] };
    }
  }
  const statuses = [thermal.status, insulation.status, ...additional.map(gate => gate.status)];
  return freeze({ schemaVersion: 1 as const, method: 'declared-thermal-substrate-screen-v1',
    evidence: 'conditional-declared-inputs-unverified', input, thermal, insulation, additional,
    status: statuses.includes('fail') ? 'fail' : statuses.includes('unknown') ? 'unknown' : 'pass',
    resistance: { ...resistance, approximation: 'one-dimensional-steady-conduction-L-over-kA', uncertainty: 'not-propagated' },
    qualifications: { scientificAdmission: false, electricalBreakdown: false, applicationQualification: false, manufacturingCost: false },
    limitations: ['Electrical conductivity limit is a conditional insulation screen only.',
      'Resistance uses nominal total directional conductivity and uniform one-dimensional geometry.',
      'No contact resistance, spreading, dielectric breakdown, strength, lifetime or device performance is inferred.',
      'Additional requested gates remain unknown until a supported evidence path is supplied.'] });
}
