import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { canonicalPackJson } from '../../data/src/pack.ts';
import { sealNistSeebeckReference, verifyNistSeebeckReference } from '../../data/src/nist-srm3451-reference.ts';

type HashText = (text: string) => Promise<string>;
const kind = 'nist-srm3451-seebeck-reference-v2';
const pdfSHA256 = 'eea5776af218cd2c95aeffcf3bb3c865fbd5e5c86604428ad16eaa7cf0a2ffbf';
const tableSHA256 = '77b31c4b04367d238c88f56b4104ce8e1fe91e8d93cf8e4f7f5154d203b6082f';
const digest = /^[a-f0-9]{64}$/;

/** Source-specific reference representation. It is never a specimen transport curve. */
function canonicalTable(documentary: JsonRecord): JsonRecord {
  const source = documentary.source as JsonRecord;
  if (source.pdfSHA256 !== pdfSHA256 || !Array.isArray(documentary.rows) || documentary.rows.length !== 32) {
    throw new Error('Unexpected NIST certificate source.');
  }
  const samples = (documentary.rows as string[][]).map(row => ({
    temperatureK: Number(row[0]), seebeckVPerK: Number(row[1]) * 1e-6,
    typeAVPerK: Number(row[2]) * 1e-6, typeBVPerK: Number(row[3]) * 1e-6,
    combinedVPerK: Number(row[4]) * 1e-6, expandedVPerK: Number(row[5]) * 1e-6,
    coefficientOfVariation: Number(row[6]), coverageFactor: 2,
    flags: row[0] === '240.52' ? ['PRINTED_UNCERTAINTY_INCONSISTENCY']
      : row[0] === '391' ? ['OUTSIDE_NOMINAL_TITLE_RANGE'] : []
  }));
  return { quantity: 'seebeck', unit: 'V/K', temperatureUnit: 'K', interpolation: 'none',
    scope: 'batch-mean-reference-only', samples } as unknown as JsonRecord;
}

export async function sealNistTransportReferenceV2(projectId: string, hash: HashText): Promise<JsonRecord> {
  const documentary = await sealNistSeebeckReference(projectId, hash);
  if (await hash(canonicalPackJson(documentary.rows)) !== tableSHA256) throw new Error('Unexpected NIST certificate table.');
  const body = { schema: 2, kind, projectId, documentary, canonical: canonicalTable(documentary) };
  const bindingSHA256 = await hash(canonicalPackJson(body));
  if (!digest.test(bindingSHA256)) throw new Error('Invalid hash service result.');
  return { ...body, bindingSHA256 } as unknown as JsonRecord;
}

/** Verify against the reviewed source, including canonical values, rather than trusting a reseal. */
export async function verifyNistTransportReferenceV2(value: unknown, projectId: string, hash: HashText): Promise<boolean> {
  try {
    inspectJson(value, { maxBytes: 262144, maxDepth: 16, maxNodes: 10000 });
    const record = value as JsonRecord;
    if (!await verifyNistSeebeckReference(record.documentary, projectId, hash)) return false;
    return canonicalPackJson(record) === canonicalPackJson(await sealNistTransportReferenceV2(projectId, hash));
  } catch { return false; }
}

export async function resolveNistTransportReferencesV2(records: readonly JsonRecord[], projectId: string, hash: HashText) {
  const candidates = records.filter(record => record.kind === kind);
  if (!candidates.length) return { references: [] as JsonRecord[], issues: [] as string[] };
  if (candidates.length !== 1 || !await verifyNistTransportReferenceV2(candidates[0], projectId, hash)) {
    return { references: [] as JsonRecord[], issues: ['Invalid, duplicate or foreign-project NIST V2 reference.'] };
  }
  return { references: [JSON.parse(JSON.stringify(candidates[0])) as JsonRecord], issues: [] as string[] };
}

export interface NistTransportReferenceTokenV2 { readonly kind: 'native-nist-seebeck-reference-v2' }

/** Tokens are local to this authority and cannot enter the V1 matched-transport calculation. */
export class NativeNistTransportReferenceAuthorityV2 {
  #issued = new WeakMap<object, JsonRecord>();
  #hash: HashText;
  constructor(hash: HashText) { this.#hash = hash; }
  async admit(record: unknown, projectId: string): Promise<NistTransportReferenceTokenV2> {
    if (!await verifyNistTransportReferenceV2(record, projectId, this.#hash)) throw new Error('NIST reference not admitted.');
    const token = Object.freeze({ kind: 'native-nist-seebeck-reference-v2' as const });
    // Rebuild after asynchronous verification to avoid retaining caller-owned mutable data.
    this.#issued.set(token, await sealNistTransportReferenceV2(projectId, this.#hash));
    return token;
  }
  inspect(token: NistTransportReferenceTokenV2, temperatureK: number) {
    const record = token && this.#issued.get(token);
    if (!record) throw new Error('NIST reference token not admitted.');
    const copy = JSON.parse(JSON.stringify(record)) as JsonRecord;
    const table = copy.canonical as JsonRecord;
    const sample = (table.samples as unknown as { temperatureK: number }[]).find(row => row.temperatureK === temperatureK);
    return { status: sample ? 'known' as const : 'unknown' as const, sample: sample ?? null,
      reference: copy, reason: sample ? null : 'EXACT_CERTIFICATE_KNOT_REQUIRED' };
  }
}
