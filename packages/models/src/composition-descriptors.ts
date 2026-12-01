import type { Composition } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze, parseJSON } from '../../imports/src/json.ts';

export type DescriptorComposition = Pick<Composition, 'basis' | 'basisStatus' | 'elements'>;
export const descriptorElementSchemaSHA256 = 'e005776a04c5ff2114dc27bff74d624102b0243e1e2f24031a0fec1a46f0366a';
const descriptorElementCheckoutSHA256 = '7de7527ac279d2409adce8bec327c7b3edd2cf4429b5d08a0899c44f23c3d6aa';
export const compositionDescriptorProfileSHA256 = '5b37c74191d13227f4d77346dc6cf23710447000af9966738cdfe3df36d70bf7';
export const compositionDescriptorNames = Object.freeze(['count-elements', 'stoich-L2', 'stoich-L3', 'stoich-L5', 'stoich-L7', 'stoich-L10', 'entropy-natural', 'mean-Z', 'sd-Z', 'min-Z', 'max-Z', 'range-Z', 'oxygen-fraction']);
export const compositionDescriptorLimits = Object.freeze({ inputBytes: 32768, elements: 118, features: 32, amountDigits: 40, rationalBits: 16384, intermediateBits: 32768, gcdIterations: 200000, rationalOperations: 1024 });
export const compositionDescriptorDefinition = freeze({ schemaVersion: 1, id: 'atomic-number-stoichiometry-v1', elementSchemaSHA256: descriptorElementSchemaSHA256,
  elementSchemaCheckoutSHA256: descriptorElementCheckoutSHA256, elementSourceIdentity: 'git-lf-canonical-windows-crlf-exact-representation-only',
  features: compositionDescriptorNames.map(id => ({ id, unit: '1' })), basis: 'atom-count-ratio', fractions: 'exact-positive-ratios-then-nearest-even-binary64', norms: 'max-scaled-Lp-powers-2-3-5-7-10',
  entropy: 'negative-sum-f-times-natural-log-f', atomicStatistics: 'fraction-weighted-population-two-pass', order: 'ascending-atomic-number', normalization: 'none-model-training-only-separate', limits: compositionDescriptorLimits });
export interface CompositionDescriptorProfile { readonly kind: 'native-composition-descriptor-profile'; readonly sha256: string }
export interface CompositionDescriptorVector { readonly kind: 'native-composition-descriptor-vector'; readonly profileSHA256: string; readonly units: 'all-dimensionless'; readonly geometry: 'not_used'; readonly scientificAdmission: false }
export class CompositionDescriptorError extends Error {
  readonly code = 'COMPOSITION_DESCRIPTOR_REJECTED'; readonly field: string;
  constructor(field: string) { super('Composition descriptor rejected'); this.name = 'CompositionDescriptorError'; this.field = field; }
}
function reject(field: string): never { throw new CompositionDescriptorError(field); }
function object(value: unknown, fields: readonly string[]): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) reject('CLOSED_FIELDS'); const data = value as Record<string, unknown>; if (Object.keys(data).length !== fields.length || fields.some(k => !Object.hasOwn(data, k))) reject('CLOSED_FIELDS'); return data; }
interface ProfileData { readonly order: ReadonlyMap<string, number> }
const profiles = new WeakMap<object, ProfileData>(), vectors = new WeakMap<object, { profile: CompositionDescriptorProfile; values: readonly number[] }>();
export async function createCompositionDescriptorProfile(elementSchemaText: string, hashExactText: (text: string) => Promise<string>): Promise<CompositionDescriptorProfile> {
  if (typeof elementSchemaText !== 'string' || elementSchemaText.length > 16384 || typeof hashExactText !== 'function') reject('ELEMENT_SCHEMA_BOUND');
  const sourceSHA256 = await hashExactText(elementSchemaText);
  if (sourceSHA256 !== descriptorElementSchemaSHA256 && sourceSHA256 !== descriptorElementCheckoutSHA256) reject('ELEMENT_SCHEMA_PIN');
  const raw = parseJSON(elementSchemaText); if (!raw || typeof raw !== 'object' || !('enum' in raw)) reject('ELEMENT_ENUM'); const elements = raw.enum;
  if (!Array.isArray(elements) || elements.length !== 118 || elements.some(v => typeof v !== 'string') || new Set(elements).size !== 118) reject('ELEMENT_ENUM');
  for (const [name, z] of [['H', 1], ['He', 2], ['C', 6], ['O', 8], ['Fe', 26], ['Og', 118]] as const) if (elements[z - 1] !== name) reject('ELEMENT_LANDMARK');
  const sha256 = await hashExactText(canonical(compositionDescriptorDefinition)); if (sha256 !== compositionDescriptorProfileSHA256) reject('PROFILE_HASH');
  const token = Object.freeze({ kind: 'native-composition-descriptor-profile' as const, sha256 }); profiles.set(token, { order: new Map(elements.map((name, i) => [name as string, i + 1])) }); return token;
}
interface Ratio { n: bigint; d: bigint }
interface Work { gcdIterations: number; rationalOperations: number }
function reduce(n: bigint, d: bigint, work: Work): Ratio {
  if (++work.rationalOperations > compositionDescriptorLimits.rationalOperations || n <= 0n || d <= 0n || n >> 32768n || d >> 32768n) reject('RATIONAL_WORK_BOUND');
  let a = n, b = d; while (b) { if (++work.gcdIterations > compositionDescriptorLimits.gcdIterations) reject('RATIONAL_WORK_BOUND'); const r = a % b; a = b; b = r; }
  n /= a; d /= a; if (n >> 16384n || d >> 16384n) reject('RATIONAL_WORK_BOUND'); return { n, d };
}
function nearestFraction(n: bigint, d: bigint): number {
  if (n <= 0n || n > d) reject('NORMALIZED_FRACTION'); let exponent = n.toString(2).length - d.toString(2).length;
  if (exponent >= 0 ? n < (d << BigInt(exponent)) : (n << BigInt(-exponent)) < d) exponent--;
  if (exponent < -1022 || exponent > 0) reject('NORMALIZED_NUMERICAL_RANGE');
  const scaled = n << BigInt(52 - exponent); let q = scaled / d; const r = scaled % d;
  if (2n * r > d || 2n * r === d && q % 2n !== 0n) q++;
  if (q === 1n << 53n) { q >>= 1n; exponent++; }
  const view = new DataView(new ArrayBuffer(8)); view.setBigUint64(0, BigInt(exponent + 1023) << 52n | q - (1n << 52n), false); const result = view.getFloat64(0, false);
  if (!(result > 0 && result <= 1)) reject('NORMALIZED_NUMERICAL_RANGE'); return result;
}
/** Mathematical ratio projection only. Full science/provenance validation belongs
 * to normalizeComposition and the native source controller before projection.
 */
export function prepareCompositionDescriptors(profile: CompositionDescriptorProfile, raw: DescriptorComposition | unknown): CompositionDescriptorVector {
  const native = profile && profiles.get(profile); if (!native) reject('NATIVE_PROFILE');
  inspectJson(raw, { maxBytes: compositionDescriptorLimits.inputBytes, maxDepth: 4, maxNodes: 1024, maxArrayLength: 118, maxProperties: 3 });
  const data = object(raw, ['basis', 'basisStatus', 'elements']); if (data.basis !== 'atom-count-ratio' || data.basisStatus !== 'exact') reject('COMPOSITION_BASIS_UNRESOLVED');
  if (!Array.isArray(data.elements) || data.elements.length < 1 || data.elements.length > 118) reject('ELEMENT_COUNT');
  const work = { gcdIterations: 0, rationalOperations: 0 }, seen = new Set<string>();
  const parsed = data.elements.map(raw => { const entry = object(raw, ['element', 'amount']); if (typeof entry.element !== 'string' || !native.order.has(entry.element) || seen.has(entry.element)) reject('UNKNOWN_OR_DUPLICATE_ELEMENT'); if (typeof entry.amount !== 'string' || entry.amount.length > 81 || !/^[1-9][0-9]{0,39}(?:\/[1-9][0-9]{0,39})?$/.test(entry.amount)) reject('POSITIVE_RATIONAL'); seen.add(entry.element); const [n, d = '1'] = entry.amount.split('/'); return { z: native.order.get(entry.element)!, n: BigInt(n), d: BigInt(d) }; }).sort((a, b) => a.z - b.z);
  const entries = parsed.map(p => ({ z: p.z, ...reduce(p.n, p.d, work) })); let total = { n: 0n, d: 1n };
  for (const p of entries) total = reduce(total.n * p.d + p.n * total.d, total.d * p.d, work);
  const fractions = entries.map(p => { const f = reduce(p.n * total.d, p.d * total.n, work); return nearestFraction(f.n, f.d); });
  const largest = Math.max(...fractions), norms = [2, 3, 5, 7, 10].map(p => { let sum = 0; for (const f of fractions) sum += (f / largest) ** p; return largest * sum ** (1 / p); });
  let entropy = 0, mean = 0; for (let i = 0; i < fractions.length; i++) { entropy -= fractions[i] * Math.log(fractions[i]); mean += fractions[i] * entries[i].z; }
  let variance = 0; for (let i = 0; i < fractions.length; i++) variance += fractions[i] * (entries[i].z - mean) ** 2;
  const oxygenIndex = entries.findIndex(p => p.z === 8), values = [entries.length, ...norms, entropy, mean, Math.sqrt(variance), entries[0].z, entries.at(-1)!.z, entries.at(-1)!.z - entries[0].z, oxygenIndex < 0 ? 0 : fractions[oxygenIndex]].map(v => v === 0 ? 0 : v);
  if (values.length !== 13 || values.some(v => !Number.isFinite(v) || v < 0 || v > 118)) reject('NUMERICAL_RANGE');
  const token: CompositionDescriptorVector = Object.freeze({ kind: 'native-composition-descriptor-vector', profileSHA256: profile.sha256, units: 'all-dimensionless', geometry: 'not_used', scientificAdmission: false }); vectors.set(token, { profile, values: Object.freeze(values) }); return token;
}
export function compositionDescriptorValues(profile: CompositionDescriptorProfile, vector: CompositionDescriptorVector): readonly number[] { const value = vector && vectors.get(vector); if (!value || value.profile !== profile) reject('NATIVE_VECTOR'); return value.values; }
