import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON, freeze, fail } from '../../imports/src/json.ts';
import type { HashText } from '../../ceramics/src/elastic.ts';
export const lithiumNiobateSHA256 = '9db58187f9cafe96a90acaf5c709e8ff1b80f3d0917249ba9534be36f276ffe4';
export const lithiumNiobateBytes = 2311;
interface Knot { temperatureC: number; e33Cm2: number; epsilon33FPerM: number; tanDelta33: number }
interface Reference { id: string; version: string; source: Record<string,unknown>; knots: Knot[] }
/** Real axial stress-charge contribution at a published temperature knot. Other strains and fields are zero.
 * This is a linear constitutive illustration, not a device or frequency-response model.
 */
export async function evaluateLithiumNiobate(text: string, raw: unknown, hash: HashText) {
  inspectJson(raw, { maxBytes: 256, maxDepth: 2, maxNodes: 5, maxProperties: 3 });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 3 ||
      !['temperatureC','strain3','field3VPerM'].every(k => Object.hasOwn(raw,k))) fail('lithium.request');
  const { temperatureC, strain3, field3VPerM } = raw as { temperatureC: number; strain3: number; field3VPerM: number };
  if (![temperatureC,strain3,field3VPerM].every(Number.isFinite) || Math.abs(strain3) > 0.001 ||
      Math.abs(field3VPerM) > 1e6) fail('lithium.request', 'UNSUPPORTED_CAPABILITY');
  if (typeof text !== 'string' || new TextEncoder().encode(text).length !== lithiumNiobateBytes ||
      await hash(text) !== lithiumNiobateSHA256) fail('lithium.sourceIdentity');
  const reference = parseJSON(text) as Reference, knot = reference.knots.find(k => k.temperatureC === temperatureC);
  if (!knot) fail('lithium.temperature', 'UNSUPPORTED_CAPABILITY');
  const piezo = knot.e33Cm2 * strain3, dielectric = knot.epsilon33FPerM * field3VPerM;
  return freeze({ kind: 'source-bound-real-axial-stress-charge', material: 'congruent-monocrystalline-LiNbO3',
    temperatureC, strain3, field3VPerM, coefficients: knot, source: reference.source,
    sourceId: reference.id, sourceVersion: reference.version, sourceSHA256: lithiumNiobateSHA256,
    displacement: { piezoCm2: piezo, dielectricCm2: dielectric, totalCm2: piezo + dielectric },
    boundary: 'constant-strain-permittivity; other-strains-and-fields-zero; crystal-axis-3',
    domain: 'published-temperature-knots-only; numerical-input-bounds-not-validated-field-range',
    loss: 'source-tan-delta-reported; complex-response-not-modeled', uncertainty: 'unknown',
    specimenIdentity: 'unknown', scientificAdmission: false, experimentalValidation: false });
}
