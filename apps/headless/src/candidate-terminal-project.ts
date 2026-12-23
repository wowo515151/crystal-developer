import { readIssuedCandidateTerminal } from '../../../packages/chains/src/candidate-proposal-service.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

// Existing project authoredRecords carry this record. Its digest checks
// integrity only. It is never an issuance token or an executable input.
const kind = 'candidate-terminal-hypothesis-evidence';
const hash = (value: unknown) => sha256Text(canonical(value));
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Candidate terminal evidence is invalid.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: any, keys: string[]): asserts value is Record<string, any> {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
function projectId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(value);
}
async function build() {
  const { workbenchBuildIdentity } = await import('../../web/owned-workbench/assets.mjs');
  exact(workbenchBuildIdentity, ['format', 'sha256']);
  check(workbenchBuildIdentity.format === 'owned-workbench-build@1' && digest(workbenchBuildIdentity.sha256));
  return { format: workbenchBuildIdentity.format, sha256: workbenchBuildIdentity.sha256 };
}
function bounded(value: unknown) {
  inspectJson(value, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000, maxProperties: 128 });
}
async function verifyRecord(value: any) {
  bounded(value);
  exact(value, ['kind','version','projectId','baseRevision','build','executionKind','compiler','parent','plan','result','sha256']);
  check(value.kind === kind && value.version === 1 && projectId(value.projectId) &&
    Number.isSafeInteger(value.baseRevision) && value.baseRevision >= 1 &&
    value.executionKind === 'native' && value.compiler === null && digest(value.sha256));
  exact(value.build, ['format','sha256']);
  check(value.build.format === 'owned-workbench-build@1' && digest(value.build.sha256));
  if (value.parent !== null) {
    exact(value.parent, ['projectId','sha256']);
    check(projectId(value.parent.projectId) && digest(value.parent.sha256));
  }
  exact(value.plan, ['definition','inputs','order','definitionSHA256','inputsSHA256']);
  const r = value.result, p = value.plan;
  check(r && r.version === 1 && r.trust === 'native-produced' && r.scientificQualification === false &&
    digest(p.definitionSHA256) && digest(p.inputsSHA256) && Array.isArray(p.order) &&
    await hash(p.definition) === p.definitionSHA256 && await hash(p.inputs) === p.inputsSHA256);
  if (r.kind === 'declared-candidate-terminal-demo') {
    exact(r, ['kind','version','trust','scientificQualification','terminal','receipt',
      'executionSHA256','definitionSHA256','inputsSHA256']);
    check(r.terminal?.schema === 2 && r.terminal?.method === 'reviewed-phase-resolved-terminal-exact-balance-v2' &&
      r.terminal?.templatePackKind === 'synthetic-fixture' && digest(r.executionSHA256) &&
      r.definitionSHA256 === p.definitionSHA256 && r.inputsSHA256 === p.inputsSHA256 &&
      r.receipt?.templatePackSHA256 === r.terminal.templatePackSHA256 &&
      await hash(r.terminal) === r.executionSHA256 && await hash(r.terminal.templatePack) === r.terminal.templatePackSHA256);
  } else {
    exact(r, ['kind','version','trust','scientificQualification','settlement','execution']);
    check(r.kind === 'declared-candidate-terminal-failure' && ['caller-cancelled','executor-nonsuccess'].includes(r.settlement) &&
      r.execution?.executionKind === 'native' && r.execution.definitionSHA256 === p.definitionSHA256 &&
      r.execution.inputsSHA256 === p.inputsSHA256 && await hash(r.execution.definition) === p.definitionSHA256 &&
      await hash(r.execution.inputs) === p.inputsSHA256 && Array.isArray(r.execution.results));
  }
  const { sha256, ...body } = value;
  check(await hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(value)));
}
/** All returned records are historical untrusted data, even with matching hashes. */
export async function inspectCandidateTerminalEvidence(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter((r: any) => r && typeof r === 'object' && r.kind === kind);
  check(selected.length <= 32);
  const entries = [];
  const seen = new Set<string>();
  for (const record of selected) {
    try {
      const verified = await verifyRecord(record);
      check(!seen.has(verified.sha256)); seen.add(verified.sha256);
      entries.push({ status: 'integrity-checked-untrusted' as const, record: verified });
    } catch {
      entries.push({ status: 'invalid' as const });
    }
  }
  return freeze({ entries, authority: 'none' as const, executed: false as const });
}
/** Call only in the host holding the original live result and selected revision. */
export async function planCandidateTerminalEvidence(records: readonly unknown[], id: string, revision: number,
  result: unknown, parentSHA256: string | null = null) {
  const issued = readIssuedCandidateTerminal(result);
  check(projectId(id) && Number.isSafeInteger(revision) && revision >= 1);
  const previous = await inspectCandidateTerminalEvidence(records);
  check(previous.entries.length < 32);
  let parent: { projectId: string; sha256: string } | null = null;
  if (parentSHA256 !== null) {
    check(digest(parentSHA256));
    const matches = previous.entries.filter((entry: any) => entry.status === 'integrity-checked-untrusted' && entry.record.sha256 === parentSHA256);
    check(matches.length === 1);
    const match: any = matches[0];
    parent = { projectId: match.record.projectId, sha256: match.record.sha256 };
  }
  const body = { kind, version: 1, projectId: id, baseRevision: revision, build: await build(), executionKind: 'native',
    compiler: null, parent, plan: issued.plan, result: issued.outcome };
  bounded(body);
  const record = freeze({ ...body, sha256: await hash(body) });
  await verifyRecord(record);
  return record;
}
/** CAS append to the captured session. A later selection change cannot undo a
 * committed write; return its actual target and suppress stale publication. */
export async function saveCandidateTerminalEvidence(session: WorkbenchProjectSession, result: unknown,
  projectId: string, revision: number, parentSHA256: string | null, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(current());
  const record = await planCandidateTerminalEvidence(session.document.authoredRecords, projectId, revision, result, parentSHA256);
  check(current());
  const appended = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const savedRevision = appended.state.project.revision;
  let readback: 'verified-untrusted' | 'unavailable' = 'unavailable';
  try {
    const row = appended.state.project.revisions.find(item => item.revision === savedRevision);
    if (row) {
      const inspected = await inspectCandidateTerminalEvidence(row.document.authoredRecords);
      if (inspected.entries.some(entry => entry.status === 'integrity-checked-untrusted' && entry.record.sha256 === record.sha256))
        readback = 'verified-untrusted';
    }
  } catch { /* The write already happened. Report the target even if readback failed. */ }
  return { projectId: appended.state.project.id, revision: savedRevision, recordSHA256: record.sha256,
    accepted: appended.accepted, readback, publicationAllowed: isSelected() && session.state.project.id === projectId &&
      session.state.project.revision === savedRevision };
}
/** Seal the selected whole project using the existing research-package service. */
export async function exportCandidateTerminalResearchPackage(session: WorkbenchProjectSession, id: string,
  revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, {
    packageId: 'candidate-terminal-project-package', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown'
  }, sha256Text);
  const native = sealed.manifest.entries.find(entry => entry.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data);
  check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}
/** Inspect a package without importing a project, issuing a handle or replaying. */
export async function inspectCandidateTerminalResearchPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), {
    hash: sha256Text, timestamp: () => new Date().toISOString()
  });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1);
  check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, originalProjectId: opened.original.id,
    revision: latest.revision, evidence: await inspectCandidateTerminalEvidence(latest.document.authoredRecords),
    imported: false as const, executed: false as const, authority: 'none' as const });
}
