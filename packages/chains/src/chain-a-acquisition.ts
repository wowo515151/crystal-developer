import { loadPubChemMolecule } from '../../../apps/web/owned-workbench/pubchem-lookup.mjs';
import { chainACohort, type CapturedCohort, type PubChemCapture } from './chain-a-study.ts';
import { sha256Text } from './sha256.ts';
export { searchChainACandidates, acquireSelectedChainACohort } from './chain-a-data.ts';

/** Explicit acquisition only. The maintained client owns pacing, origin checks and fallback policy. */
async function captureCid(cid: string, signal?: AbortSignal): Promise<PubChemCapture> {
  const record = await loadPubChemMolecule(cid, { signal });
  return { cid, sourceUrl: record.sourceUrl, retrievalUrl: record.metadata.retrievalUrl,
    retrievedAt: record.metadata.retrievedAt, rights: record.license,
    representation: 'PubChem SDF text returned by maintained client', dimension: record.metadata.geometryDimension,
    identityCheck: record.identityCheck, sdf: record.data, sha256: await sha256Text(record.data) };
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
