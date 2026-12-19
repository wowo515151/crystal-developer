import { loadPubChemMolecule } from '../../../apps/web/owned-workbench/pubchem-lookup.mjs';
import { chainACohort, type CapturedCohort, type PubChemCapture } from './chain-a-study.ts';
import { sha256Text } from './sha256.ts';

/** Explicit acquisition only. The maintained client owns pacing, origin checks and fallback policy. */
export async function acquireChainACohort(signal?: AbortSignal): Promise<CapturedCohort> {
  const records: CapturedCohort['records'] = [];
  let stopped = false;
  for (const cid of chainACohort) {
    if (stopped || signal?.aborted) {
      records.push({ cid, unavailable: { code: 'UNATTEMPTED', message: 'Acquisition stopped before this record' } }); continue;
    }
    try {
      const record = await loadPubChemMolecule(cid, { signal });
      const captured: PubChemCapture = { cid, sourceUrl: record.sourceUrl, retrievalUrl: record.metadata.retrievalUrl,
        retrievedAt: record.metadata.retrievedAt, rights: record.license,
        representation: 'PubChem SDF text returned by maintained client', dimension: record.metadata.geometryDimension,
        identityCheck: record.identityCheck, sdf: record.data, sha256: await sha256Text(record.data) };
      records.push(captured);
    } catch (error) {
      const problem = error as { kind?: string; message?: string };
      records.push({ cid, unavailable: { code: problem.kind ?? 'ACQUISITION_FAILED', message: String(problem.message ?? 'Acquisition failed').slice(0, 350) } });
      stopped = true;
    }
  }
  return { schemaVersion: 1, records };
}
