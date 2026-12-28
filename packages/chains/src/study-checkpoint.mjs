// Native host adapter for an already admitted v2 study. Persistence and custody
// stay with the host. Neither an archive nor an agent request supplies callbacks.
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze, hash, object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { executeBoundStudy } from './study-settlement.ts';
import { checkMultiChainNodeRetention, planMultiChainInvalidation } from './chain-invalidation.ts';
import { NativeScheduler } from '../../runner/src/scheduler.ts';

const digest = value => sha256Text(canonical(value));
const check = (ok, code = 'INVALID_CHECKPOINT') => {
  if (!ok) throw Object.assign(Error('Study checkpoint rejected'), { code });
};
const clone = value => {
  inspectJson(value, { maxBytes: 1048576, maxDepth: 24, maxNodes: 80000, maxArrayLength: 1024, maxProperties: 64 });
  return freeze(JSON.parse(JSON.stringify(value)));
};
const active = signal => check(!signal?.aborted, 'CANCELLED');
const sharedHandoffScheduler = new NativeScheduler({ concurrency: 2, maxQueued: 64 });


// Only for pre-dispatch custody lookup and post-settlement publication. A
// running node must keep its native slot until its host work actually settles.
async function boundedHandoff(limits, signal, operation, scheduler, runId) {
  active(signal);
  const budget=Math.min(limits.timeoutMs,limits.runTimeoutMs);
  check(Number.isSafeInteger(budget) && budget>=1 && budget<=300000,'RESOURCE_LIMIT');
  const deadline=performance.now()+budget;
  const stop=new AbortController();
  let publishDepth=0, synchronousAcceptance=false, deferredCancellation=false;
  const checkDeadline=()=>check(synchronousAcceptance||performance.now()<deadline,'TIMED_OUT');
  const control=Object.freeze({
    enterPublish(){publishDepth++;},
    confirmSynchronousAcceptance(){synchronousAcceptance=true;},
    exitPublish(){publishDepth--;if(!publishDepth&&deferredCancellation&&!synchronousAcceptance)stop.abort();},
    checkDeadline
  });
  const cancel=()=>{
    if(synchronousAcceptance)return;
    if(publishDepth){deferredCancellation=true;return;}
    stop.abort();
  };
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted)cancel();
  let started=false;
  const tracked=scheduler.scheduleTracked(task=>{
    started=true;
    checkDeadline();
    return operation(task,control);
  },{runId,signal:stop.signal,timeoutMs:budget});
  try {
    const result=await tracked.result;
    checkDeadline();
    return result;
  } catch(error) {
    if(!started&&error?.code==='RESOURCE_LIMIT')throw Object.assign(Error('Study checkpoint handoff capacity is full'),{code:'HANDOFF_CAPACITY'});
    throw error;
  } finally {
    signal?.removeEventListener('abort',cancel);
  }
}

// The expected pin and original attempt ID come from independent native custody.
// Capture them before the first await. Never accept a pin embedded in the text.
async function restore(text, custody, plan, currentAttemptId) {
  const saved = new Map();
  check(typeof text === 'string' && custody !== undefined);
  const pin = object(clone(custody), ['attemptId', 'checkpointSHA256']);
  const { attemptId, checkpointSHA256 } = pin;
  hash(checkpointSHA256);
  check(typeof attemptId === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(attemptId)
    && attemptId !== currentAttemptId, 'STALE_ATTEMPT');
  const record = object(parseJSON(text), ['schema', 'binding', 'attemptId', 'completed']);
  check(record.schema === 'study-parent-checkpoint@1' && record.attemptId === attemptId &&
    text === canonical(record) &&
    await sha256Text(text) === checkpointSHA256, 'STALE_CHECKPOINT');
  check(Array.isArray(record.completed) && record.completed.length > 0 && record.completed.length <= 16);
  const nodes = new Map(plan.definition.nodes.map(n => [n.id, n]));
  let previous = -1;
  for (const item of record.completed) {
    const row = object(item, ['id', 'value', 'receipt', 'sha256']);
    const index = plan.order.indexOf(row.id), node = nodes.get(row.id);
    check(node && index > previous && row.sha256 === await digest(row.value));
    check(node.bindings.every(edge => !Object.hasOwn(edge, 'node') || saved.has(edge.node)), 'MISSING_PARENT');
    previous = index;
    saved.set(row.id, freeze(row));
  }
  return { saved, pin, binding: record.binding };
}

function scopeFor(owner) {
  const { attemptId, ...scope } = owner;
  return scope;
}

async function rebindSaved(restored, previous, owner, plan) {
  const priorPlan = clone(previous.preflight), priorOwner = clone(previous.owner);
  object(priorPlan, ['definition', 'inputs', 'order', 'definitionSHA256', 'inputsSHA256']);
  object(priorOwner, ['studyId', 'attemptId', 'sourceSHA256', 'methodSHA256', 'runtimeSHA256',
    'environmentSHA256', 'permissionsSHA256']);
  check(priorOwner.attemptId === restored.pin.attemptId &&
    canonical(scopeFor(priorOwner)) === canonical(scopeFor(owner)), 'STALE_REBIND');
  check(canonical(priorPlan.definition) === canonical(plan.definition) &&
    await digest(priorPlan.definition) === priorPlan.definitionSHA256 &&
    await digest(priorPlan.inputs) === priorPlan.inputsSHA256 &&
    canonical(priorPlan.order) === canonical(plan.order) && priorPlan.inputsSHA256 !== plan.inputsSHA256,
  'STALE_REBIND');
  const oldBinding = freeze({ ...scopeFor(priorOwner), definitionSHA256: priorPlan.definitionSHA256,
    inputsSHA256: priorPlan.inputsSHA256 });
  check(canonical(oldBinding) === canonical(restored.binding), 'STALE_REBIND');
  check(canonical(Object.keys(priorPlan.inputs).sort()) === canonical(Object.keys(plan.inputs).sort()), 'STALE_REBIND');
  const changes = Object.keys(plan.inputs).sort().filter(key =>
    canonical(priorPlan.inputs[key]) !== canonical(plan.inputs[key]))
    .map(input => ({ input, scope: 'descendants', reason: 'authenticated input value changed' }));
  const invalidation = await planMultiChainInvalidation(plan.definition, changes);
  const preserved = new Map();
  for (const [id, row] of restored.saved) {
    if (invalidation.preservedNodeIds.includes(id)) {
      checkMultiChainNodeRetention(invalidation, id, priorPlan.definitionSHA256);
      preserved.set(id, row);
    }
  }
  const inputRevision = freeze({
    previousCustody: restored.pin,
    previousInputsSHA256: priorPlan.inputsSHA256,
    currentInputsSHA256: plan.inputsSHA256,
    changedInputs: changes.map(row => row.input),
    invalidated: invalidation.invalidated.map(({nodeId,reasons})=>({
      nodeId, inputs:reasons.map(row=>row.input)
    })),
    eligible: plan.order.filter(id=>preserved.has(id))
  });
  return { preserved, inputRevision };
}

/** Predecessors are checkpointed only after executor acceptance. A final
 * checkpoint adds other accepted successes, including terminal branches. A
 * process exit before that final save can still lose unobserved terminal work.
 * publish must atomically compare and advance the host's independent receipt.
 * authorize must decide afresh for each operation, including restored rows.
 */
export async function runCheckpointedStudy(preflight, owner, host, resume = {}, signal, scheduler, handoffScheduler = sharedHandoffScheduler) {
  active(signal);
  const plan = clone(preflight), attempt = clone(owner);
  const { invoke, authorize, publish, authenticateInputRebind } = host;
  check([invoke, authorize, publish].every(fn => typeof fn === 'function'), 'NATIVE_HOST_REQUIRED');
  check(handoffScheduler instanceof NativeScheduler, 'NATIVE_HOST_REQUIRED');
  const handoffRunId = `${attempt.studyId}:${attempt.attemptId}:handoff`;
  const { attemptId, ...scope } = attempt;
  const binding = freeze({ ...scope, definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256 });
  const descriptor = object(resume, Object.keys(resume).length ? ['text', 'custody'] : []);
  let saved = new Map(), inputRevision = null;
  if (Object.hasOwn(descriptor, 'text')) {
    const { text, custody } = descriptor;
    const restored = await restore(text, custody, plan, attemptId);
    active(signal);
    if (canonical(restored.binding) === canonical(binding)) saved = restored.saved;
    else {
      // Ask for the prior plan only for an input-only edit of authentic bytes.
      // A caller may mutate its resume descriptor while the host is waiting.
      check(typeof authenticateInputRebind === 'function', 'STALE_CHECKPOINT');
      const priorInput = restored.binding?.inputsSHA256;
      hash(priorInput);
      check(priorInput !== plan.inputsSHA256 &&
        canonical({ ...binding, inputsSHA256: priorInput }) === canonical(restored.binding) &&
        await digest(plan.inputs) === plan.inputsSHA256 && await digest(plan.definition) === plan.definitionSHA256,
        'STALE_REBIND');
      active(signal);
      const lookup = freeze({ text, custody: restored.pin, currentPlan: plan, currentOwner: attempt });
      const prior = await boundedHandoff(plan.definition.limits, signal,
        task => authenticateInputRebind(lookup, task), handoffScheduler, handoffRunId);
      active(signal);
      check(prior != null, 'STALE_CHECKPOINT');
      const edited = await rebindSaved(restored, prior, attempt, plan);
      saved = edited.preserved;
      inputRevision = edited.inputRevision;
    }
  }
  active(signal);
  const completed = new Map(), reused = new Set(), dispatched = new Set();
  let tail = Promise.resolve(), previousPin = null, publicationUnconfirmed = false;
  async function checkpoint(parents, task, { checkDeadline, handoffControl }) {
    active(task);
    const additions = Object.values(parents).filter(row => !completed.has(row.id));
    if (!additions.length) return;
    const next = new Map(completed);
    for (const { id, artifact, receipt } of additions) next.set(id, { id, ...artifact, receipt });
    const record = { schema: 'study-parent-checkpoint@1', binding, attemptId,
      completed: plan.order.filter(id => next.has(id)).map(id => next.get(id)) };
    const text = canonical(record);
    // Enforce the reader's size and wire restrictions before asking the host to persist.
    parseJSON(text);
    const checkpointSHA256 = await sha256Text(text);
    active(task);
    const custody = freeze({ checkpointSHA256, attemptId });
    // A throw or a missing acknowledgement leaves storage state unknown. Do
    // not retry the same write from a concurrently waiting sibling branch.
    checkDeadline();
    check(!publicationUnconfirmed, 'CHECKPOINT_NOT_STORED');
    publicationUnconfirmed = true;
    let response;
    handoffControl?.enterPublish();
    try { response = publish(text, custody, previousPin, task); }
    finally {
      if(response===true)handoffControl?.confirmSynchronousAcceptance();
      handoffControl?.exitPublish();
    }
    // A synchronous true already confirms the atomic commit, even if the
    // callback cancelled its view. Never install a late asynchronous answer.
    if (response !== true) {
      const acknowledged = await response;
      checkDeadline();
      active(task);
      check(acknowledged === true, 'CHECKPOINT_NOT_STORED');
    }
    publicationUnconfirmed = false;
    previousPin = checkpointSHA256;
    for (const row of record.completed) completed.set(row.id, row);
  }
  async function queueCheckpoint(rows, task, control) {
    const update = tail.then(() => checkpoint(rows, task, control));
    tail = update.catch(() => {});
    await update;
  }
  let settlement = await executeBoundStudy(plan, attempt, async (node, parents, task, checkActive) => {
    // Persist accepted predecessors before starting their dependent.
    await queueCheckpoint(parents, task, { checkDeadline: checkActive });
    checkActive();
    const prior = saved.get(node.id);
    const action = prior ? 'reuse' : 'execute';
    // The authorized operation receives only this node's direct inputs by
    // port. Pass the same detached values to the host after authorization.
    const ports = freeze(Object.fromEntries(node.bindings.filter(edge => Object.hasOwn(edge,'input'))
      .map(edge => [edge.port,plan.inputs[edge.input]])));
    const allowed = await authorize(freeze({ action, node, attempt, binding, ports, inputRevision,
      artifactSHA256: prior?.sha256 ?? null }), task);
    checkActive();
    check(allowed === true, 'PERMISSION_DENIED');
    if (prior) {
      reused.add(node.id);
      return { value: prior.value, receipt: prior.receipt };
    }
    dispatched.add(node.id);
    return invoke(node, parents, task, ports);
  }, signal, scheduler);
  let terminalRetention = settlement.retained.length ? 'stored' : 'not-needed';
  if (settlement.retained.length) {
    try {
      active(signal);
      const accepted = Object.fromEntries(settlement.retained.map(row => [row.id, row]));
      // A timed-out predecessor can still hold the queue and the scheduler.
      // Its receipt must be reconciled by the host before another publication.
      check(!publicationUnconfirmed, 'CHECKPOINT_NOT_STORED');
      await boundedHandoff(plan.definition.limits, signal,
        (task, handoffControl) => queueCheckpoint(accepted, task, { checkDeadline: handoffControl.checkDeadline, handoffControl }),
        handoffScheduler, handoffRunId);
      active(signal);
    } catch (error) {
      if (signal?.aborted) {
        const record = freeze({ ...settlement.record, cancelled: true });
        settlement = freeze({ ...settlement, record, settlementSHA256: await digest(record), outputs: [] });
        terminalRetention = publicationUnconfirmed ? 'unconfirmed' :
          settlement.retained.every(row => completed.has(row.id)) ? 'stored' : 'cancelled';
      } else if (publicationUnconfirmed) terminalRetention = 'unconfirmed';
      else if (error?.code === 'TIMED_OUT') terminalRetention = 'timed-out';
      else if (error?.code === 'HANDOFF_CAPACITY') terminalRetention = 'capacity-held';
      else if (error?.code === 'RESOURCE_LIMIT') terminalRetention = 'bounded-overflow';
      else throw error;
      // Keep accepted execution evidence visible if terminal publication is unknown.
    }
  }
  return freeze({ settlement, reused: plan.order.filter(id => reused.has(id)),
    dispatched: plan.order.filter(id => dispatched.has(id)), lastCheckpointSHA256: previousPin,
    publicationUnconfirmed, terminalRetention, inputRevision });
}
