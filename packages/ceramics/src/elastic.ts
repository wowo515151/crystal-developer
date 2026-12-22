import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';

export const ceramicLimits = Object.freeze({ inputBytes: 32768, outputBytes: 131072, minModulusPa: 1e-100, maxModulusPa: 1e200,
  minDensity: 1e-100, maxDensity: 1e150, minMassPerAtomKg: 1e-40, maxMassPerAtomKg: 1e-20,
  minVolumePerAtomA3: 1e-12, maxVolumePerAtomA3: 1e12, maxDerived: 1e305 });
export const ceramicStaticTreatment = 'static-electronic-calculation-no-temperature-model' as const;
export type HashText = (text: string) => Promise<string>;
export class CeramicError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'UNSUPPORTED_CAPABILITY' | 'NUMERIC_RANGE'; readonly field: string;
  constructor(field: string, code: CeramicError['code'] = 'VALIDATION_FAILED') { super('Native ceramic derivation rejected'); this.name = 'CeramicError'; this.code = code; this.field = field; }
}
function reject(field: string, code?: CeramicError['code']): never { throw new CeramicError(field, code); }
function object(raw: unknown, fields: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('object');
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).some(key => !fields.includes(key)) || fields.some(key => !optional.includes(key) && !Object.hasOwn(data, key))) reject('fields');
  return data;
}
function text(value: unknown, field: string): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > 160) reject(field); }
function identifier(value: unknown, field: string): asserts value is string { text(value, field); if (!/^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/.test(value)) reject(field); }
function digest(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) reject('sha256'); }
function positive(value: unknown, min: number, max: number, field: string): asserts value is number { if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) reject(field, 'NUMERIC_RANGE'); }
function derived(value: number, field: string): number { if (!Number.isFinite(value) || value <= 0 || value > ceramicLimits.maxDerived) reject(field, 'NUMERIC_RANGE'); return value; }
function unknownText(value: string): boolean { return ['unknown', 'unresolved', 'unspecified'].includes(value.trim().toLowerCase()); }

export type Averaging = 'isotropic' | 'voigt' | 'reuss' | 'hill' | 'not-applicable';
export interface CeramicContext {
  subject: { kind: 'composition' | 'structure' | 'specimen'; id: string } | null;
  method: { id: string; version: string } | null;
  thermodynamic: { kind: typeof ceramicStaticTreatment } | { kind: 'temperature-dependent'; temperatureK: number } | { kind: 'temperature-unspecified' } | null;
  form: string | null; averaging: Averaging | null;
}
type Role = 'bulk' | 'shear' | 'density' | 'massPerAtom' | 'equilibriumVolume';
interface Term { id: string; status: 'known' | 'unknown'; value: number | null; context: CeramicContext | null; sourceIdentity: string; volumeState: 'equilibrium' | 'hypothetical-unrelaxed' | 'unknown' | null }
interface Value { status: 'known' | 'unknown'; value: number | null; unit: string; context: CeramicContext | null; reasons: string[] }
const units: Record<Role, string> = { bulk: 'Pa', shear: 'Pa', density: 'kg/m3', massPerAtom: 'kg/atom', equilibriumVolume: 'angstrom^3/atom' };
const ranges: Record<Role, readonly [number, number]> = {
  bulk: [ceramicLimits.minModulusPa, ceramicLimits.maxModulusPa], shear: [ceramicLimits.minModulusPa, ceramicLimits.maxModulusPa],
  density: [ceramicLimits.minDensity, ceramicLimits.maxDensity], massPerAtom: [ceramicLimits.minMassPerAtomKg, ceramicLimits.maxMassPerAtomKg],
  equilibriumVolume: [ceramicLimits.minVolumePerAtomA3, ceramicLimits.maxVolumePerAtomA3],
};
function parseContext(raw: unknown): CeramicContext | null {
  if (raw === undefined || raw === null) return null;
  const data = object(raw, ['subject', 'method', 'thermodynamic', 'form', 'averaging'], ['subject', 'method', 'thermodynamic', 'form', 'averaging']);
  const result: CeramicContext = { subject: null, method: null, thermodynamic: null, form: null, averaging: null };
  if (data.subject !== undefined && data.subject !== null) {
    const subject = object(data.subject, ['kind', 'id']);
    if (!['composition', 'structure', 'specimen'].includes(subject.kind as string)) reject('context.subject');
    identifier(subject.id, 'context.subject.id'); result.subject = { kind: subject.kind as NonNullable<CeramicContext['subject']>['kind'], id: subject.id };
  }
  if (data.method !== undefined && data.method !== null) {
    const method = object(data.method, ['id', 'version']); identifier(method.id, 'context.method.id'); text(method.version, 'context.method.version');
    result.method = { id: method.id, version: method.version };
  }
  if (data.thermodynamic !== undefined && data.thermodynamic !== null) {
    const thermodynamic = object(data.thermodynamic, ['kind', 'temperatureK'], ['temperatureK']);
    if (thermodynamic.kind === ceramicStaticTreatment) { object(thermodynamic, ['kind']); result.thermodynamic = { kind: ceramicStaticTreatment }; }
    else if (thermodynamic.kind === 'temperature-unspecified') { object(thermodynamic, ['kind']); result.thermodynamic = { kind: 'temperature-unspecified' }; }
    else if (thermodynamic.kind === 'temperature-dependent') {
      object(thermodynamic, ['kind', 'temperatureK']); positive(thermodynamic.temperatureK, 1e-6, 1e5, 'context.temperatureK');
      result.thermodynamic = { kind: 'temperature-dependent', temperatureK: thermodynamic.temperatureK };
    } else reject('context.thermodynamic', 'UNSUPPORTED_CAPABILITY');
  }
  if (data.form !== undefined && data.form !== null) { text(data.form, 'context.form'); result.form = data.form; }
  if (data.averaging !== undefined && data.averaging !== null) {
    if (!['isotropic', 'voigt', 'reuss', 'hill', 'not-applicable'].includes(data.averaging as string)) reject('context.averaging', 'UNSUPPORTED_CAPABILITY');
    result.averaging = data.averaging as Averaging;
  }
  return result;
}
function parseTerm(raw: unknown, role: Role): Term | null {
  if (raw === undefined || raw === null) return null;
  const data = object(raw, ['id', 'version', 'status', 'value', 'unit', 'context', 'provenance', 'uncertainty', 'volumeState', 'reasons'], ['context', 'uncertainty', 'volumeState', 'reasons']);
  identifier(data.id, 'quantity.id'); text(data.version, 'quantity.version');
  if (data.unit !== units[role]) reject('quantity.unit', 'UNSUPPORTED_CAPABILITY');
  const provenance = object(data.provenance, ['origin', 'sourceId', 'sourceVersion', 'sourceSHA256']);
  if (!['synthetic-fixture', 'declared-source', 'declared-model'].includes(provenance.origin as string)) reject('provenance.origin');
  identifier(provenance.sourceId, 'provenance.sourceId'); text(provenance.sourceVersion, 'provenance.sourceVersion'); digest(provenance.sourceSHA256);
  if (data.status === 'known') {
    positive(data.value, ranges[role][0], ranges[role][1], 'quantity.value');
    if (Object.hasOwn(data, 'reasons')) reject('known.reasons');
  } else if (data.status === 'unknown') {
    if (data.value !== null || !Array.isArray(data.reasons) || data.reasons.length < 1 || data.reasons.length > 8) reject('unknown.quantity');
    for (const reason of data.reasons) text(reason, 'unknown.reason');
  } else reject('quantity.status');
  if (data.uncertainty !== undefined) {
    const uncertainty = object(data.uncertainty, ['kind', 'lower', 'upper', 'unit'], ['lower', 'upper', 'unit']);
    if (uncertainty.kind === 'unknown') object(uncertainty, ['kind']);
    else if (uncertainty.kind === 'declared-bounds') {
      object(uncertainty, ['kind', 'lower', 'upper', 'unit']);
      if (uncertainty.unit !== units[role]) reject('uncertainty.unit');
      positive(uncertainty.lower, ranges[role][0], ranges[role][1], 'uncertainty.lower'); positive(uncertainty.upper, ranges[role][0], ranges[role][1], 'uncertainty.upper');
      if (uncertainty.lower > uncertainty.upper || data.status === 'known' && ((data.value as number) < uncertainty.lower || (data.value as number) > uncertainty.upper)) reject('uncertainty.bounds');
    } else reject('uncertainty.kind', 'UNSUPPORTED_CAPABILITY');
  }
  let volumeState: Term['volumeState'] = null;
  if (Object.hasOwn(data, 'volumeState')) {
    if (role !== 'equilibriumVolume' || !['equilibrium', 'hypothetical-unrelaxed', 'unknown'].includes(data.volumeState as string)) reject('volume.state');
    volumeState = data.volumeState as Term['volumeState'];
  }
  return { id: data.id, status: data.status, value: data.value as number | null, context: parseContext(data.context), sourceIdentity: canonical(provenance), volumeState };
}
function complete(context: CeramicContext | null): context is CeramicContext {
  return Boolean(context && context.subject && context.method && context.thermodynamic && context.form && context.averaging
    && !unknownText(context.subject.id) && !unknownText(context.method.id) && !unknownText(context.method.version) && !unknownText(context.form));
}
function compatible(terms: readonly Term[]): { context: CeramicContext; reason: null } | { context: null; reason: string } {
  if (terms.some(term => !complete(term.context))) return { context: null, reason: 'DECLARED_CONTEXT_INCOMPLETE' };
  const context = terms[0].context!;
  if (terms.some(term => canonical(term.context) !== canonical(context))) return { context: null, reason: 'DECLARED_CONTEXT_MISMATCH' };
  if (context.thermodynamic?.kind === 'temperature-unspecified' && terms.some(term => term.sourceIdentity !== terms[0].sourceIdentity))
    return { context: null, reason: 'UNSPECIFIED_TEMPERATURE_REQUIRES_COMMON_SOURCE' };
  return { context, reason: null };
}
function compatibleDensity(elasticContext: CeramicContext, density: Term): ReturnType<typeof compatible> {
  if (elasticContext.thermodynamic?.kind === 'temperature-unspecified') return { context: null, reason: 'UNSPECIFIED_TEMPERATURE_DENSITY_JOIN_UNSUPPORTED' };
  const context = density.context;
  if (!complete(context)) return { context: null, reason: 'DECLARED_CONTEXT_INCOMPLETE' };
  if (context.averaging !== 'not-applicable' && context.averaging !== elasticContext.averaging) return { context: null, reason: 'DECLARED_CONTEXT_MISMATCH' };
  const assessment = (value: CeramicContext) => ({ subject: value.subject, method: value.method, thermodynamic: value.thermodynamic, form: value.form });
  if (canonical(assessment(context)) !== canonical(assessment(elasticContext))) return { context: null, reason: 'DECLARED_CONTEXT_MISMATCH' };
  // Neutrality applies only to density's explicitly inapplicable elastic averaging.
  // Preserve the original density declaration in input/hash metadata; the result uses K/G context.
  return { context: elasticContext, reason: null };
}
function unknown(unit: string, ...reasons: string[]): Value { return { status: 'unknown', value: null, unit, context: null, reasons }; }
function known(value: number, unit: string, context: CeramicContext): Value { return { status: 'known', value, unit, context, reasons: [] }; }
function capture(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  inspectJson(raw, { maxBytes: ceramicLimits.inputBytes, maxDepth: 16, maxNodes: 2048, maxArrayLength: 16, maxProperties: 32 });
  const input = freeze(JSON.parse(JSON.stringify(raw))) as Record<string, unknown>;
  object(input, ['schemaVersion', ...fields], fields);
  if (input.schemaVersion !== 1) reject('schemaVersion', 'UNSUPPORTED_CAPABILITY');
  return input;
}
async function finish(method: string, input: Record<string, unknown>, terms: Partial<Record<Role, Term | null>>, values: Record<string, Value>, hash: HashText) {
  if (typeof hash !== 'function') reject('native.hash');
  const hashed = async (value: unknown) => { const result = await hash(canonical(value)); digest(result); return result; };
  const quantitySHA256s: Record<string, string | null> = {}, effectiveContextSHA256s: Record<string, string | null> = {};
  const ids = new Set<string>();
  for (const [role, term] of Object.entries(terms)) {
    if (term && ids.has(term.id)) reject('quantity.duplicateId'); if (term) ids.add(term.id);
    quantitySHA256s[role] = term ? await hashed(input[role]) : null;
    effectiveContextSHA256s[role] = term?.context ? await hashed(term.context) : null;
  }
  const content = { schemaVersion: 1, method, version: '1.0.0', evidence: 'derived-from-declared-inputs-unverified',
    input, inputSHA256: await hashed(input), quantitySHA256s, effectiveContextSHA256s, values,
    numericalErrorBound: null, experimentalUncertainty: null,
    qualifications: { scientificAdmission: false, experimentalValidation: false, productGeometry: false, productForm: false, manufacturingCost: false, strength: false, porosityCorrection: false },
    limitations: ['ISOTROPIC_OR_EQUILIBRIUM_ALGEBRA_ONLY', 'DECLARED_AVERAGING_RETAINED_NO_VOIGT_TO_HILL_INFERENCE',
      'NO_TENSOR_STABILITY_DIRECTIONAL_STRENGTH_OR_MANUFACTURING_PROOF', 'INPUT_BOUNDS_RETAINED_WITHOUT_UNCERTAINTY_PROPAGATION'] };
  inspectJson(content, { maxBytes: ceramicLimits.outputBytes, maxDepth: 24, maxNodes: 4096, maxArrayLength: 32, maxProperties: 32 });
  return freeze({ ...content, outputSHA256: await hashed(content) });
}

/** Relations verified 2026-12-01 against official Itasca isotropic-elastic equation (5):
 * https://docs.itascasoftware.com/itasca900/common/models/elastic/doc/modelelastic.html
 * Averaging distinction checked against the NIST atomman tutorial, section 5:
 * https://www.ctcms.nist.gov/potentials/atomman/tutorial/3.1._ElasticConstants_class.html
 * Voigt/Reuss/Hill declarations are retained, never manufactured from one another.
 */
export async function deriveIsotropicElasticity(raw: unknown, hash: HashText) {
  const input = capture(raw, ['bulk', 'shear', 'density']), bulk = parseTerm(input.bulk, 'bulk'), shear = parseTerm(input.shear, 'shear'), density = parseTerm(input.density, 'density');
  let young = unknown('Pa', 'BULK_AND_SHEAR_REQUIRED'), poisson = unknown('1', 'BULK_AND_SHEAR_REQUIRED'), specific = unknown('Pa*m3/kg', 'YOUNG_AND_COMPATIBLE_DENSITY_REQUIRED');
  if (bulk?.status === 'known' && shear?.status === 'known') {
    const binding = compatible([bulk, shear]);
    if (binding.reason !== null) { young = unknown('Pa', binding.reason); poisson = unknown('1', binding.reason); }
    else if (binding.context.averaging === 'not-applicable') { young = unknown('Pa', 'ELASTIC_AVERAGING_REQUIRED'); poisson = unknown('1', 'ELASTIC_AVERAGING_REQUIRED'); }
    else {
      // Scale before multiplication: never materialize K*G, which can overflow for finite inputs.
      const scale = Math.max(bulk.value!, shear.value!), k = bulk.value! / scale, g = shear.value! / scale, denominator = 3 * k + g;
      const e = derived(scale * ((9 * k * g) / denominator), 'young');
      const nu = (3 * k - 2 * g) / (2 * denominator);
      if (!Number.isFinite(nu) || nu <= -1 || nu >= 0.5) reject('poisson.precision', 'NUMERIC_RANGE');
      young = known(e, 'Pa', binding.context); poisson = known(nu, '1', binding.context);
      if (density?.status === 'known') {
        const densityBinding = compatibleDensity(binding.context, density);
        specific = densityBinding.reason !== null ? unknown('Pa*m3/kg', densityBinding.reason) : known(derived(e / density.value!, 'specificStiffness'), 'Pa*m3/kg', densityBinding.context);
      }
    }
  }
  return finish('isotropic-elastic-from-K-G-v1', input, { bulk, shear, density }, { youngModulus: young, poissonRatio: poisson, specificStiffness: specific }, hash);
}

/** Density=mass/volume; (1 angstrom)^3=1e-30 m3. Unit relation verified 2026-12-01:
 * https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8
 * No cell atom-count, relaxation or porosity inference.
 */
export async function deriveEquilibriumDensity(raw: unknown, hash: HashText) {
  const input = capture(raw, ['massPerAtom', 'equilibriumVolume']), mass = parseTerm(input.massPerAtom, 'massPerAtom'), volume = parseTerm(input.equilibriumVolume, 'equilibriumVolume');
  let density = unknown('kg/m3', 'MASS_AND_EQUILIBRIUM_VOLUME_REQUIRED');
  if (mass?.status === 'known' && volume?.status === 'known') {
    const binding = compatible([mass, volume]);
    if (binding.reason !== null) density = unknown('kg/m3', binding.reason);
    else if (volume.volumeState !== 'equilibrium') density = unknown('kg/m3', 'EXPLICIT_EQUILIBRIUM_VOLUME_REQUIRED');
    else density = known(derived((mass.value! / volume.value!) * 1e30, 'equilibriumDensity'), 'kg/m3', binding.context);
  }
  return finish('equilibrium-density-from-per-atom-mass-volume-v1', input, { massPerAtom: mass, equilibriumVolume: volume }, { density }, hash);
}
