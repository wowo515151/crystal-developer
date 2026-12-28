import { canonical } from '../../imports/src/json.ts';
import { NativeScheduler } from '../../runner/src/scheduler.ts';
import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
export { planMultiChainInvalidation, checkMultiChainNodeRetention } from './chain-invalidation.ts';

export type ChainBinding = { input: string } | { node: string; port: 'result' };
export interface TypedChainNode { id: string; operator: string; parameters: Record<string, unknown>; binding: ChainBinding }
export interface PortContract { input: string; output: string; kind: string; method: string }
export interface ChainLimits { maxNodes: number; concurrency: number; timeoutMs: number; runTimeoutMs: number }
export interface TypedChainDefinition { schemaVersion: number; id: string; nodes: TypedChainNode[]; outputs: string[]; limits: ChainLimits }
export type MultiChainBinding = { port: string; input: string } | { port: string; node: string; output: 'result' };
export interface MultiChainNode {
  id: string; operator: string; parameters: Record<string, unknown>; bindings: MultiChainBinding[];
}
export interface ChainOutputLimits {
  maxArtifactBytes: number; maxTotalArtifactBytes: number; maxArtifactDepth: number;
}
export interface MultiChainLimits extends ChainLimits, ChainOutputLimits {}
export interface MultiChainDefinition {
  schemaVersion: 2; id: string; nodes: MultiChainNode[]; outputs: string[]; limits: MultiChainLimits;
}
export interface MultiChainInputChange {
  input: string;
  scope: 'descendants' | 'all';
  reason: string;
}
export interface MultiChainInvalidationPlan {
  schema: 'typed-chain-invalidation@1';
  definitionId: string;
  definitionSHA256: string;
  changes: readonly MultiChainInputChange[];
  invalidated: readonly { nodeId: string; reasons: readonly MultiChainInputChange[] }[];
  preservedNodeIds: readonly string[];
  reusePolicy: 'refuse-invalidated; recheck-definition-and-artifact-before-retaining-independent';
}
export type ChainNodeState = { id: string; status: 'succeeded' | 'failed' | 'cancelled' | 'timed-out' | 'skipped'; code?: string; artifact?: { sha256: string; value: unknown }; receipt?: unknown };
export interface TypedChainPlan<D extends TypedChainDefinition, I> {
  definition: D; inputs: I; order: string[]; definitionSHA256: string; inputsSHA256: string;
}
export function freezeChain<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeChain(child);
    Object.freeze(value);
  }
  return value;
}
function reject(reason: string): never {
  throw Object.assign(new Error('Chain definition rejected: ' + reason), { code: 'VALIDATION_FAILED' });
}
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value);
function exact(value: unknown, keys: string[]): void {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) reject('fields');
}
/** Shared typed edge ordering. The host validates each named input against its port. */
export function orderTypedChain(nodes: readonly TypedChainNode[], outputs: readonly string[],
  operators: Readonly<Record<string, PortContract>>, validateInput: (node: TypedChainNode, input: string, port: string) => void) {
  const byId = new Map<string, TypedChainNode>();
  for (const node of nodes) {
    if (!identifier(node.id) || byId.has(node.id) || !Object.hasOwn(operators, node.operator)) reject('operator or node id');
    byId.set(node.id, node);
  }
  const visiting = new Set<string>(), visited = new Set<string>(), order: string[] = [];
  function visit(key: string) {
    if (visiting.has(key)) reject('cycle');
    if (visited.has(key)) return;
    const node = byId.get(key); if (!node) reject('missing node');
    visiting.add(key);
    const binding = node.binding;
    if (binding && 'input' in binding) {
      exact(binding, ['input']); if (!identifier(binding.input)) reject('input id');
      validateInput(node, binding.input, operators[node.operator].input);
    } else {
      exact(binding, ['node', 'port']);
      if (!identifier(binding.node) || binding.port !== 'result') reject('edge');
      visit(binding.node);
      if (operators[byId.get(binding.node)!.operator].output !== operators[node.operator].input) reject('incompatible ports');
    }
    visiting.delete(key); visited.add(key); order.push(key);
  }
  for (const node of nodes) visit(node.id);
  if (!outputs.length || new Set(outputs).size !== outputs.length || outputs.some(key => !byId.has(key))) reject('missing output');
  return order;
}
const sharedScheduler = new NativeScheduler({ concurrency: 4, maxQueued: 64 });
const hash = (value: unknown) => sha256Text(canonical(value));
type GraphDefinition = { id: string; nodes: { id: string }[]; outputs: string[]; limits: ChainLimits };
type GraphPlan<D extends GraphDefinition, I> = {
  definition: D; inputs: I; order: string[]; definitionSHA256: string; inputsSHA256: string;
};
type Dependency = { port: string; node: string };

/** One scheduling path for both the original single binding and the opt-in named graph. */
async function executeGraph<D extends GraphDefinition, I, V extends 1 | 2>(plan: GraphPlan<D, I>, version: V,
  dependencies: (node: D['nodes'][number]) => Dependency[],
  invoke: (node: D['nodes'][number], parents: Record<string, ChainNodeState>, signal: AbortSignal, checkActive: () => void) => Promise<{ value: unknown; receipt: unknown }>,
  signal?: AbortSignal, nativeScheduler: NativeScheduler = sharedScheduler, bounds?: ChainOutputLimits) {
  if (!(nativeScheduler instanceof NativeScheduler)) reject('native scheduler');
  const controller = new AbortController();
  let stopped: 'cancelled' | 'timed-out' | null = null, retainedBytes = 0;
  const cancel = () => { if (!stopped) { stopped = 'cancelled'; controller.abort(); } };
  const expires = performance.now() + plan.definition.limits.runTimeoutMs;
  const expire = () => { if (!stopped) { stopped = 'timed-out'; controller.abort(); } };
  const checkDeadline = () => { if (performance.now() >= expires) expire(); };
  const deadline = setTimeout(expire, plan.definition.limits.runTimeoutMs);
  if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, { once: true });
  const runSignal = controller.signal;
  const stoppedResult = (id: string): ChainNodeState => ({ id, status: stopped ?? 'cancelled', code: stopped === 'timed-out' ? 'TIMED_OUT' : 'CANCELLED' });
  const scheduler = new NativeScheduler({ concurrency: plan.definition.limits.concurrency, maxQueued: plan.definition.limits.maxNodes });
  const nodes = new Map<string, D['nodes'][number]>(plan.definition.nodes.map(node => [node.id, node as D['nodes'][number]] as const));
  const pending = new Map<string, Promise<ChainNodeState>>();
  // If every legal result fits, publish independently as soon as work finishes.
  // Otherwise allow one concurrency window of candidates in the admitted
  // topological order. Waiting for retention never occupies a native slot.
  const width = plan.definition.limits.concurrency;
  const order = [...plan.order];
  const totalLimit = bounds?.maxTotalArtifactBytes ?? Infinity;
  const ordered = bounds && bounds.maxArtifactBytes * order.length > totalLimit;
  const positions = new Map(order.map((id,index) => [id,index] as const));
  function run(key: string): Promise<ChainNodeState> {
    const prior = pending.get(key); if (prior) return prior;
    const node = nodes.get(key)!;
    const position = positions.get(key)!;
    let artifactBytes = 0;
    const candidate = (async (): Promise<ChainNodeState> => {
      const parents: Record<string, ChainNodeState> = Object.create(null);
      await Promise.all(dependencies(node).map(async edge => { parents[edge.port] = await run(edge.node); }));
      if (ordered && position >= width) await pending.get(order[position - width]);
      checkDeadline();
      if (runSignal.aborted) return stoppedResult(key);
      if (Object.values(parents).some(parent => parent.status !== 'succeeded')) return { id: key, status: 'skipped', code: 'DEPENDENCY_FAILED' };
      try {
        // Both queues consume the node budget. Timers can be delayed by a
        // synchronous host callback or a sequence of already resolved promises.
        const nodeDeadline = performance.now() + plan.definition.limits.timeoutMs;
        const checkNode = () => {
          checkDeadline();
          if (performance.now() >= nodeDeadline || stopped === 'timed-out')
            throw Object.assign(new Error('Node deadline exceeded'), { code: 'TIMED_OUT' });
        };
        const result = await scheduler.schedule(taskSignal => {
          checkNode();
          const work = async (sharedSignal: AbortSignal): Promise<ChainNodeState> => {
            const execution = new AbortController();
            const stop = () => execution.abort();
            if (sharedSignal.aborted || taskSignal.aborted) stop();
            sharedSignal.addEventListener('abort', stop, { once: true });
            taskSignal.addEventListener('abort', stop, { once: true });
            const check = () => {
              checkNode();
              if (execution.signal.aborted || sharedSignal.aborted || taskSignal.aborted || runSignal.aborted)
                throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
            };
            let outcome: { value: unknown; receipt: unknown };
            try {
              check();
              outcome = await invoke(node, parents, execution.signal, check);
            }
            finally {
              sharedSignal.removeEventListener('abort', stop);
              taskSignal.removeEventListener('abort', stop);
            }
            check();
            const artifactLimits = bounds ? { maxBytes: bounds.maxArtifactBytes,
              maxDepth: bounds.maxArtifactDepth, maxNodes: 20000, maxArrayLength: 1024, maxProperties: 64 }
              : { maxBytes: 16777216, maxDepth: 64, maxNodes: 100000, maxArrayLength: 100000, maxProperties: 4096 };
            artifactBytes = inspectJson(outcome, artifactLimits).bytes;
            // Capture before hashing yields to WebCrypto. An operator may keep
            // and mutate its returned objects after its promise resolves.
            const captured = JSON.parse(canonical({ value: outcome.value, receipt: outcome.receipt })) as {
              value: unknown; receipt: unknown;
            };
            const { value, receipt } = captured;
            inspectJson(captured, artifactLimits);
            const sha256 = await hash(value); check();
            return freezeChain({ id: key, status: 'succeeded' as const, artifact: { sha256, value }, receipt });
          };
          const options = { runId: plan.definition.id + ':' + key, signal: taskSignal, timeoutMs: plan.definition.limits.timeoutMs };
          // The local slot remains occupied until the global scheduler acknowledges actual release.
          const tracked = nativeScheduler.scheduleTracked(work, options);
          return (async () => { try { return await tracked.result; } finally { await tracked.settled; } })();
        }, { runId: plan.definition.id + ':' + key, signal: runSignal, timeoutMs: plan.definition.limits.timeoutMs });
        checkNode(); return runSignal.aborted ? stoppedResult(key) : result;
      } catch (error) {
        if (runSignal.aborted) return stoppedResult(key);
        const code = (error as { code?: string })?.code ?? 'OPERATOR_FAILED';
        return { id: key, status: code === 'CANCELLED' ? 'cancelled' : code === 'TIMED_OUT' ? 'timed-out' : 'failed', code };
      }
    })();
    // Failed and skipped rows also participate in the frontier. Otherwise a
    // fast failure between two successes could let a later result jump ahead.
    const task = ordered ? candidate.then(async (result): Promise<ChainNodeState> => {
      if (position > 0) await pending.get(order[position - 1]);
      checkDeadline();
      if (runSignal.aborted) return stoppedResult(key);
      if (result.status !== 'succeeded') return result;
      if (artifactBytes > totalLimit - retainedBytes)
        return { id: key, status: 'failed', code: 'RESOURCE_LIMIT' };
      retainedBytes += artifactBytes;
      return result;
    }) : candidate;
    pending.set(key, task); return task;
  }
  let results: ChainNodeState[];
  try { results = await Promise.all(order.map(run)); }
  finally {
    clearTimeout(deadline); signal?.removeEventListener('abort', cancel);
    scheduler.close();
    // A cancelled or timed-out outcome may return while an uncooperative slot remains held.
  }
  return freezeChain({ schemaVersion: version, executionKind: 'native' as const, definition: plan.definition, inputs: plan.inputs,
    definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256, results,
    outputs: plan.definition.outputs.map(id => results.find(result => result.id === id)!) });
}

/** Original single-binding contract. The host supplies a fixed operator implementation. */
export function executePlannedChain<D extends TypedChainDefinition, I>(plan: TypedChainPlan<D, I>,
  invoke: (node: D['nodes'][number], parent: ChainNodeState | null, signal: AbortSignal) => Promise<{ value: unknown; receipt: unknown }>,
  signal?: AbortSignal, nativeScheduler: NativeScheduler = sharedScheduler, outputBounds?: ChainOutputLimits) {
  if (outputBounds !== undefined) {
    inspectJson(outputBounds, { maxBytes: 256, maxDepth: 2, maxNodes: 4, maxProperties: 3 });
    exact(outputBounds, ['maxArtifactBytes', 'maxTotalArtifactBytes', 'maxArtifactDepth']);
    const valid = (n: number, max: number) => Number.isSafeInteger(n) && n >= 1 && n <= max;
    if (!valid(outputBounds.maxArtifactBytes, 262144) || !valid(outputBounds.maxTotalArtifactBytes, 1048576)
      || !valid(outputBounds.maxArtifactDepth, 20)) reject('output bounds');
    outputBounds = Object.freeze({ ...outputBounds });
  }
  return executeGraph(plan, 1, node => 'node' in node.binding ? [{ port: 'parent', node: node.binding.node }] : [],
    (node, parents, taskSignal) => invoke(node, parents.parent ?? null, taskSignal), signal, nativeScheduler, outputBounds);
}

/** Named dependencies are preflighted by the owning fixed-operator graph contract. */
export function executePlannedMultiChain<D extends MultiChainDefinition, I>(plan: GraphPlan<D, I>,
  invoke: (node: D['nodes'][number], parents: Record<string, ChainNodeState>, signal: AbortSignal, checkActive: () => void) => Promise<{ value: unknown; receipt: unknown }>,
  signal?: AbortSignal, nativeScheduler: NativeScheduler = sharedScheduler) {
  return executeGraph(plan, 2, node => node.bindings.flatMap(binding => 'node' in binding
    ? [{ port: binding.port, node: binding.node }] : []), invoke, signal, nativeScheduler, { ...plan.definition.limits });
}

