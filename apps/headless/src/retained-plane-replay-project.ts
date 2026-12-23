import { inspectRetainedPlaneBaseline, inspectRetainedPlaneReplayResult, isIssuedRetainedPlaneBaseline,
  isIssuedRetainedPlaneReplay, replayRetainedPlaneVersionedStudy } from '../../../packages/sdk/src/retained-plane-replay.mjs';
import type { WorkbenchProjectSession } from './project-session.ts';

const baselineKind = 'retained-jarvis-plane-version-bound@1';
const resultKind = 'retained-jarvis-plane-replay@1';
const fail = () => Object.assign(Error('Project revision or retained selection changed.'), { code: 'REVISION_CONFLICT' });
function current(session: WorkbenchProjectSession, id: string, revision: number, selected: () => boolean) {
  if (!Number.isSafeInteger(revision) || revision < 1 || session.state.project.id !== id ||
    session.state.project.revision !== revision || !selected()) throw fail();
}
function find(session: WorkbenchProjectSession, kind: string, sha256: string) {
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw fail();
  const matches = session.document.authoredRecords.filter(row => row.kind === kind && row.sha256 === sha256);
  if (matches.length !== 1) throw fail();
  return matches[0];
}
/** Inert readback never opens a catalogue or executes the operator. */
export async function readRetainedPlaneBaseline(session: WorkbenchProjectSession, revision: number, sha256: string) {
  const id = session.state.project.id;
  current(session, id, revision, () => true);
  const baseline = await inspectRetainedPlaneBaseline(find(session, baselineKind, sha256));
  current(session, id, revision, () => true);
  return baseline;
}
export async function saveRetainedPlaneBaseline(session: WorkbenchProjectSession, revision: number,
  baseline: any, selected: () => boolean) {
  const id = session.state.project.id;
  current(session, id, revision, selected);
  if (!isIssuedRetainedPlaneBaseline(baseline)) throw fail();
  const checked = await inspectRetainedPlaneBaseline(baseline);
  current(session, id, revision, selected);
  const rows = session.document.authoredRecords.filter(row => row.kind === baselineKind);
  if (rows.length >= 16 || rows.some(row => row.sha256 === checked.sha256)) throw fail();
  return session.appendAuthoredRecords(revision, [checked as any], selected);
}
/** Explicit replay against the selected saved baseline, with a fresh CAS check. */
export async function replayRetainedPlaneProject(session: WorkbenchProjectSession, revision: number,
  baselineSHA256: string, selected: () => boolean, signal?: AbortSignal) {
  const id = session.state.project.id;
  current(session, id, revision, selected);
  const baseline = await readRetainedPlaneBaseline(session, revision, baselineSHA256);
  await session.store.confirmRevision(id, revision);
  current(session, id, revision, selected);
  if (signal?.aborted) throw Object.assign(Error('Replay cancelled.'), { code: 'CANCELLED' });
  const result = await replayRetainedPlaneVersionedStudy(baseline, { signal });
  current(session, id, revision, selected);
  return result;
}
export async function saveRetainedPlaneReplay(session: WorkbenchProjectSession, revision: number,
  baselineSHA256: string, result: any, selected: () => boolean) {
  const id = session.state.project.id;
  current(session, id, revision, selected);
  if (!isIssuedRetainedPlaneReplay(result)) throw fail();
  const baseline = await readRetainedPlaneBaseline(session, revision, baselineSHA256);
  const checked = await inspectRetainedPlaneReplayResult(result, baseline);
  current(session, id, revision, selected);
  const rows = session.document.authoredRecords.filter(row => row.kind === resultKind);
  if (rows.length >= 16 || rows.some(row => row.sha256 === checked.sha256)) throw fail();
  return session.appendAuthoredRecords(revision, [checked as any], selected);
}
export async function readRetainedPlaneReplay(session: WorkbenchProjectSession, revision: number,
  baselineSHA256: string, resultSHA256: string) {
  const id = session.state.project.id;
  current(session, id, revision, () => true);
  const baseline = await readRetainedPlaneBaseline(session, revision, baselineSHA256);
  const result = await inspectRetainedPlaneReplayResult(find(session, resultKind, resultSHA256), baseline);
  current(session, id, revision, () => true);
  return result;
}
