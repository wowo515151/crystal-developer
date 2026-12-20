import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { reopenAnyChainDProject, exportChainDAcquiredProject, prepareChainDAcquisition } from '../../../packages/chains/src/chain-d-acquired.ts';
import { validateResearchPackageJSON } from '../../../packages/projects/src/research-package.ts';
import { inspectRetainedChainEvidence, prepareRetainedChainEvidence } from './retained-chain-evidence.ts';
import type { WorkbenchProjectSession } from './project-session.ts';

const hash = (value: unknown) => sha256Text(canonical(value));
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Retained D replay binding is invalid or stale.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
function digest(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
type BuildIdentity = { readonly format: 'owned-workbench-build@1'; readonly sha256: string };
function buildIdentity(value: any): asserts value is BuildIdentity {
  exact(value, ['format','sha256']);
  check(value.format === 'owned-workbench-build@1' && digest(value.sha256));
}
function current(session: WorkbenchProjectSession, id: string, revision: number) {
  check(session.state.project.id === id && session.state.project.revision === revision);
}
function summary(result: any) {
  const record = result.inputs.record, p = result.definition.nodes[0].parameters;
  check(record.source.representation === 'retained-pubchem-sdf@1');
  return { source: record.source, captureSHA256: record.capture.sha256, geometrySHA256: record.geometry.source.sha256,
    definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256,
    selection: { siteIds: [...p.siteIds], cutoffAngstrom: p.cutoffAngstrom, modeCount: p.modeCount },
    nodes: result.results.map((node: any) => ({ id: node.id, status: node.status, code: node.code ?? null,
      method: node.receipt?.method ?? null, methodContractSHA256: node.receipt?.methodContractSHA256 ?? null,
      receiptSHA256: null as string | null, artifactSHA256: node.artifact?.sha256 ?? null })) };
}
async function scientificSummary(result: any) {
  const value = summary(result);
  for (let i = 0; i < value.nodes.length; i++)
    value.nodes[i].receiptSHA256 = result.results[i].receipt ? await hash(result.results[i].receipt) : null;
  return value;
}
async function openEvidence(raw: unknown) {
  const record = await inspectRetainedChainEvidence(raw);
  check(record.owner === 'chain-d');
  const { manifest } = await validateResearchPackageJSON(record.packageText, sha256Text);
  const project = manifest.entries.find(entry => entry.id === 'project' && entry.kind === 'evidence');
  check(project?.availability === 'included' && typeof project.data === 'string');
  const { result } = await reopenAnyChainDProject(project.data);
  check(result.inputs.record.source.representation === 'retained-pubchem-sdf@1' && 'capture' in result.inputs.record);
  return { record, result, summary: await scientificSummary(result) };
}
async function sourceAt(session: WorkbenchProjectSession, revision: number, recordSHA256: string) {
  check(Number.isSafeInteger(revision) && revision >= 1 && digest(recordSHA256));
  const revisionRow = session.state.project.revisions.find(row => row.revision === revision);
  check(revisionRow);
  const rows = revisionRow.document.authoredRecords.filter(row =>
    row.kind === 'retained-chain-evidence' && row.sha256 === recordSHA256);
  check(rows.length === 1);
  return openEvidence(rows[0]);
}
/** Read one selected saved capture as unverified data. This does not issue a native handle. */
export async function readChainDReplaySource(session: WorkbenchProjectSession, revision: number, recordSHA256: string, build: BuildIdentity) {
  buildIdentity(build);
  const id = session.state.project.id;
  current(session, id, revision);
  const opened = await sourceAt(session, revision, recordSHA256);
  current(session, id, revision);
  check('capture' in opened.result.inputs.record);
  const binding = await recordedBuild(session, revision, opened.record);
  check(canonical(binding.build) === canonical(build));
  current(session, id, revision);
  return freeze({ container: { id, revision }, recordSHA256, packageSHA256: opened.record.packageSHA256,
    sourceCaptureTrust: 'caller-supplied-unverified' as const, build, buildBindingSHA256: binding.sha256, capture: opened.result.inputs.record.capture,
    old: opened.summary });
}
export type ChainDReplaySource = Awaited<ReturnType<typeof readChainDReplaySource>>;
async function recordedBuild(session: WorkbenchProjectSession, revision: number, evidence: { sha256: string; packageSHA256: string }) {
  const { id, revision: currentRevision } = session.state.project;
  const row = session.state.project.revisions.find(item => item.revision === revision);
  check(row);
  const bindings = row.document.authoredRecords.filter(item => item.kind === 'owned-chain-d-build-binding' && item.evidenceSHA256 === evidence.sha256);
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
async function buildBinding(projectId: string, evidenceSHA256: string, packageSHA256: string, build: BuildIdentity) {
  buildIdentity(build);
  const body = { kind: 'owned-chain-d-build-binding', version: 1, projectId, evidenceSHA256, packageSHA256, build };
  return freeze({ ...body, sha256: await hash(body) });
}
async function matchingBuildEvidence(session: WorkbenchProjectSession, revision: number, candidates: readonly any[], build: BuildIdentity) {
  const rows = session.document.authoredRecords, eligible = [];
  for (const candidate of [...candidates].sort((a, b) => String(a.sha256).localeCompare(String(b.sha256), 'en'))) {
    const bindings = rows.filter(row => row.kind === 'owned-chain-d-build-binding' && row.evidenceSHA256 === candidate.sha256);
    if (!bindings.length) continue; // Legacy evidence remains unpinned.
    const binding = await recordedBuild(session, revision, candidate);
    if (canonical(binding.build) === canonical(build)) { await inspectRetainedChainEvidence(candidate); eligible.push(candidate); }
  }
  return eligible[0] ?? null;
}
/** Explicit preparation revalidates the saved source and issues a fresh native handle. */
export async function prepareChainDReplay(session: WorkbenchProjectSession, source: ChainDReplaySource, build: BuildIdentity) {
  inspectJson(source, { maxBytes: 98304, maxDepth: 24, maxNodes: 2048 });
  exact(source, ['container','recordSHA256','packageSHA256','sourceCaptureTrust','build','buildBindingSHA256','capture','old']);
  exact(source.container, ['id','revision']);
  const { id, revision } = source.container;
  current(session, id, revision);
  const verified = await readChainDReplaySource(session, revision, source.recordSHA256, build);
  check(canonical(verified) === canonical(source));
  const input = await prepareChainDAcquisition(verified.capture);
  current(session, id, revision);
  check(canonical(input.record.source) === canonical(verified.old.source) && input.record.capture.sha256 === verified.old.captureSHA256 &&
    input.record.geometry.source.sha256 === verified.old.geometrySHA256);
  return input;
}
/** Compare identities and outcomes only. No computation or authority is recovered from evidence. */
export async function compareChainDReplay(source: ChainDReplaySource, result: unknown) {
  const next = await scientificSummary(result);
  const same = canonical(source.old) === canonical(next);
  return freeze({ state: same ? 'exact-binding-match' as const : 'binding-mismatch' as const, old: source.old, next });
}
const kind = 'retained-chain-d-replay';
type Summary = Awaited<ReturnType<typeof scientificSummary>>;
function compare(old: Summary, next: Summary) {
  return canonical(old) === canonical(next) ? 'exact-binding-match' : 'binding-mismatch';
}
function compatible(old: Summary, next: Summary) {
  return next.captureSHA256 === old.captureSHA256 && canonical(next.source) === canonical(old.source) &&
    canonical(next.selection) === canonical(old.selection) && next.definitionSHA256 === old.definitionSHA256 &&
    next.inputsSHA256 === old.inputsSHA256;
}
/** Bind only a newly issued acquired result to the currently running build. */
export async function saveChainDNativeEvidence(session: WorkbenchProjectSession, revision: number,
  nativeResult: Parameters<typeof exportChainDAcquiredProject>[0], build: BuildIdentity, isCurrent: () => boolean) {
  buildIdentity(build);
  const id = session.state.project.id;
  current(session, id, revision);
  const portable = await exportChainDAcquiredProject(nativeResult);
  const opened = await reopenAnyChainDProject(portable);
  check(opened.result.inputs.record.source.representation === 'retained-pubchem-sdf@1');
  await scientificSummary(opened.result);
  const evidence = await prepareRetainedChainEvidence('chain-d', portable);
  const binding = await buildBinding(id, evidence.sha256, evidence.packageSHA256, build);
  current(session, id, revision);
  const records = session.document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  const matches = records.filter(row => row.owner === 'chain-d' && canonical(row.binding) === canonical(evidence.binding));
  // A legacy record with identical bytes cannot be relabelled as build-bound.
  check(!records.some(row => row.sha256 === evidence.sha256));
  check(!await matchingBuildEvidence(session, revision, matches, build));
  check(records.length < 16 && session.document.authoredRecords.filter(row => row.kind === 'owned-chain-d-build-binding').length < 16);
  current(session, id, revision);
  check(isCurrent());
  return session.appendAuthoredRecords(revision, [evidence as any, binding as any]);
}
/** Append the new native export and its lineage in one existing revision/CAS operation.
 * Identical scientific bindings reuse the existing record rather than duplicating it. */
export async function saveChainDReplay(session: WorkbenchProjectSession, revision: number,
  source: ChainDReplaySource, nativeResult: Parameters<typeof exportChainDAcquiredProject>[0], build: BuildIdentity, isCurrent: () => boolean) {
  buildIdentity(build);
  inspectJson(source, { maxBytes: 98304, maxDepth: 24, maxNodes: 2048 });
  exact(source, ['container','recordSHA256','packageSHA256','sourceCaptureTrust','build','buildBindingSHA256','capture','old']);
  exact(source.container, ['id','revision']);
  const id = session.state.project.id;
  check(source.container.id === id && source.container.revision === revision);
  current(session, id, revision);
  const verified = await readChainDReplaySource(session, revision, source.recordSHA256, build);
  check(canonical(verified) === canonical(source));
  // The existing exporter checks its native-issued WeakSet. Imported result objects
  // and serialized claims cannot authorize this export.
  const portable = await exportChainDAcquiredProject(nativeResult);
  const opened = await reopenAnyChainDProject(portable);
  check(opened.result.inputs.record.source.representation === 'retained-pubchem-sdf@1');
  const next = await scientificSummary(opened.result);
  check(compatible(verified.old, next));
  const evidence = await prepareRetainedChainEvidence('chain-d', portable);
  current(session, id, revision);
  const records = session.document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  const matches = records.filter(row => row.owner === 'chain-d' && canonical(row.binding) === canonical(evidence.binding));
  check(records.length <= 16);
  const existing = await matchingBuildEvidence(session, revision, matches, build);
  const target = existing ?? evidence;
  if (!existing) {
    check(records.length < 16);
    check(!records.some(row => row.sha256 === evidence.sha256)); // Never relabel an unpinned legacy record.
  } else {
    const retained = await readChainDReplaySource(session, revision, target.sha256, build);
    check(canonical(retained.old) === canonical(next));
  }
  const binding = existing ? await recordedBuild(session, revision, target) : await buildBinding(id, evidence.sha256, evidence.packageSHA256, build);
  if (!existing) check(session.document.authoredRecords.filter(row => row.kind === 'owned-chain-d-build-binding').length < 16);
  const previous = session.document.authoredRecords.filter(row => row.kind === kind);
  check(previous.length < 16);
  const body = { kind, version: 2, origin: verified.container, originalRecordSHA256: verified.recordSHA256,
    originalPackageSHA256: verified.packageSHA256, newRecordSHA256: target.sha256,
    originalBuildBindingSHA256: verified.buildBindingSHA256, newBuildBindingSHA256: binding.sha256,
    evidenceDisposition: existing ? 'existing-identical-binding' : 'appended',
    sourceCaptureTrust: 'caller-supplied-unverified', scientificQualification: false,
    old: verified.old, next, comparison: compare(verified.old, next) };
  inspectJson(body, { maxBytes: 16384, maxDepth: 16, maxNodes: 1024 });
  const receipt = freeze({ ...body, sha256: await hash(body) });
  check(!previous.some(row => row.sha256 === receipt.sha256));
  current(session, id, revision);
  check(isCurrent());
  return session.appendAuthoredRecords(revision, [...(existing ? [] : [evidence as any, binding as any]), receipt as any]);
}
/** Inspect sidecars against their retained records. Imported sidecars never authorize a run. */
export async function readChainDReplayReceipts(session: WorkbenchProjectSession, revision: number) {
  const id = session.state.project.id;
  current(session, id, revision);
  const rows = session.document.authoredRecords.filter(row => row.kind === kind);
  check(rows.length <= 16);
  const output = [];
  for (const raw of rows) {
    inspectJson(raw, { maxBytes: 16384, maxDepth: 16, maxNodes: 1024 });
    const keys = ['kind','version','origin','originalRecordSHA256','originalPackageSHA256','newRecordSHA256',
      'evidenceDisposition','sourceCaptureTrust','scientificQualification','old','next','comparison','sha256'];
    exact(raw, raw.version === 2 ? [...keys, 'originalBuildBindingSHA256','newBuildBindingSHA256'] : keys);
    const { sha256, ...body } = raw;
    exact(body.origin, ['id','revision']);
    check((body.version === 1 || body.version === 2) && typeof body.origin.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/.test(body.origin.id) &&
      Number.isSafeInteger(body.origin.revision) && body.origin.revision >= 1 &&
      body.origin.revision < revision && digest(sha256) && await hash(body) === sha256 &&
      digest(body.originalRecordSHA256) && digest(body.originalPackageSHA256) && digest(body.newRecordSHA256) &&
      ['existing-identical-binding','appended'].includes(String(body.evidenceDisposition)) &&
      body.sourceCaptureTrust === 'caller-supplied-unverified' && body.scientificQualification === false);
    const original = await sourceAt(session, body.origin.revision as number, body.originalRecordSHA256);
    const target = await sourceAt(session, revision, body.newRecordSHA256);
    if (body.version === 2) {
      check(body.origin.id === id && digest(body.originalBuildBindingSHA256) && digest(body.newBuildBindingSHA256));
      const from = await recordedBuild(session, body.origin.revision as number, original.record);
      const to = await recordedBuild(session, revision, target.record);
      check(from.sha256 === body.originalBuildBindingSHA256 && to.sha256 === body.newBuildBindingSHA256 &&
        canonical(from.build) === canonical(to.build));
    }
    const originDocument = session.state.project.revisions.find(row => row.revision === body.origin.revision)?.document;
    check(originDocument && (originDocument.authoredRecords.some(row => row.kind === 'retained-chain-evidence' &&
      row.sha256 === body.newRecordSHA256) === (body.evidenceDisposition === 'existing-identical-binding')));
    check(compatible(original.summary, target.summary) && original.record.packageSHA256 === body.originalPackageSHA256 &&
      canonical(original.summary) === canonical(body.old) && canonical(target.summary) === canonical(body.next) &&
      body.comparison === compare(original.summary, target.summary));
    output.push({ trust: 'integrity-checked-untrusted', ...body, sha256 });
  }
  current(session, id, revision);
  return freeze(output);
}
