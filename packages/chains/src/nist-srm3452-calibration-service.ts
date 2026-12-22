import { inspectJson } from '../../contracts/src/json.ts';
import { interpolateNistSrm3452, nist3452Method, nist3452Source } from '../../data/src/nist-srm3452-calibration.ts';

export interface Nist3452CalibrationRequest {
  readonly materialId: 'NIST-SRM-3452';
  readonly temperatureK: number;
  readonly observedMicroVPerK: number;
  readonly expandedUncertainty: { readonly value: number; readonly unit: 'uV/K'; readonly coverageFactor: 2 } | null;
}
function fail(code: string): never { throw Object.assign(Error('Calibration comparison unavailable.'), { code }); }
function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.hasOwn(value, key))) fail('VALIDATION_FAILED');
}
/** Compare a caller declaration to the certificate's batch fit, without specimen admission. */
export async function compareNist3452Calibration(request: Nist3452CalibrationRequest, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 512, maxDepth: 4, maxNodes: 16, maxProperties: 4 });
  fields(request, ['materialId','temperatureK','observedMicroVPerK','expandedUncertainty']);
  if (request.materialId !== 'NIST-SRM-3452' || !Number.isFinite(request.temperatureK) || request.temperatureK <= 0 ||
      request.temperatureK > 10000 || !Number.isFinite(request.observedMicroVPerK) || Math.abs(request.observedMicroVPerK) > 1e6) fail('VALIDATION_FAILED');
  const u = request.expandedUncertainty;
  if (u !== null) {
    fields(u, ['value','unit','coverageFactor']);
    if (!Number.isFinite(u.value) || u.value <= 0 || u.value > 1e6 || u.unit !== 'uV/K' || u.coverageFactor !== 2) fail('VALIDATION_FAILED');
  }
  const input = JSON.parse(JSON.stringify(request)) as Nist3452CalibrationRequest;
  if (signal?.aborted) fail('CANCELLED');
  const metadata = { kind: 'nist-srm3452-calibration-comparison-v1' as const, input, source: nist3452Source,
    method: nist3452Method, inputTrust: 'caller-declared-unverified' as const, specimenIdentity: 'unverified' as const,
    statisticalSignificance: 'not-assessed' as const, scientificAdmission: false as const,
    residualDefinition: 'observed-minus-source-fit' as const, unit: 'uV/K' as const };
  const reference = interpolateNistSrm3452(input.temperatureK);
  if (!reference) return { ...metadata, status: 'unknown' as const, reason: 'OUTSIDE_CERTIFICATE_FIT_RANGE', reference: null, residual: null };
  return { ...metadata, status: 'compared' as const, reason: null, reference, residual: input.observedMicroVPerK - reference.seebeck };
}
