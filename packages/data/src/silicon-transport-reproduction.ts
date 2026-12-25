import { inspectJson } from '../../contracts/src/json.ts';
import { canonicalPackJson } from './pack.ts';
import reference from './documentary-evidence/nist-jv1002-transport-observation-v1.json' with { type: 'json' };

const retainedStructureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-1002:structure';
const sourceRecord = 'JVASP-1002';
const retainedPackId = 'real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955';
const retainedStructureShardSHA256 = 'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1';
const retainedSourceSnapshotSHA256 = 'f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5';
const sourceUrl = 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html';
const sourceResponseBodySHA256 = '51702770d98933370353c12817139b862aec906b134a39cf744ecc4f19989910';

export const siliconTransportReproductionMethod = 'materials.siliconTransport.compareSameSource';
export const siliconTransportRetainedStructureId = retainedStructureId;
export const siliconTransportRetainedStructureSnapshotSHA256 = retainedSourceSnapshotSHA256;
export const siliconTransportRetainedPackId = retainedPackId;
export const siliconTransportRetainedStructureShardSHA256 = retainedStructureShardSHA256;
export const siliconTransportReferenceRecord = sourceRecord;
export const siliconTransportReferenceUrl = sourceUrl;
export const siliconTransportReferenceSHA256 = sourceResponseBodySHA256;

export interface SiliconTransportReproductionRequest {
  readonly selectedRetainedRecord: {
    readonly structureId: string;
    readonly originalRecord: string;
    readonly sourceSnapshotSHA256: string;
    readonly packId: string;
    readonly structureShardSHA256: string;
    readonly siteCount: number;
  };
  readonly sourceBinding: {
    readonly record: string;
    readonly sourceURL: string;
    readonly responseBodySHA256: string;
  };
  readonly independentInput: {
    readonly record: string;
    readonly carrierType: string;
    readonly temperatureK: number;
    readonly dopingCmMinus3: string;
    readonly sourceResponseBodySHA256: string;
    readonly diagonalMicroVPerK: readonly [string, string, string];
  };
}
export interface SiliconTransportReproductionResult {
  readonly kind: 'silicon-transport-same-source-reproduction-comparison';
  readonly sourceRecord: 'JVASP-1002';
  readonly selectedStructureId: string;
  readonly sourceResponseBodySHA256: string;
  readonly conditions: {
    readonly carrierType: 'n-type';
    readonly temperatureK: 600;
    readonly dopingCmMinus3: '1e20';
    readonly dopingUnit: 'cm^-3';
  };
  readonly sourceValuesMicroVPerK: readonly string[];
  readonly independentValuesMicroVPerK: readonly string[];
  readonly signedDeltasMicroVPerK: readonly {
    readonly column: 'xx' | 'yy' | 'zz';
    readonly independentMinusSource: string;
  }[];
  readonly interpretation: 'Computed same-source documentary deltas only; no acceptance threshold or independent validation.';
}

function reject(code: string): never {
  throw Object.assign(new Error('Silicon transport comparison unavailable.'), { code });
}
function exactKeys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === [...expected].sort().join(','));
}
function decimal(value: unknown): value is string {
  return typeof value === 'string' && /^-?(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,6})?$/.test(value) &&
    Number.isFinite(Number(value)) && Math.abs(Number(value)) <= 10000;
}

/** Compare explicitly supplied values to the pinned source row under exact record and condition binding. */
export async function compareSiliconTransportReproduction(input: unknown,
  hashText: (text: string) => Promise<string>, signal?: AbortSignal): Promise<SiliconTransportReproductionResult> {
  if (signal?.aborted) reject('CANCELLED');
  inspectJson(input, { maxBytes: 4096, maxDepth: 4, maxNodes: 40, maxProperties: 24 });
  if (!exactKeys(input, ['selectedRetainedRecord', 'sourceBinding', 'independentInput']))
    reject('VALIDATION_FAILED');

  const canonical = canonicalPackJson(reference);
  const canonicalBytes = new TextEncoder().encode(canonical);
  if (canonicalBytes.length !== siliconTransportReferencePayloadBytes ||
      await hashText(canonical) !== siliconTransportReferencePayloadSHA256)
    reject('SOURCE_CORRUPT');
  if (signal?.aborted) reject('CANCELLED');

  const selected = input.selectedRetainedRecord;
  if (!exactKeys(selected, ['structureId', 'originalRecord', 'sourceSnapshotSHA256', 'packId', 'structureShardSHA256', 'siteCount']) ||
      selected.structureId !== retainedStructureId || selected.originalRecord !== sourceRecord ||
      selected.sourceSnapshotSHA256 !== retainedSourceSnapshotSHA256 || selected.packId !== retainedPackId ||
      selected.structureShardSHA256 !== retainedStructureShardSHA256 || selected.siteCount !== 2)
    reject('RECORD_MISMATCH');

  const binding = input.sourceBinding;
  if (!exactKeys(binding, ['record', 'sourceURL', 'responseBodySHA256']) ||
      typeof binding.responseBodySHA256 !== 'string' || !binding.responseBodySHA256)
    reject('SOURCE_HASH_MISSING');
  if (binding.record !== sourceRecord || binding.sourceURL !== sourceUrl ||
      binding.responseBodySHA256 !== sourceResponseBodySHA256)
    reject('SOURCE_HASH_MISMATCH');

  const candidate = input.independentInput;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) ||
      !Object.hasOwn(candidate, 'sourceResponseBodySHA256') || candidate.sourceResponseBodySHA256 === '')
    reject('SOURCE_HASH_MISSING');
  if (!exactKeys(candidate, ['record', 'carrierType', 'temperatureK', 'dopingCmMinus3',
      'sourceResponseBodySHA256', 'diagonalMicroVPerK']))
    reject('VALIDATION_FAILED');
  if (candidate.record !== sourceRecord) reject('RECORD_MISMATCH');
  if (candidate.sourceResponseBodySHA256 !== sourceResponseBodySHA256) reject('SOURCE_HASH_MISMATCH');
  if (candidate.carrierType !== 'n-type' || candidate.temperatureK !== 600 || candidate.dopingCmMinus3 !== '1e20')
    reject('CONDITION_MISMATCH');
  if (!Array.isArray(candidate.diagonalMicroVPerK) || candidate.diagonalMicroVPerK.length !== 3 ||
      candidate.diagonalMicroVPerK.some(value => !decimal(value)))
    reject('VALUES_INVALID');

  const sourceValues = reference.quantity.sourceDecimals as string[];
  const columns = ['xx', 'yy', 'zz'] as const;
  const independentValues = candidate.diagonalMicroVPerK as string[];
  const signedDeltas = columns.map((column, index) => ({
    column,
    independentMinusSource: (Number(independentValues[index]) - Number(sourceValues[index])).toFixed(6)
  }));
  return Object.freeze({
    kind: 'silicon-transport-same-source-reproduction-comparison',
    sourceRecord: 'JVASP-1002',
    selectedStructureId: retainedStructureId,
    sourceResponseBodySHA256,
    conditions: Object.freeze({ carrierType: 'n-type', temperatureK: 600, dopingCmMinus3: '1e20', dopingUnit: 'cm^-3' }),
    sourceValuesMicroVPerK: Object.freeze([...sourceValues]),
    independentValuesMicroVPerK: Object.freeze([...independentValues]),
    signedDeltasMicroVPerK: Object.freeze(signedDeltas.map(value => Object.freeze(value))),
    interpretation: 'Computed same-source documentary deltas only; no acceptance threshold or independent validation.'
  });
}

export const siliconTransportReferencePayloadSHA256 = 'a44bfcddbc40db987a73d557750d20f77ebf4a8e28c111836aebb3b83d9e511c';
export const siliconTransportReferencePayloadBytes = 2358;
