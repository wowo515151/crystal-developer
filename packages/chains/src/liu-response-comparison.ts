import { sealLiuResponseReference, inspectLiuResponseReference } from '../../detectors/src/liu-response-reference.ts';
import { elementaryChargeC, checked } from '../../detectors/src/context.ts';
import { photonEnergyJ } from '../../spectra/src/constants.ts';
import { sha256Text } from './sha256.ts';

/** Conditional conversion of two reported pairs, without issuing a detector scenario. */
export async function compareLiuResponseReference(wavelengthNm: number, signal?: AbortSignal) {
  const fail = (code: string): never => { throw Object.assign(Error('Response comparison unavailable.'), { code }); };
  if (signal?.aborted) fail('CANCELLED');
  if (!Number.isFinite(wavelengthNm) || wavelengthNm < 1 || wavelengthNm > 1000000) fail('VALIDATION_FAILED');
  const projectId = 'standalone:liu-2023';
  const record = await sealLiuResponseReference(projectId, sha256Text);
  const inspected = await inspectLiuResponseReference(record, projectId, sha256Text, wavelengthNm);
  if (signal?.aborted) fail('CANCELLED');
  const row = inspected.reported;
  const metadata = { kind: 'liu-2023-response-comparison-v1' as const, wavelengthNm,
    sourceRecordSHA256: inspected.sourceRecordSHA256, bindingSHA256: inspected.bindingSHA256,
    source: inspected.source.source, attribution: inspected.source.attribution, rights: inspected.source.rights,
    biasV: inspected.source.facts.biasV, context: inspected.context,
    convention: inspected.spectralConvention, unmatchedNoiseBiasV: inspected.source.facts.unmatchedNoiseBiasV,
    noiseJoin: inspected.noiseJoin, detectorQualification: 'unknown' as const, scientificAdmission: false as const,
    criterion: 'reported-responsivity-rounded-to-0.01-A-per-W' as const, experimentalUncertainty: null };
  if (!row) return { ...metadata, status: 'unknown' as const, comparison: null };
  const calculatedAW = checked((row.eqePercent / 100) * elementaryChargeC / photonEnergyJ(wavelengthNm, 'nm'), 'conditionalResponsivity');
  const residualAW = calculatedAW - row.responsivityAW;
  return { ...metadata, status: 'compared' as const, comparison: { ...row, calculatedAW, residualAW,
    displayAgreement: Math.abs(residualAW) <= 0.005 + 2e-12, unit: 'A/W' as const } };
}
