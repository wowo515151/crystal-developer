import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { inspectBoundStudySettlement } from '../packages/sdk/src/chain-invalidation-native.mjs';
import { dispatchChainInvalidationAgent } from '../packages/sdk/src/chain-invalidation-agent.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

const digest = value => sha256Text(canonical(value));
const scope = attemptId => ({ studyId: 'Study', attemptId, methodSHA256: 'a'.repeat(64),
  environmentSHA256: 'b'.repeat(64), runtimeSHA256: 'c'.repeat(64),
  permissionsSHA256: 'd'.repeat(64), sourceSHA256: 'e'.repeat(64) });
const node = (id, parents) => ({ id, operator: 'Label@1', parameters: {},
  bindings: parents.length ? parents.map(node => ({ node, port: node, output: 'result' }))
    : [{ port: 'source', input: 'input' }] });
const definition = { id: 'Branched', schemaVersion: 2,
  nodes: [node('Cell', []), node('Geometry', ['Cell']), node('Bands', ['Cell']),
    node('Summary', ['Geometry', 'Bands'])], outputs: ['Summary', 'Geometry'],
  limits: { maxNodes: 8, concurrency: 1, timeoutMs: 3000, runTimeoutMs: 15000,
    maxArtifactBytes: 4096, maxTotalArtifactBytes: 8192, maxArtifactDepth: 12 } };
const inputs = { input: 'synthetic' };
const plan = { definition, order: definition.nodes.map(row => row.id), inputs,
  definitionSHA256: await digest(definition), inputsSHA256: await digest(inputs) };
const events = [], writes = [];
function host(deny) {
  return {
    authorize({ action, node }) { events.push(action + ':' + node.id); return node.id !== deny; },
    invoke(node, parents) {
      return { value: { label: node.id, inputs: Object.values(parents).map(row => row.artifact.sha256).sort() },
        receipt: { kind: 'synthetic' } };
    },
    publish(text, custody, previous) {
      assert.equal(previous, writes.at(-1)?.custody.checkpointSHA256 ?? null);
      writes.push({ text, custody });
      return true;
    }
  };
}
if (process.argv[2] === 'interrupted-writer') {
  const writer = host();
  writer.publish = async text => {
    // Simulated abrupt process loss after saving a predecessor and before its children settle.
    await new Promise(resolve => process.stdout.write(text, resolve));
    process.exit(73);
  };
  await runCheckpointedStudy(plan, scope('first'), writer);
  assert.fail('writer should not reach settlement');
} else {
  const loss = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'interrupted-writer'],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 65536, windowsHide: true });
  assert.equal(loss.status, 73, loss.stderr);
  // Fixed by the test host before starting any reader. No pin comes from the interrupted writer.
  const custody = { attemptId: 'first', checkpointSHA256: '4849aad8f4ad038d33b6ba6ab230e935978bb53836ebcc293f34c3752cf61842' };
  const clean = await runCheckpointedStudy(plan, scope('first'), host());
  assert.equal(clean.settlement.outputs.length, 2);
  assert.deepEqual(writes[0].custody, custody);
  assert.equal(writes.length, 2);
  assert.equal(loss.stdout, writes[0].text);
  const resume = { text: loss.stdout, custody };
  writes.length = events.length = 0;
  const restored = await runCheckpointedStudy(plan, scope('second'), host(), resume);
  assert.deepEqual(restored.reused, ['Cell']);
  assert.deepEqual(restored.dispatched, ['Geometry', 'Bands', 'Summary']);
  assert.equal(events.filter(e => e === 'reuse:Cell').length, 1);
  assert.deepEqual(restored.settlement.outputs, clean.settlement.outputs);
  assert.deepEqual(restored.settlement.results, clean.settlement.results);
  const inspection = { expectedBinding: { ...scope('second'), definitionSHA256: plan.definitionSHA256,
    inputsSHA256: plan.inputsSHA256 }, expectedNodeIds: plan.order, record: restored.settlement.record,
    recordedSHA256: restored.settlement.settlementSHA256 };
  const native = await inspectBoundStudySettlement(inspection);
  const agent = JSON.parse(await dispatchChainInvalidationAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'after-recovery', method: 'studies.inspectBoundStudySettlement', arguments: [inspection] })));
  assert.deepEqual(agent.value, native);
  assert.equal(native.resumeAllowed, false);
  assert.equal(native.authority, 'none');
  const newer = writes.at(-1);
  writes.length = events.length = 0;
  const leaf = await runCheckpointedStudy(plan, scope('third'), host(), newer);
  assert.deepEqual(leaf.reused, ['Cell', 'Geometry', 'Bands']);
  assert.deepEqual(leaf.dispatched, ['Summary']);
  assert.deepEqual(leaf.settlement.outputs, clean.settlement.outputs);
  writes.length = events.length = 0;
  const edited = JSON.parse(resume.text);
  edited.completed[0].value.label = 'Substituted';
  edited.completed[0].sha256 = await digest(edited.completed[0].value);
  const stale = { ...JSON.parse(resume.text), attemptId: 'earlier' };
  const bad = [
    { ...resume, text: canonical(edited) }, { ...resume, text: canonical(stale) },
    { ...resume, text: resume.text + ' ' }, { text: resume.text },
    { ...resume, custody: { ...custody, checkpointSHA256: '0'.repeat(64) } },
    { ...resume, authorize: true }, { text: undefined, custody: undefined }
  ];
  for (const packet of bad) await assert.rejects(runCheckpointedStudy(plan, scope('second'), host(), packet));
  for (const key of ['sourceSHA256', 'permissionsSHA256', 'runtimeSHA256', 'methodSHA256', 'environmentSHA256']) {
    await assert.rejects(runCheckpointedStudy(plan, { ...scope('second'), [key]: 'f'.repeat(64) }, host(), resume));
  }
  await assert.rejects(runCheckpointedStudy(plan, scope('first'), host(), resume));
  await assert.rejects(runCheckpointedStudy(plan, scope('next'), host(), resume, AbortSignal.abort()));
  assert.deepEqual(events, []);
  const denied = await runCheckpointedStudy(plan, scope('denied'), host('Cell'), resume);
  assert.deepEqual(events, ['reuse:Cell']);
  assert.deepEqual(denied.dispatched, []);
  assert.equal(denied.settlement.results[0].code, 'PERMISSION_DENIED');
  assert(denied.settlement.results.slice(1).every(row => row.status === 'skipped'));
  writes.length = events.length = 0;
  const sibling = await runCheckpointedStudy(plan, scope('withdrawn'), host('Bands'), newer);
  assert.deepEqual(sibling.reused, ['Cell', 'Geometry']);
  assert.deepEqual(sibling.dispatched, []);
  assert.deepEqual(sibling.settlement.results.map(row => row.status), ['succeeded','succeeded','failed','skipped']);
  const orphan = JSON.parse(newer.text);
  orphan.completed.shift();
  await assert.rejects(runCheckpointedStudy(plan, scope('orphan'), host(), {
    text: canonical(orphan), custody: { attemptId: orphan.attemptId, checkpointSHA256: await digest(orphan) }
  }), { code: 'MISSING_PARENT' });
  let attempts = 0;
  const failedSave = await runCheckpointedStudy(plan, scope('storeError'), { ...host(),
    publish() { attempts++; return false; }
  });
  assert.equal(attempts, 1);
  assert.equal(failedSave.publicationUnconfirmed, true);
  assert.deepEqual(failedSave.dispatched, ['Cell']);
  assert.equal(failedSave.lastCheckpointSHA256, null);
  assert.equal(failedSave.settlement.results[1].code, 'CHECKPOINT_NOT_STORED');
  const parallel = structuredClone(plan);
  parallel.definition.limits.concurrency = 2;
  parallel.definitionSHA256 = await digest(parallel.definition);
  await assert.rejects(runCheckpointedStudy(parallel, scope('changed'), host(), resume), { code: 'STALE_CHECKPOINT' });
  writes.length = events.length = 0;
  const parallelHost = host();
  const run = await runCheckpointedStudy(parallel, scope('parallel'), { ...parallelHost,
    async publish(...args) {
      await new Promise(resolve => setImmediate(resolve));
      return parallelHost.publish(...args);
    }
  });
  assert.equal(writes.length, 2);
  assert.deepEqual(run.settlement.outputs, clean.settlement.outputs);
  const controller = new AbortController();
  const cancelled = await runCheckpointedStudy(plan, scope('stop'), { ...host(),
    authorize() { controller.abort(); return true; }
  }, resume, controller.signal);
  assert.deepEqual(cancelled.dispatched, []);
  assert.deepEqual(cancelled.settlement.outputs, []);
  console.log('Interrupted writer, replay and agent parity, stale pins, concurrent writes, cancellation and permission withdrawal passed.');
}
