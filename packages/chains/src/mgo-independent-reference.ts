import { estimateMgoEos } from './mgo-eos-service.ts';
import { sha256Text } from './sha256.ts';
import { freeze, fail, parseJSON } from '../../imports/src/json.ts';
import { describeMgoProductApplicability } from './mgo-product-applicability.mjs';

export const mgoIndependentReferenceSHA256 = '460617400a41c0cad172c5e678b2692f366a271425aca2549e546f7d021c2409';
interface Reference {
  id: string; source: { doi: string }; conditions: { temperatureK: number; temperatureBasis: string };
  protocol: { maxPressureGPa: number; relativeDensityTolerance: number };
  excluded: { count: number }; rows: { pressureGPa: number; densityGPerCm3: number; densitySDGPerCm3: number }[];
}
/** Cross-study screening of the fixed compression branch. Pressure and density are correlated in the reference. */
export async function compareMgoIndependentReference(model: string, referenceText: string, signal?: AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Comparison cancelled.'), { code: 'CANCELLED' }); };
  active();
  if (typeof referenceText !== 'string' || referenceText.length > 4096 ||
      await sha256Text(referenceText) !== mgoIndependentReferenceSHA256) fail('mgoIndependent.sourceIdentity');
  const reference = parseJSON(referenceText) as Reference;
  const rows = [];
  let modelSource: Record<string, unknown> | undefined, modelSHA256: string | undefined;
  for (const row of reference.rows) {
    active();
    const estimate = await estimateMgoEos(model, { pressureGPa: row.pressureGPa }, signal);
    const density = estimate.density.values.density;
    modelSource = estimate.source; modelSHA256 = estimate.sourceSHA256;
    if (density.status !== 'known' || density.value === null || estimate.temperatureK !== reference.conditions.temperatureK ||
        row.pressureGPa > reference.protocol.maxPressureGPa) fail('mgoIndependent.domain');
    const measuredKgM3 = row.densityGPerCm3 * 1000;
    const relativeDifference = (density.value - measuredKgM3) / measuredKgM3;
    rows.push({ ...row, predictedKgM3: density.value, relativeDifference,
      screen: Math.abs(relativeDifference) <= reference.protocol.relativeDensityTolerance ? 'pass' as const : 'fail' as const });
  }
  active();
  return freeze({ schemaVersion: 1, method: 'cross-study-mgo-density-screen', sourceId: reference.id,
    sourceDOI: reference.source.doi, referenceSHA256: mgoIndependentReferenceSHA256,
    modelSource, modelSHA256,
    productApplicability: describeMgoProductApplicability(),
    temperatureK: reference.conditions.temperatureK, temperatureBasis: reference.conditions.temperatureBasis, relativeDensityTolerance: reference.protocol.relativeDensityTolerance,
    rows, accounting: { attempted: rows.length + reference.excluded.count, eligible: rows.length,
      succeeded: rows.filter(r => r.screen === 'pass').length, failed: rows.filter(r => r.screen === 'fail').length,
      excluded: reference.excluded.count },
    scope: 'cross-study-nominal-density-screen', pressureCorrelation: 'reference-pressure-derived-from-acoustic-and-density-data',
    uncertainty: 'not-propagated', scientificAdmission: false, independentAbsolutePressureValidation: false,
    limitations: ['Pressure-scale and specimen-form differences remain relevant.', 'Threshold is a screening choice, not a statistical test.',
      'No porous-product density, strength or manufacturing qualification is inferred.'] });
}
