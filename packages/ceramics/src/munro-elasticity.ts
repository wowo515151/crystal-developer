import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON, freeze, fail } from '../../imports/src/json.ts';
import { deriveIsotropicElasticity, type CeramicContext, type HashText } from './elastic.ts';
export const munroElasticitySHA256 = '0c760f118ac6c794f647b833d460fe71e81f8d6bdcdd1a3ce318c3ce0fbba23c';
export const munroElasticityBytes = 1562;
interface Material { formula: string; temperatureC: [number,number]; porosity: [number,number];
  E0GPa: number; alphaPerC: number; n: number; B0GPa: number; betaPerC: number; m: number }
interface Reference { id: string; version: string; source: Record<string,unknown>; uncertainty: Record<string,unknown>;
  materials: Record<'alumina'|'spinel',Material> }
/** Munro (2004), Table 1 and equations 6–8. Interpolation within the reported fit domain.
 * Temperature is the table's Celsius coordinate. Porosity is a volume fraction.
 */
export async function evaluateMunroElasticity(text: string, raw: unknown, hash: HashText) {
  inspectJson(raw, { maxBytes: 256, maxDepth: 2, maxNodes: 5, maxProperties: 3 });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 3 ||
      !['material','temperatureC','porosity'].every(key => Object.hasOwn(raw,key))) fail('munro.request');
  const { material, temperatureC, porosity } = raw as { material: 'alumina'|'spinel'; temperatureC: number; porosity: number };
  if (!['alumina','spinel'].includes(material) || !Number.isFinite(temperatureC) || !Number.isFinite(porosity))
    fail('munro.request', 'UNSUPPORTED_CAPABILITY');
  if (typeof text !== 'string' || new TextEncoder().encode(text).length !== munroElasticityBytes ||
      await hash(text) !== munroElasticitySHA256) fail('munro.sourceIdentity');
  const reference = parseJSON(text) as Reference, row = reference.materials[material];
  if (temperatureC < row.temperatureC[0] || temperatureC > row.temperatureC[1] ||
      porosity < row.porosity[0] || porosity > row.porosity[1]) fail('munro.domain', 'UNSUPPORTED_CAPABILITY');
  // Quantize the power-function results for stable cross-runtime identity, not measurement precision.
  const round = (v: number) => Math.round(v * 1e9) / 1e9;
  const E = round(row.E0GPa * (1 - row.alphaPerC * temperatureC) * Math.pow(1 - porosity, row.n));
  const B = round(row.B0GPa * (1 - row.betaPerC * temperatureC) * Math.pow(1 - porosity, row.m));
  if (!(E > 0 && B > 0 && 9 * B > E)) fail('munro.stability');
  const G = 3 * B * E / (9 * B - E);
  const context: CeramicContext = { subject: { kind: 'structure', id: 'munro:' + material + ':' + temperatureC + ':' + porosity },
    method: { id: 'munro-2004-isotropic-fit', version: '1' }, thermodynamic: { kind: 'temperature-dependent', temperatureK: temperatureC + 273.15 },
    form: 'polycrystalline-mean-porosity:' + porosity, averaging: 'isotropic' };
  const provenance = { origin: 'declared-model', sourceId: reference.id, sourceVersion: reference.version, sourceSHA256: munroElasticitySHA256 };
  const term = (id: string, value: number) => ({ id, version: '1', status: 'known', value: value * 1e9, unit: 'Pa', context, provenance,
    uncertainty: { kind: 'unknown' } });
  const derived = await deriveIsotropicElasticity({ schemaVersion: 1, bulk: term('bulk', B), shear: term('shear', G), density: null }, hash);
  return freeze({ kind: 'source-bound-polycrystalline-ceramic-elastic-fit', material, formula: row.formula, temperatureC, porosity,
    source: reference.source, sourceSHA256: munroElasticitySHA256, fitDomain: { temperatureC: row.temperatureC, porosity: row.porosity },
    estimatesGPa: { young: E, bulk: B, shear: G }, sourceUncertainty: reference.uncertainty, derived,
    uncertainty: 'DERIVED_COVARIANCE_AND_UNCERTAINTY_UNKNOWN', specimenIdentity: 'unknown', density: 'not-predicted',
    strength: 'not-predicted', scientificAdmission: false, experimentalValidation: false });
}
