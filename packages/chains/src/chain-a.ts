import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import type { NativeScheduler } from '../../runner/src/scheduler.ts';
import { executePlannedChain, orderTypedChain } from './chain-executor.ts';
import { createChainAResultCache } from './chain-a-result-cache.ts';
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
  const order = orderTypedChain(definition.nodes, definition.outputs, chainOperators, (node, input, port) => {
    if (!Object.hasOwn(inputs, input) || port !== 'source-finite-geometry@1') reject('input port');
    const geometry = inputs[input];
    if (geometry.source.dimensionality !== 'finite-3d') reject('finite 3D required');
    if ((node.parameters.indices as number[]).some(i => i >= geometry.coordinatesAngstrom.length)) reject('index outside source');
  });
  return freeze({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
}
// Fixed native implementation shared by the single-binding and named-graph hosts.
export async function invokeChainAOperator(node: Pick<ChainDefinition['nodes'][number], 'operator' | 'parameters'>, source: unknown) {
  let value: unknown, receipt: unknown;
  if (node.operator === 'project-finite-points@1') {
    const geometry = source as GeometryCapture;
    const indices = node.parameters.indices as number[];
    value = validateFirstPartyPairDistanceHistogramInput({ name: node.parameters.name, coordinatesAngstrom: indices.map(i => geometry.coordinatesAngstrom[i]),
      siteLabels: indices.map(i => geometry.siteLabels[i]), binEdgesAngstrom: node.parameters.binEdgesAngstrom });
    receipt = { method: chainOperators[node.operator].method, source: geometry.source,
      inputSHA256: await hash(source), outputSHA256: await hash(value), siteIndices: indices, informationLoss: 'unselected sites omitted' };
  } else if (node.operator === 'pair-distance-histogram@1') {
    const input = source;
    value = calculateFirstPartyPairDistanceHistogram(input);
    receipt = { method: chainOperators[node.operator].method, inputSHA256: await hash(input), outputSHA256: await hash(value) };
  }
  else reject('operator');
  return { value, receipt };
}
/** Native execution uses the shared bounded executor. Its frozen result is an in-memory sidecar. */
async function executeChainInternal(raw: unknown, rawInputs: Record<string, GeometryCapture>, signal?: AbortSignal,
  nativeScheduler?: NativeScheduler, cache?: ReturnType<typeof createChainAResultCache>, onCompute?: () => void) {
  const generation = cache?.generation();
  const plan = await planChain(raw, rawInputs);
  const keys = new Map<string, string>();
  const result = await executePlannedChain(plan, async (node, parent, taskSignal) => {
    const binding = node.binding;
    const source = 'input' in binding ? plan.inputs[binding.input] : parent!.artifact!.value as GeometryCapture;
    if (cache) {
      const parentKey = 'node' in binding ? keys.get(binding.node) : null;
      if ('node' in binding && !parentKey) reject('missing native parent identity');
      const key = await hash({ schema: 'chain-a-cache@1', chainSchema: plan.definition.schemaVersion,
        runtime: 'same-host-module-instance@1', engine: 'first-party-pair-distance-histogram@1',
        method: chainOperators[node.operator].method, node, parentKey,
        input: 'input' in binding ? source : { artifactSHA256: parent!.artifact!.sha256 } });
      keys.set(node.id, key);
      if (taskSignal.aborted) throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
      const hit = cache.get(key);
      if (hit?.artifact) return { value: hit.artifact.value, receipt: hit.receipt };
    }
    onCompute?.();
    return invokeChainAOperator(node, source);
  }, signal, nativeScheduler);
  // Admit only results returned as successfully completed by the shared executor.
  // No writes occur inside a scheduled task that might later time out.
  if (cache && cache.generation() === generation && !signal?.aborted && result.results.every(node => node.status === 'succeeded')) {
    for (const node of result.results) {
      const key = keys.get(node.id); if (key) cache.put(key, node);
    }
  }
  return result;
}

export function executeChain(raw: unknown, rawInputs: Record<string, GeometryCapture>, signal?: AbortSignal, nativeScheduler?: NativeScheduler) {
  return executeChainInternal(raw, rawInputs, signal, nativeScheduler);
}

/** Opt-in host-owned, process-local reuse. No import or cache seeding interface. */
export function createCachedChainAExecutor(options: { maxEntries?: number; maxBytes?: number } = {}) {
  const cache = createChainAResultCache(options.maxEntries ?? 32, options.maxBytes ?? 1048576);
  let computations = 0;
  return Object.freeze({
    execute(raw: unknown, inputs: Record<string, GeometryCapture>, signal?: AbortSignal, scheduler?: NativeScheduler) {
      return executeChainInternal(raw, inputs, signal, scheduler, cache, () => { computations++; });
    },
    snapshot() { return Object.freeze({ ...cache.snapshot(), computations }); },
    clear() { cache.clear(); },
  });
}
