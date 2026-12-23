import { inspectPubChemMMFF94ReplayBaseline, inspectPubChemMMFF94ReplayResult } from '../../../packages/sdk/src/pubchem-mmff94-replay.mjs';

const fail = () => Object.assign(Error('Project selection changed or is invalid.'), { code: 'REVISION_CONFLICT' });
function current(session, revision) {
  if (!Number.isSafeInteger(revision) || session.state.project.revision !== revision) throw fail();
}
function find(session, revision, kind, sha256) {
  current(session, revision);
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw fail();
  const rows = session.document.authoredRecords.filter(r => r.kind === kind && r.sha256 === sha256);
  if (rows.length !== 1) throw fail();
  return rows[0];
}
/** Explicit project append. Opening or inspecting a record never executes it. */
export async function savePubChemMMFF94ReplayBaseline(session, revision, raw) {
  const record = await inspectPubChemMMFF94ReplayBaseline(raw);
  current(session, revision);
  if (session.document.authoredRecords.some(r => r.sha256 === record.sha256)) throw fail();
  return session.appendAuthoredRecords(revision, [record]);
}
export async function readPubChemMMFF94ReplayBaseline(session, revision, sha256) {
  const result = await inspectPubChemMMFF94ReplayBaseline(find(session, revision, 'pubchem-mmff94-version-bound-study@1', sha256));
  current(session, revision);
  return result;
}
export async function savePubChemMMFF94ReplayResult(session, revision, baselineSHA256, raw) {
  const baseline = await readPubChemMMFF94ReplayBaseline(session, revision, baselineSHA256);
  const result = await inspectPubChemMMFF94ReplayResult(raw, baseline);
  current(session, revision);
  if (session.document.authoredRecords.some(r => r.sha256 === result.sha256)) throw fail();
  return session.appendAuthoredRecords(revision, [result]);
}
export async function readPubChemMMFF94ReplayResult(session, revision, baselineSHA256, resultSHA256) {
  const baseline = await readPubChemMMFF94ReplayBaseline(session, revision, baselineSHA256);
  const result = await inspectPubChemMMFF94ReplayResult(find(session, revision, 'pubchem-mmff94-replay-result@1', resultSHA256), baseline);
  current(session, revision);
  return result;
}
