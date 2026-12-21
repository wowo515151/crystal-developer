import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectDeclaredDetectorStudyText } from '../../../packages/chains/src/declared-detector-workbench.ts';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from '../../headless/src/project-research-package.ts';
import type { WorkbenchProjectSession } from '../../headless/src/project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';

// These are caller-authored observations, never native-issued scientific evidence.
const kind = 'declared-detector-caller-observation';
const validId = (id: unknown) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id);
const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function check(value: unknown): asserts value { if (!value) throw Object.assign(new Error('Observation unavailable.'), { code: 'VALIDATION_FAILED' }); }

export async function inspectDetectorObservations(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 40, maxNodes: 200000 });
  const selected = records.filter(row => row && typeof row === 'object' && (row as Record<string, unknown>).kind === kind);
  check(selected.length <= 32);
  const entries = [];
  for (const row of selected) {
    try {
      const r = row as Record<string, any>;
      check(Object.keys(r).sort().join(',') === 'baseRevision,kind,projectId,sha256,study,trust,version');
      check(r.version === 1 && r.trust === 'caller-unverified' && validId(r.projectId)
        && Number.isSafeInteger(r.baseRevision) && r.baseRevision >= 1 && digest(r.sha256));
      const study = await inspectDeclaredDetectorStudyText(JSON.stringify(r.study));
      const { sha256, ...body } = r;
      check(await sha256Text(canonical(body)) === sha256);
      entries.push({ status: 'integrity-checked-caller-unverified' as const, record: freeze({ ...body, study, sha256 }) });
    } catch { entries.push({ status: 'invalid' as const }); }
  }
  return freeze({ entries, authority: 'none' as const, executed: false as const });
}

export async function saveDetectorObservation(session: WorkbenchProjectSession, studyText: string,
  id: string, revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(validId(id) && Number.isSafeInteger(revision) && revision >= 1 && current());
  const study = await inspectDeclaredDetectorStudyText(studyText);
  const existing = await inspectDetectorObservations(session.document.authoredRecords);
  check(existing.entries.length < 32 && current());
  const body = { kind, version: 1, trust: 'caller-unverified', projectId: id, baseRevision: revision, study };
  const record = freeze({ ...body, sha256: await sha256Text(canonical(body)) });
  check(current());
  const saved = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const savedRevision = saved.state.project.revision;
  let readback: 'verified-untrusted' | 'unavailable' = 'unavailable';
  try {
    const row = saved.state.project.revisions.find(item => item.revision === savedRevision);
    const inspected = row && await inspectDetectorObservations(row.document.authoredRecords);
    if (inspected?.entries.some(e => e.status !== 'invalid' && e.record.sha256 === record.sha256)) readback = 'verified-untrusted';
  } catch { /* A committed write remains committed if readback is unavailable. */ }
  return { projectId: saved.state.project.id, revision: savedRevision, sha256: record.sha256, accepted: saved.accepted, readback,
    publicationAllowed: isSelected() && session.state.project.id === id && session.state.project.revision === savedRevision };
}

export async function exportDetectorObservationPackage(session: WorkbenchProjectSession, id: string,
  revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, {
    packageId: 'detector-caller-observations', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown'
  }, sha256Text);
  const native = sealed.manifest.entries.find(e => e.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const project = JSON.parse(native.data) as { id: string; revision: number };
  check(current() && project.id === id && project.revision === revision);
  return sealed.text;
}

export async function inspectDetectorObservationPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  return { projectId: opened.original.id, revision: latest.revision, packageSHA256: opened.manifest.integrity.sha256,
    observations: await inspectDetectorObservations(latest.document.authoredRecords), authority: 'none', executed: false };
}
