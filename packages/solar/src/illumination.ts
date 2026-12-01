import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';
import { normalizeSpectrum, frozen, type CanonicalSpectrum } from '../../spectra/src/series.ts';

export const solarReferenceLimits = Object.freeze({ bytes: 524288, samples: 2366, approvals: 16, rationalDigits: 1024 });
export type SolarHashText = (text: string) => Promise<string>;
export interface SolarApproval { readonly bundleSHA256: string; readonly sourceSHA256: string; readonly rightsSHA256: string; readonly policySHA256: string; readonly scope: 'source-reference' | 'synthetic-fixture' }
export interface SolarIlluminationToken { readonly kind: 'native-solar-illumination' }
export interface SolarReference {
  readonly activeSpectrum: CanonicalSpectrum;
  readonly fullReferencePowerWPerM2: number;
  readonly fullReferencePowerDecimal: string;
  readonly fullReferenceSupportNm: readonly [number, number];
  readonly minimumGapEV: 0.5;
  readonly sourceUncertaintyWPerM2PerNm: readonly number[];
  readonly sourceUncertaintyMeaning: 'source-ordinate-no-probability-or-independence-model';
  readonly bundleSHA256: string; readonly sourceSHA256: string; readonly rightsSHA256: string; readonly policySHA256: string;
  readonly scope: SolarApproval['scope']; readonly scientificAdmission: false; readonly slmeValidated: false;
  readonly uncertaintyOfFullPower: null;
}
export class SolarReferenceError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'INTEGRITY_MISMATCH' | 'REFERENCE_NOT_ADMITTED'; readonly field: string;
  constructor(code: SolarReferenceError['code'], field: string) { super('Native solar reference rejected'); this.name = 'SolarReferenceError'; this.code = code; this.field = field; }
}
function fail(field: string, code: SolarReferenceError['code'] = 'VALIDATION_FAILED'): never { throw new SolarReferenceError(code, field); }
function obj(value: unknown, keys: readonly string[]): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) fail('object'); const r = value as Record<string, unknown>; if (Object.keys(r).length !== keys.length || keys.some(k => !Object.hasOwn(r, k))) fail('fields'); return r; }
function hash(value: unknown): asserts value is string { if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail('hash'); }
function num(value: unknown, min: number, max: number): asserts value is number { if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail('number'); }
function bytes(text: string, max: number): void {
  if (typeof text !== 'string') fail('text'); if (text.length > max) fail('text', 'RESOURCE_LIMIT'); let count = 0;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c < 128) count++; else if (c < 2048) count += 2; else if (c >= 0xd800 && c <= 0xdbff) { const d = text.charCodeAt(++i); if (!(d >= 0xdc00 && d <= 0xdfff)) fail('unicode'); count += 4; } else { if (c >= 0xdc00 && c <= 0xdfff) fail('unicode'); count += 3; } if (count > max) fail('text', 'RESOURCE_LIMIT'); }
}
interface Ratio { n: bigint; d: bigint }
function gcd(a: bigint, b: bigint): bigint { while (b) { const t = a % b; a = b; b = t; } return a; }
function reduced(n: bigint, d: bigint): Ratio { const g = gcd(n < 0n ? -n : n, d); return { n: n / g, d: d / g }; }
function rational(value: unknown): Ratio { const r = obj(value, ['numerator', 'denominator']); for (const s of [r.numerator, r.denominator]) if (typeof s !== 'string' || s.length > solarReferenceLimits.rationalDigits || !/^(0|[1-9][0-9]*)$/.test(s)) fail('rational'); const n = BigInt(r.numerator as string), d = BigInt(r.denominator as string); if (d === 0n || gcd(n, d) !== 1n) fail('rational'); return { n, d }; }
function decimal(value: unknown): Ratio {
  if (typeof value !== 'string' || value.length > 256) fail('decimal'); const m = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]{1,3}))?$/.exec(value); if (!m) fail('decimal');
  const exponent = Number(m[3] ?? 0) - (m[2]?.length ?? 0); if (Math.abs(exponent) > 512) fail('decimal'); const n = BigInt(m[1] + (m[2] ?? '')); return exponent >= 0 ? reduced(n * 10n ** BigInt(exponent), 1n) : reduced(n, 10n ** BigInt(-exponent));
}
function same(a: Ratio, b: Ratio): boolean { return a.n * b.d === b.n * a.d; }
function mul(a: Ratio, b: Ratio): Ratio { return reduced(a.n * b.n, a.d * b.d); }
function binaryRatio(value: number): Ratio { if (value === 0) return { n: 0n, d: 1n }; const buffer = new ArrayBuffer(8), view = new DataView(buffer); view.setFloat64(0, value, false); const bits = view.getBigUint64(0, false), exponent = Number((bits >> 52n) & 2047n), fraction = bits & ((1n << 52n) - 1n), significand = exponent ? fraction + (1n << 52n) : fraction, shift = exponent ? exponent - 1023 - 52 : -1074; return shift >= 0 ? reduced(significand << BigInt(shift), 1n) : reduced(significand, 1n << BigInt(-shift)); }
function difference(a: Ratio, b: Ratio): Ratio { const n = a.n * b.d - b.n * a.d; return reduced(n < 0n ? -n : n, a.d * b.d); }
function atLeast(a: Ratio, b: Ratio): boolean { return a.n * b.d >= b.n * a.d; }
const exactCutoff = (() => { const a = mul(mul(decimal('6.62607015e-34'), decimal('299792458')), decimal('1e9')), b = mul(decimal('1.602176634e-19'), decimal('0.5')); return reduced(a.n * b.d, a.d * b.n); })();

/** Construct only in native owner code with independently reviewed exact byte pins.
 * A constructor supplied through JSON, a digest alone, or this capability does not establish scientific truth.
 */
export class NativeSolarAuthority {
  #approvals = new Map<string, Readonly<SolarApproval>>();
  #issued = new WeakMap<object, Readonly<SolarReference>>();
  #hash: SolarHashText;
  constructor(approvals: readonly SolarApproval[], hashText: SolarHashText) {
    inspectJson(approvals, { maxBytes: 16384, maxDepth: 3, maxNodes: 256, maxArrayLength: 16, maxProperties: 5 });
    if (!Array.isArray(approvals) || approvals.length > solarReferenceLimits.approvals || typeof hashText !== 'function') fail('approvals');
    this.#hash = hashText;
    for (const raw of approvals) { const a = obj(raw, ['bundleSHA256', 'sourceSHA256', 'rightsSHA256', 'policySHA256', 'scope']); for (const k of ['bundleSHA256', 'sourceSHA256', 'rightsSHA256', 'policySHA256']) hash(a[k]); if (!['source-reference', 'synthetic-fixture'].includes(a.scope as string) || this.#approvals.has(a.bundleSHA256 as string)) fail('approvals'); this.#approvals.set(raw.bundleSHA256, Object.freeze({ ...raw })); }
  }
  async admit(text: string): Promise<SolarIlluminationToken> {
    bytes(text, solarReferenceLimits.bytes); const bundleHash = await this.#hash(text); hash(bundleHash);
    const approval = this.#approvals.get(bundleHash); if (!approval) fail('approval', 'REFERENCE_NOT_ADMITTED');
    const raw = parseJSON(text); inspectJson(raw, { maxBytes: solarReferenceLimits.bytes, maxDepth: 12, maxNodes: 30000, maxArrayLength: 2366, maxProperties: 32 });
    const b = obj(raw, ['schema', 'kind', 'scope', 'source', 'rights', 'policySHA256', 'fullReference', 'active', 'rounding', 'scientificAdmission', 'slmeValidated']);
    if (b.schema !== 1 || b.kind !== 'lasp-am0-linear-centre-active-v1' || b.scope !== approval.scope || b.scientificAdmission !== false || b.slmeValidated !== false) fail('profile');
    if (b.policySHA256 !== approval.policySHA256) fail('policy', 'INTEGRITY_MISMATCH');
    const source = obj(b.source, ['sha256', 'bytes', 'rows', 'firstNm', 'lastNm', 'stepNm']);
    if (source.sha256 !== approval.sourceSHA256 || source.bytes !== 10305808 || source.rows !== 199885 || source.firstNm !== 115.5 || source.lastNm !== 199999.5 || source.stepNm !== 1) fail('source', 'INTEGRITY_MISMATCH');
    const rights = obj(b.rights, ['text', 'sha256']); if (typeof rights.text !== 'string') fail('rights'); bytes(rights.text, 16384);
    if (rights.sha256 !== approval.rightsSHA256 || await this.#hash(rights.text) !== approval.rightsSHA256) fail('rights', 'INTEGRITY_MISMATCH');
    const full = obj(b.fullReference, ['interpolation', 'supportNm', 'powerWPerM2', 'powerDecimal', 'powerRational', 'uncertainty']);
    if (full.interpolation !== 'linear-in-vacuum-nm-centres' || full.uncertainty !== null || !Array.isArray(full.supportNm) || full.supportNm.length !== 2 || full.supportNm[0] !== 115.5 || full.supportNm[1] !== 199999.5) fail('fullReference');
    num(full.powerWPerM2, Number.MIN_VALUE, 1e12); const power = rational(full.powerRational); if (!same(power, decimal(full.powerDecimal)) || full.powerWPerM2 !== Number(full.powerDecimal)) fail('fullPower');
    const active = obj(b.active, ['minimumGapEV', 'cutoffNm', 'cutoffRational', 'originalKnots', 'samples']);
    if (active.minimumGapEV !== 0.5 || active.originalKnots !== 2365 || !same(rational(active.cutoffRational), exactCutoff)) fail('active.domain');
    num(active.cutoffNm, 2479.68, 2479.69);
    if (!Array.isArray(active.samples) || active.samples.length !== solarReferenceLimits.samples) fail('samples', 'RESOURCE_LIMIT');
    const sourceUncertainty: number[] = [];
    const points = active.samples.map((row: unknown, i: number) => { const p = obj(row, ['x', 'y', 'uncertainty', 'sourceIndex']); num(p.y, 0, 1e12); num(p.uncertainty, 0, 1e12); if (i < 2365 ? p.x !== 115.5 + i || p.sourceIndex !== i : p.x !== active.cutoffNm || p.sourceIndex !== null) fail('active.grid'); sourceUncertainty.push(p.uncertainty); return { x: p.x as number, y: p.y }; });
    const rounding = obj(b.rounding, ['method', 'axisMaxAbsErrorNm', 'irradianceMaxAbsErrorWPerM2PerNm', 'uncertaintyMaxAbsErrorWPerM2PerNm', 'fullPowerAbsErrorWPerM2']);
    if (rounding.method !== 'nearest-binary64-from-exact-rationals') fail('rounding');
    const axisError = rational(rounding.axisMaxAbsErrorNm), powerError = rational(rounding.fullPowerAbsErrorWPerM2);
    if (!atLeast(axisError, difference(binaryRatio(active.cutoffNm), exactCutoff)) || !atLeast(decimal('1e-9'), axisError)
        || !atLeast(powerError, difference(binaryRatio(full.powerWPerM2), power)) || !atLeast(binaryRatio(full.powerWPerM2 * Number.EPSILON), powerError)) fail('rounding.bounds');
    for (const key of ['irradianceMaxAbsErrorWPerM2PerNm', 'uncertaintyMaxAbsErrorWPerM2PerNm']) if (!atLeast(decimal('0.001'), rational(rounding[key]))) fail('rounding.bounds');
    const spectrum = normalizeSpectrum({ schemaVersion: 1, id: 'illumination:' + bundleHash, quantity: 'irradiance', axis: 'nm', wavelength: 'vacuum', unit: 'W/(m2*nm)', samples: points,
      interpolation: { kind: 'linear', maxGap: 1 }, context: { orientation: 'extraterrestrial-AM0-reference-plane', temperatureK: 'not-applicable', collection: 'not-applicable', subGap: 'not-applicable' },
      source: { id: 'source:lasp-tsis1-hsrs-binned-fs-v2-am0', version: 'c2022-11-30', sha256: approval.sourceSHA256, origin: approval.scope === 'synthetic-fixture' ? 'synthetic-fixture' : 'declared-source' } });
    const reference: SolarReference = { activeSpectrum: spectrum, fullReferencePowerWPerM2: full.powerWPerM2, fullReferencePowerDecimal: full.powerDecimal as string, fullReferenceSupportNm: [115.5, 199999.5], minimumGapEV: 0.5,
      sourceUncertaintyWPerM2PerNm: sourceUncertainty, sourceUncertaintyMeaning: 'source-ordinate-no-probability-or-independence-model',
      bundleSHA256: bundleHash, sourceSHA256: approval.sourceSHA256, rightsSHA256: approval.rightsSHA256, policySHA256: approval.policySHA256, scope: approval.scope, scientificAdmission: false, slmeValidated: false, uncertaintyOfFullPower: null };
    const token: SolarIlluminationToken = Object.freeze({ kind: 'native-solar-illumination' }); this.#issued.set(token, frozen(reference)); return token;
  }
  reference(token: SolarIlluminationToken): Readonly<SolarReference> { const value = token && this.#issued.get(token); if (!value) fail('token', 'REFERENCE_NOT_ADMITTED'); return value; }
  forGaps(token: SolarIlluminationToken, gaps: { fundamentalGapEV: number; directAllowedGapEV: number; subGapPolicy: 'cutoff-below-direct-allowed' }) {
    const reference = this.reference(token); inspectJson(gaps, { maxBytes: 1024, maxNodes: 8, maxDepth: 2, maxProperties: 3 }); obj(gaps, ['fundamentalGapEV', 'directAllowedGapEV', 'subGapPolicy']);
    num(gaps.fundamentalGapEV, Number.MIN_VALUE, 20); num(gaps.directAllowedGapEV, gaps.fundamentalGapEV, 20);
    if (gaps.fundamentalGapEV < reference.minimumGapEV || gaps.subGapPolicy !== 'cutoff-below-direct-allowed') return Object.freeze({ status: 'unknown' as const, reason: 'OUTSIDE_APPROVED_ACTIVE_DOMAIN' });
    return Object.freeze({ status: 'known' as const, reference });
  }
}
