import { workbenchBuildIdentity } from '../../web/owned-workbench/assets.mjs';
import { readIssuedCandidateScreen } from '../../../packages/chains/src/candidate-proposal-service.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import type { WorkbenchProjectSession } from './project-session.ts';
import type { JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

// Screen evidence is historical data. Only the live service's identity can authorize a save.
const kind = 'candidate-scoped-screen-evidence';
const hash = (value: unknown) => sha256Text(canonical(value));
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(v);
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Candidate screen evidence is invalid.'), { code: 'VALIDATION_FAILED' });
}
function exact(v: any, keys: string[]) {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every(key => Object.hasOwn(v, key)));
}
function bounded(value: unknown) {
  inspectJson(value, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000, maxArrayLength: 10000, maxProperties: 128 });
}
async function verify(value: any) {
  bounded(value);
  exact(value, ['kind','version','projectId','baseRevision','build','executionKind','compiler','parent','plan','result','sha256']);
  check(value.kind === kind && value.version === 1 && id(value.projectId) && Number.isSafeInteger(value.baseRevision) &&
    value.baseRevision >= 1 && value.executionKind === 'native' && value.compiler === null && digest(value.sha256));
  exact(value.build, ['format','sha256']);
  check(value.build.format === 'owned-workbench-build@1' && digest(value.build.sha256));
  if (value.parent !== null) {
    exact(value.parent, ['projectId','sha256']); check(id(value.parent.projectId) && digest(value.parent.sha256));
  }
  const p = value.plan, r = value.result;
  exact(p, ['definition','inputs','order','definitionSHA256','inputsSHA256']);
  exact(r, ['kind','version','trust','scientificQualification','screening','executionSHA256','definitionSHA256','inputsSHA256']);
  check(r.kind === 'declared-candidate-screen' && r.version === 1 && r.trust === 'native-produced' &&
    r.scientificQualification === false && digest(p.definitionSHA256) && digest(p.inputsSHA256) &&
    r.definitionSHA256 === p.definitionSHA256 && r.inputsSHA256 === p.inputsSHA256 && Array.isArray(p.order) &&
    await hash(p.definition) === p.definitionSHA256 && await hash(p.inputs) === p.inputsSHA256);
  const s = r.screening;
  check(s?.schema === 1 && digest(r.executionSHA256) && await hash(s) === r.executionSHA256 &&
    digest(s.referenceSHA256) && await hash(s.reference) === s.referenceSHA256 &&
    (s.oxidationPolicy === null ? s.oxidationSHA256 === null :
      digest(s.oxidationSHA256) && await hash(s.oxidationPolicy) === s.oxidationSHA256) &&
    Array.isArray(s.batch?.candidates) && Array.isArray(s.decisions) &&
    s.batch.candidates.length === s.decisions.length &&
    s.batch.candidates.every((c: any, i: number) => c.id === s.decisions[i]?.candidateId &&
      s.decisions[i].evaluationDisposition === 'abstained' && s.decisions[i].modelApplicability?.status === 'not-evaluated'));
  const { sha256, ...body } = value;
  check(await hash(body) === sha256);
  return freeze(JSON.parse(JSON.stringify(value)));
}
export async function inspectCandidateScreenEvidence(records: readonly unknown[]) {
  inspectJson(records, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000, maxProperties: 1024 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter((r: any) => r && typeof r === 'object' && r.kind === kind);
  check(selected.length <= 32);
  const entries: any[] = [], seen = new Set<string>();
  for (const record of selected) {
    try {
      const verified = await verify(record);
      check(!seen.has(verified.sha256)); seen.add(verified.sha256);
      entries.push({ status: 'integrity-checked-untrusted', record: verified });
    } catch { entries.push({ status: 'invalid' }); }
  }
  return freeze({ entries, authority: 'none' as const, executed: false as const });
}
export async function saveCandidateScreenEvidence(session: WorkbenchProjectSession, result: unknown,
  projectId: string, revision: number, parentSHA256: string | null, isSelected: () => boolean) {
  const issued = readIssuedCandidateScreen(result);
  const current = () => isSelected() && session.state.project.id === projectId && session.state.project.revision === revision;
  check(current() && id(projectId) && Number.isSafeInteger(revision) && revision >= 1);
  const previous = await inspectCandidateScreenEvidence(session.document.authoredRecords);
  check(previous.entries.length < 32);
  let parent: { projectId: string; sha256: string } | null = null;
  if (parentSHA256 !== null) {
    check(digest(parentSHA256));
    const matches = previous.entries.filter((e: any) => e.status === 'integrity-checked-untrusted' && e.record.sha256 === parentSHA256);
    check(matches.length === 1);
    const record = (matches[0] as any).record;
    parent = { projectId: record.projectId, sha256: record.sha256 };
  }
  check(workbenchBuildIdentity.format === 'owned-workbench-build@1' && digest(workbenchBuildIdentity.sha256));
  const body = { kind, version: 1, projectId, baseRevision: revision,
    build: { format: workbenchBuildIdentity.format, sha256: workbenchBuildIdentity.sha256 },
    executionKind: 'native', compiler: null, parent, plan: issued.plan, result: issued.outcome };
  bounded(body);
  const record = freeze({ ...body, sha256: await hash(body) });
  await verify(record);
  check(current());
  const appended = await session.appendAuthoredRecords(revision, [record as unknown as JsonRecord]);
  const savedRevision = appended.state.project.revision;
  let readback: 'verified-untrusted' | 'unavailable' = 'unavailable';
  try {
    const row = appended.state.project.revisions.find(item => item.revision === savedRevision);
    if (row && (await inspectCandidateScreenEvidence(row.document.authoredRecords)).entries
      .some((e: any) => e.status === 'integrity-checked-untrusted' && e.record.sha256 === record.sha256))
      readback = 'verified-untrusted';
  } catch { /* The committed target remains authoritative if readback is unavailable. */ }
  return { projectId: appended.state.project.id, revision: savedRevision, recordSHA256: record.sha256,
    accepted: appended.accepted, readback, publicationAllowed: isSelected() &&
      session.state.project.id === projectId && session.state.project.revision === savedRevision };
}
export async function exportCandidateScreenResearchPackage(session: WorkbenchProjectSession, id: string,
  revision: number, isSelected: () => boolean) {
  const current = () => isSelected() && session.state.project.id === id && session.state.project.revision === revision;
  check(current());
  const sealed = await createProjectResearchPackage(session.store, id, {
    packageId: 'candidate-screen-project-package', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown'
  }, sha256Text);
  const native = sealed.manifest.entries.find(entry => entry.id === 'entry:native-project');
  check(native?.availability === 'included' && typeof native.data === 'string');
  const captured = JSON.parse(native.data);
  check(current() && captured.id === id && captured.revision === revision);
  return sealed.text;
}
export async function inspectCandidateScreenResearchPackage(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), {
    hash: sha256Text, timestamp: () => new Date().toISOString()
  });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1);
  check(latest);
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, originalProjectId: opened.original.id,
    revision: latest.revision, evidence: await inspectCandidateScreenEvidence(latest.document.authoredRecords),
    imported: false as const, executed: false as const, authority: 'none' as const });
}
