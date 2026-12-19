import source from '../../../detector-reference/liu-2023-response.json' with { type: 'json' };
import { inspectJson } from '../../contracts/src/json.ts';
import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { canonicalPackJson } from '../../data/src/pack.ts';
import { normalizeSpectrum, sampleSpectrum } from '../../spectra/src/series.ts';

type HashText = (text: string) => Promise<string>;
const kind = 'liu-2023-detector-response-reference-v1';
const sourceRecordSHA256 = '79bb044687945192e224b96c261d0476afd794a8e2439d67197cdfcc156c86cb';
const digest = /^[a-f0-9]{64}$/;

/** Source-only documentary binding. No device, material or measured context is inferred. */
export async function sealLiuResponseReference(projectId: string, hash: HashText): Promise<JsonRecord> {
  if (typeof projectId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(projectId)) throw new Error('Invalid project identity.');
  const captured = JSON.parse(JSON.stringify(source)) as typeof source;
  if (await hash(canonicalPackJson(captured)) !== sourceRecordSHA256) throw new Error('Reviewed response source differs.');
  const body = { schema: 1, kind, projectId, sourceRecordSHA256,
    source: captured,
    context: { temperatureK: null, orientation: null, activeAreaM2: null, experimentalUncertainty: null, enbwHz: null },
    spectralConvention: 'vacuum-axis-and-no-gain-for-conditional-SI-checks-only',
    scope: 'two-reported-response-pairs-only-no-interpolation-or-noise-join' };
  const bindingSHA256 = await hash(canonicalPackJson(body));
  if (!digest.test(bindingSHA256)) throw new Error('Invalid hash service result.');
  return { ...body, bindingSHA256 } as unknown as JsonRecord;
}

export async function verifyLiuResponseReference(value: unknown, projectId: string, hash: HashText): Promise<boolean> {
  try {
    inspectJson(value, { maxBytes: 32768, maxDepth: 12, maxNodes: 1024 });
    return canonicalPackJson(value) === canonicalPackJson(await sealLiuResponseReference(projectId, hash));
  } catch { return false; }
}

export async function resolveLiuResponseReferences(records: readonly JsonRecord[], projectId: string, hash: HashText) {
  const candidates = records.filter(record => record.kind === kind);
  if (!candidates.length) return { references: [] as JsonRecord[], issues: [] as string[] };
  if (candidates.length !== 1 || !await verifyLiuResponseReference(candidates[0], projectId, hash))
    return { references: [] as JsonRecord[], issues: ['Invalid, duplicate or foreign-project response reference.'] };
  return { references: [await sealLiuResponseReference(projectId, hash)], issues: [] as string[] };
}

/** The native spectrum retains unknown conditions and cannot authorize a detector scenario. */
export async function inspectLiuResponseReference(value: unknown, projectId: string, hash: HashText, wavelengthNm: number) {
  inspectJson(value, { maxBytes: 32768, maxDepth: 12, maxNodes: 1024 });
  const captured = JSON.parse(JSON.stringify(value)) as JsonRecord;
  if (!await verifyLiuResponseReference(captured, projectId, hash)) throw new Error('Response reference not admitted.');
  const reviewed = captured.source as unknown as typeof source;
  const spectrum = normalizeSpectrum({ schemaVersion: 1, id: 'eqe:liu-2023-response', quantity: 'eqe', axis: 'nm',
    wavelength: 'vacuum', unit: '1', samples: reviewed.facts.pairs.map(row => ({ x: row.wavelengthNm, y: row.eqePercent / 100 })),
    interpolation: { kind: 'none', maxGap: null }, context: { temperatureK: null, orientation: null,
      collection: 'external-qe-no-gain', subGap: 'as-sampled-no-extension' },
    source: { id: 'source:liu-2023-response', version: 'reviewed-1', sha256: reviewed.source.sha256, origin: 'declared-source' } });
  return { sourceRecordSHA256, bindingSHA256: captured.bindingSHA256, projectId,
    source: reviewed, context: captured.context, spectralConvention: captured.spectralConvention,
    reported: reviewed.facts.pairs.find(row => row.wavelengthNm === wavelengthNm) ?? null,
    spectralResult: sampleSpectrum(spectrum, { axis: 'nm', x: wavelengthNm }),
    detectorQualification: 'unknown' as const, noiseJoin: 'unavailable-bias-mismatch' as const };
}
