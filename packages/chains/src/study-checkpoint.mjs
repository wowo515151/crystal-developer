// Native host adapter for an already admitted v2 study. Persistence and custody
// stay with the host. Neither an archive nor an agent request supplies callbacks.
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze, hash, object, parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { executeBoundStudy } from './study-settlement.ts';

const digest = value => sha256Text(canonical(value));
const check = (ok, code = 'INVALID_CHECKPOINT') => {
  if (!ok) throw Object.assign(Error('Study checkpoint rejected'), { code });
};
const clone = value => {
  inspectJson(value, { maxBytes: 1048576, maxDepth: 24, maxNodes: 80000, maxArrayLength: 1024, maxProperties: 64 });
  return freeze(JSON.parse(JSON.stringify(value)));
};
const active = signal => check(!signal?.aborted, 'CANCELLED');

// The expected pin and original attempt ID come from independent native custody.
// Capture them before the first await. Never accept a pin embedded in the text.
async function restore(text, custody, binding, plan, currentAttemptId) {
  const saved = new Map();
  check(typeof text === 'string' && custody !== undefined);
  const { attemptId, checkpointSHA256 } = object(clone(custody), ['attemptId', 'checkpointSHA256']);
  hash(checkpointSHA256);
  check(typeof attemptId === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(attemptId)
    && attemptId !== currentAttemptId, 'STALE_ATTEMPT');
  const record = object(parseJSON(text), ['schema', 'binding', 'attemptId', 'completed']);
  check(record.schema === 'study-parent-checkpoint@1' && record.attemptId === attemptId &&
    canonical(record.binding) === canonical(binding) && text === canonical(record) &&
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
  return saved;
}

/** Only settled predecessors seen by the executor are eligible for capture.
 * A crash before a consumer starts can therefore require recomputing a leaf.
 * publish must atomically compare and advance the host's independent receipt.
 * authorize must decide afresh for each operation, including restored rows.
 */
export async function runCheckpointedStudy(preflight, owner, host, resume = {}, signal, scheduler) {
  active(signal);
  const plan = clone(preflight), attempt = clone(owner);
  const { invoke, authorize, publish } = host;
  check([invoke, authorize, publish].every(fn => typeof fn === 'function'), 'NATIVE_HOST_REQUIRED');
  const { attemptId, ...scope } = attempt;
  const binding = freeze({ ...scope, definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256 });
  const descriptor = object(resume, Object.keys(resume).length ? ['text', 'custody'] : []);
  const saved = Object.hasOwn(descriptor, 'text')
    ? await restore(descriptor.text, descriptor.custody, binding, plan, attemptId) : new Map();
  active(signal);
  const completed = new Map(), reused = new Set(), dispatched = new Set();
  let tail = Promise.resolve(), previousPin = null, publicationUnconfirmed = false;
  async function checkpoint(parents, task) {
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
    check(!publicationUnconfirmed, 'CHECKPOINT_NOT_STORED');
    publicationUnconfirmed = true;
    check(await publish(text, custody, previousPin, task) === true, 'CHECKPOINT_NOT_STORED');
    publicationUnconfirmed = false;
    previousPin = checkpointSHA256;
    for (const row of record.completed) completed.set(row.id, row);
  }
  const settlement = await executeBoundStudy(plan, attempt, async (node, parents, task) => {
    // Serialize writes from converging branches without serializing operator work.
    const update = tail.then(() => checkpoint(parents, task));
    tail = update.catch(() => {});
    await update;
    active(task);
    const prior = saved.get(node.id);
    const action = prior ? 'reuse' : 'execute';
    const allowed = await authorize(freeze({ action, node, attempt, binding, artifactSHA256: prior?.sha256 ?? null }), task);
    active(task);
    check(allowed === true, 'PERMISSION_DENIED');
    if (prior) {
      reused.add(node.id);
      return { value: prior.value, receipt: prior.receipt };
    }
    dispatched.add(node.id);
    return invoke(node, parents, task);
  }, signal, scheduler);
  return freeze({ settlement, reused: plan.order.filter(id => reused.has(id)),
    dispatched: plan.order.filter(id => dispatched.has(id)), lastCheckpointSHA256: previousPin,
    publicationUnconfirmed });
}
