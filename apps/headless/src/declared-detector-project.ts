import { inspectJson } from '../../../packages/contracts/src/json.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { readIssuedDeclaredDetectorStudy } from './declared-detector-issuance.mjs';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';
import type { WorkbenchProjectSession } from './project-session.ts';

const kind = 'declared-detector-study-evidence';
const digest = /^[a-f0-9]{64}$/;
function check(condition: unknown): asserts condition {
  if (!condition) throw Object.assign(new Error('Detector evidence unavailable.'), { code: 'VALIDATION_FAILED' });
}

export async function exportDeclaredDetectorPackage(session: WorkbenchProjectSession, id: string,
  revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, {
    packageId: 'declared-detector-project-package', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown'
  }, sha256Text);
  const native = sealed.manifest.entries.find(entry => entry.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data);
  check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}

export async function inspectDeclaredDetectorPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1); check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, originalProjectId: opened.original.id,
    revision: latest.revision, evidence: await inspectDeclaredDetectorEvidence(latest.document.authoredRecords),
    executed: false as const, authority: 'none' as const });
}
const validId = (id: unknown) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id);

/** Integrity inspection only. Never evaluates inputs or issues a native study. */
export async function inspectDeclaredDetectorEvidence(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 40, maxNodes: 200000 });
  const entries: { status: 'integrity-checked-untrusted' | 'invalid'; record?: unknown }[] = [];
  const selected = records.filter(record => !!record && typeof record === 'object' &&
    (record as Record<string, unknown>).kind === kind);
  check(selected.length <= 32);
  for (const record of selected) {
    try {
      const r = record as Record<string, any>;
      inspectJson(r, { maxBytes: 524288, maxDepth: 32, maxNodes: 20000 });
      check(Object.keys(r).sort().join(',') === 'baseRevision,codeIdentity,executionKind,kind,method,parent,projectId,sha256,study,version');
      check(r.version === 1 && r.executionKind === 'native' && r.method === 'declared-detector-study-v1'
        && r.codeIdentity?.format === 'declared-detector-source-closure@1' && digest.test(r.codeIdentity.sha256)
        && r.codeIdentity.runtime?.binaryIdentity === 'unavailable' && (r.parent === null || validId(r.parent?.projectId) && digest.test(r.parent?.sha256))
        && validId(r.projectId) && Number.isSafeInteger(r.baseRevision) && r.baseRevision >= 1 && digest.test(r.sha256));
      const s = r.study;
      check(s && Object.keys(s).sort().join(',') === 'input,inputSHA256,method,result,resultSHA256,schemaVersion'
        && s.schemaVersion === 1 && s.method === r.method && digest.test(s.inputSHA256) && digest.test(s.resultSHA256));
      const { input, resultSHA256, ...body } = s;
      check(await sha256Text(canonical(input)) === s.inputSHA256 && await sha256Text(canonical(body)) === resultSHA256);
      const { sha256, ...recordBody } = r;
      check(await sha256Text(canonical(recordBody)) === sha256);
      entries.push({ status: 'integrity-checked-untrusted', record: freeze(JSON.parse(JSON.stringify(r))) });
    } catch { entries.push({ status: 'invalid' }); }
  }
  return freeze({ entries, authority: 'none' as const, executed: false as const });
}

export async function saveDeclaredDetectorEvidence(session: WorkbenchProjectSession, result: unknown,
  projectId: string, revision: number, isSelected: () => boolean, parentSHA256: string | null = null) {
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(validId(projectId) && Number.isSafeInteger(revision) && revision >= 1 && current());
  const { study, dependencies } = readIssuedDeclaredDetectorStudy(result);
  const existing = await inspectDeclaredDetectorEvidence(session.document.authoredRecords);
  check(existing.entries.length < 32 && existing.entries.every(entry => entry.status !== 'invalid'));
  const parents = parentSHA256 === null ? [] : existing.entries.filter(entry => entry.status === 'integrity-checked-untrusted'
    && (entry.record as any).sha256 === parentSHA256);
  check(parentSHA256 === null || digest.test(parentSHA256) && parents.length === 1);
  const prior = parents[0]?.record as any;
  const parent = prior ? { projectId: prior.projectId, sha256: prior.sha256 } : null;
  const body = { kind, version: 1, executionKind: 'native', codeIdentity: dependencies, method: study.method,
    projectId, baseRevision: revision, parent, study };
  const record = freeze({ ...body, sha256: await sha256Text(canonical(body)) });
  check(current());
  const saved = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const savedRevision = saved.state.project.revision;
  let readback = 'unavailable';
  try {
    const row = saved.state.project.revisions.find(item => item.revision === savedRevision);
    const inspected = row && await inspectDeclaredDetectorEvidence(row.document.authoredRecords);
    if (inspected?.entries.some(entry => entry.status === 'integrity-checked-untrusted' &&
      (entry.record as any).sha256 === record.sha256)) readback = 'verified-untrusted';
  } catch { /* A committed write remains committed. */ }
  return { projectId, revision: savedRevision, sha256: record.sha256, accepted: saved.accepted, readback,
    publicationAllowed: isSelected() && session.state.project.id === projectId && session.state.project.revision === savedRevision };
}
