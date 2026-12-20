import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { chainEDefinition, chainEOperators, exportChainEProject, prepareExternalChainERecord,
  reopenChainEProject } from '../../../packages/chains/src/chain-e.ts';
import { resolveExternalStructureReferences } from '../../../packages/data/src/external-periodic-structure.ts';
import { validateResearchPackageJSON } from '../../../packages/projects/src/research-package.ts';
import { inspectRetainedChainEvidence, prepareRetainedChainEvidence } from './retained-chain-evidence.ts';
import type { WorkbenchProjectSession } from './project-session.ts';

const hash = (value: unknown) => sha256Text(canonical(value));
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Retained E source or version is unavailable or stale.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
type BuildIdentity = { readonly format: 'owned-workbench-build@1'; readonly sha256: string };
function buildIdentity(value: any): asserts value is BuildIdentity {
  exact(value, ['format','sha256']);
  check(value.format === 'owned-workbench-build@1' && digest(value.sha256));
}
function current(session: WorkbenchProjectSession, id: string, revision: number) {
  check(session.state.project.id === id && session.state.project.revision === revision);
}
async function summary(result: any) {
  const record = result.inputs.record, definition = result.definition;
  check(record.source.representation === 'retained-nomad-normalized-xyz@1' && record.externalReference);
  const hkl = definition.nodes.find((node: any) => node.id === 'plane')?.parameters.millerIndices;
  // Only the currently available, closed definition is eligible. No latest-version substitution.
  check(Array.isArray(hkl) && canonical(definition) === canonical(chainEDefinition(hkl)));
  check(await hash(definition) === result.definitionSHA256 && await hash(result.inputs) === result.inputsSHA256);
  const nodes = [];
  for (const node of result.results) {
    const spec = definition.nodes.find((item: any) => item.id === node.id);
    check(spec && Object.hasOwn(chainEOperators, spec.operator));
    if (node.receipt) check(node.receipt.method === chainEOperators[spec.operator as keyof typeof chainEOperators].method);
    nodes.push({ id: node.id, status: node.status, code: node.code ?? null,
      method: node.receipt?.method ?? null, receiptSHA256: node.receipt ? await hash(node.receipt) : null,
      artifactSHA256: node.artifact?.sha256 ?? null });
  }
  return { source: record.source, referenceSHA256: record.externalReference.recordSHA256,
    definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256, hkl: [...hkl], nodes };
}
async function openEvidence(raw: unknown) {
  const record = await inspectRetainedChainEvidence(raw);
  check(record.owner === 'chain-e');
  const { manifest } = await validateResearchPackageJSON(record.packageText, sha256Text);
  const project = manifest.entries.find(entry => entry.id === 'project' && entry.kind === 'evidence');
  check(project?.availability === 'included' && typeof project.data === 'string');
  const { result } = await reopenChainEProject(project.data);
  return { record, result, summary: await summary(result) };
}
async function sourceAt(session: WorkbenchProjectSession, revision: number, recordSHA256: string) {
  check(Number.isSafeInteger(revision) && revision >= 1 && digest(recordSHA256));
  const row = session.state.project.revisions.find(item => item.revision === revision);
  check(row);
  const matches = row.document.authoredRecords.filter(item => item.kind === 'retained-chain-evidence' && item.sha256 === recordSHA256);
  check(matches.length === 1);
  return openEvidence(matches[0]);
}
async function ownedReference(session: WorkbenchProjectSession, revision: number, reference: any) {
  const id = session.state.project.id;
  current(session, id, revision);
  const read = await resolveExternalStructureReferences(session.document.authoredRecords, id, sha256Text);
  current(session, id, revision);
  const matches = read.references.filter(row => row.recordSHA256 === reference.recordSHA256);
  check(matches.length === 1 && canonical(matches[0]) === canonical(reference));
  return matches[0];
}
async function recordedBuild(session: WorkbenchProjectSession, revision: number, evidence: { sha256: string; packageSHA256: string }) {
  const { id, revision: currentRevision } = session.state.project;
  const row = session.state.project.revisions.find(item => item.revision === revision);
  check(row);
  const bindings = row.document.authoredRecords.filter(item => item.kind === 'owned-chain-e-build-binding' &&
    item.evidenceSHA256 === evidence.sha256);
  check(bindings.length === 1);
  const binding = bindings[0];
  exact(binding, ['kind','version','projectId','evidenceSHA256','packageSHA256','build','sha256']);
  const { sha256, ...body } = binding;
  buildIdentity(body.build);
  check(body.version === 1 && body.projectId === id && body.packageSHA256 === evidence.packageSHA256 &&
    digest(sha256) && await hash(body) === sha256);
  current(session, id, currentRevision);
  return { build: body.build as BuildIdentity, sha256 };
}
async function matchingBuildEvidence(session: WorkbenchProjectSession, revision: number, candidates: readonly any[], build: BuildIdentity) {
  const rows = session.document.authoredRecords;
  const eligible = [];
  for (const candidate of [...candidates].sort((a, b) => String(a.sha256).localeCompare(String(b.sha256), 'en'))) {
    const bindings = rows.filter(row => row.kind === 'owned-chain-e-build-binding' && row.evidenceSHA256 === candidate.sha256);
    if (!bindings.length) continue; // Legacy evidence remains unpinned.
    const binding = await recordedBuild(session, revision, candidate);
    if (canonical(binding.build) === canonical(build)) {
      await inspectRetainedChainEvidence(candidate);
      eligible.push(candidate);
    }
  }
  return eligible[0] ?? null;
}
/** Read untrusted saved evidence and require its exact source to remain in this project. */
export async function readChainEReplaySource(session: WorkbenchProjectSession, revision: number, recordSHA256: string,
  currentBuild: BuildIdentity) {
  buildIdentity(currentBuild);
  const id = session.state.project.id;
  current(session, id, revision);
  const opened = await sourceAt(session, revision, recordSHA256);
  const reference = opened.result.inputs.record.externalReference;
  check(reference && reference.projectId === id);
  const binding = await recordedBuild(session, revision, opened.record);
  check(canonical(binding.build) === canonical(currentBuild));
  await ownedReference(session, revision, reference);
  current(session, id, revision);
  return freeze({ container: { id, revision }, recordSHA256, packageSHA256: opened.record.packageSHA256,
    sourceTrust: 'source-declared-unverified' as const, build: currentBuild, buildBindingSHA256: binding.sha256,
    reference, definition: opened.result.definition, old: opened.summary });
}
export type ChainEReplaySource = Awaited<ReturnType<typeof readChainEReplaySource>>;
function sourceShape(value: ChainEReplaySource) {
  inspectJson(value, { maxBytes: 98304, maxDepth: 24, maxNodes: 2048 });
  exact(value, ['container','recordSHA256','packageSHA256','sourceTrust','build','buildBindingSHA256','reference','definition','old']);
  exact(value.container, ['id','revision']);
  buildIdentity(value.build);
  check(typeof value.container.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/.test(value.container.id) &&
    Number.isSafeInteger(value.container.revision) && value.container.revision >= 1 &&
    digest(value.recordSHA256) && digest(value.packageSHA256) && digest(value.buildBindingSHA256) &&
    value.sourceTrust === 'source-declared-unverified');
}
/** Explicit preparation issues a fresh native input, never a handle from portable evidence. */
export async function prepareChainEReplay(session: WorkbenchProjectSession, source: ChainEReplaySource, currentBuild: BuildIdentity) {
  sourceShape(source);
  const { id, revision } = source.container;
  current(session, id, revision);
  const verified = await readChainEReplaySource(session, revision, source.recordSHA256, currentBuild);
  check(canonical(verified) === canonical(source));
  const reference = await ownedReference(session, revision, verified.reference);
  const input = await prepareExternalChainERecord(reference, id);
  current(session, id, revision);
  check(canonical(input.source) === canonical(verified.old.source));
  return input;
}
export async function compareChainEReplay(source: ChainEReplaySource, result: unknown) {
  const next = await summary(result);
  return freeze({ state: canonical(source.old) === canonical(next) ? 'exact-binding-match' as const : 'binding-mismatch' as const,
    old: source.old, next });
}
const kind = 'retained-chain-e-replay';
async function buildBinding(projectId: string, evidenceSHA256: string, packageSHA256: string, build: BuildIdentity) {
  buildIdentity(build);
  const body = { kind: 'owned-chain-e-build-binding', version: 1, projectId, evidenceSHA256, packageSHA256, build };
  return freeze({ ...body, sha256: await hash(body) });
}
/** Save only a newly issued native external result with the running static build identity.
 * Legacy evidence is never retroactively assigned a build. */
export async function saveChainENativeEvidence(session: WorkbenchProjectSession, revision: number,
  nativeResult: Parameters<typeof exportChainEProject>[0], build: BuildIdentity, isCurrent: () => boolean) {
  buildIdentity(build);
  const id = session.state.project.id;
  current(session, id, revision);
  const portable = await exportChainEProject(nativeResult);
  const { result } = await reopenChainEProject(portable);
  const reference = result.inputs.record.externalReference;
  check(reference && reference.projectId === id);
  await summary(result);
  await ownedReference(session, revision, reference);
  const evidence = await prepareRetainedChainEvidence('chain-e', portable);
  const binding = await buildBinding(id, evidence.sha256, evidence.packageSHA256, build);
  current(session, id, revision);
  const records = session.document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  const candidates = records.filter(row => row.owner === 'chain-e' && canonical(row.binding) === canonical(evidence.binding));
  check(!records.some(row => row.sha256 === evidence.sha256));
  check(!await matchingBuildEvidence(session, revision, candidates, build));
  check(records.length < 16);
  check(session.document.authoredRecords.filter(row => row.kind === 'owned-chain-e-build-binding').length < 16);
  current(session, id, revision);
  check(isCurrent());
  return session.appendAuthoredRecords(revision, [evidence as any, binding as any]);
}
/** Save the issued result and lineage in one revision-checked append. */
export async function saveChainEReplay(session: WorkbenchProjectSession, revision: number, source: ChainEReplaySource,
  nativeResult: Parameters<typeof exportChainEProject>[0], currentBuild: BuildIdentity, isCurrent: () => boolean) {
  sourceShape(source);
  const id = session.state.project.id;
  check(source.container.id === id && source.container.revision === revision);
  current(session, id, revision);
  const verified = await readChainEReplaySource(session, revision, source.recordSHA256, currentBuild);
  check(canonical(verified) === canonical(source));
  const portable = await exportChainEProject(nativeResult);
  const { result } = await reopenChainEProject(portable);
  const next = await summary(result);
  check(canonical(next.source) === canonical(verified.old.source) &&
    next.referenceSHA256 === verified.old.referenceSHA256 && next.definitionSHA256 === verified.old.definitionSHA256 &&
    next.inputsSHA256 === verified.old.inputsSHA256);
  const evidence = await prepareRetainedChainEvidence('chain-e', portable);
  current(session, id, revision);
  const records = session.document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  const matches = records.filter(row => row.owner === 'chain-e' && canonical(row.binding) === canonical(evidence.binding));
  check(records.length <= 16);
  const existing = await matchingBuildEvidence(session, revision, matches, currentBuild);
  const target = existing ?? evidence;
  if (!existing) {
    check(records.length < 16);
    check(!records.some(row => row.sha256 === evidence.sha256));
  }
  if (existing) {
    const retained = await readChainEReplaySource(session, revision, target.sha256, currentBuild);
    check(canonical(retained.old) === canonical(next));
  }
  const newBinding = existing ? await recordedBuild(session, revision, target) : await buildBinding(id, evidence.sha256, evidence.packageSHA256, currentBuild);
  if (!existing) check(session.document.authoredRecords.filter(row => row.kind === 'owned-chain-e-build-binding').length < 16);
  check(session.document.authoredRecords.filter(row => row.kind === kind).length < 16);
  const body = { kind, version: 1, origin: verified.container, originalRecordSHA256: verified.recordSHA256,
    originalPackageSHA256: verified.packageSHA256, newRecordSHA256: target.sha256,
    originalBuildBindingSHA256: verified.buildBindingSHA256, newBuildBindingSHA256: newBinding.sha256,
    evidenceDisposition: existing ? 'existing-identical-binding' : 'appended',
    sourceTrust: 'source-declared-unverified', scientificQualification: false, old: verified.old, next,
    comparison: canonical(verified.old) === canonical(next) ? 'exact-binding-match' : 'binding-mismatch' };
  inspectJson(body, { maxBytes: 16384, maxDepth: 16, maxNodes: 1024 });
  const receipt = freeze({ ...body, sha256: await hash(body) });
  current(session, id, revision);
  check(isCurrent());
  return session.appendAuthoredRecords(revision, [...(existing ? [] : [evidence as any, newBinding as any]), receipt as any]);
}
/** Read-only validation of retained sidecars. It never prepares or runs a source. */
export async function readChainEReplayReceipts(session: WorkbenchProjectSession, revision: number) {
  const id = session.state.project.id;
  current(session, id, revision);
  const rows = session.document.authoredRecords.filter(row => row.kind === kind);
  check(rows.length <= 16);
  const output = [];
  for (const raw of rows) {
    inspectJson(raw, { maxBytes: 16384, maxDepth: 16, maxNodes: 1024 });
    exact(raw, ['kind','version','origin','originalRecordSHA256','originalPackageSHA256','newRecordSHA256',
      'originalBuildBindingSHA256','newBuildBindingSHA256','evidenceDisposition','sourceTrust','scientificQualification','old','next','comparison','sha256']);
    const { sha256, ...body } = raw;
    exact(body.origin, ['id','revision']);
    check(body.version === 1 && body.origin.id === id && Number.isSafeInteger(body.origin.revision) &&
      body.origin.revision >= 1 && body.origin.revision < revision && digest(sha256) && await hash(body) === sha256 &&
      digest(body.originalRecordSHA256) && digest(body.originalPackageSHA256) && digest(body.newRecordSHA256) &&
      digest(body.originalBuildBindingSHA256) && digest(body.newBuildBindingSHA256) &&
      ['existing-identical-binding','appended'].includes(String(body.evidenceDisposition)) &&
      body.sourceTrust === 'source-declared-unverified' && body.scientificQualification === false);
    const original = await sourceAt(session, body.origin.revision as number, body.originalRecordSHA256);
    const target = await sourceAt(session, revision, body.newRecordSHA256);
    check(original.result.inputs.record.externalReference?.projectId === id &&
      target.result.inputs.record.externalReference?.projectId === id);
    const originalBuild = await recordedBuild(session, body.origin.revision as number, original.record);
    const targetBuild = await recordedBuild(session, revision, target.record);
    check(originalBuild.sha256 === body.originalBuildBindingSHA256 && targetBuild.sha256 === body.newBuildBindingSHA256 &&
      canonical(originalBuild.build) === canonical(targetBuild.build));
    check(original.result.inputs.record.externalReference?.projectId === id &&
      target.result.inputs.record.externalReference?.projectId === id &&
      original.record.packageSHA256 === body.originalPackageSHA256 &&
      canonical(original.summary) === canonical(body.old) && canonical(target.summary) === canonical(body.next) &&
      canonical(original.summary.source) === canonical(target.summary.source) &&
      original.summary.definitionSHA256 === target.summary.definitionSHA256 &&
      original.summary.inputsSHA256 === target.summary.inputsSHA256 &&
      body.comparison === (canonical(body.old) === canonical(body.next) ? 'exact-binding-match' : 'binding-mismatch'));
    const originDoc = session.state.project.revisions.find(row => row.revision === body.origin.revision)?.document;
    check(originDoc && originDoc.authoredRecords.some(row => row.kind === 'retained-chain-evidence' &&
      row.sha256 === body.newRecordSHA256) === (body.evidenceDisposition === 'existing-identical-binding'));
    output.push({ trust: 'integrity-checked-untrusted', ...body, sha256 });
  }
  current(session, id, revision);
  return freeze(output);
}
