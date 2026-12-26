import test from 'node:test';
import assert from 'node:assert/strict';
import { sealResearchPackage, validateResearchPackageJSON } from '../packages/projects/src/research-package.ts';
import { inspectResearchPackageResume } from '../packages/projects/src/research-package-resume.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

const node = (id, binding) => ({ id, operator: 'Marker', parameters: {}, bindings: [{ port: 'data', ...binding }] });
const current = { source: { record: 'fixture' }, study: { schema: 'chain-study-bindings@1',
  definition: { schemaVersion: 2, id: 'Study', limits: {}, outputs: ['B', 'C'],
    nodes: [node('A', { input: 'left' }), node('B', { node: 'A', output: 'result' }), node('C', { input: 'right' })] },
  inputs: { left: 2, right: 3 }, runtime: 'a'.repeat(64), environment: 'b'.repeat(64), permissions: 'c'.repeat(64) } };
const entry = (kind, data, id = kind) => ({ id, path: id + '.json', kind, data, required: true, availability: 'included' });
const sha = value => sha256Text(canonical(value));
const events = { schema: 'chain-completed@1', completed: await Promise.all(['A', 'B', 'C'].map(async nodeId =>
  ({ nodeId, resultSHA256: await sha({ marker: nodeId }) }))) };
const fixture = { packageId: 'audit', createdAt: '2026-12-25T21:00:00Z', producer: { id: 'fixture', version: '1' },
  completeness: { requestedState: 'complete', dependencyInventory: 'complete', reasons: [] },
  replayCompatibility: { state: 'declared-compatible', runtime: { id: 'marker', version: '1', sha256: current.study.runtime } },
  entries: [entry('source', current.source), entry('inputs', current.study), entry('events', events),
    { ...entry('dependency', { example: true }), dependencyKind: 'license' }, entry('evidence', { synthetic: true })],
  dependencies: [{ kind: 'license', id: 'sample', version: '1', availability: 'included', entryId: 'dependency',
    rightsStatus: 'evidence-recorded', rightsEvidenceEntryId: 'evidence' }] };
for (const nodeId of ['A', 'B', 'C']) fixture.entries.push(entry('artifact-data', { nodeId,
  sourceSHA256: await sha(current.source), inputsSHA256: await sha(current.study), eventsSHA256: await sha(events),
  result: { marker: nodeId } }, nodeId));
const pkg = await sealResearchPackage(fixture, sha256Text);
const inspect = (archive = pkg, study = current, pin = pkg.manifest.integrity.sha256) =>
  inspectResearchPackageResume(archive.text, pin, JSON.stringify(study));

test('exact archive produces frozen integrity observations only', async () => {
  const report = await inspect();
  assert.equal(report.resumeAllowed, false);
  assert.ok(Object.isFrozen(report.rows[0]));
  assert.ok(report.rows.every(row => row.status === 'independent-integrity-checked'));
  assert.ok(!JSON.stringify(report).includes('marker'));
});

test('derive descendants without trusting a stale list', async () => {
  const changed = structuredClone(current);
  changed.study.inputs.left = 4;
  assert.deepEqual((await inspect(pkg, changed)).rows.map(row => row.changedInputs), [['left'], ['left'], []]);
  changed.preservedNodeIds = ['A'];
  await assert.rejects(inspect(pkg, changed));
});

test('global conditions invalidate even the disjoint branch', async () => {
  for (const field of ['runtime', 'environment', 'permissions', 'source', 'definition']) {
    const changed = structuredClone(current);
    if (field === 'source') changed.source.record = 'other';
    else if (field === 'definition') changed.study.definition.nodes[1].parameters.limit = 3;
    else changed.study[field] = '0'.repeat(64);
    const report = await inspect(pkg, changed);
    assert.deepEqual(report.global, [field]);
    assert.ok(report.rows.every(row => row.status === 'stale'));
  }
});

test('hash and length substitution, even when resealed, fails against prior identity', async () => {
  for (const field of ['bytes', 'sha256']) {
    const copy = structuredClone(pkg.manifest);
    copy.entries.at(-1)[field] = field === 'bytes' ? 1 : copy.entries.at(-2).sha256;
    await assert.rejects(inspect({ text: JSON.stringify(copy) }), { code: 'INTEGRITY_MISMATCH' });
  }
  const draft = structuredClone(fixture);
  draft.entries.at(-1).data.result = { marker: 'other' };
  await assert.rejects(inspect(await sealResearchPackage(draft, sha256Text)), { code: 'ARCHIVE_SUBSTITUTION' });
});

test('malformed pinned histories and missing input bindings fail closed', async () => {
  for (const mutate of [rows => rows.pop(), rows => rows.at(-1).id = 'Foreign',
    rows => rows.at(-1).data = rows.at(-2).data, rows => rows.at(-1).data.inputsSHA256 = '0'.repeat(64),
    rows => rows.at(-1).data.result = null, rows => rows.at(-1).data.reusable = true,
    rows => rows.at(-1).data.result.marker = 'other', rows => rows[2].data.completed[1].nodeId = 'A']) {
    const draft = structuredClone(fixture);
    mutate(draft.entries);
    const changed = await sealResearchPackage(draft, sha256Text);
    await assert.rejects(inspect(changed, current, changed.manifest.integrity.sha256));
  }
  const duplicate = structuredClone(pkg.manifest);
  duplicate.entries.push(duplicate.entries.at(-1));
  await assert.rejects(inspect({ text: JSON.stringify(duplicate) }));
  const incomplete = structuredClone(current);
  delete incomplete.study.inputs.left;
  await assert.rejects(inspect(pkg, incomplete), { code: 'INPUT_SET_MISMATCH' });
});

test('legacy v1 remains inspectable without study admission', async () => {
  const draft = structuredClone(fixture);
  draft.entries[1].data = { legacy: true };
  const old = await sealResearchPackage(draft, sha256Text);
  assert.ok((await validateResearchPackageJSON(old.text, sha256Text)).manifest);
  await assert.rejects(inspect(old, current, old.manifest.integrity.sha256));
});

// Recompute all entry hashes so a chronology failure cannot be a stale digest side effect.
async function reordered(ids, join = false) {
  const draft = structuredClone(fixture);
  const history = draft.entries.find(row => row.kind === 'events').data;
  const study = draft.entries.find(row => row.kind === 'inputs').data;
  if (join) study.definition.nodes.find(row => row.id === 'B').bindings.push(
    { port: 'reference', node: 'C', output: 'result' });
  const records = new Map(history.completed.map(row => [row.nodeId, row]));
  history.completed = ids.map(id => records.get(id));
  for (const row of draft.entries.filter(row => row.kind === 'artifact-data')) {
    row.data.eventsSHA256 = await sha(history);
    row.data.inputsSHA256 = await sha(study);
  }
  return sealResearchPackage(draft, sha256Text);
}

test('a consumer before a parent fails even with recomputed artifact bindings', async () => {
  for (const ids of [['C', 'B', 'A'], ['B', 'A', 'C'], ['B', 'C', 'A']]) {
    const archive = await reordered(ids);
    await assert.rejects(inspect(archive), { code: 'ARCHIVE_SUBSTITUTION' });
    await assert.rejects(inspect(archive, current, archive.manifest.integrity.sha256), { code: 'INVALID_COMPLETION_ORDER' });
  }
});

test('independent completion order does not change affected descendants', async () => {
  const changed = structuredClone(current);
  changed.study.inputs.left = 5;
  for (const ids of [['A', 'C', 'B'], ['C', 'A', 'B']]) {
    const archive = await reordered(ids);
    await assert.rejects(inspect(archive), { code: 'ARCHIVE_SUBSTITUTION' });
    const report = await inspect(archive, changed, archive.manifest.integrity.sha256);
    assert.deepEqual(report.rows.map(row => row.changedInputs), [['left'], ['left'], []]);
    assert.equal(report.resumeAllowed, false);
  }
});

test('a join waits for both parents while either independent branch can finish first', async () => {
  const joined = structuredClone(current);
  joined.study.definition.nodes[1].bindings.push({ port: 'reference', node: 'C', output: 'result' });
  joined.study.inputs.right = 6;
  for (const ids of [['A', 'C', 'B'], ['C', 'A', 'B']]) {
    const archive = await reordered(ids, true);
    const report = await inspect(archive, joined, archive.manifest.integrity.sha256);
    assert.deepEqual(report.rows.map(row => row.changedInputs), [[], ['right'], ['right']]);
    assert.deepEqual(report.global, []);
    assert.equal(report.resumeAllowed, false);
  }
  const missingParent = await reordered(['A', 'B', 'C'], true);
  await assert.rejects(inspect(missingParent, joined, missingParent.manifest.integrity.sha256),
    { code: 'INVALID_COMPLETION_ORDER' });
  // Editing away the join in the current study must not rewrite archived parentage.
  await assert.rejects(inspect(missingParent, current, missingParent.manifest.integrity.sha256),
    { code: 'INVALID_COMPLETION_ORDER' });
});
