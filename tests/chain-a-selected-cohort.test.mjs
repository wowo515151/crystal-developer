// Prepared for the authorized hosted check. All provider responses are synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { acquireSelectedChainACohort, searchChainACandidates } from '../packages/chains/src/chain-a-acquisition.ts';
import { ChainAController } from '../packages/chains/src/chain-a-controller.ts';
import { exportChainAStudy, inspectChainASelection, reopenChainAStudy, runCapturedCohort,
  selectChainAResult, validateChainACids } from '../packages/chains/src/chain-a-study.ts';
import { sealResearchPackage } from '../packages/projects/src/research-package.ts';
import { canonical } from '../packages/imports/src/json.ts';

function sdf(cid, dimension = 3, malformed = false) {
  const atoms = [0, 1, 2].map(i => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
  if (malformed) atoms[0] = 'malformed coordinate row';
  return [cid, 'Synthetic fixture ' + dimension + 'D', '', '  3  0 V2000', ...atoms,
    'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
}
async function capture(cid, dimension = 3, malformed = false) {
  const text = sdf(cid, dimension, malformed);
  return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
    retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
    retrievedAt: '2026-12-19T00:00:00Z', rights: 'Synthetic test fixture only',
    representation: 'PubChem SDF text returned by maintained client', dimension,
    identityCheck: 'Embedded CID matches the requested CID.', sdf: text, sha256: await sha256Text(text) };
}
test('ordered CID manifest is bounded, unique and cannot supply URLs', () => {
  const cids = Array.from({ length: 16 }, (_, i) => String(i + 1));
  assert.deepEqual(validateChainACids(cids), cids);
  assert.deepEqual(validateChainACids(['962']), ['962']);
  for (const bad of [[], ['1','1'], ['0'], ['01'], ['https://example.invalid'], [1],
    [...cids, '17'], ['1/2']]) assert.throws(() => validateChainACids(bad));
});
test('selected outcomes retain source, dimensionality, selection and denominators on inert reopen', async () => {
  const cids = ['11','12','13','14','15'];
  const raw = { schemaVersion: 2, cids, records: [await capture('11'), await capture('12', 2),
    await capture('13', 3, true), { cid: '14', unavailable: { code: 'not-found', message: 'Synthetic missing' } },
    { cid: '15', unavailable: { code: 'CANCELLED', message: 'Synthetic cancellation' } }] };
  const study = await runCapturedCohort(raw);
  assert.deepEqual(study.rows.map(row => row.status), ['succeeded','rejected','rejected','unavailable','cancelled']);
  assert.deepEqual(study.counts, { requested: 5, captured: 3, unavailable: 1, eligible: 1,
    completed: 1, rejected: 2, cancelled: 1, failed: 0, scientificallyQualified: 0 });
  assert.match(study.rows[1].reason, /3D/);
  assert.equal(study.capture.records[1].dimension, 2);
  const selected = selectChainAResult(study, '11'), expected = inspectChainASelection(selected);
  const pkg = await exportChainAStudy(selected);
  const controller = new ChainAController({ run: async () => { throw Error('Unexpected execution'); },
    reopen: reopenChainAStudy, export: exportChainAStudy });
  assert.equal(await controller.reopen(pkg.text), true);
  assert.equal(controller.state.imported, true);
  assert.deepEqual(inspectChainASelection(controller.state.study), expected);
  controller.select('12');
  assert.equal(inspectChainASelection(controller.state.study).source.dimension, 2);
  assert.equal(controller.state.study.selection.artifactSHA256, null);
  await assert.rejects(() => runCapturedCohort({ ...raw, cids: [...cids].reverse() }));
  const altered = structuredClone(raw); altered.records[0].retrievalUrl = 'https://example.invalid';
  const rejected = await runCapturedCohort(altered);
  assert.equal(rejected.rows[0].status, 'rejected');
  // Re-sealing digests cannot make contradicted outcome counts valid.
  const envelope = JSON.parse(pkg.text);
  const entries = envelope.entries.map(({ id, kind, path, required, data }) => ({ id, kind, path, required, availability: 'included', data }));
  const entry = entries.find(item => item.id === 'project'), project = JSON.parse(entry.data);
  const rev = project.revisions[0], record = rev.document.authoredRecords[0];
  record.study.counts.completed = 5; record.sha256 = await sha256Text(canonical(record.study));
  rev.hash = await sha256Text(JSON.stringify(rev.document)); entry.data = JSON.stringify(project);
  const forged = await sealResearchPackage({ packageId: 'forged', createdAt: envelope.createdAt, producer: envelope.producer,
    completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: ['TEST'] },
    replayCompatibility: { state: 'requires-dependencies' }, dependencies: [], entries }, sha256Text);
  await assert.rejects(() => reopenChainAStudy(forged.text), /counts mismatch/);
});
/** Re-seal all enclosing hashes and duplicated fields so the semantic check is reached. */
async function resealStudy(text, change, syncOutput = true) {
  const envelope = JSON.parse(text);
  const entries = envelope.entries.map(({ id, kind, path, required, data }) => ({ id, kind, path, required, availability: 'included', data }));
  const entry = entries.find(item => item.id === 'project'), project = JSON.parse(entry.data);
  const revision = project.revisions[0], doc = revision.document, record = doc.authoredRecords[0], study = record.study;
  const row = study.rows[0], result = row.result;
  change(study, row, result);
  if (syncOutput) result.outputs[0] = structuredClone(result.results.find(node => node.id === 'histogram'));
  study.selection.artifactSHA256 = result.outputs[0].artifact?.sha256 ?? null;
  doc.input.inputs.selection = structuredClone(study.selection);
  doc.input.hash = await sha256Text(JSON.stringify(doc.input.inputs));
  record.sha256 = await sha256Text(canonical(study));
  revision.hash = await sha256Text(JSON.stringify(doc));
  entry.data = JSON.stringify(project);
  entries.find(item => item.id === 'inputs').data = {
    captureSHA256: study.captureSHA256, cohort: study.capture.cids, selection: structuredClone(study.selection)
  };
  entries.find(item => item.id === 'events').data = study.rows.map(item => ({
    cid: item.cid, status: item.status, nodes: item.result?.results.map(node => ({
      id: node.id, status: node.status, artifactSHA256: node.artifact?.sha256 ?? null
    })) ?? []
  }));
  return sealResearchPackage({ packageId: 'semantic-negative', createdAt: envelope.createdAt, producer: envelope.producer,
    completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: ['TEST'] },
    replayCompatibility: { state: 'requires-dependencies' }, dependencies: [], entries }, sha256Text);
}
test('re-sealed contradictory node evidence cannot claim successful or failed outcomes', async () => {
  const study = await runCapturedCohort({ schemaVersion: 2, cids: ['11'], records: [await capture('11')] });
  const pkg = await exportChainAStudy(study);
  const variants = [
    [(_s, _r, result) => { delete result.results[1].artifact; }, /requires artifact and receipt/],
    [(s, row, result) => {
      result.results[1].status = 'failed'; result.results[1].code = 'OPERATOR_FAILED';
      row.status = 'failed'; row.reason = 'OPERATOR_FAILED'; s.counts.completed = 0; s.counts.failed = 1;
    }, /Unsuccessful node carries evidence/],
    [(_s, _r, result) => { result.results[1].receipt.inputSHA256 = '0'.repeat(64); }, /Histogram binding mismatch/],
    [(_s, _r, result) => { result.results.reverse(); }, /Chain node order mismatch/],
    [(s) => { s.counts.completed = 0; }, /Cohort counts mismatch/]
  ];
  for (const [change, expected] of variants) {
    const forged = await resealStudy(pkg.text, change);
    await assert.rejects(() => reopenChainAStudy(forged.text), expected);
  }
  const mismatchedOutput = await resealStudy(pkg.text, (_s, _r, result) => {
    result.outputs[0].receipt.method = 'unrelated-method';
  }, false);
  await assert.rejects(() => reopenChainAStudy(mismatchedOutput.text), /Output binding mismatch/);
});
test('maintained paced client retains missing, 2D and stopped outcomes without external requests', async () => {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async url => {
    const match = /^https:\/\/pubchem\.ncbi\.nlm\.nih\.gov\/rest\/pug\/compound\/cid\/(\d+)\/SDF\?record_type=(3d|2d)$/.exec(String(url));
    if (!match) throw Error('Unexpected request in synthetic fixture');
    const [, cid, dimension] = match; calls.push([cid, dimension]);
    if (cid === '11') return new Response(sdf(cid), { status: 200 });
    if (cid === '12') return dimension === '3d' ? new Response('', { status: 404 }) : new Response(sdf(cid, 2));
    if (cid === '13') return new Response('', { status: 404 });
    if (cid === '14') return new Response('', { status: 429 });
    throw Error('Unexpected request after backoff');
  };
  try {
    assert.equal((await searchChainACandidates('11'))[0].id, '11');
    const result = await acquireSelectedChainACohort(['11','12','13','14','15']);
    assert.deepEqual(calls, [['11','3d'],['12','3d'],['12','2d'],['13','3d'],['13','2d'],['14','3d']]);
    assert.equal(result.records[1].dimension, 2);
    assert.equal(result.records[2].unavailable.code, 'missing-conformer');
    assert.equal(result.records[3].unavailable.code, 'rate-limit');
    assert.equal(result.records[4].unavailable.code, 'UNATTEMPTED');
    const abort = new AbortController(); abort.abort();
    const cancelled = await acquireSelectedChainACohort(['21','22'], abort.signal);
    assert.ok(cancelled.records.every(record => record.unavailable.code === 'CANCELLED'));
    assert.equal(calls.length, 6);
  } finally { globalThis.fetch = original; }
});
