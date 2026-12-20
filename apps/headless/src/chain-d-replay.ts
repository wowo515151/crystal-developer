import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { reopenAnyChainDProject, exportChainDAcquiredProject } from '../../../packages/chains/src/chain-d-acquired.ts';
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
export async function readChainDReplaySource(session: WorkbenchProjectSession, revision: number, recordSHA256: string) {
  const id = session.state.project.id;
  current(session, id, revision);
  const opened = await sourceAt(session, revision, recordSHA256);
  current(session, id, revision);
  check('capture' in opened.result.inputs.record);
  return freeze({ container: { id, revision }, recordSHA256, packageSHA256: opened.record.packageSHA256,
    sourceCaptureTrust: 'caller-supplied-unverified' as const, capture: opened.result.inputs.record.capture,
    old: opened.summary });
}
export type ChainDReplaySource = Awaited<ReturnType<typeof readChainDReplaySource>>;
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
/** Append the new native export and its lineage in one existing revision/CAS operation.
 * Identical scientific bindings reuse the existing record rather than duplicating it. */
export async function saveChainDReplay(session: WorkbenchProjectSession, revision: number,
  source: ChainDReplaySource, nativeResult: Parameters<typeof exportChainDAcquiredProject>[0]) {
  inspectJson(source, { maxBytes: 98304, maxDepth: 24, maxNodes: 2048 });
  exact(source, ['container','recordSHA256','packageSHA256','sourceCaptureTrust','capture','old']);
  exact(source.container, ['id','revision']);
  const id = session.state.project.id;
  check(source.container.id === id && source.container.revision === revision);
  current(session, id, revision);
  const verified = await readChainDReplaySource(session, revision, source.recordSHA256);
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
  check(matches.length <= 1 && records.length <= 16);
  const target = matches[0] ?? evidence;
  if (matches.length) await inspectRetainedChainEvidence(target);
  if (!matches.length) check(records.length < 16);
  const previous = session.document.authoredRecords.filter(row => row.kind === kind);
  check(previous.length < 16);
  const body = { kind, version: 1, origin: verified.container, originalRecordSHA256: verified.recordSHA256,
    originalPackageSHA256: verified.packageSHA256, newRecordSHA256: target.sha256,
    evidenceDisposition: matches.length ? 'existing-identical-binding' : 'appended',
    sourceCaptureTrust: 'caller-supplied-unverified', scientificQualification: false,
    old: verified.old, next, comparison: compare(verified.old, next) };
  inspectJson(body, { maxBytes: 16384, maxDepth: 16, maxNodes: 1024 });
  const receipt = freeze({ ...body, sha256: await hash(body) });
  check(!previous.some(row => row.sha256 === receipt.sha256));
  current(session, id, revision);
  return session.appendAuthoredRecords(revision, [...(matches.length ? [] : [evidence as any]), receipt as any]);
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
    exact(raw, ['kind','version','origin','originalRecordSHA256','originalPackageSHA256','newRecordSHA256',
      'evidenceDisposition','sourceCaptureTrust','scientificQualification','old','next','comparison','sha256']);
    const { sha256, ...body } = raw;
    exact(body.origin, ['id','revision']);
    check(body.version === 1 && typeof body.origin.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/.test(body.origin.id) &&
      Number.isSafeInteger(body.origin.revision) && body.origin.revision >= 1 &&
      body.origin.revision < revision && digest(sha256) && await hash(body) === sha256 &&
      digest(body.originalRecordSHA256) && digest(body.originalPackageSHA256) && digest(body.newRecordSHA256) &&
      ['existing-identical-binding','appended'].includes(String(body.evidenceDisposition)) &&
      body.sourceCaptureTrust === 'caller-supplied-unverified' && body.scientificQualification === false);
    const original = await sourceAt(session, body.origin.revision as number, body.originalRecordSHA256);
    const target = await sourceAt(session, revision, body.newRecordSHA256);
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
