import { inspectJson } from '../../contracts/src/json.ts';
import { sealNistSeebeckReference } from '../../data/src/nist-srm3451-reference.ts';
import { interpolateNistSrm3451, nistSrm3451CalibrationMethod } from '../../data/src/nist-srm3451-calibration.ts';
import { sha256Text } from './sha256.ts';

export interface Nist3451CalibrationRequest {
  readonly materialId: 'NIST-SRM-3451';
  readonly temperatureK: number;
  readonly observedMicroVPerK: number;
  readonly expandedUncertainty: { readonly value: number; readonly unit: 'uV/K'; readonly coverageFactor: 2 } | null;
}
function fail(code: string): never { throw Object.assign(Error('Calibration comparison unavailable.'), { code }); }
function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.hasOwn(value, key))) fail('VALIDATION_FAILED');
}
/** Source-prescribed batch fit. An observation remains an unverified caller declaration. */
export async function compareNist3451Calibration(request: Nist3451CalibrationRequest, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 512, maxDepth: 4, maxNodes: 16, maxProperties: 4 });
  fields(request, ['materialId','temperatureK','observedMicroVPerK','expandedUncertainty']);
  if (request.materialId !== 'NIST-SRM-3451' || !Number.isFinite(request.temperatureK) || request.temperatureK <= 0 ||
      request.temperatureK > 10000 || !Number.isFinite(request.observedMicroVPerK) || Math.abs(request.observedMicroVPerK) > 1e6) fail('VALIDATION_FAILED');
  const u = request.expandedUncertainty;
  if (u !== null) {
    fields(u, ['value','unit','coverageFactor']);
    if (!Number.isFinite(u.value) || u.value <= 0 || u.value > 1e6 || u.unit !== 'uV/K' || u.coverageFactor !== 2) fail('VALIDATION_FAILED');
  }
  const input = JSON.parse(JSON.stringify(request)) as Nist3451CalibrationRequest;
  const documentary = await sealNistSeebeckReference('nist-srm3451-calibration', sha256Text);
  if (signal?.aborted) fail('CANCELLED');
  const metadata = { kind: 'nist-srm3451-calibration-comparison-v1' as const, input,
    source: documentary.source, material: documentary.material, certification: documentary.certification, rights: documentary.rights,
    method: nistSrm3451CalibrationMethod, inputTrust: 'caller-declared-unverified' as const,
    specimenIdentity: 'unverified' as const, statisticalSignificance: 'not-assessed' as const,
    scientificAdmission: false as const, residualDefinition: 'observed-minus-source-fit' as const, unit: 'uV/K' as const };
  if (input.temperatureK < nistSrm3451CalibrationMethod.minK || input.temperatureK > nistSrm3451CalibrationMethod.maxK)
    return { ...metadata, status: 'unknown' as const, reason: 'OUTSIDE_CERTIFICATE_FIT_RANGE', reference: null, residual: null };
  const reference = interpolateNistSrm3451({ value: input.temperatureK, unit: 'K' });
  return { ...metadata, status: 'compared' as const, reason: null, reference, residual: input.observedMicroVPerK - reference.seebeck };
}
