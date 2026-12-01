import type { Provenance, SourceRef } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { convertQuantity, validatePropertyRecord } from './properties.ts';
import type { ConditionKey, PropertyConditions, PropertyRecord, PropertyValidators, Quantity } from './properties.ts';
import { validatePhase, validateSpecimen } from './structures.ts';
import type { StructureContracts } from './structures.ts';

export interface DerivationValidators extends PropertyValidators, StructureContracts {}
export interface ZTBinding { readonly phase: unknown; readonly specimen: unknown; readonly outputId: string }
export interface DerivationReason { readonly code: string; readonly field: string; readonly message: string }
export const ztMethod = Object.freeze({ id: 'derive:zt-total-open-circuit', version: '1.0.0' });
export type ZTResult =
  | { readonly status: 'known'; readonly record: PropertyRecord; readonly inputIds: readonly string[]; readonly method: typeof ztMethod }
  | { readonly status: 'unknown'; readonly reasons: readonly DerivationReason[]; readonly inputIds: readonly string[]; readonly method: typeof ztMethod };
const required: readonly ConditionKey[] = ['temperature', 'direction', 'tensorConvention', 'doping', 'carrierType', 'carrierConcentration', 'form', 'measurementMethod'];
const optional: readonly ConditionKey[] = ['pressure', 'frequency', 'strain'];
const numericUnits = { temperature: 'K', pressure: 'Pa', frequency: 'Hz', carrierConcentration: '1/m3', strain: '1' } as const;
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const item of Object.values(value)) freeze(item); Object.freeze(value); } return value; }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => JSON.stringify(k) + ':' + canonical(v)).join(',') + '}';
  return JSON.stringify(value);
}
function knownText(value: unknown): value is string { return typeof value === 'string' && !['unknown', 'unspecified', 'unresolved', 'missing', 'inapplicable'].includes(value.toLowerCase()); }
/** Finite R1 synthetic-fixture profile. The binding supplies actual records, never authority flags.
 * Formula: Martin/Tritt/Uher (2010), NIST pub903887, doi:10.1063/1.3503505.
 * Boundary: Fleurial (NIST 2016 workshop), i=0 thermal conductivity, pages4-5.
 * https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=903887
 * https://www.nist.gov/system/files/documents/mml/mmsd/Fleurial-2.pdf
 * S² sigma T / kappa_total uses absolute T and total open-circuit kappa; no zero-E substitution.
 * Physical arithmetic is finite IEEE754 with no display rounding or uncertainty propagation.
 */
export function deriveZT(seebeck: unknown, conductivity: unknown, thermal: unknown, validators: DerivationValidators, binding?: ZTBinding): ZTResult {
  const reasons: DerivationReason[] = [], inputIds: string[] = [];
  const reason = (code: string, field: string, message: string) => { reasons.push({ code, field, message }); };
  const unknown = (): ZTResult => freeze({ status: 'unknown', reasons, inputIds, method: ztMethod });
  try {
    // Inspect the complete untrusted data graph before schema callbacks or any property access.
    inspectJson([seebeck, conductivity, thermal, binding ?? null], { maxBytes: 4 * 1024 * 1024, maxNodes: 80000, maxArrayLength: 10000, maxDepth: 24, maxProperties: 128 });
    const records = [seebeck, conductivity, thermal].map(value => validatePropertyRecord(value, validators));
    inputIds.push(...records.map(record => record.id));
    if (new Set(inputIds).size !== 3) reason('DUPLICATE_INPUT', 'inputIds', 'Transport inputs must have three distinct record identities.');
    for (const [index, name] of ['seebeck', 'electrical_conductivity', 'thermal_conductivity'].entries()) {
      const record = records[index];
      if (record.propertyId !== name) reason('PROPERTY_MISMATCH', 'inputs.' + index + '.propertyId', 'Expected ' + name + '.');
      if (record.value.kind !== 'scalar' || record.value.value.status !== 'known') reason('SCALAR_REQUIRED', 'inputs.' + index + '.value', 'Known scalar required; curves, tensors and missing data are not reduced.');
      if (record.basis !== undefined) reason('UNSUPPORTED_BASIS', 'inputs.' + index + '.basis', 'This intensive transport profile does not accept an additional quantity basis.');
      if (canonical(record.subject) !== canonical(records[0].subject)) reason('SUBJECT_MISMATCH', 'inputs.' + index + '.subject', 'All inputs must describe the same exact specimen.');
    }
    if (!binding) { reason('MISSING_BINDING', 'binding', 'Actual validated phase and specimen records are required.'); return unknown(); }
    if (Object.keys(binding).sort().join(',') !== 'outputId,phase,specimen' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(binding.outputId)) { reason('INVALID_BINDING', 'binding', 'Expected phase, specimen and a bounded output identity.'); return unknown(); }
    const phase = validatePhase(binding.phase, validators), specimen = validateSpecimen(binding.specimen, validators);
    if (inputIds.some(id => id === phase.id || id === specimen.id)) reason('DUPLICATE_INPUT', 'inputIds', 'Property, phase and specimen identities must remain distinct.');
    if (specimen.phaseId !== phase.id) reason('PHASE_MISMATCH', 'binding.specimen.phaseId', 'Specimen must resolve to the supplied actual phase.');
    if (records[0].subject.kind !== 'specimen' || records[0].subject.id !== specimen.id) reason('SUBJECT_MISMATCH', 'binding.specimen.id', 'Phase or structure observations cannot implicitly transfer to a specimen.');
    if (specimen.conditions.state !== 'solid') reason('UNSUPPORTED_STATE', 'binding.specimen.conditions.state', 'This profile requires an explicitly declared solid synthetic specimen.');
    if (specimen.conditions.transportModel !== 'synthetic-fixture') reason('UNSUPPORTED_MODEL', 'binding.specimen.conditions.transportModel', 'Only declared synthetic-fixture transport is supported; constant relaxation time is not full transport evidence.');
    const evidence = [...records.map(record => record.provenance), phase.provenance, specimen.provenance];
    for (const [index, provenance] of evidence.entries()) {
      if (provenance.origin !== 'synthetic_fixture') reason('UNSUPPORTED_EVIDENCE', 'evidence.' + index + '.origin', 'R1 known output is limited to actual synthetic-fixture origins. Real transport awaits source-backed model/state binding.');
      if (provenance.phaseMatch !== 'exact') reason('UNRESOLVED_PHASE', 'evidence.' + index + '.phaseMatch', 'Exact phase identity must already be declared; derivation does not upgrade it.');
      if (provenance.review === 'unreviewed' || !provenance.sources.length) reason('UNRESOLVED_EVIDENCE', 'evidence.' + index, 'Reviewed/schema-validated source-linked fixture evidence is required.');
    }
    for (const [index, record] of records.entries()) {
      for (const key of ['origin', 'extraction', 'review', 'methodId', 'methodVersion'] as const) if (record.provenance[key] !== records[0].provenance[key]) reason('EVIDENCE_MISMATCH', 'inputs.' + index + '.provenance.' + key, 'Transport evidence and source method must match within this finite profile.');
      if (record.provenance.extraction !== 'direct_record') reason('UNSUPPORTED_MODEL', 'inputs.' + index + '.provenance.extraction', 'R1 fixture inputs must be direct declared transport records.');
    }
    if (records[2].conditions.contribution !== 'total') reason('TOTAL_KAPPA_REQUIRED', 'thermal.conditions.contribution', 'Electronic-only, lattice-only or unspecified conductivity cannot produce full ZT.');
    if (records[2].conditions.electricalBoundary !== 'open-circuit') reason('OPEN_CIRCUIT_REQUIRED', 'thermal.conditions.electricalBoundary', 'Total thermal conductivity must explicitly use the open-circuit boundary.');
    const conditions: Record<string, Quantity | string> = {};
    for (const key of [...required, ...optional]) {
      const values = records.map(record => record.conditions[key]);
      if (optional.includes(key) && values.every(value => value === undefined)) continue;
      if (Object.hasOwn(numericUnits, key)) {
        const unit = numericUnits[key as keyof typeof numericUnits];
        const quantities = values.map(value => typeof value === 'object' && value !== null ? convertQuantity(value, unit) : undefined);
        if (quantities.some(value => value === undefined)) reason('MISSING_CONTEXT', 'conditions.' + key, 'Every input must declare this numerical context.');
        else if (quantities.some(value => canonical(value) !== canonical(quantities[0]))) reason('CONTEXT_MISMATCH', 'conditions.' + key, 'Canonical numerical context must match exactly; no interpolation or averaging.');
        if (quantities[0]) conditions[key] = quantities[0];
      } else {
        if (values.some(value => !knownText(value))) reason('MISSING_CONTEXT', 'conditions.' + key, 'Every input must explicitly declare known context.');
        else if (values.some(value => value !== values[0])) reason('CONTEXT_MISMATCH', 'conditions.' + key, 'Transport context must match exactly.');
        if (typeof values[0] === 'string') conditions[key] = values[0];
      }
    }
    if (records[0].conditions.form !== specimen.form || specimen.form === 'unknown') reason('FORM_MISMATCH', 'binding.specimen.form', 'Actual specimen form must match transport records explicitly.');
    // Extra boundary/contribution declarations on S or sigma cannot contradict kappa.
    for (const record of records.slice(0, 2)) for (const key of ['contribution', 'electricalBoundary'] as const) if (record.conditions[key] !== undefined && record.conditions[key] !== records[2].conditions[key]) reason('CONTEXT_MISMATCH', 'conditions.' + key, 'Additional declared transport context must be compatible.');
    const sources = new Map<string, SourceRef>();
    for (const provenance of evidence) for (const source of provenance.sources) {
      const existing = sources.get(source.id);
      if (existing && canonical(existing) !== canonical(source)) reason('SOURCE_CONFLICT', 'sources.' + source.id, 'One source identity cannot describe conflicting source snapshots.');
      sources.set(source.id, source);
    }
    if (sources.size > 256) reason('RESOURCE_LIMIT', 'sources', 'Derived source union exceeds the supported 256-source bound.');
    if ([...inputIds, phase.id, specimen.id].includes(binding.outputId)) reason('DUPLICATE_OUTPUT', 'binding.outputId', 'Derived output identity must differ from every input/binding identity.');
    if (reasons.length) return unknown();
    const values = records.map(record => record.value.kind === 'scalar' && record.value.value.status === 'known' ? record.value.value.value : undefined);
    if (values[0] === undefined || values[1] === undefined || values[2] === undefined) { reason('SCALAR_REQUIRED', 'inputs', 'Known scalar operands required.'); return unknown(); }
    const s = convertQuantity({ value: values[0], unit: records[0].unit }, 'V/K').value;
    const sigma = convertQuantity({ value: values[1], unit: records[1].unit }, 'S/m').value;
    const kappa = convertQuantity({ value: values[2], unit: records[2].unit }, 'W/(m*K)').value;
    const temperature = conditions.temperature;
    if (typeof temperature !== 'object' || temperature.value <= 0 || kappa <= 0 || sigma < 0) { reason('PHYSICAL_DOMAIN', 'operands', 'Positive absolute temperature and total kappa, and nonnegative electrical conductivity, are required.'); return unknown(); }
    const square = s * s, power = square * sigma, numerator = power * temperature.value, zt = numerator / kappa;
    if (![square, power, numerator, zt].every(Number.isFinite) || (s !== 0 && square === 0) || (square !== 0 && sigma !== 0 && power === 0) || (power !== 0 && numerator === 0) || (numerator !== 0 && zt === 0)) { reason('NUMERIC_LIMIT', 'value', 'Finite physical arithmetic overflow/underflow; no value is fabricated.'); return unknown(); }
    const limitations = ['Synthetic fixture only; not measured material performance or device efficiency.', 'Only exact matched scalar transport and actual specimen/phase binding; no transfer, averaging, interpolation or tensor reduction.', 'Finite IEEE754 physical arithmetic without display rounding.', 'Input uncertainty/correlation propagation is unsupported; derived uncertainty remains unknown.'];
    const inheritedLimitations = [...new Set([...limitations, ...evidence.flatMap(item => item.limitations)])];
    if (inheritedLimitations.length > 128) { reason('RESOURCE_LIMIT', 'provenance.limitations', 'Complete inherited limitations exceed the supported 128-entry bound; none are silently discarded.'); return unknown(); }
    const provenance: Provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'exact', sources: [...sources.values()], methodId: ztMethod.id, methodVersion: ztMethod.version, inputIds: [...new Set([...inputIds, phase.id, specimen.id])], limitations: inheritedLimitations };
    const record = validatePropertyRecord({ id: binding.outputId, subject: records[0].subject, propertyId: 'zt', unit: '1', conditions: { ...conditions, contribution: 'total', electricalBoundary: 'open-circuit' } satisfies PropertyConditions, method: ztMethod, value: { kind: 'scalar', value: { status: 'known', value: zt } }, uncertainty: { kind: 'unknown', reasons: ['No validated joint uncertainty/correlation propagation model supplied; unknown is not zero width.'] }, provenance, applicability: { requiredConditions: [...required, 'contribution', 'electricalBoundary'], limitations } }, validators);
    return freeze({ status: 'known', record, inputIds, method: ztMethod });
  } catch (error) {
    reason('INVALID_INPUT', 'inputs', error instanceof Error ? error.message.slice(0, 2048) : 'Validation failed.');
    return unknown();
  }
}
