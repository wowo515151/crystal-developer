import test from 'node:test';
import assert from 'node:assert/strict';
import { executeBoundStudy } from '../packages/chains/src/study-settlement.ts';
import { inspectBoundStudySettlement } from '../packages/sdk/src/chain-invalidation-native.mjs';
import { dispatchChainInvalidationAgent } from '../packages/sdk/src/chain-invalidation-agent.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

const digest = value => sha256Text(canonical(value));
const deferred = () => Promise.withResolvers();
const pause = () => new Promise(resolve => setImmediate(resolve));
const owner = { studyId: 'fixture', attemptId: 'original', methodSHA256: '1'.repeat(64), runtimeSHA256: '9'.repeat(64),
  permissionsSHA256: '2'.repeat(64), sourceSHA256: '3'.repeat(64), environmentSHA256: '4'.repeat(64) };
const result = id => ({ value: { marker: id }, receipt: { operator: 'Marker@1' } });
const source = id => ({ id, operator: 'Marker@1', parameters: {}, bindings: [{ port: 'data', input: 'sample' }] });
const downstream = { id: 'Join', operator: 'Join@1', parameters: {}, bindings: [
  { port: 'a', node: 'A', output: 'result' }, { port: 'b', node: 'B', output: 'result' }] };
async function planned(ids, concurrency = 2, join = false) {
  const nodes = ids.map(source);
  if (join) nodes.push(downstream);
  const definition = { schemaVersion: 2, id: 'Fixture', nodes, outputs: nodes.map(row => row.id).reverse(),
    limits: { maxNodes: 16, concurrency, timeoutMs: 30000, runTimeoutMs: 60000,
      maxArtifactBytes: 4096, maxTotalArtifactBytes: 16384, maxArtifactDepth: 8 } };
  const inputs = { sample: { label: 'supplied' } };
  return { definition, inputs, order: nodes.map(node => node.id),
    definitionSHA256: await digest(definition), inputsSHA256: await digest(inputs) };
}
const argument = run => ({ record: run.record, expectedBinding: run.record.binding,
  expectedNodeIds: run.record.rows.map(row => row.id), recordedSHA256: run.settlementSHA256 });
async function serialized(item, signal) {
  return JSON.parse(await dispatchChainInvalidationAgent(JSON.stringify({ method: 'studies.inspectBoundStudySettlement',
    protocolVersion: 1, requestId: 'record', arguments: [item] }), signal));
}

test('committed, interrupted, queued and waiting rows survive cancellation in graph order', { timeout: 3000 }, async () => {
  const plan = await planned(['A', 'B', 'C', 'D'], 2, true);
  const controller = new AbortController(), gate = deferred(), branch = deferred(), starts = [];
  const pending = executeBoundStudy(plan, owner, async node => {
    starts.push(node.id);
    if (node.id === 'C') branch.resolve();
    if (node.id !== 'A') await gate.promise;
    return result(node.id);
  }, controller.signal);
  try {
    await branch.promise;
    controller.abort();
    const report = await pending;
    assert.deepEqual(starts, ['A', 'B', 'C']);
    assert.deepEqual(report.record.rows.map(row => [row.id, row.status, row.phase]), [
      ['A', 'succeeded', 'settled'], ['B', 'cancelled', 'interrupted'], ['C', 'cancelled', 'interrupted'],
      ['D', 'cancelled', 'never-dispatched'], ['Join', 'cancelled', 'never-dispatched'] ]);
    assert.deepEqual(report.outputs, []);
    assert.deepEqual(report.retained.map(row => row.id), ['A']);
    const before = JSON.stringify(report);
    gate.resolve();
    await pause();
    assert.equal(JSON.stringify(report), before);
    assert.ok(Object.isFrozen(report.record.rows[0]));
    assert.ok(!JSON.stringify(report.record).includes('marker'));
  } finally { gate.resolve(); controller.abort(); }
});

test('the shared four-slot budget holds uncooperative work across same-definition attempts', { timeout: 3000 }, async () => {
  const plan = await planned(['A', 'B', 'C', 'D'], 4);
  const allEntered = deferred(), gate = deferred(), controller = new AbortController();
  let running = 0, high = 0;
  const pending = executeBoundStudy(plan, owner, async node => {
    if (++running === 4) allEntered.resolve();
    high = Math.max(high, running);
    await gate.promise;
    running--;
    return result(node.id);
  }, controller.signal);
  try {
    await allEntered.promise;
    controller.abort();
    assert.ok((await pending).record.rows.every(row => row.phase === 'interrupted'));
    const blocked = new AbortController();
    const admitted = deferred();
    const add = blocked.signal.addEventListener.bind(blocked.signal);
    blocked.signal.addEventListener = (...args) => {
      add(...args);
      admitted.resolve();
    };
    const waiting = executeBoundStudy(plan, { ...owner, attemptId: 'second' }, async () => assert.fail('slot leaked'), blocked.signal);
    await admitted.promise; await pause();
    assert.equal(running, 4);
    blocked.abort();
    assert.ok((await waiting).record.rows.every(row => row.phase === 'never-dispatched'));
    gate.resolve();
    const next = await executeBoundStudy(plan, { ...owner, attemptId: 'third' }, async node => {
      assert.equal(running, 0);
      return result(node.id);
    });
    assert.equal(high, 4);
    assert.ok(next.record.rows.every(row => row.status === 'succeeded'));
    assert.deepEqual(next.outputs.map(row => row.id), ['D', 'C', 'B', 'A']);
  } finally { controller.abort(); gate.resolve(); }
});

test('same-definition overlap has separate abort ownership and input snapshots', { timeout: 3000 }, async () => {
  const plan = await planned(['A', 'B'], 1);
  const entered = deferred(), finish = deferred(), first = new AbortController();
  const active = executeBoundStudy(plan, owner, async node => {
    entered.resolve();
    await finish.promise;
    return result(node.id);
  }, first.signal);
  try {
    await entered.promise;
    const other = await executeBoundStudy(plan, { ...owner, attemptId: 'parallel' }, async node => {
      first.abort();
      return result(node.id);
    });
    assert.equal(other.record.cancelled, false);
    assert.ok(other.record.rows.every(row => row.status === 'succeeded'));
    const stopped = await active;
    assert.equal(stopped.record.cancelled, true);
    assert.deepEqual(stopped.retained, []);
    await assert.rejects(inspectBoundStudySettlement({ ...argument(stopped), expectedBinding: other.record.binding }),
      { code: 'STALE_STUDY' });
  } finally { finish.resolve(); first.abort(); }
});

test('late abort after executor listener removal suppresses output publication', { timeout: 3000 }, async () => {
  const controller = new AbortController();
  const signal = controller.signal;
  const remove = signal.removeEventListener.bind(signal);
  signal.removeEventListener = (...args) => {
    remove(...args);
    queueMicrotask(() => controller.abort());
  };
  const report = await executeBoundStudy(await planned(['A']), owner, async node => result(node.id), signal);
  assert.ok(report.record.cancelled);
  assert.equal(report.record.rows[0].status, 'succeeded');
  assert.deepEqual(report.outputs, []);
  assert.equal(report.retained.length, 1);
  assert.equal(await digest(report.record), report.settlementSHA256);
});

test('failed parent skips its join, retaining the independent branch', async () => {
  const run = await executeBoundStudy(await planned(['A', 'B', 'C'], 2, true), owner, async node => {
    if (node.id === 'B') throw new Error('private');
    return result(node.id);
  });
  assert.deepEqual(run.record.rows.map(row => row.status), ['succeeded', 'failed', 'succeeded', 'skipped']);
  assert.equal(run.record.rows.at(-1).phase, 'never-dispatched');
  assert.deepEqual(run.retained.map(row => row.id), ['A', 'C']);
  assert.ok(!JSON.stringify(run.record).includes('private'));
});

test('held publication uses a detached result even if the host reuses its mutable buffer', async () => {
  const owned = result('original');
  const run = await executeBoundStudy(await planned(['A']), owner, async () => owned);
  owned.value.marker = 'substituted';
  owned.receipt.operator = 'other';
  assert.deepEqual(run.retained[0].artifact.value, result('original').value);
  assert.equal(run.record.rows[0].artifactSHA256, await digest(result('original').value));
  assert.equal(run.outputs[0].receipt.operator, 'Marker@1');
});

test('cancellation before dispatch admits no callbacks or payloads', async () => {
  const run = await executeBoundStudy(await planned(['A', 'B'], 1, true), owner, async () => assert.fail('unexpected host call'),
    AbortSignal.abort());
  assert.ok(run.record.rows.every(row => row.status === 'cancelled' &&
    row.phase === 'never-dispatched' && row.artifactSHA256 === null));
  assert.deepEqual(run.outputs, []);
  assert.deepEqual(run.retained, []);
});

test('ingress snapshots study identity and refuses stale hashes, order and bounds before handing out work', async () => {
  const plan = await planned(['A', 'B']);
  const caller = { ...owner };
  const pending = executeBoundStudy(plan, caller, async node => result(node.id));
  caller.attemptId = 'other'; plan.definition.nodes[0].operator = 'Other';
  assert.equal((await pending).record.binding.attemptId, owner.attemptId);
  for (const edit of [item => item.inputs.sample.label = 'other', item => item.definition.nodes[0].parameters.x = 1,
    item => item.order.reverse(), item => item.definition.limits.concurrency = 9, item => item.order = ['A', 'A']]) {
    const request = await planned(['A', 'B']);
    edit(request);
    await assert.rejects(executeBoundStudy(request, owner, async () => assert.fail('stale dispatch')));
  }
});

test('serialized inspection checks order, exact study and external receipt without exposing payloads', async () => {
  const settled = await executeBoundStudy(await planned(['A', 'B']), owner, async node => result(node.id));
  const request = argument(settled);
  const inspected = await inspectBoundStudySettlement(request);
  assert.deepEqual((await serialized(request)).value, inspected);
  assert.equal(inspected.resumeAllowed, false);
  assert.equal(inspected.executed, false);
  assert.equal(inspected.authority, 'none');
  for (const field of Object.keys(request.expectedBinding)) {
    const altered = structuredClone(request);
    altered.expectedBinding = { ...request.expectedBinding, [field]: field.endsWith('SHA256') ? 'e'.repeat(64) : 'other' };
    await assert.rejects(inspectBoundStudySettlement(altered), { code: 'STALE_STUDY' });
    assert.equal((await serialized(altered)).error.code, 'STALE_STUDY');
  }
  for (const mutate of [r => r.record.rows.reverse(), r => r.record.rows[0].artifactSHA256 = null,
    r => r.record.rows[1].phase = 'never-dispatched', r => r.record.rows[0].permissionGranted = true]) {
    const copy = structuredClone(request);
    mutate(copy);
    await assert.rejects(inspectBoundStudySettlement(copy), { code: 'STALE_SETTLEMENT' });
    copy.recordedSHA256 = await digest(copy.record);
    assert.equal((await serialized(copy)).ok, false);
  }
  assert.equal((await serialized(request, AbortSignal.abort())).error.code, 'CANCELLED');
});
