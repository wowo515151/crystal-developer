import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON, freeze, fail } from '../../imports/src/json.ts';
import { deriveEquilibriumDensity, type CeramicContext, type HashText } from './elastic.ts';

/** SHA-256 of the attributed factual transcription, not of the article. */
export const mgoEosReferenceSHA256 = '9718fb86751093264b95b032479d11ff9e0fc09003597e7cc62bcf052a14aa05';
interface Reference {
  id: string; version: string; source: Record<string, unknown>;
  reference: { temperatureK: number; volumeA3PerConventionalCell: number; volumeStandardUncertaintyA3: number;
    bulkIsothermalGPa: number; bulkFixed: boolean; bulkPressureDerivative: number;
    bulkPressureDerivativeStandardUncertainty: number; formulaUnitsPerConventionalCell: number;
    atomsPerFormulaUnit: number; molarMassGPerMol: number; avogadroPerMol: number };
  comparisonTable1: { pressureGPa: number; volumeA3: number }[];
}

/** Speziale et al. (2001), Table 2 / Fig. 5, third-order Birch–Murnaghan
 * 300 K isotherm. Invert the monotone compression branch by bounded bisection.
 * The fit uses a fixed K0T. Table 1 is fitting data, not independent validation.
 */
export async function evaluateMgoEosReference(text: string, request: unknown, hash: HashText) {
  inspectJson(request, { maxBytes: 128, maxDepth: 2, maxNodes: 4, maxProperties: 1 });
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).length !== 1 ||
      !Object.hasOwn(request, 'pressureGPa')) fail('mgo.request');
  const pressureGPa = (request as { pressureGPa: number }).pressureGPa;
  if (!Number.isFinite(pressureGPa) || pressureGPa < 0 || pressureGPa > 52.2) fail('mgo.pressure', 'UNSUPPORTED_CAPABILITY');
  if (typeof text !== 'string' || text.length > 4096 || await hash(text) !== mgoEosReferenceSHA256) fail('mgo.sourceIdentity');
  const reference = parseJSON(text) as Reference, r = reference.reference;
  const v0 = r.volumeA3PerConventionalCell, k = r.bulkIsothermalGPa, kp = r.bulkPressureDerivative;
  const pressure = (v: number) => {
    const ratio = v0 / v, x = Math.pow(ratio, 2 / 3);
    return 1.5 * k * (Math.pow(ratio, 7 / 3) - Math.pow(ratio, 5 / 3)) * (1 + 0.75 * (kp - 4) * (x - 1));
  };
  let lo = 0.7 * v0, hi = v0;
  if (pressure(lo) < pressureGPa || k <= 0 || kp < 3.9 || kp > 4.1) fail('mgo.branch');
  if (pressureGPa !== 0) for (let i = 0; i < 60; ++i) {
    const mid = (lo + hi) / 2;
    if (pressure(mid) > pressureGPa) lo = mid; else hi = mid;
  }
  // Quantize the solved cell volume before hashing derived records across runtimes.
  // This is a numeric representation choice, not a measurement precision claim.
  const rounded = (value: number) => Math.round(value * 1e10) / 1e10;
  const volumeA3 = pressureGPa === 0 ? v0 : rounded((lo + hi) / 2);
  const context: CeramicContext = { subject: { kind: 'structure', id: 'periclase:ideal-rocksalt:300K:P' + pressureGPa },
    method: { id: 'speziale-bm3-fixed-k', version: reference.version },
    thermodynamic: { kind: 'temperature-dependent', temperatureK: 300 }, form: 'ideal-stoichiometric-rocksalt', averaging: 'not-applicable' };
  const provenance = { origin: 'declared-model', sourceId: reference.id, sourceVersion: reference.version, sourceSHA256: mgoEosReferenceSHA256 };
  const term = (id: string, value: number, unit: string) => ({ id, version: '1', status: 'known', value, unit, context,
    provenance, uncertainty: { kind: 'unknown' } });
  const massPerAtom = term('periclase:mass-per-atom', r.molarMassGPerMol / 1000 / r.avogadroPerMol / r.atomsPerFormulaUnit, 'kg/atom');
  const volume = { ...term('periclase:equilibrium-volume', volumeA3 / r.formulaUnitsPerConventionalCell / r.atomsPerFormulaUnit, 'angstrom^3/atom'),
    volumeState: 'equilibrium' };
  const density = await deriveEquilibriumDensity({ schemaVersion: 1, massPerAtom, equilibriumVolume: volume }, hash);
  const comparisons = reference.comparisonTable1.map(row => ({ ...row, pressureResidualGPa: rounded(pressure(row.volumeA3) - row.pressureGPa) }));
  return freeze({ kind: 'periclase-bm3-isotherm-estimate', source: reference.source, sourceSHA256: mgoEosReferenceSHA256,
    pressureGPa, temperatureK: 300, volumeA3PerConventionalCell: volumeA3, pressureResidualGPa: rounded(pressure(volumeA3) - pressureGPa),
    density, comparisons, comparisonScope: 'same-study-fit-residuals-not-independent-validation',
    uncertainty: 'UNPROPAGATED_FIT_COVARIANCE_AND_COMPOSITION', specimenIdentity: 'unknown',
    scientificAdmission: false, experimentalValidation: false, productDensity: 'not-predicted', strength: 'not-predicted' });
}
