import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { inspectBoundStudySettlement } from '../packages/sdk/src/chain-invalidation-native.mjs';
import { dispatchChainInvalidationAgent } from '../packages/sdk/src/chain-invalidation-agent.mjs';
import { inspectJson } from '../packages/contracts/src/json.ts';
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
  assert.equal(writes.length, 3);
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
  assert.deepEqual(leaf.reused, ['Cell', 'Geometry', 'Bands', 'Summary']);
  assert.deepEqual(leaf.dispatched, []);
  assert.deepEqual(leaf.settlement.outputs, clean.settlement.outputs);
  const editNode = (id, input) => ({ id, operator: 'Label@1', parameters: {},
    bindings: [{ port: 'source', input }] });
  const editDefinition = { ...definition, id: 'TrustedInputEdit',
    nodes: [editNode('Left', 'left'), node('LeftChild', ['Left']), editNode('Right', 'right'),
      node('RightChild', ['Right'])], outputs: ['LeftChild', 'RightChild'] };
  const editInputs = { left: 'old-left', right: 'same-right' };
  const oldEditPlan = { definition: editDefinition, order: editDefinition.nodes.map(row => row.id), inputs: editInputs,
    definitionSHA256: await digest(editDefinition), inputsSHA256: await digest(editInputs) };
  const oldEditOwner = scope('editPrior');
  const oldEditWrites = [];
  const editHost = {
    authorize({ action, node }) { events.push(action + ':' + node.id); return true; },
    invoke(node, parents, task, ports) { return { value: { label: node.id, ports, inputHashes: Object.values(parents).map(row => row.artifact.sha256) },
      receipt: { kind: 'synthetic' } }; },
    publish(text, custody, previous) { oldEditWrites.push({ text, custody, previous }); return true; }
  };
  const baselineEdit = await runCheckpointedStudy(oldEditPlan, oldEditOwner, editHost);
  const editCheckpoint = oldEditWrites.at(-1);
  const editedInputs = { left: 'new-left', right: 'same-right' };
  const editedPlan = { ...oldEditPlan, inputs: editedInputs, inputsSHA256: await digest(editedInputs) };
  const editResume = { text: editCheckpoint.text, custody: editCheckpoint.custody };
  await assert.rejects(runCheckpointedStudy(editedPlan, scope('editNext'), editHost, editResume), { code: 'STALE_CHECKPOINT' });
  events.length = 0;
  const trustedEdit = await runCheckpointedStudy(editedPlan, scope('editNext'), {
    ...editHost,
    authenticateInputRebind() { return { preflight: oldEditPlan, owner: oldEditOwner,
      changes: [{ input: 'right', scope: 'all', reason: 'stale operator description' }] }; }
  }, editResume);
  assert.deepEqual(trustedEdit.reused, ['Right', 'RightChild']);
  assert.equal(baselineEdit.inputRevision,null);
  assert.deepEqual(trustedEdit.inputRevision,{
    previousCustody:editResume.custody,previousInputsSHA256:oldEditPlan.inputsSHA256,
    currentInputsSHA256:editedPlan.inputsSHA256,changedInputs:['left'],
    invalidated:[{nodeId:'Left',inputs:['left']},{nodeId:'LeftChild',inputs:['left']}],
    eligible:['Right','RightChild']
  });
  assert.ok(Object.isFrozen(trustedEdit.inputRevision.invalidated[0].inputs));
  assert.deepEqual(trustedEdit.dispatched, ['Left', 'LeftChild']);
  assert.deepEqual(events.filter(row => row.startsWith('reuse:')), ['reuse:Right', 'reuse:RightChild']);
  assert.deepEqual(trustedEdit.settlement.results.map(row => row.status), ['succeeded', 'succeeded', 'succeeded', 'succeeded']);
  const freshEdit = await runCheckpointedStudy(editedPlan,scope('cleanEdit'),editHost);
  assert.notDeepEqual(freshEdit.settlement.outputs[0],baselineEdit.settlement.outputs[0]);
  assert.deepEqual(freshEdit.settlement.outputs[1],baselineEdit.settlement.outputs[1]);
  assert.deepEqual(trustedEdit.settlement.outputs,freshEdit.settlement.outputs);
  assert.deepEqual(trustedEdit.settlement.results,freshEdit.settlement.results);
  assert.deepEqual(trustedEdit.settlement.results[0].artifact.value.ports,{source:'new-left'});
  assert.deepEqual(trustedEdit.settlement.results[2].artifact.value.ports,{source:'same-right'});
  const tampered = JSON.parse(editResume.text);
  tampered.completed[2].value.label='changed-after-authority-lookup';
  tampered.completed[2].sha256=await digest(tampered.completed[2].value);
  const altered = canonical(tampered);
  const mutable = {text:editResume.text,custody:structuredClone(editResume.custody)};
  const swappedPin = await digest(tampered);
  const raced = await runCheckpointedStudy(editedPlan, scope('captured'), {
    ...editHost,
    authenticateInputRebind(request) {
      assert.equal(request.text,editResume.text);
      assert.ok(Object.isFrozen(request.custody));
      mutable.text=altered;
      mutable.custody.checkpointSHA256=swappedPin;
      return {preflight:oldEditPlan,owner:oldEditOwner};
    }
  },mutable);
  assert.deepEqual(raced.settlement.results,freshEdit.settlement.results);
  const mutablePlan=structuredClone(editedPlan);
  const portViews=new Map();
  const live=await runCheckpointedStudy(mutablePlan,scope('liveEdit'),{
    ...editHost,
    authorize({ports,node}) {
      portViews.set(node.id,ports);
      mutablePlan.inputs.left='late phase';
      return node.id!=='Right';
    },
    invoke(node,parents,task,ports) {
      assert.equal(portViews.get(node.id),ports);
      assert.ok(Object.isFrozen(ports));
      return editHost.invoke(node,parents,task,ports);
    },
    authenticateInputRebind(){return {preflight:oldEditPlan,owner:oldEditOwner};}
  },editResume);
  assert.deepEqual(live.settlement.results.map(row=>row.status),['succeeded','succeeded','failed','skipped']);
  assert.deepEqual(live.settlement.outputs[0],freshEdit.settlement.outputs[0]);
  assert.deepEqual(live.dispatched,['Left','LeftChild']);
  assert.deepEqual(live.reused,[]);
  assert.deepEqual(live.inputRevision, trustedEdit.inputRevision);
  assert.deepEqual(portViews.get('Left'),{source:'new-left'});
  assert.deepEqual(portViews.get('LeftChild'),{});
  assert.deepEqual(portViews.get('Right'),{source:'same-right'});
  let lookups=0;
  const protectedHost = {...editHost,authenticateInputRebind(){
    lookups++;
    return {preflight:oldEditPlan,owner:oldEditOwner};
  }};
  await assert.rejects(runCheckpointedStudy(editedPlan,scope('forged'),protectedHost,
    {...editResume,text:altered}),{code:'STALE_CHECKPOINT'});
  await assert.rejects(runCheckpointedStudy(editedPlan,{...scope('revoked'),permissionsSHA256:'f'.repeat(64)},
    protectedHost,editResume),{code:'STALE_REBIND'});
  assert.equal(lookups,0);
  const abortSearch=new AbortController();
  let lookupSignal;
  await assert.rejects(runCheckpointedStudy(editedPlan,scope('abortLookup'),{
    ...editHost,
    authenticateInputRebind(request,signal){
      lookupSignal=signal;
      assert.notEqual(signal,abortSearch.signal);
      abortSearch.abort();
      assert.equal(signal.aborted,true);
      return {preflight:oldEditPlan,owner:oldEditOwner};
    }
  },editResume,abortSearch.signal),{code:'CANCELLED'});
  assert.equal(lookupSignal.aborted,true);
  await assert.rejects(runCheckpointedStudy(editedPlan, { ...scope('editNext'), environmentSHA256: 'f'.repeat(64) }, {
    ...editHost, authenticateInputRebind() { return { preflight: oldEditPlan, owner: oldEditOwner }; }
  }, editResume), { code: 'STALE_REBIND' });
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
  assert.equal(writes.length, 3, 'the final accepted rows are checkpointed once');
  assert.deepEqual(run.settlement.outputs, clean.settlement.outputs);
  const controller = new AbortController();
  const cancelled = await runCheckpointedStudy(plan, scope('stop'), { ...host(),
    authorize() { controller.abort(); return true; }
  }, resume, controller.signal);
  assert.deepEqual(cancelled.dispatched, []);
  assert.deepEqual(cancelled.settlement.outputs, []);
  const siblingDefinition = { ...definition, id: 'SiblingRecovery', nodes: [node('First', []), node('Second', []),
    node('Join', ['First', 'Second']), node('Terminal', [])], outputs: ['First', 'Join', 'Terminal'],
    limits: { ...definition.limits, concurrency: 1, maxArtifactBytes: 1024 } };
  const firstOutcome = { value: { label: 'x' }, receipt: { kind: 'synthetic' } };
  const terminalOutcome = { value: { label: 'y' }, receipt: { kind: 'synthetic' } };
  const secondOutcome = { value: { label: 'second-is-larger-than-the-remaining-total-budget' }, receipt: { kind: 'synthetic' } };
  siblingDefinition.limits.maxTotalArtifactBytes = inspectJson(firstOutcome).bytes + inspectJson(terminalOutcome).bytes;
  const siblingInputs = { input: 'synthetic' };
  const siblingPlan = { definition: siblingDefinition, order: siblingDefinition.nodes.map(row => row.id), inputs: siblingInputs,
    definitionSHA256: await digest(siblingDefinition), inputsSHA256: await digest(siblingInputs) };
  const siblingWrites = [];
  const siblingHost = deny => ({
    authorize({ node }) { return node.id !== deny; },
    invoke({ id }) { return id === 'First' ? firstOutcome : id === 'Terminal' ? terminalOutcome : secondOutcome; },
    publish(text, custody, previous) {
      siblingWrites.push({ text, custody, previous });
      return true;
    }
  });
  const deniedJoin = await runCheckpointedStudy(siblingPlan, scope('deniedJoin'), siblingHost('Second'));
  assert.deepEqual(deniedJoin.settlement.results.map(row => row.status), ['succeeded', 'failed', 'skipped', 'succeeded']);
  assert.deepEqual(JSON.parse(siblingWrites.at(-1).text).completed.map(row => row.id), ['First', 'Terminal']);
  const terminalRecovery = await runCheckpointedStudy(siblingPlan, scope('terminalRecovery'), siblingHost(),
    { text: siblingWrites.at(-1).text, custody: siblingWrites.at(-1).custody });
  assert.deepEqual(terminalRecovery.reused, ['First', 'Terminal']);
  assert.deepEqual(terminalRecovery.dispatched, ['Second']);
  assert.equal(terminalRecovery.settlement.results[1].code, 'RESOURCE_LIMIT');
  assert.equal(terminalRecovery.settlement.results[2].status, 'skipped');
  assert.deepEqual(JSON.parse(siblingWrites.at(-1).text).completed.map(row => row.id), ['First', 'Terminal']);

  const gapDefinition = { ...siblingDefinition,
    id: 'UnconfirmedTerminal', nodes: [node('Only', [])], outputs: ['Only'],
    limits: { ...siblingDefinition.limits, maxTotalArtifactBytes: 1024 } };
  const gapPlan = { definition: gapDefinition, order: ['Only'], inputs: siblingInputs,
    definitionSHA256: await digest(gapDefinition), inputsSHA256: await digest(siblingInputs) };
  const gap = await runCheckpointedStudy(gapPlan, scope('unconfirmedTerminal'), {
      authorize: () => true, invoke: () => firstOutcome, publish: () => false
    });
  assert.equal(gap.publicationUnconfirmed, true);
  assert.equal(gap.terminalRetention, 'unconfirmed');
  assert.deepEqual(gap.settlement.retained.map(row => row.id), ['Only']);
  assert.equal(gap.settlement.outputs[0].status, 'succeeded');

  const largeOutcome = { value: { payload: 'x'.repeat(262000) }, receipt: { kind: 'synthetic' } };
  const perArtifactBytes = inspectJson(largeOutcome).bytes;
  const overflowDefinition = { ...siblingDefinition, id: 'TerminalRetentionLimit',
    nodes: Array.from({ length: 8 }, (_, index) => node('Large' + index, [])),
    outputs: Array.from({ length: 8 }, (_, index) => 'Large' + index),
    limits: { ...siblingDefinition.limits, maxArtifactBytes: 262144,
      maxTotalArtifactBytes: perArtifactBytes * 8 } };
  const overflowPlan = { definition: overflowDefinition, order: overflowDefinition.nodes.map(row => row.id),
    inputs: siblingInputs, definitionSHA256: await digest(overflowDefinition), inputsSHA256: await digest(siblingInputs) };
  let overflowPublishes = 0;
  const overflow = await runCheckpointedStudy(overflowPlan, scope('boundedOverflow'), {
    authorize: () => true, invoke: () => largeOutcome, publish() { overflowPublishes++; return true; }
  });
  assert.equal(overflow.settlement.retained.length, 8);
  assert.equal(overflow.settlement.outputs.length, 8);
  assert.equal(overflow.terminalRetention, 'bounded-overflow');
  assert.equal(overflow.publicationUnconfirmed, false);
  assert.equal(overflowPublishes, 0);

  const late = new AbortController();
  const lateCancellation = await runCheckpointedStudy(gapPlan, scope('lateCancellation'), {
    authorize: () => true,
    invoke: () => firstOutcome,
    publish() {
      late.abort();
      return true;
    }
  }, {}, late.signal);
  assert.equal(lateCancellation.settlement.record.cancelled, true);
  assert.deepEqual(lateCancellation.settlement.outputs, []);
  assert.equal(lateCancellation.publicationUnconfirmed, false);
  assert.equal(lateCancellation.terminalRetention, 'stored');
  console.log('Interrupted writer, replay and agent parity, stale pins, concurrent writes, cancellation and permission withdrawal passed.');
}
