import { loadPubChemMolecule, searchPubChemMolecules } from '../../../apps/web/owned-workbench/pubchem-lookup.mjs';
import { chainACohort, validateChainACids, type CapturedCohort, type PubChemCapture } from './chain-a-study.ts';
import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';

/** Explicit acquisition only. The maintained client owns pacing, origin checks and fallback policy. */
async function captureCid(cid: string, signal?: AbortSignal): Promise<PubChemCapture> {
  const record = await loadPubChemMolecule(cid, { signal });
  return { cid, sourceUrl: record.sourceUrl, retrievalUrl: record.metadata.retrievalUrl,
    retrievedAt: record.metadata.retrievedAt, rights: record.license,
    representation: 'PubChem SDF text returned by maintained client', dimension: record.metadata.geometryDimension,
    identityCheck: record.identityCheck, sdf: record.data, sha256: await sha256Text(record.data) };
}
/** The maintained DataViewer search supplies candidate CIDs. Selection remains explicit. */
export function searchChainACandidates(query: string, signal?: AbortSignal) {
  return searchPubChemMolecules(query, { signal });
}
/** Runtime-selected ordered cohort. Provider policy remains in the maintained client. */
export async function acquireSelectedChainACohort(rawCids: unknown, signal?: AbortSignal): Promise<CapturedCohort> {
  const cids = validateChainACids(rawCids);
  const records: CapturedCohort['records'] = [];
  let stopped = false;
  for (const cid of cids) {
    if (signal?.aborted || stopped) {
      records.push({ cid, unavailable: { code: signal?.aborted ? 'CANCELLED' : 'UNATTEMPTED',
        message: signal?.aborted ? 'Acquisition cancelled' : 'Acquisition stopped after a provider failure' } });
      continue;
    }
    try {
      const capture = await captureCid(cid, signal);
      // Retain whole records only. The study codec accepts 64 KiB per capture
      // and 256 KiB for the complete ordered cohort.
      inspectJson(capture, { maxBytes: 65536, maxDepth: 8, maxNodes: 256 });
      const proposed = { schemaVersion: 2, cids, records: [...records, capture] };
      // Reserve space for explicit outcomes for every remaining CID.
      if (new TextEncoder().encode(JSON.stringify(proposed)).byteLength > 245760)
        throw Object.assign(new Error('Source text exceeds the retained cohort budget'), { code: 'RESOURCE_LIMIT' });
      records.push(capture);
    }
    catch (error) {
      const problem = error as { kind?: string; message?: string };
      const limited = (error as { code?: string })?.code === 'RESOURCE_LIMIT';
      const kind = typeof problem?.kind === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(problem.kind) ? problem.kind : 'ACQUISITION_FAILED';
      const code = signal?.aborted ? 'CANCELLED' : limited ? 'CAPTURE_LIMIT' : kind;
      records.push({ cid, unavailable: { code, message: limited ? 'Source text exceeded the retained capture budget' :
        String(problem?.message ?? 'Acquisition failed').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 160) } });
      // Missing records do not prevent other requested CIDs from being inspected.
      // Backoff, access and service failures stop the remaining requests.
      if (!['not-found','missing-conformer','CAPTURE_LIMIT'].includes(code)) stopped = true;
    }
  }
  return { schemaVersion: 2, cids, records };
}
/** Historical two-CID tutorial capture, retained in its original version. */
export async function acquireChainACohort(signal?: AbortSignal): Promise<CapturedCohort> {
  const records: CapturedCohort['records'] = [];
  let stopped = false;
  for (const cid of chainACohort) {
    if (stopped || signal?.aborted) {
      records.push({ cid, unavailable: { code: 'UNATTEMPTED', message: 'Acquisition stopped before this record' } }); continue;
    }
    try {
      records.push(await captureCid(cid, signal));
    } catch (error) {
      const problem = error as { kind?: string; message?: string };
      records.push({ cid, unavailable: { code: problem.kind ?? 'ACQUISITION_FAILED', message: String(problem.message ?? 'Acquisition failed').slice(0, 350) } });
      stopped = true;
    }
  }
  return { schemaVersion: 1, records };
}
