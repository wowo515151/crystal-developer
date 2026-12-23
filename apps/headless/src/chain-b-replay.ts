import { withCapturedChainBChoice } from '../../../packages/chains/src/chain-b-study.ts';
import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { readCapturedChainBReplay, compareCapturedChainBReplay } from '../../../packages/chains/src/chain-b-replay.ts';
import { validateResearchPackageJSON } from '../../../packages/projects/src/research-package.ts';
import { inspectRetainedChainEvidence, prepareRetainedChainEvidence } from './retained-chain-evidence.ts';
import { exportIssuedBrowserChainBInitial, exportIssuedBrowserChainBReplay } from '../../web/chain-b/issued.mjs';
import type { WorkbenchProjectSession } from './project-session.ts';

const hash = (value: unknown) => sha256Text(canonical(value));
const kind = 'retained-chain-b-replay';
function check(ok: unknown): asserts ok {
  if (!ok) throw Object.assign(Error('Retained B replay binding is invalid or stale.'), { code: 'VALIDATION_FAILED' });
}
function current(session: WorkbenchProjectSession, id: string, revision: number) {
  check(session.state.project.id === id && session.state.project.revision === revision);
}
function exact(v: any, keys: string[]) {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every(key => Object.hasOwn(v, key)));
}
const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
async function sourceAt(session: WorkbenchProjectSession, revision: number, recordSHA256: string) {
  check(Number.isSafeInteger(revision) && revision >= 1 && digest(recordSHA256));
  const row = session.state.project.revisions.find(item => item.revision === revision);
  check(row);
  const matches = row.document.authoredRecords.filter(item => item.kind === 'retained-chain-evidence' &&
    item.owner === 'chain-b' && item.sha256 === recordSHA256);
  check(matches.length === 1);
  const record = await inspectRetainedChainEvidence(matches[0]);
  check(record.owner === 'chain-b');
  const { manifest } = await validateResearchPackageJSON(record.packageText, sha256Text);
  const project = manifest.entries.find(entry => entry.id === 'project' && entry.kind === 'evidence');
  check(project?.availability === 'included' && typeof project.data === 'string');
  return { record, project: project.data, preview: await readCapturedChainBReplay(project.data) };
}
/** Selection and validation only. The saved project cannot issue a worker or a result. */
export async function readChainBReplaySource(session: WorkbenchProjectSession, revision: number, recordSHA256: string) {
  const id = session.state.project.id;
  current(session, id, revision);
  const { record, project, preview } = await sourceAt(session, revision, recordSHA256);
  current(session, id, revision);
  return freeze({ container: { id, revision }, recordSHA256, packageSHA256: record.packageSHA256, project, preview });
}
export type ChainBReplaySource = Awaited<ReturnType<typeof readChainBReplaySource>>;
export async function saveChainBNativeEvidence(session: WorkbenchProjectSession, revision: number,
  result: unknown, isCurrent: () => boolean, choiceSeed: number | null = null) {
  const id = session.state.project.id;
  current(session, id, revision);
  const original = exportIssuedBrowserChainBInitial(result);
  const project = choiceSeed === null ? original : await withCapturedChainBChoice(original, choiceSeed);
  const evidence = await prepareRetainedChainEvidence('chain-b', project);
  current(session, id, revision);
  const records = session.document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  check(records.length < 16 && !records.some(row => row.owner === 'chain-b' && row.sha256 === evidence.sha256));
  check(isCurrent());
  return session.appendAuthoredRecords(revision, [evidence as any]);
}
/** Append fresh evidence and its parent sidecar in the same existing project CAS. */
export async function saveChainBReplay(session: WorkbenchProjectSession, revision: number,
  source: ChainBReplaySource, result: unknown, isCurrent: () => boolean, choiceSeed: number | null = null) {
  const id = session.state.project.id;
  check(source.container.id === id && source.container.revision === revision);
  const verified = await readChainBReplaySource(session, revision, source.recordSHA256);
  check(canonical(verified) === canonical(source));
  const originalProject = exportIssuedBrowserChainBReplay(result, verified.preview.projectSHA256);
  const project = choiceSeed === null ? originalProject : await withCapturedChainBChoice(originalProject, choiceSeed);
  const lineage = await compareCapturedChainBReplay(verified.preview, project);
  check(lineage.comparison !== 'source-or-definition-mismatch');
  const evidence = await prepareRetainedChainEvidence('chain-b', project);
  current(session, id, revision);
  const rows = session.document.authoredRecords;
  const records = rows.filter(row => row.kind === 'retained-chain-evidence');
  check(records.length < 16 && rows.filter(row => row.kind === kind).length < 16 &&
    !records.some(row => row.sha256 === evidence.sha256));
  const body = { kind, version: 1, origin: verified.container, originalRecordSHA256: verified.recordSHA256,
    originalPackageSHA256: verified.packageSHA256, newRecordSHA256: evidence.sha256,
    newPackageSHA256: evidence.packageSHA256, lineage };
  inspectJson(body, { maxBytes: 16384, maxDepth: 16, maxNodes: 1024 });
  const receipt = freeze({ ...body, sha256: await hash(body) });
  check(!rows.some(row => row.kind === kind && row.sha256 === receipt.sha256));
  current(session, id, revision);
  check(isCurrent());
  return session.appendAuthoredRecords(revision, [evidence as any, receipt as any]);
}
/** Inspect retained lineage against both historical records without issuing authority. */
export async function readChainBReplayReceipts(session: WorkbenchProjectSession, revision: number) {
  const id = session.state.project.id;
  current(session, id, revision);
  const rows = session.document.authoredRecords.filter(row => row.kind === kind);
  check(rows.length <= 16);
  const output = [];
  for (const row of rows) {
    inspectJson(row, { maxBytes: 16384, maxDepth: 16, maxNodes: 1024 });
    exact(row, ['kind','version','origin','originalRecordSHA256','originalPackageSHA256',
      'newRecordSHA256','newPackageSHA256','lineage','sha256']);
    exact(row.origin, ['id','revision']);
    const { sha256, ...body } = row;
    check(row.version === 1 && row.origin.id === id && Number.isSafeInteger(row.origin.revision) &&
      row.origin.revision >= 1 && row.origin.revision < revision && digest(sha256) && await hash(body) === sha256);
    const original = await sourceAt(session, row.origin.revision, row.originalRecordSHA256 as string);
    const next = await sourceAt(session, revision, row.newRecordSHA256 as string);
    check(original.record.packageSHA256 === row.originalPackageSHA256 && next.record.packageSHA256 === row.newPackageSHA256 &&
      canonical(await compareCapturedChainBReplay(original.preview, next.project)) === canonical(row.lineage) &&
      (row.lineage as any).comparison !== 'source-or-definition-mismatch');
    output.push({ trust: 'integrity-checked-untrusted', ...body, sha256 });
  }
  current(session, id, revision);
  return freeze(output);
}
