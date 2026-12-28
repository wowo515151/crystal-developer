import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { executeVerifiedRetainedReciprocalPlane } from '../../../packages/chains/src/retained-reciprocal-plane.ts';
import { retainedPlaneRecordAttribution as attribution,
  retainedPlaneRecordKind as kind, retainedPlaneRecordMethod as method, retainedPlaneRecordPackHash as packHash,
  retainedPlaneRecordVersion as version, verifyRetainedPlaneRecord } from './retained-plane-record.ts';
export { inspectRetainedPlaneObservation, verifyRetainedPlaneRecord } from './retained-plane-record.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts,
  type RetainedPlaneExportPhaseCell } from './project-research-package.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import type { NativeCatalogue } from '../../../packages/data/src/catalogue.ts';
import type { WorkbenchProjectSession } from './project-session.ts';

const issued = new WeakMap<object, { structureId: string; millerIndices: number[] }>();
const hash = (value: unknown) => sha256Text(canonical(value));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(Error('Retained plane study unavailable.'), { code: 'VALIDATION_FAILED' });
}
const active = (signal?: AbortSignal) => {
  if (signal?.aborted) throw Object.assign(Error('Inspection cancelled.'), { code: 'CANCELLED' });
};

/** Only this explicit native execution issues a saveable result. */
export async function runRetainedPlaneStudy(catalogue: NativeCatalogue, selection: { structureId: string; millerIndices: number[] }, signal?: AbortSignal) {
  const captured = freeze(copy(selection));
  const result = await executeVerifiedRetainedReciprocalPlane(catalogue, captured, signal);
  active(signal);
  const live = freeze(copy(result));
  issued.set(live, captured);
  return live;
}

/** Inspect hashes and declared bindings only. No catalogue access or operator execution. */
export async function saveRetainedPlaneStudy(session: WorkbenchProjectSession, live: object, id: string, revision: number, selected: () => boolean) {
  const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
  const selection = issued.get(live);
  check(selection && current());
  check(session.document.authoredRecords.filter(row => row.kind === kind).length < 16);
  const body = { kind, version: 1, projectId: id, baseRevision: revision, selection, observation: live, attribution };
  const record = await verifyRetainedPlaneRecord({ ...body, sha256: await hash(body) });
  check(current());
  const saved = await session.appendAuthoredRecords(revision, [record as any], current);
  return { revision: saved.state.project.revision, sha256: record.sha256 };
}

export async function inspectRetainedPlaneRecords(records: unknown, signal?: AbortSignal) {
  active(signal);
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000 });
  check(Array.isArray(records));
  const selected = records.filter(row => row?.kind === kind);
  check(selected.length <= 16);
  const entries = [];
  for (const row of selected) {
    active(signal);
    try { entries.push({ status: 'integrity-checked-untrusted', record: await verifyRetainedPlaneRecord(row) }); }
    catch { entries.push({ status: 'invalid' }); }
  }
  active(signal);
  return freeze({ entries, authority: 'none', executed: false });
}

export async function exportRetainedPlaneProject(session: WorkbenchProjectSession, id: string, revision: number,
  selected: () => boolean, diagnostic?: RetainedPlaneExportPhaseCell) {
  const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
  diagnostic?.mark('WRAPPER_CURRENT');
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, { packageId: 'retained-plane-project-package',
    createdAt: new Date().toISOString(), producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown' },
    sha256Text, undefined, [], diagnostic);
  diagnostic?.mark('POSTSEAL_BINDING');
  const native = sealed.manifest.entries.find(e => e.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data);
  check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}

export async function inspectRetainedPlanePackage(text: string, signal?: AbortSignal) {
  active(signal);
  check(typeof text === 'string' && text.length <= 2097152);
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  active(signal);
  const latest = opened.original.revisions.at(-1);
  check(latest);
  const { completeness, replayCompatibility, entries } = opened.manifest;
  const evidence = await inspectRetainedPlaneRecords(latest.document.authoredRecords, signal);
  active(signal);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, projectId: opened.original.id, revision: latest.revision,
    disclosure: {
      revisionCount: opened.original.revisions.length,
      otherRecords: latest.document.authoredRecords.length - evidence.entries.length,
      completeness: completeness.state, inventory: completeness.dependencyInventory, reasons: completeness.reasons,
      declaredReplay: replayCompatibility.state, declaredBlockers: replayCompatibility.blockers,
      content: entries.map(({ id, kind, required, availability, unavailableReason, sha256, bytes }) =>
        ({ id, kind, required, availability, unavailableReason: unavailableReason ?? null, sha256, bytes }))
    },
    dependencyLedger: { declarationStatus: opened.inventories.dependencyDeclarations,
      dependencies: opened.manifest.dependencies
        .map(({ kind, id, version, availability, sha256, bytes, rightsStatus, unavailableReason }) =>
          ({ kind, id, version, availability, sha256, bytes, rightsStatus: rightsStatus ?? null,
            unavailableReason: unavailableReason ?? null })) },
    evidence, imported: false, executed: false, authority: 'none' });
}
