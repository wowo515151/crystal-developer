/**
 * Native companion to the campaign inspector. Reads declarations only, including
 * revisions no longer selected, without importing the campaign execution host.
 */
import { validateResearchPackageJSON } from '../../projects/src/research-package.ts';
import { validatePortableProject } from '../../projects/src/store.ts';
import { createOwnedProjectContracts } from '../../projects/src/owned-project-contracts.ts';
import { canonical, freeze, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { compareDiscoverySource, discoveryObservation } from '../../projects/src/discovery-custody.ts';

export async function inspectDiscoveryPackageCustody(archiveText: string, observationText?: string) {
  const comparison = discoveryObservation(observationText);
  // Read only the three native snapshot entries. The full package service can
  // dispatch artifact-specific handlers. They are outside this audit.
  const { manifest } = await validateResearchPackageJSON(archiveText, sha256Text);
  function required(id: string, kind: string) {
    const entry = manifest.entries.find(item => item.id === id);
    if (!entry?.required || entry.kind !== kind || entry.availability !== 'included' || typeof entry.data !== 'string')
      throw Error('MISSING_NATIVE_SNAPSHOT');
    return entry.data;
  }
  const nativeText = required('entry:native-project','evidence');
  parseJSON(nativeText); // Reject duplicate keys before the native validator compares ordered hashes.
  const original = await validatePortableProject(nativeText, {
    contracts: createOwnedProjectContracts(), hash: sha256Text, timestamp: () => { throw Error('UNEXPECTED_WRITE'); }
  });
  const latest = original.revisions.at(-1)?.document;
  if (!latest || JSON.stringify(latest.source) !== required('entry:source-snapshot','source') ||
      JSON.stringify(latest.input) !== required('entry:input-snapshot','inputs')) throw Error('SNAPSHOT_CONFLICT');
  const archiveSHA256 = await sha256Text(archiveText);
  const rows: {revision: number; index: number; recordSHA256: string; requestSHA256: string | null;
    declaredRecordSHA256: string | null; requestComparison: string; reasons: string[]; comparison: Awaited<ReturnType<typeof compareDiscoverySource>>}[] = [];
  for (const revision of original.revisions) {
    for (const [index, row] of revision.document.authoredRecords.entries()) {
      if (row.kind !== 'generated-discovery-evidence') continue;
      if (rows.length >= 128) throw Error('SOURCE_HISTORY_LIMIT');
      const { sha256, ...body } = row;
      const recordSHA256 = await sha256Text(canonical(body));
      const reasons: string[] = ['issuer-unverified','campaign-semantics-unverified'];
      if (row.version !== 1 || row.executionKind !== 'native' || row.compiler !== null) reasons.push('unsupported-record');
      if (sha256 !== recordSHA256) reasons.push('record-digest-mismatch');
      if (row.projectId !== original.id) reasons.push('foreign-project');
      if (typeof row.baseRevision !== 'number' || !Number.isSafeInteger(row.baseRevision) || Number(row.baseRevision) < 1 ||
          Number(row.baseRevision) >= revision.revision) reasons.push('revision-mismatch');
      const request: unknown = row.evidence;
      let requestSHA256: string | null = null;
      if (request && typeof request === 'object' && !Array.isArray(request) &&
          'method' in request && request.method === 'generated-discovery-campaign@1' && Object.hasOwn(request,'request')) {
        const { evidenceSHA256, ...campaign } = request as Record<string,unknown>;
        requestSHA256 = await sha256Text(canonical(campaign.request));
        if (requestSHA256 !== campaign.requestSHA256 || await sha256Text(canonical(campaign)) !== evidenceSHA256)
          reasons.push('campaign-digest-mismatch');
      } else reasons.push('unknown-campaign');
      const dependencies: unknown = row.dependencies;
      const source = dependencies && typeof dependencies === 'object' && !Array.isArray(dependencies) && 'source' in dependencies ? dependencies.source : null;
      const requestComparison = !requestSHA256 ? 'request-unavailable' : !comparison?.currentRequestSHA256
        ? 'current-request-missing' : comparison.currentRequestSHA256 === requestSHA256 ? 'declared-same' : 'changed';
      if (requestComparison !== 'declared-same') reasons.push(requestComparison);
      if (row.parent !== null) reasons.push('parent-lineage-unverified');
      const comparisonRow = await compareDiscoverySource(source, comparison, archiveSHA256);
      const declaredRecordSHA256 = typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256) ? sha256 : null;
      rows.push({ revision: revision.revision, index, declaredRecordSHA256, recordSHA256, requestSHA256,
        requestComparison, reasons, comparison: comparisonRow });
    }
  }
  return freeze({ schema: 'discovery-package-custody@1', archiveSHA256,
    manifestSHA256: manifest.integrity.sha256, revisionCount: original.revisions.length,
    rows, status: rows.length ? 'history-only' : 'discovery-records-unavailable',
    resumeAllowed: false, authority: 'none', rightsGranted: false, executed: false, imported: false });
}
