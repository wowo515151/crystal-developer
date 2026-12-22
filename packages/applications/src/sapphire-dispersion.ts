import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON, freeze, fail } from '../../imports/src/json.ts';
import type { HashText } from '../../ceramics/src/elastic.ts';
export const sapphireDispersionSHA256 = 'dbdc839efce897cd5af2c14863138fdfe9246a859d417496127f1afc141bcf1b';
export const sapphireDispersionBytes = 1965;
interface Reference { id: string; version: string; source: Record<string,unknown>; temperatureC: number; wavelengthNm: [number,number];
  coefficients: Record<'ordinary'|'extraordinary', [number,number][]> }
/** Principal indices from the database's Sellmeier formula 1 at its reference temperature.
 * Each pair is amplitude and resonance wavelength (µm). No arbitrary propagation angle is modeled.
 */
export async function evaluateSapphireDispersion(text: string, raw: unknown, hash: HashText) {
  inspectJson(raw, { maxBytes: 128, maxDepth: 2, maxNodes: 4, maxProperties: 2 });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 2 ||
      !['wavelengthNm','temperatureC'].every(k => Object.hasOwn(raw,k))) fail('sapphire.request');
  const { wavelengthNm, temperatureC } = raw as { wavelengthNm: number; temperatureC: number };
  if (!Number.isFinite(wavelengthNm) || !Number.isFinite(temperatureC)) fail('sapphire.request', 'UNSUPPORTED_CAPABILITY');
  if (typeof text !== 'string' || new TextEncoder().encode(text).length !== sapphireDispersionBytes ||
      await hash(text) !== sapphireDispersionSHA256) fail('sapphire.sourceIdentity');
  const reference = parseJSON(text) as Reference;
  if (temperatureC !== reference.temperatureC || wavelengthNm < reference.wavelengthNm[0] ||
      wavelengthNm > reference.wavelengthNm[1]) fail('sapphire.domain', 'UNSUPPORTED_CAPABILITY');
  const wavelengthUm = wavelengthNm / 1000, squared = wavelengthUm * wavelengthUm;
  const index = (terms: [number,number][]) => {
    let n2 = 1;
    for (const [amplitude, poleUm] of terms) n2 += amplitude * squared / (squared - poleUm * poleUm);
    if (!Number.isFinite(n2) || n2 <= 0) fail('sapphire.numeric');
    return Math.sqrt(n2);
  };
  const ordinary = index(reference.coefficients.ordinary), extraordinary = index(reference.coefficients.extraordinary);
  return freeze({ kind: 'source-bound-principal-sapphire-dispersion', material: 'synthetic-alpha-Al2O3',
    wavelengthNm, temperatureC, ordinary, extraordinary, birefringenceOrdinaryMinusExtraordinary: ordinary - extraordinary,
    source: reference.source, sourceId: reference.id, sourceVersion: reference.version, sourceSHA256: sapphireDispersionSHA256,
    scope: 'principal-indices-at-reference-temperature', extinction: 'not-provided', uncertainty: 'unknown',
    specimenIdentity: 'unknown', scientificAdmission: false, experimentalValidation: false });
}
