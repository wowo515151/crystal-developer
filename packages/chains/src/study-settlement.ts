import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze, hash, object } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { executePlannedMultiChain, type MultiChainDefinition, type MultiChainNode, type ChainNodeState } from './chain-executor.ts';
import { planMultiChainInvalidation } from './chain-invalidation.ts';
import type { NativeScheduler } from '../../runner/src/scheduler.ts';

interface StudyPlan {
  definition: MultiChainDefinition;
  inputs: Record<string, unknown>;
  order: string[];
  definitionSHA256: string;
  inputsSHA256: string;
}

export interface StudyAttempt {
  studyId: string;
  attemptId: string;
  sourceSHA256: string;
  methodSHA256: string;
  runtimeSHA256: string;
  environmentSHA256: string;
  permissionsSHA256: string;
}

type HostOperation = (node: MultiChainNode, parents: Record<string, ChainNodeState>, signal: AbortSignal) =>
  Promise<{ value: unknown; receipt: unknown }>;
const digest = (value: unknown) => sha256Text(canonical(value));
const limits = { maxBytes: 1048576, maxDepth: 24, maxNodes: 80000, maxArrayLength: 1024, maxProperties: 64 };

function check(ok: unknown, code = 'VALIDATION_FAILED'): asserts ok {
  if (!ok) throw Object.assign(new Error('Study settlement rejected.'), { code });
}

function identity(scope: StudyAttempt) {
  object(scope, ['studyId', 'attemptId', 'sourceSHA256', 'methodSHA256', 'runtimeSHA256', 'environmentSHA256', 'permissionsSHA256']);
  for (const id of [scope.studyId, scope.attemptId]) {
    check(typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(id));
  }
  for (const field of [scope.sourceSHA256, scope.methodSHA256, scope.runtimeSHA256, scope.environmentSHA256, scope.permissionsSHA256]) hash(field);
}

/** Check the fixed host planner output again after crossing the asynchronous ownership boundary. */
async function bind(plan: StudyPlan, owner: StudyAttempt) {
  identity(owner);
  const { definition, inputs, order } = plan;
  object(definition, ['schemaVersion', 'id', 'nodes', 'outputs', 'limits']);
  object(definition.limits, ['maxNodes', 'concurrency', 'timeoutMs', 'runTimeoutMs',
    'maxArtifactBytes', 'maxTotalArtifactBytes', 'maxArtifactDepth']);
  const l = definition.limits;
  const bounded = (n: number, max: number) => Number.isSafeInteger(n) && n > 0 && n <= max;
  check(bounded(l.maxNodes, 16) && bounded(l.concurrency, 4) && bounded(l.timeoutMs, 300000) &&
    bounded(l.runTimeoutMs, 300000) && bounded(l.maxArtifactBytes, 262144) && bounded(l.maxArtifactDepth, 20) &&
    bounded(l.maxTotalArtifactBytes, 2097152) && Array.isArray(definition.nodes) && definition.nodes.length <= l.maxNodes);
  // The invalidation planner accepts unversioned identifiers. Retain exact versioned method IDs
  // in the execution graph and its independent digest, projecting only topology for this check.
  const topology = { ...definition, nodes: definition.nodes.map(node => {
    object(node, ['id', 'operator', 'bindings', 'parameters']);
    check(typeof node.operator === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,95}(?:@[1-9][0-9]*)?$/.test(node.operator));
    return { ...node, operator: 'BoundOperator' };
  }) };
  const graph = await planMultiChainInvalidation(topology, []);
  check(canonical(order) === canonical(graph.preservedNodeIds), 'ORDER_MISMATCH');
  const external = new Set(definition.nodes.flatMap(node =>
    node.bindings.flatMap(edge => 'input' in edge ? [edge.input] : [])));
  check(inputs && typeof inputs === 'object' && !Array.isArray(inputs) &&
    canonical(Object.keys(inputs).sort()) === canonical([...external].sort()), 'INPUT_MISMATCH');
  const definitionSHA256 = await digest(definition), inputsSHA256 = await digest(inputs);
  check(plan.definitionSHA256 === definitionSHA256 && plan.inputsSHA256 === inputsSHA256, 'STALE_STUDY');
  return { ...owner, definitionSHA256, inputsSHA256 };
}

function capture<T>(raw: T): T {
  inspectJson(raw, limits);
  return freeze(JSON.parse(JSON.stringify(raw)) as T);
}

function phase(status: ChainNodeState['status'], started: boolean) {
  if (!started) return 'never-dispatched';
  return status === 'cancelled' || status === 'timed-out' ? 'interrupted' : 'settled';
}

/** Native host only. The caller passes an already admitted plan and its fixed implementation.
 * The original executor owns dependencies, slots, deadlines, release and artifact budgets. */
export async function executeBoundStudy(preflight: StudyPlan, scope: StudyAttempt, invoke: HostOperation,
  signal?: AbortSignal, scheduler?: NativeScheduler) {
  const { plan, owner } = capture({ plan: { definition: preflight.definition, inputs: preflight.inputs, order: preflight.order,
    definitionSHA256: preflight.definitionSHA256, inputsSHA256: preflight.inputsSHA256 }, owner: scope });
  const binding = await bind(plan, owner);
  const started = new Set<string>();
  const execution = await executePlannedMultiChain(plan, async (node, parents, active) => {
    check(!active.aborted && !signal?.aborted, 'CANCELLED');
    started.add(node.id);
    const outcome = await invoke(node, parents, active);
    check(!active.aborted && !signal?.aborted, 'CANCELLED');
    const bounds = plan.definition.limits;
    inspectJson(outcome, { maxBytes: bounds.maxArtifactBytes, maxDepth: bounds.maxArtifactDepth,
      maxNodes: 20000, maxArrayLength: 1024, maxProperties: 64 });
    object(outcome, ['value', 'receipt']);
    return freeze(JSON.parse(JSON.stringify(outcome)) as typeof outcome);
  }, signal, scheduler);
  const rows = execution.results.map(node => ({
    id: node.id, status: node.status, phase: phase(node.status, started.has(node.id)),
    artifactSHA256: node.artifact?.sha256 ?? null
  }));
  const cancelledAtSettlement = !!signal?.aborted || rows.some(row => row.status === 'cancelled');
  const record = freeze({ cancelled: cancelledAtSettlement, schema: 'typed-study-settlement@1', binding, rows });
  const settlementSHA256 = await digest(record);
  // A cancellation can arrive during receipt hashing, after the executor detached its listener.
  // Keep completed observations, but never deliver a cancelled run's selected outputs.
  const retained = execution.results.filter(row => row.status === 'succeeded');
  if (!cancelledAtSettlement && signal?.aborted) {
    const withheld = freeze({ ...record, cancelled: true });
    return freeze({ record: withheld, settlementSHA256: await digest(withheld), retained, results: execution.results, outputs: [] });
  }
  return freeze({ record, settlementSHA256, retained, results: execution.results,
    outputs: cancelledAtSettlement ? [] : execution.outputs });
}

/** Compare historical metadata to an externally held receipt. No operator or artifact authorization. */
export async function inspectBoundStudySettlement(raw: unknown) {
  const request = object(capture(raw), ['expectedBinding', 'expectedNodeIds', 'record', 'recordedSHA256']);
  hash(request.recordedSHA256);
  const expected = object(request.expectedBinding, ['studyId', 'attemptId', 'sourceSHA256', 'methodSHA256',
    'runtimeSHA256', 'environmentSHA256', 'permissionsSHA256', 'definitionSHA256', 'inputsSHA256']);
  const { definitionSHA256, inputsSHA256, ...owner } = expected;
  hash(definitionSHA256); hash(inputsSHA256); identity(owner as unknown as StudyAttempt);
  const record = object(request.record, ['schema', 'binding', 'rows', 'cancelled']);
  check(typeof record.cancelled === 'boolean' && record.schema === 'typed-study-settlement@1' && canonical(record.binding) === canonical(expected), 'STALE_STUDY');
  check(await digest(record) === request.recordedSHA256, 'STALE_SETTLEMENT');
  const ids = request.expectedNodeIds;
  check(Array.isArray(ids) && ids.length > 0 && ids.length <= 16 && new Set(ids).size === ids.length &&
    Array.isArray(record.rows) && record.rows.length === ids.length);
  const rows = record.rows.map((item, index) => {
    const row = object(item, ['id', 'status', 'phase', 'artifactSHA256']);
    check(row.id === ids[index] && typeof row.id === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(row.id));
    switch (row.status) {
      case 'succeeded': hash(row.artifactSHA256); check(row.phase === 'settled'); break;
      case 'failed': check(row.phase === 'settled' || row.phase === 'never-dispatched'); break;
      case 'cancelled': case 'timed-out': check(row.phase === 'interrupted' || row.phase === 'never-dispatched'); break;
      case 'skipped': check(row.phase === 'never-dispatched'); break;
      default: check(false);
    }
    if (row.status !== 'succeeded') check(row.artifactSHA256 === null);
    return row;
  });
  check(record.cancelled || !rows.some(row => row.status === 'cancelled'));
  return freeze({ schema: 'typed-study-inspection@1', cancelled: record.cancelled, settlementSHA256: request.recordedSHA256,
    rows, executed: false, resumeAllowed: false, authority: 'none' });
}
