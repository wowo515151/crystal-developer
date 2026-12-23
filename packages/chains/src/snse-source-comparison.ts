import { nguyenSnSeCurveInputs } from '../../data/src/te-nguyen-snse-reference.mjs';
import { zhouSnSeElectricalCurveInputs } from '../../data/src/te-zhou-snse-reference.mjs';
import { calculateNguyenSnSeReference } from '../../thermoelectric/src/nguyen-snse-reference.ts';
import { calculateZhouSnSeElectricalReference } from '../../thermoelectric/src/zhou-snse-reference.ts';
import { inspectZhouSnSeThermalJoin } from '../../thermoelectric/src/zhou-snse-thermal-join-check.ts';
import type { RowAssessment } from '../../ranking/src/ranking.ts';

export type SnSeSource = 'nguyen' | 'zhou';
export function snseSourceTemperatures(source: SnSeSource): readonly number[] {
  if (source !== 'nguyen' && source !== 'zhou') throw Object.assign(Error('Unknown source.'), { code: 'VALIDATION_FAILED' });
  const curves = source === 'nguyen' ? nguyenSnSeCurveInputs : zhouSnSeElectricalCurveInputs;
  return curves[0].samples.map(point => point.temperature);
}
/** Exact-knot source-class arithmetic. No specimen or transport-model admission. */
export async function compareSnSeSource(source: SnSeSource, temperatureK: number, signal?: AbortSignal) {
  const fail = (code: string): never => { throw Object.assign(Error('Source comparison unavailable.'), { code }); };
  if (signal?.aborted) fail('CANCELLED');
  if ((source !== 'nguyen' && source !== 'zhou') || !Number.isFinite(temperatureK) || temperatureK <= 0 || temperatureK > 10000)
    fail('VALIDATION_FAILED');
  const reference = source === 'nguyen' ? await calculateNguyenSnSeReference() : await calculateZhouSnSeElectricalReference();
  const thermalEligibility = source === 'zhou' ? await inspectZhouSnSeThermalJoin() : null;
  if (signal?.aborted) fail('CANCELLED');
  const curves = source === 'nguyen' ? nguyenSnSeCurveInputs : zhouSnSeElectricalCurveInputs;
  const snapshot = reference.sourceSnapshot as unknown as Record<string, any>;
  const sourceInfo = source === 'nguyen'
    ? { citation: snapshot.citation, doi: snapshot.doi, article: snapshot.article, rights: snapshot.rights, class: snapshot.class }
    : { citation: snapshot.source.citation, doi: snapshot.source.doi, article: snapshot.source.articleURL,
      rights: snapshot.source.license, class: snapshot.electrical.class };
  const metadata = { source, temperatureK, sourceInfo, sourceSnapshotSHA256: reference.sourceSnapshotSHA256,
    curveSHA256: reference.curveSHA256, scope: 'source-class-only' as const, scientificAdmission: false as const,
    specimenIdentity: 'unverified' as const, uncertainty: 'not-propagated' as const,
    thermalJoin: 'unavailable' as const, thermalEligibility, interpolation: 'none' as const };
  const row = reference.results.find(item => item.temperatureK === temperatureK);
  // Source-class arithmetic supplies neither a generated candidate nor a ranking row.
  // Preserve the ranking service's missing/unknown semantics without issuing a score.
  const candidateUse = source === 'zhou' ? {
    scope: 'source-class-only' as const, status: 'withheld' as const,
    category: 'missing' as RowAssessment['category'], scoreStatus: 'unavailable' as RowAssessment['scoreStatus'],
    score: null, frontier: null, candidateCount: 0,
    reasons: [ ...(row ? [] : ['EXACT_SOURCE_KNOT_REQUIRED']), 'CANDIDATE_BOUND_MODEL_AND_SPECIMEN_MISSING',
      ...thermalEligibility!.reasons, 'PROCESS_COST_AND_INCUMBENT_EVIDENCE_MISSING' ],
    scientificAdmission: false as const,
  } : null;
  if (!row) return { ...metadata, candidateUse, status: 'unknown' as const, reason: 'EXACT_SOURCE_KNOT_REQUIRED', inputs: null, calculation: null };
  const inputs = curves.map(curve => ({ quantity: curve.quantity, unit: curve.unit,
    sample: curve.samples.find(point => point.temperature === temperatureK) ?? null }));
  return { ...metadata, candidateUse, status: 'compared' as const, reason: null, inputs, calculation: row.calculation };
}
