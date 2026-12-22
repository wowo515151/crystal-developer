import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from './sha256.ts';

export const nist3452SourceSHA256 = 'b0ae19c2f9e180162d744006ab8a42c87e553d2b30e9da552d68193c5dfafce1';
export interface Nist3452Request {
  readonly materialId: 'NIST-SRM-3452';
  readonly temperatureK: number;
  readonly observedMicroVPerK: number;
  readonly expandedUncertainty: { readonly value: number; readonly unit: 'uV/K'; readonly coverageFactor: 2 } | null;
}
function fail(code: string): never { throw Object.assign(Error('Seebeck comparison unavailable.'), { code }); }
function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length ||
      keys.some(key => !Object.hasOwn(value, key))) fail('VALIDATION_FAILED');
}
/** Compare a caller declaration with a fixed certified batch reference at an exact knot only. */
export async function compareNist3452Reference(text: string, request: Nist3452Request, signal?: AbortSignal) {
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
  // Snapshot the caller's declaration before awaiting the source hash.
  const input = JSON.parse(JSON.stringify(request)) as Nist3452Request;
  if (typeof text !== 'string' || text.length > 4096 || await sha256Text(text) !== nist3452SourceSHA256) fail('DATA_CORRUPT');
  if (signal?.aborted) fail('CANCELLED');
  const reference = JSON.parse(text) as { source: object; material: object; certification: object; rows: string[][] };
  const row = reference.rows.find(r => Number(r[0]) === input.temperatureK);
  const metadata = { kind: 'nist-srm3452-seebeck-comparison-v1' as const, sourceSHA256: nist3452SourceSHA256,
    source: reference.source, material: reference.material, certification: reference.certification, input,
    inputTrust: 'caller-declared-unverified' as const, unit: 'uV/K' as const, residualDefinition: 'observed-minus-certified' as const,
    specimenIdentity: 'unverified' as const, statisticalSignificance: 'not-assessed' as const, scientificAdmission: false as const };
  if (!row) return { ...metadata, status: 'unknown' as const, reason: 'EXACT_CERTIFICATE_KNOT_REQUIRED', reference: null, residual: null };
  const [temperature, certified, typeA, typeB, combined, expanded] = row;
  return { ...metadata, status: 'compared' as const, reason: null,
    reference: { temperatureK: Number(temperature), certified: Number(certified), typeA: Number(typeA), typeB: Number(typeB),
      combined: Number(combined), expanded: Number(expanded), coverageFactor: 2 },
    residual: input.observedMicroVPerK - Number(certified) };
}
