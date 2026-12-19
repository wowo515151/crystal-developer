import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { NativeScheduler } from '../../runner/src/scheduler.ts';
import { calculateFirstPartyPairDistanceHistogram } from '../../../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';
import { validateFirstPartyPairDistanceHistogramInput } from '../../../dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs';

const limits = { maxBytes: 262144, maxDepth: 20, maxNodes: 20000, maxArrayLength: 1024, maxProperties: 64 };
const hash = (value: unknown) => sha256Text(canonical(value));
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function capture<T>(value: T): T {
  inspectJson(value, limits);
  return freeze(JSON.parse(JSON.stringify(value)) as T);
}
function reject(field: string): never {
  const error = new Error('Chain definition rejected: ' + field);
  Object.assign(error, { code: 'VALIDATION_FAILED' }); throw error;
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) reject('fields');
}
function id(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value); }
export const chainOperators = freeze({
  'project-finite-points@1': { input: 'source-finite-geometry@1', output: 'histogram-input@1', kind: 'transform', method: 'explicit-index-projection@1' },
  'pair-distance-histogram@1': { input: 'histogram-input@1', output: 'pair-distance-result@1', kind: 'operator', method: 'first-party-pair-distance-histogram@1' }
} as const);
type Operator = keyof typeof chainOperators;
export interface GeometryCapture {
  source: { id: string; representation: string; sha256: string; dimensionality: 'finite-3d' | '2d' | 'unknown' };
  coordinatesAngstrom: number[][]; siteLabels: string[];
}
type Binding = { input: string } | { node: string; port: 'result' };
export interface ChainDefinition {
  schemaVersion: 1; id: string; nodes: { id: string; operator: Operator; parameters: Record<string, unknown>; binding: Binding }[];
  outputs: string[]; limits: { maxNodes: number; concurrency: number; timeoutMs: number; runTimeoutMs: number };
}
/** Hash of the retained geometry representation, excluding the declared source identity. */
export async function geometryContentHash(geometry: Pick<GeometryCapture, 'coordinatesAngstrom' | 'siteLabels'>, dimensionality: GeometryCapture['source']['dimensionality']) {
  return hash({ coordinatesAngstrom: geometry.coordinatesAngstrom, siteLabels: geometry.siteLabels, dimensionality });
}
async function validateGeometry(raw: GeometryCapture) {
  fields(raw, ['source', 'coordinatesAngstrom', 'siteLabels']);
  fields(raw.source, ['id', 'representation', 'sha256', 'dimensionality']);
  if (!id(raw.source.id) || typeof raw.source.representation !== 'string' || !raw.source.representation.length ||
      raw.source.representation.length > 128 || !['finite-3d', '2d', 'unknown'].includes(raw.source.dimensionality) ||
      raw.source.sha256 !== await geometryContentHash(raw, raw.source.dimensionality)) reject('source binding');
  const points = raw.coordinatesAngstrom, labels = raw.siteLabels;
  if (!Array.isArray(points) || !Array.isArray(labels) || points.length < 2 || points.length > 256 ||
    labels.length !== points.length || new Set(labels).size !== labels.length ||
    labels.some(label => typeof label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/.test(label)) ||
    points.some(point => !Array.isArray(point) || point.length !== 3 || point.some(x => !Number.isFinite(x) || Math.abs(x) > 400))) reject('geometry');
}
/** Resolve only the host's fixed registry. Chain data cannot supply code or locations. */
export async function planChain(raw: unknown, rawInputs: Record<string, GeometryCapture>) {
  const definition = capture(raw) as ChainDefinition, inputs = capture(rawInputs);
  fields(definition, ['schemaVersion', 'id', 'nodes', 'outputs', 'limits']);
  fields(definition.limits, ['maxNodes', 'concurrency', 'timeoutMs', 'runTimeoutMs']);
  const { maxNodes, concurrency, timeoutMs, runTimeoutMs } = definition.limits;
  if (definition.schemaVersion !== 1 || !id(definition.id) ||
    !Number.isSafeInteger(maxNodes) || maxNodes < 1 || maxNodes > 32 ||
    !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 4 ||
    !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000 ||
    !Number.isSafeInteger(runTimeoutMs) || runTimeoutMs < 1 || runTimeoutMs > 300000 ||
    !Array.isArray(definition.nodes) || !definition.nodes.length || definition.nodes.length > maxNodes ||
    !Array.isArray(definition.outputs) || !definition.outputs.length || new Set(definition.outputs).size !== definition.outputs.length) reject('definition or limits');
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) || Object.keys(inputs).length > 32) reject('inputs');
  for (const [key, value] of Object.entries(inputs)) { if (!id(key)) reject('input id'); await validateGeometry(value); }
  const nodes = new Map<string, ChainDefinition['nodes'][number]>();
  for (const node of definition.nodes) {
    fields(node, ['id', 'operator', 'parameters', 'binding']);
    if (!id(node.id) || nodes.has(node.id) || !Object.hasOwn(chainOperators, node.operator)) reject('operator or node id');
    if (node.operator === 'project-finite-points@1') {
      fields(node.parameters, ['indices', 'name', 'binEdgesAngstrom']);
      const indices = node.parameters.indices;
      if (!Array.isArray(indices) || indices.length < 2 || indices.length > 32 ||
        indices.some(i => !Number.isSafeInteger(i) || i < 0 || i > 255) || new Set(indices).size !== indices.length) reject('projection indices');
      validateFirstPartyPairDistanceHistogramInput({ name: node.parameters.name, coordinatesAngstrom: indices.map(() => [0, 0, 0]),
        siteLabels: indices.map(i => 's' + i), binEdgesAngstrom: node.parameters.binEdgesAngstrom });
    } else fields(node.parameters, []);
    nodes.set(node.id, node);
  }
  const visiting = new Set<string>(), visited = new Set<string>(), order: string[] = [];
  function visit(key: string) {
    if (visiting.has(key)) reject('cycle');
    if (visited.has(key)) return;
    const node = nodes.get(key); if (!node) reject('missing node');
    visiting.add(key);
    const binding = node.binding;
    if (binding && Object.hasOwn(binding, 'input')) {
      fields(binding, ['input']);
      if (!id(binding.input) || !Object.hasOwn(inputs, binding.input) || chainOperators[node.operator].input !== 'source-finite-geometry@1') reject('input port');
      const geometry = inputs[binding.input];
      if (geometry.source.dimensionality !== 'finite-3d') reject('finite 3D required');
      if ((node.parameters.indices as number[]).some(i => i >= geometry.coordinatesAngstrom.length)) reject('index outside source');
    } else {
      fields(binding, ['node', 'port']);
      if (!id(binding.node) || binding.port !== 'result') reject('edge');
      visit(binding.node);
      const parent = nodes.get(binding.node)!;
      if (chainOperators[parent.operator].output !== chainOperators[node.operator].input) reject('incompatible ports');
    }
    visiting.delete(key); visited.add(key); order.push(key);
  }
  for (const node of definition.nodes) visit(node.id);
  if (definition.outputs.some(key => !nodes.has(key))) reject('missing output');
  return freeze({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
}
type NodeState = { id: string; status: 'succeeded' | 'failed' | 'cancelled' | 'timed-out' | 'skipped'; code?: string; artifact?: { sha256: string; value: unknown }; receipt?: unknown };
// Shared admission bounds work across simultaneous native chain runs.
const sharedScheduler = new NativeScheduler({ concurrency: 4, maxQueued: 64 });
/** Native execution uses the shared scheduler. Its frozen result is an in-memory sidecar. */
export async function executeChain(raw: unknown, rawInputs: Record<string, GeometryCapture>, signal?: AbortSignal, nativeScheduler: NativeScheduler = sharedScheduler) {
  const plan = await planChain(raw, rawInputs);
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
  const stoppedResult = (id: string): NodeState => ({ id, status: stopped ?? 'cancelled', code: stopped === 'timed-out' ? 'TIMED_OUT' : 'CANCELLED' });
  const scheduler = new NativeScheduler({ concurrency: plan.definition.limits.concurrency, maxQueued: plan.definition.limits.maxNodes });
  const nodes = new Map(plan.definition.nodes.map(node => [node.id, node]));
  const pending = new Map<string, Promise<NodeState>>();
  function run(key: string): Promise<NodeState> {
    const prior = pending.get(key); if (prior) return prior;
    const node = nodes.get(key)!;
    const task = (async (): Promise<NodeState> => {
      const binding = node.binding;
      const parent = 'node' in binding ? await run(binding.node) : null;
      checkDeadline();
      if (runSignal.aborted) return stoppedResult(key);
      if (parent && parent.status !== 'succeeded') return { id: key, status: 'skipped', code: 'DEPENDENCY_FAILED' };
      try {
        const result = await scheduler.schedule(taskSignal => nativeScheduler.schedule(async sharedSignal => {
          const source = 'input' in binding ? plan.inputs[binding.input] : parent!.artifact!.value as GeometryCapture;
          let value: unknown, receipt: unknown;
          if (node.operator === 'project-finite-points@1') {
            const indices = node.parameters.indices as number[];
            value = validateFirstPartyPairDistanceHistogramInput({ name: node.parameters.name, coordinatesAngstrom: indices.map(i => source.coordinatesAngstrom[i]),
              siteLabels: indices.map(i => source.siteLabels[i]), binEdgesAngstrom: node.parameters.binEdgesAngstrom });
            receipt = { method: chainOperators[node.operator].method, source: source.source,
              inputSHA256: await hash(source), outputSHA256: await hash(value), siteIndices: indices, informationLoss: 'unselected sites omitted' };
          } else {
            const input = parent!.artifact!.value;
            value = calculateFirstPartyPairDistanceHistogram(input);
            receipt = { method: chainOperators[node.operator].method, inputSHA256: await hash(input), outputSHA256: await hash(value) };
          }
          checkDeadline();
          if (sharedSignal.aborted || taskSignal.aborted || runSignal.aborted) throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
          const sha256 = await hash(value);
          checkDeadline();
          if (sharedSignal.aborted || taskSignal.aborted || runSignal.aborted) throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
          return freeze({ id: key, status: 'succeeded' as const, artifact: { sha256, value }, receipt });
        }, { runId: plan.definition.id + ':' + key, signal: taskSignal, timeoutMs: plan.definition.limits.timeoutMs }),
        { runId: plan.definition.id + ':' + key, signal: runSignal, timeoutMs: plan.definition.limits.timeoutMs });
        checkDeadline();
        return runSignal.aborted ? stoppedResult(key) : result;
      } catch (error) {
        if (runSignal.aborted) return stoppedResult(key);
        const code = (error as { code?: string })?.code ?? 'OPERATOR_FAILED';
        return { id: key, status: code === 'CANCELLED' ? 'cancelled' : code === 'TIMED_OUT' ? 'timed-out' : 'failed', code };
      }
    })();
    pending.set(key, task); return task;
  }
  let results: NodeState[];
  try { results = await Promise.all(plan.order.map(run)); }
  finally {
    clearTimeout(deadline); signal?.removeEventListener('abort', cancel);
    scheduler.close(); await scheduler.drained();
  }
  return freeze({ schemaVersion: 1, executionKind: 'native', definition: plan.definition, inputs: plan.inputs,
    definitionSHA256: plan.definitionSHA256, inputsSHA256: plan.inputsSHA256, results,
    outputs: plan.definition.outputs.map(id => results.find(result => result.id === id)!) });
}
