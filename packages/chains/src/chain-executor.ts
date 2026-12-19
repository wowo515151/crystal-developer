import { canonical } from '../../imports/src/json.ts';
import { NativeScheduler } from '../../runner/src/scheduler.ts';
import { sha256Text } from './sha256.ts';

export type ChainBinding = { input: string } | { node: string; port: 'result' };
export interface TypedChainNode { id: string; operator: string; parameters: Record<string, unknown>; binding: ChainBinding }
export interface PortContract { input: string; output: string; kind: string; method: string }
export interface ChainLimits { maxNodes: number; concurrency: number; timeoutMs: number; runTimeoutMs: number }
export interface TypedChainDefinition { schemaVersion: number; id: string; nodes: TypedChainNode[]; outputs: string[]; limits: ChainLimits }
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
function exact(value: unknown, keys: string[]): asserts value is Record<string, any> {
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
    if (binding && Object.hasOwn(binding, 'input')) {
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
/** Executes a preflighted plan using only a host-supplied, fixed operator implementation. */
export async function executePlannedChain<D extends TypedChainDefinition, I>(plan: TypedChainPlan<D, I>,
  invoke: (node: D['nodes'][number], parent: ChainNodeState | null, signal: AbortSignal) => Promise<{ value: unknown; receipt: unknown }>,
  signal?: AbortSignal, nativeScheduler: NativeScheduler = sharedScheduler) {
  if (!(nativeScheduler instanceof NativeScheduler)) reject('native scheduler');
  const controller = new AbortController();
  let stopped: 'cancelled' | 'timed-out' | null = null;
  const cancel = () => { if (!stopped) { stopped = 'cancelled'; controller.abort(); } };
  const expires = performance.now() + plan.definition.limits.runTimeoutMs;
  const expire = () => { if (!stopped) { stopped = 'timed-out'; controller.abort(); } };
  const checkDeadline = () => { if (performance.now() >= expires) expire(); };
  const deadline = setTimeout(expire, plan.definition.limits.runTimeoutMs);
  if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, { once: true });
  const runSignal = controller.signal;
  const stoppedResult = (id: string): ChainNodeState => ({ id, status: stopped ?? 'cancelled', code: stopped === 'timed-out' ? 'TIMED_OUT' : 'CANCELLED' });
  const scheduler = new NativeScheduler({ concurrency: plan.definition.limits.concurrency, maxQueued: plan.definition.limits.maxNodes });
  const nodes = new Map(plan.definition.nodes.map(node => [node.id, node]));
  const pending = new Map<string, Promise<ChainNodeState>>();
  function run(key: string): Promise<ChainNodeState> {
    const prior = pending.get(key); if (prior) return prior;
    const node = nodes.get(key)!;
    const task = (async (): Promise<ChainNodeState> => {
      const parent = 'node' in node.binding ? await run(node.binding.node) : null;
      checkDeadline();
      if (runSignal.aborted) return stoppedResult(key);
      if (parent && parent.status !== 'succeeded') return { id: key, status: 'skipped', code: 'DEPENDENCY_FAILED' };
      try {
        const result = await scheduler.schedule(taskSignal => nativeScheduler.schedule(async sharedSignal => {
          const { value, receipt } = await invoke(node, parent, taskSignal);
          const check = () => {
            checkDeadline();
            if (sharedSignal.aborted || taskSignal.aborted || runSignal.aborted) throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
          };
          check(); const sha256 = await hash(value); check();
          return freezeChain({ id: key, status: 'succeeded' as const, artifact: { sha256, value }, receipt });
        }, { runId: plan.definition.id + ':' + key, signal: taskSignal, timeoutMs: plan.definition.limits.timeoutMs }),
        { runId: plan.definition.id + ':' + key, signal: runSignal, timeoutMs: plan.definition.limits.timeoutMs });
        checkDeadline(); return runSignal.aborted ? stoppedResult(key) : result;
      } catch (error) {
        if (runSignal.aborted) return stoppedResult(key);
        const code = (error as { code?: string })?.code ?? 'OPERATOR_FAILED';
        return { id: key, status: code === 'CANCELLED' ? 'cancelled' : code === 'TIMED_OUT' ? 'timed-out' : 'failed', code };
      }
    })();
    pending.set(key, task); return task;
  }
  let results: ChainNodeState[];
  try { results = await Promise.all(plan.order.map(run)); }
  finally {
    clearTimeout(deadline); signal?.removeEventListener('abort', cancel);
    scheduler.close(); await scheduler.drained();
  }
  return freezeChain({ schemaVersion: 1, executionKind: 'native' as const, definition: plan.definition, inputs: plan.inputs,
    definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256, results,
    outputs: plan.definition.outputs.map(id => results.find(result => result.id === id)!) });
}
