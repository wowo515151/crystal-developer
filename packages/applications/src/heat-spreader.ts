import { inspectJson } from '../../contracts/src/json.ts';
import { assessPropertyApplicability, convertQuantity, knownConditionText, validatePropertyConditions, validatePropertyRecord,
  type PropertyConditions, type PropertyRecord, type PropertyValidators, type Quantity } from '../../core/src/properties.ts';
import { assessThermalSubstrate, type ThermalSubstrateRequest } from './thermal-substrate.ts';

type Status = 'pass' | 'fail' | 'unknown';
interface Expansion { readonly subject: PropertyRecord['subject']; readonly conditions: PropertyConditions; readonly evidence: PropertyRecord | null }
interface Request { readonly schemaVersion: 1; readonly thermal: ThermalSubstrateRequest;
  readonly expansion: { readonly substrate: Expansion; readonly interface: Expansion; readonly maxMismatch: Quantity } }
function fail(field: string): never { throw Object.assign(Error('Heat-spreader input rejected: ' + field), { code: 'VALIDATION_FAILED' }); }
function fields(value: unknown, keys: readonly string[]): asserts value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      !keys.every(k => Object.hasOwn(value, k))) fail('fields');
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child); Object.freeze(value);
  }
  return value;
}
/** Conditional same-temperature directional expansion compatibility. No thermal-cycle stress or lifetime prediction. */
export function assessHeatSpreader(raw: unknown, validators: PropertyValidators) {
  inspectJson(raw, { maxBytes: 128 * 1024, maxDepth: 24, maxNodes: 4096, maxArrayLength: 128, maxProperties: 64 });
  fields(raw, ['schemaVersion','thermal','expansion']);
  const input = freeze(JSON.parse(JSON.stringify(raw))) as Request;
  if (input.schemaVersion !== 1) fail('version');
  const thermal = assessThermalSubstrate(input.thermal, validators);
  if (thermal.input.additionalRequiredGates.includes('expansion')) fail('declare expansion through the dedicated gate');
  fields(input.expansion, ['substrate','interface','maxMismatch']);
  const { substrate, interface: mating, maxMismatch } = input.expansion;
  fields(maxMismatch, ['value','unit']);
  if (maxMismatch.unit !== '1/K' || typeof maxMismatch.value !== 'number' || !Number.isFinite(maxMismatch.value) || maxMismatch.value < 0) fail('mismatch limit');
  const unknown = (...reasons: string[]) => ({ status: 'unknown' as const, reasons, nominal: null as number | null, bounds: null as readonly [number, number] | null });
  const same = (a: string | Quantity | undefined, b: string | Quantity | undefined): boolean => {
    if (typeof a === 'string' || typeof b === 'string') return typeof a === 'string' && knownConditionText(a) && a === b;
    if (!a || !b || a.basis !== b.basis) return false;
    try { const n = convertQuantity(a, b.unit).value; return Math.abs(n-b.value) <= Math.max(1e-12, Math.abs(b.value)*1e-10); }
    catch { return false; }
  };
  const coefficient = (metric: Expansion, isSubstrate: boolean) => {
    fields(metric, ['subject','conditions','evidence']); fields(metric.subject, ['kind','id']);
    if (metric.subject.kind !== 'specimen' || typeof metric.subject.id !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(metric.subject.id)) fail('specimen');
    validatePropertyConditions(metric.conditions);
    const c = metric.conditions, common = thermal.input.conditions;
    if (Object.keys(c).some(k => !['temperature','pressure','direction','tensorConvention','form','measurementMethod'].includes(k)))
      return unknown('UNSUPPORTED_CONDITION');
    if (!knownConditionText(c.measurementMethod) || !knownConditionText(c.form) ||
        !same(c.temperature, common.temperature) || !same(c.direction, common.direction) ||
        !same(c.tensorConvention, common.tensorConvention) ||
        (c.pressure !== undefined || common.pressure !== undefined) && !same(c.pressure, common.pressure))
      return unknown('OPERATING_CONTEXT_MISMATCH');
    if (isSubstrate && (metric.subject.id !== thermal.input.subject.id || metric.subject.kind !== thermal.input.subject.kind ||
        !same(c.form, common.form))) return unknown('SUBSTRATE_IDENTITY_MISMATCH');
    if (!isSubstrate && metric.subject.id === thermal.input.subject.id) return unknown('DISTINCT_INTERFACE_SPECIMEN_REQUIRED');
    if (metric.evidence === null) return unknown('EVIDENCE_MISSING');
    const record = validatePropertyRecord(metric.evidence, validators);
    if (!record.provenance.sources.length) return unknown('SOURCE_REFERENCE_REQUIRED');
    const decision = assessPropertyApplicability(record, { subject: metric.subject, propertyId: 'linear_thermal_expansion', unit: '1/K',
      conditions: c, evidence: { origins: ['experimental','first_principles','fitted_model','synthetic_fixture'],
        reviews: ['reviewed_source','independently_tested','validated_schema'], phaseMatch: 'exact' } }, validators);
    if (decision.status !== 'applicable') return unknown(...decision.reasons.map(r => r.field + ': ' + r.message));
    if (record.provenance.review === 'validated_schema' && record.provenance.origin !== 'synthetic_fixture') return unknown('SOURCE_REVIEW_REQUIRED');
    if (record.value.kind !== 'scalar' || record.value.value.status !== 'known' || record.basis) return unknown('SCALAR_COEFFICIENT_REQUIRED');
    const nominal = convertQuantity({ value: record.value.value.value, unit: record.unit }, '1/K').value;
    const u = record.uncertainty;
    let bounds: readonly [number,number] | null = null;
    if (u.kind === 'reported') {
      const center = convertQuantity({ value: nominal, unit: '1/K' }, u.unit).value;
      bounds = [convertQuantity({ value: center-u.minus, unit: u.unit }, '1/K').value,
        convertQuantity({ value: center+u.plus, unit: u.unit }, '1/K').value];
    } else if (u.kind === 'model_interval') bounds = [convertQuantity({ value: u.lower, unit: u.unit }, '1/K').value,
      convertQuantity({ value: u.upper, unit: u.unit }, '1/K').value];
    if (input.thermal.uncertaintyPolicy === 'require-bounds' && !bounds)
      return { status: 'unknown' as const, reasons: ['UNCERTAINTY_BOUNDS_MISSING'], nominal, bounds };
    return { status: 'pass' as const, reasons: [], nominal, bounds };
  };
  const a = coefficient(substrate,true), b = coefficient(mating,false);
  let expansion: { status: Status; reasons: readonly string[]; nominalMismatch: number | null; bounds: readonly [number,number] | null } =
    { status: 'unknown', reasons: [...a.reasons,...b.reasons], nominalMismatch: null, bounds: null };
  if (a.status === 'pass' && b.status === 'pass' && a.nominal !== null && b.nominal !== null) {
    const nominalMismatch = Math.abs(a.nominal-b.nominal);
    const bounds: readonly [number,number] | null = a.bounds && b.bounds ? [
      Math.max(0,a.bounds[0]-b.bounds[1],b.bounds[0]-a.bounds[1]),
      Math.max(Math.abs(a.bounds[0]-b.bounds[1]),Math.abs(a.bounds[1]-b.bounds[0]))] : null;
    if (!Number.isFinite(nominalMismatch) || bounds && bounds.some(v => !Number.isFinite(v))) fail('numeric range');
    const [low,high] = input.thermal.uncertaintyPolicy === 'require-bounds' ? bounds! : [nominalMismatch,nominalMismatch];
    const status = high <= maxMismatch.value ? 'pass' : low > maxMismatch.value ? 'fail' : 'unknown';
    expansion = { status, reasons: status === 'unknown' ? ['BOUNDS_CROSS_LIMIT'] : [], nominalMismatch, bounds };
  }
  const geometry = thermal.resistance.status === 'known' ? 'pass' : 'unknown';
  const statuses = [thermal.status, expansion.status, geometry];
  return freeze({ schemaVersion: 1 as const, method: 'declared-heat-spreader-screen-v1', input, thermal, expansion,
    coefficients: { substrate: a, interface: b }, geometry,
    status: statuses.includes('fail') ? 'fail' as const : statuses.includes('unknown') ? 'unknown' as const : 'pass' as const,
    qualification: false, evidence: 'conditional-declared-inputs-unverified',
    limitations: ['Expansion compares declared directional coefficients at one matched temperature and assembly direction.',
      'No thermal-cycle strain, interface stress, contact resistance, strength, lifetime or device qualification is inferred.',
      'Bounds use conservative independent endpoints without covariance.'] });
}
