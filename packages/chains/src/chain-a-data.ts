import { loadPubChemMolecule, searchPubChemMolecules } from '../../../apps/web/owned-workbench/pubchem-lookup.mjs';
import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import type { CapturedCohort, PubChemCapture } from './chain-a-study.ts';

export function validateDataCids(raw: unknown): string[] {
  inspectJson(raw, { maxBytes: 512, maxDepth: 2, maxNodes: 20, maxArrayLength: 16 });
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 16 ||
    !raw.every(cid => typeof cid === 'string' && /^[1-9]\d{0,9}$/.test(cid)) ||
    new Set(raw).size !== raw.length) throw new TypeError('Choose 1–16 unique positive numeric CIDs');
  return [...raw];
}
export function searchChainACandidates(query: string, signal?: AbortSignal) {
  return searchPubChemMolecules(query, { signal });
}
/** Data only. No chain execution or geometry projection. */
export async function acquireSelectedChainACohort(raw: unknown, signal?: AbortSignal, load = loadPubChemMolecule): Promise<CapturedCohort> {
  const cids = validateDataCids(raw);
  const records: CapturedCohort['records'] = [];
  let stopped = false;
  for (const cid of cids) {
    if (signal?.aborted || stopped) {
      records.push({ cid, unavailable: { code: signal?.aborted ? 'CANCELLED' : 'UNATTEMPTED',
        message: signal?.aborted ? 'Acquisition cancelled' : 'Acquisition stopped after a provider failure' } });
      continue;
    }
    try {
      const record = await load(cid, { signal });
      const capture: PubChemCapture = { cid, sourceUrl: record.sourceUrl, retrievalUrl: record.metadata.retrievalUrl,
        retrievedAt: record.metadata.retrievedAt, rights: record.license,
        representation: 'PubChem SDF text returned by maintained client', dimension: record.metadata.geometryDimension,
        identityCheck: record.identityCheck, sdf: record.data, sha256: await sha256Text(record.data) };
      inspectJson(capture, { maxBytes: 65536, maxDepth: 8, maxNodes: 256 });
      if (new TextEncoder().encode(JSON.stringify({ schemaVersion: 2, cids, records: [...records, capture] })).length > 245760)
        throw Object.assign(new Error('Source text exceeds the retained cohort budget'), { code: 'RESOURCE_LIMIT' });
      records.push(capture);
    } catch (error) {
      const problem = error as { kind?: string; message?: string; code?: string };
      const limited = problem?.code === 'RESOURCE_LIMIT';
      const kind = typeof problem?.kind === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(problem.kind) ? problem.kind : 'ACQUISITION_FAILED';
      const code = signal?.aborted ? 'CANCELLED' : limited ? 'CAPTURE_LIMIT' : kind;
      records.push({ cid, unavailable: { code, message: limited ? 'Source text exceeded the retained capture budget' :
        String(problem?.message ?? 'Acquisition failed').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 160) } });
      if (!['not-found','missing-conformer','CAPTURE_LIMIT'].includes(code)) stopped = true;
    }
  }
  return { schemaVersion: 2, cids, records };
}
