import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { type NativeScheduler } from '../../runner/src/scheduler.ts';
import { freezeChain, executePlannedMultiChain, type MultiChainNode, type MultiChainLimits } from './chain-executor.ts';
import { geometryContentHash, invokeChainAOperator, planChain, type GeometryCapture, type ChainDefinition } from './chain-a.ts';
import { sha256Text } from './sha256.ts';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
import { type ChainNodeState } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { executeObservedGraph } from './graph-study-observation.ts';

/** Opt-in graph contract. Ports identify exact data meanings. No conversion is implicit. */
export interface ChainAGraphDefinition {
  schemaVersion: 2;
  id: string;
  nodes: MultiChainNode[];
  outputs: string[];
  limits: MultiChainLimits;
}
const operators = freezeChain({
  'project-finite-points@1': { ports: { geometry: 'source-finite-geometry@1' }, output: 'histogram-input@1' },
  'pair-distance-histogram@1': { ports: { points: 'histogram-input@1' }, output: 'pair-distance-result@1' },
  'collect-pair-distance-references@1': {
    ports: { left: 'pair-distance-result@1', right: 'pair-distance-result@1' }, output: 'pair-distance-references@1'
  }
} as const);
type Operator = keyof typeof operators;
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value);
const hash = (value: unknown) => sha256Text(canonical(value));
function reject(reason: string): never {
  throw Object.assign(new Error('Chain graph rejected: ' + reason), { code: 'VALIDATION_FAILED' });
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) reject('fields');
}
function capture<T>(value: T): T {
  inspectJson(value, { maxBytes: 262144, maxDepth: 20, maxNodes: 20000, maxArrayLength: 1024, maxProperties: 64 });
  return freezeChain(JSON.parse(JSON.stringify(value)) as T);
}
function integer(value: unknown, min: number, max: number) {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
}

/** Declared mathematical points for an opt-in two-branch reference collection. */
export async function syntheticChainAGraph(): Promise<{ definition: ChainAGraphDefinition; inputs: Record<string, GeometryCapture> }> {
  async function geometry(id: string, x: number, y: number): Promise<GeometryCapture> {
    const points = { coordinatesAngstrom: [[0,0,0],[x,0,0],[0,y,0]], siteLabels: ['A','B','C'] };
    return { ...points, source: { id, representation: 'synthetic:' + id, dimensionality: 'finite-3d',
      sha256: await geometryContentHash(points, 'finite-3d') } };
  }
  const projection = (id: string, input: string): MultiChainNode => ({ id, operator: 'project-finite-points@1',
    parameters: { indices: [0,1,2], name: 'triangle', binEdgesAngstrom: [0,3,4,5] }, bindings: [{ port: 'geometry', input }] });
  const histogram = (id: string, node: string): MultiChainNode => ({ id, operator: 'pair-distance-histogram@1', parameters: {},
    bindings: [{ port: 'points', node, output: 'result' }] });
  return freezeChain({
    inputs: { left: await geometry('triangle345', 3, 4), right: await geometry('triangleEqual', 2, 2) },
    definition: { schemaVersion: 2 as const, id: 'twoBranches', nodes: [
      projection('leftProject','left'), histogram('leftHist','leftProject'),
      projection('rightProject','right'), histogram('rightHist','rightProject'),
      { id: 'compare', operator: 'collect-pair-distance-references@1', parameters: {}, bindings: [
        { port: 'left', node: 'leftHist', output: 'result' }, { port: 'right', node: 'rightHist', output: 'result' }
      ] }
    ], outputs: ['compare','leftHist','rightHist'], limits: { maxNodes: 5, concurrency: 2, timeoutMs: 2000,
      runTimeoutMs: 10000, maxArtifactBytes: 262144, maxTotalArtifactBytes: 1048576, maxArtifactDepth: 20 } }
  });
}

/** Validate every port and dependency before any operator is scheduled. */
export async function planChainAGraph(raw: unknown, rawInputs: Record<string, GeometryCapture>) {
  const definition = capture(raw) as ChainAGraphDefinition, inputs = capture(rawInputs);
  fields(definition, ['schemaVersion','id','nodes','outputs','limits']);
  fields(definition.limits, ['maxNodes','concurrency','timeoutMs','runTimeoutMs','maxArtifactBytes','maxTotalArtifactBytes','maxArtifactDepth']);
  const l = definition.limits;
  if (definition.schemaVersion !== 2 || !identifier(definition.id) || !integer(l.maxNodes, 1, 16) ||
    !integer(l.concurrency, 1, 4) || !integer(l.timeoutMs, 1, 300000) || !integer(l.runTimeoutMs, 1, 300000) ||
    !integer(l.maxArtifactBytes, 1, 262144) || !integer(l.maxTotalArtifactBytes, 1, 2097152) ||
    !integer(l.maxArtifactDepth, 1, 20) || !Array.isArray(definition.nodes) || !definition.nodes.length ||
    definition.nodes.length > l.maxNodes || !Array.isArray(definition.outputs) || !definition.outputs.length ||
    new Set(definition.outputs).size !== definition.outputs.length) reject('definition or limits');
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) || Object.keys(inputs).length > 16 ||
    Object.keys(inputs).some(key => !identifier(key))) reject('inputs');
  const nodes = new Map<string, MultiChainNode>();
  for (const node of definition.nodes) {
    fields(node, ['id','operator','parameters','bindings']);
    if (!identifier(node.id) || nodes.has(node.id) || typeof node.operator !== 'string' ||
      !Object.hasOwn(operators, node.operator) || !Array.isArray(node.bindings))
      reject('node');
    nodes.set(node.id, node);
  }
  if (definition.outputs.some(id => !identifier(id) || !nodes.has(id))) reject('output');
  const visiting = new Set<string>(), visited = new Set<string>(), depths = new Map<string, number>(), order: string[] = [];
  function visit(id: string) {
    if (visiting.has(id)) reject('cycle');
    if (visited.has(id)) return;
    const node = nodes.get(id); if (!node) reject('missing parent');
    visiting.add(id);
    const contract = operators[node.operator as Operator], ports = Object.entries(contract.ports);
    if (node.bindings.length !== ports.length) reject('port count');
    const seen = new Set<string>(), parents = new Set<string>();
    for (const binding of node.bindings) {
      if (!binding || typeof binding !== 'object' || !identifier(binding.port)) reject('binding');
      const expected = (contract.ports as Record<string, string>)[binding.port];
      if (!Object.hasOwn(contract.ports, binding.port) || seen.has(binding.port)) reject('unknown or duplicate port');
      seen.add(binding.port);
      if ('input' in binding) {
        fields(binding, ['port','input']);
        if (expected !== 'source-finite-geometry@1' || !identifier(binding.input) || !Object.hasOwn(inputs, binding.input))
          reject('input port');
      } else {
        fields(binding, ['port','node','output']);
        const parent = nodes.get(binding.node);
        if (!identifier(binding.node) || binding.output !== 'result' || !parent ||
          operators[parent.operator as Operator].output !== expected || parents.has(binding.node)) reject('incompatible parent');
        parents.add(binding.node); visit(binding.node);
      }
    }
    if (node.operator !== 'project-finite-points@1') fields(node.parameters, []);
    const depth = 1 + Math.max(0, ...Array.from(parents, parent => depths.get(parent)!));
    if (depth > 4) reject('graph depth');
    depths.set(id, depth); visiting.delete(id); visited.add(id); order.push(id);
  }
  for (const node of definition.nodes) visit(node.id);
  // Reuse the Chain A source and projection validation, including source hash and index bounds.
  // All graph structure has already been checked, and this step performs no calculation.
  const usedInputs = new Set<string>();
  for (const node of definition.nodes) {
    if (node.operator !== 'project-finite-points@1') continue;
    const binding = node.bindings[0]; if (!('input' in binding)) reject('projection input');
    usedInputs.add(binding.input);
    const check: ChainDefinition = { schemaVersion: 1, id: definition.id, nodes: [
      { id: node.id, operator: 'project-finite-points@1', parameters: node.parameters, binding: { input: 'geometry' } }
    ], outputs: [node.id], limits: { maxNodes: 1, concurrency: 1, timeoutMs: l.timeoutMs, runTimeoutMs: l.runTimeoutMs } };
    await planChain(check, { geometry: inputs[binding.input] });
  }
  if (Object.keys(inputs).some(key => !usedInputs.has(key))) reject('unused input');
  return freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
}

async function collectReferences(node: MultiChainNode, parents: Record<string, ChainNodeState>,
  plan: Awaited<ReturnType<typeof planChainAGraph>>) {
  const nodes = new Map(plan.definition.nodes.map(node => [node.id, node]));
  const entries = [];
  for (const port of ['left','right']) {
    const binding = node.bindings.find(item => item.port === port);
    if (!binding || !('node' in binding)) reject('collection binding');
    const histogram = nodes.get(binding.node)!, projectionBinding = histogram.bindings[0];
    if (!('node' in projectionBinding)) reject('histogram lineage');
    const projection = nodes.get(projectionBinding.node)!, sourceBinding = projection.bindings[0];
    if (!('input' in sourceBinding)) reject('projection lineage');
    entries.push({ port, input: sourceBinding.input, source: plan.inputs[sourceBinding.input].source,
      sourceBindingSHA256: await hash(plan.inputs[sourceBinding.input]), projection: { node: projection.id, port: 'result',
        artifactSHA256: (parents[port].receipt as { inputSHA256: string }).inputSHA256 },
      histogram: { node: histogram.id, port: 'result', artifactSHA256: parents[port].artifact!.sha256 } });
  }
  const value = { schemaVersion: 1, kind: 'pair-distance-result-references', entries };
  return { value, receipt: { method: 'reference-pair-distance-results@1', inputSHA256: await hash(entries),
    outputSHA256: await hash(value) } };
}

/** Execute only the fixed native operators. Collection contains references, never aggregate scores. */
export async function executeChainAGraph(raw: unknown, inputs: Record<string, GeometryCapture>, signal?: AbortSignal,
  scheduler?: NativeScheduler, histogramHost?: (input: unknown, signal: AbortSignal) => Promise<unknown>,
  observeBrowserAttempt = false) {
  const plan = await planChainAGraph(raw, inputs);
  const invoke = async (node: MultiChainNode, parents: Record<string, ChainNodeState>, taskSignal: AbortSignal) => {
    if (node.operator === 'project-finite-points@1') {
      const binding = node.bindings[0]; if (!('input' in binding)) reject('projection input');
      return invokeChainAOperator({ operator: node.operator, parameters: node.parameters }, plan.inputs[binding.input]);
    }
    if (node.operator === 'pair-distance-histogram@1') {
      if (histogramHost) {
        const input = parents.points.artifact!.value;
        const value = await histogramHost(input, taskSignal);
        return { value, receipt: { method: 'first-party-pair-distance-histogram@1',
          inputSHA256: await hash(input), outputSHA256: await hash(value) } };
      }
      return invokeChainAOperator({ operator: node.operator, parameters: node.parameters }, parents.points.artifact!.value);
    }
    if (node.operator !== 'collect-pair-distance-references@1') reject('operator');
    return collectReferences(node, parents, plan);
  };
  if (observeBrowserAttempt && histogramHost && scheduler) return executeObservedGraph(plan, invoke, signal, scheduler);
  return executePlannedMultiChain(plan, invoke, signal, scheduler);
}

/** Check portable bindings without executing operators or issuing native authority. */
export async function inspectChainAGraph(raw: unknown, definition: unknown, inputs: Record<string, GeometryCapture>) {
  const plan = await planChainAGraph(definition, inputs);
  // Results may repeat selected output references in the portable outputs array.
  inspectJson(raw, { maxBytes: 5242880, maxDepth: 26, maxNodes: 1000000, maxArrayLength: 1024, maxProperties: 64 });
  const result = freezeChain(JSON.parse(JSON.stringify(raw)) as Record<string, any>);
  fields(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  if (result.schemaVersion !== 2 || result.executionKind !== 'native' ||
    canonical(result.definition) !== canonical(plan.definition) || canonical(result.inputs) !== canonical(plan.inputs) ||
    result.definitionSHA256 !== plan.definitionSHA256 || result.inputsSHA256 !== plan.inputsSHA256 ||
    !Array.isArray(result.results) || result.results.length !== plan.order.length || !Array.isArray(result.outputs))
    reject('result binding');
  const nodes = new Map(plan.definition.nodes.map(node => [node.id, node]));
  const prior = new Map<string, ChainNodeState>();
  let retainedBytes = 0;
  for (const [index, item] of result.results.entries()) {
    const node = nodes.get(plan.order[index])!;
    if (!item || item.id !== node.id) reject('result order');
    const parents: Record<string, ChainNodeState> = Object.create(null);
    for (const binding of node.bindings) if ('node' in binding) parents[binding.port] = prior.get(binding.node)!;
    const failedParent = Object.values(parents).find(parent => parent.status !== 'succeeded');
    if (item.status !== 'succeeded') {
      fields(item, ['id','status','code']);
      validateUnsuccessfulChainNode(item, failedParent);
      prior.set(node.id, item); continue;
    }
    fields(item, ['id','status','artifact','receipt']); fields(item.artifact, ['sha256','value']);
    if (typeof item.artifact.sha256 !== 'string') reject('artifact hash');
    const limits = plan.definition.limits;
    const bytes = inspectJson({ value: item.artifact.value, receipt: item.receipt }, {
      maxBytes: limits.maxArtifactBytes, maxDepth: limits.maxArtifactDepth, maxNodes: 20000, maxArrayLength: 1024, maxProperties: 64
    }).bytes;
    retainedBytes += bytes;
    if (retainedBytes > limits.maxTotalArtifactBytes) reject('retained output budget');
    if (failedParent || item.artifact.sha256 !== await hash(item.artifact.value)) reject('artifact binding');
    if (node.operator === 'project-finite-points@1') {
      const binding = node.bindings[0]; if (!('input' in binding)) reject('source binding');
      const source = plan.inputs[binding.input], indices = node.parameters.indices as number[];
      const expected = { name: node.parameters.name, coordinatesAngstrom: indices.map(i => source.coordinatesAngstrom[i]),
        siteLabels: indices.map(i => source.siteLabels[i]), binEdgesAngstrom: node.parameters.binEdgesAngstrom };
      const receipt = { method: 'explicit-index-projection@1', source: source.source, inputSHA256: await hash(source),
        outputSHA256: item.artifact.sha256, siteIndices: indices, informationLoss: 'unselected sites omitted' };
      if (canonical(item.artifact.value) !== canonical(expected) || canonical(item.receipt) !== canonical(receipt))
        reject('projection lineage');
    } else if (node.operator === 'pair-distance-histogram@1') {
      const parent = parents.points, input = parent.artifact!.value as { siteLabels: string[]; binEdgesAngstrom: number[] };
      validateSolverResult(item.artifact.value);
      const value = item.artifact.value as { network: { nodeLabels: string[] }; metrics: { label: string; value: number }[];
        pairMeasurement: { firstIndex: number; secondIndex: number; firstLabel: string; secondLabel: string } };
      const receipt = { method: 'first-party-pair-distance-histogram@1', inputSHA256: parent.artifact!.sha256,
        outputSHA256: item.artifact.sha256 };
      if (canonical(item.receipt) !== canonical(receipt) || canonical(value.network.nodeLabels) !== canonical(input.siteLabels) ||
        value.metrics[0].label !== 'Point count' || value.metrics[0].value !== input.siteLabels.length ||
        value.metrics.length !== 10 + input.binEdgesAngstrom.length - 1 ||
        value.metrics[1].label !== 'Total unordered pair count' ||
        value.metrics[1].value !== input.siteLabels.length * (input.siteLabels.length - 1) / 2 ||
        value.pairMeasurement.firstLabel !== input.siteLabels[value.pairMeasurement.firstIndex] ||
        value.pairMeasurement.secondLabel !== input.siteLabels[value.pairMeasurement.secondIndex]) reject('histogram lineage');
    } else {
      const expected = await collectReferences(node, parents, plan);
      if (canonical(item.artifact.value) !== canonical(expected.value) || canonical(item.receipt) !== canonical(expected.receipt))
        reject('collection lineage');
    }
    prior.set(node.id, { id: node.id, status: 'succeeded',
      artifact: { sha256: item.artifact.sha256, value: item.artifact.value }, receipt: item.receipt });
  }
  if (canonical(result.outputs) !== canonical(plan.definition.outputs.map(id => prior.get(id)))) reject('output binding');
  return Object.freeze({ trust: 'integrity-checked-untrusted' as const, result });
}
