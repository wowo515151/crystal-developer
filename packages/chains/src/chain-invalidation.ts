import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';

export interface MultiChainInvalidationNode {
  id: string;
  operator: string;
  parameters: Record<string, unknown>;
  bindings: readonly ({ port: string; input: string } | { port: string; node: string; output: 'result' })[];
}
export interface MultiChainInvalidationDefinition {
  schemaVersion: number;
  id: string;
  nodes: readonly MultiChainInvalidationNode[];
  outputs: readonly string[];
  limits: Record<string, unknown>;
}
export interface MultiChainInputChange { input: string; scope: 'descendants' | 'all'; reason: string }
export interface MultiChainInvalidationPlan {
  schema: 'typed-chain-invalidation@1';
  definitionId: string;
  definitionSHA256: string;
  changes: readonly MultiChainInputChange[];
  invalidated: readonly { nodeId: string; reasons: readonly MultiChainInputChange[] }[];
  preservedNodeIds: readonly string[];
  reusePolicy: 'refuse-invalidated; recheck-definition-and-artifact-before-retaining-independent';
}

function reject(reason: string): never {
  throw Object.assign(new Error('Chain definition rejected: ' + reason), { code: 'VALIDATION_FAILED' });
}
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value);
// Keep the admitted method version in the definition digest. Ports and node IDs use the narrower grammar.
const operatorId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,95}(?:@[1-9][0-9]*)?$/.test(value);
function exact(value: unknown, keys: string[]): void {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) reject('fields');
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
const hash = (value: unknown) => sha256Text(canonical(value));

/** Dependency-only planning shared by native, agent and browser consumers; no operator is invoked. */
export async function planMultiChainInvalidation(definition: MultiChainInvalidationDefinition,
  changes: readonly MultiChainInputChange[]): Promise<MultiChainInvalidationPlan> {
  inspectJson({ definition, changes }, { maxBytes: 262144, maxDepth: 12, maxNodes: 12000,
    maxArrayLength: 1024, maxProperties: 64 });
  exact(definition, ['schemaVersion', 'id', 'nodes', 'outputs', 'limits']);
  if (definition.schemaVersion !== 2 || !identifier(definition.id) || !Array.isArray(definition.nodes) ||
      !definition.nodes.length || definition.nodes.length > 256 || !Array.isArray(definition.outputs) ||
      !definition.outputs.length || !Array.isArray(changes) || changes.length > 32) reject('invalidation definition');
  const nodes = new Map<string, MultiChainInvalidationNode>(), children = new Map<string, Set<string>>();
  const directInputs = new Map<string, Set<string>>();
  for (const raw of definition.nodes) {
    exact(raw, ['id', 'operator', 'parameters', 'bindings']);
    if (!identifier(raw.id) || !operatorId(raw.operator) || nodes.has(raw.id) ||
        !raw.parameters || typeof raw.parameters !== 'object' || Array.isArray(raw.parameters) ||
        !Array.isArray(raw.bindings) || !raw.bindings.length) reject('invalidation node');
    nodes.set(raw.id, raw);
    children.set(raw.id, new Set());
  }
  for (const node of definition.nodes) {
    const ports = new Set<string>();
    for (const binding of node.bindings) {
      if (!binding || typeof binding !== 'object' || Array.isArray(binding) ||
          typeof binding.port !== 'string' || !identifier(binding.port) || ports.has(binding.port)) reject('invalidation binding');
      ports.add(binding.port);
      if ('input' in binding) {
        exact(binding, ['port', 'input']);
        if (!identifier(binding.input)) reject('invalidation input');
        const bound = directInputs.get(binding.input) ?? new Set<string>();
        bound.add(node.id); directInputs.set(binding.input, bound);
      } else {
        exact(binding, ['port', 'node', 'output']);
        if (!identifier(binding.node) || binding.output !== 'result' || !nodes.has(binding.node)) reject('invalidation edge');
        children.get(binding.node)!.add(node.id);
      }
    }
  }
  const visiting = new Set<string>(), visited = new Set<string>(), order: string[] = [];
  function visit(id: string) {
    if (visiting.has(id)) reject('invalidation cycle');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const binding of nodes.get(id)!.bindings) if ('node' in binding) visit(binding.node);
    visiting.delete(id); visited.add(id); order.push(id);
  }
  for (const node of definition.nodes) visit(node.id);
  if (new Set(definition.outputs).size !== definition.outputs.length ||
      definition.outputs.some(id => !identifier(id) || !nodes.has(id))) reject('invalidation output');
  const seenInputs = new Set<string>(), reasons = new Map<string, Map<string, MultiChainInputChange>>();
  for (const change of changes) {
    exact(change, ['input', 'scope', 'reason']);
    if (!identifier(change.input) || seenInputs.has(change.input) || !['descendants', 'all'].includes(change.scope) ||
        typeof change.reason !== 'string' || !change.reason.trim() || change.reason.length > 160 || !directInputs.has(change.input))
      reject('invalidation change');
    seenInputs.add(change.input);
    const affected = new Set<string>();
    if (change.scope === 'all') for (const id of nodes.keys()) affected.add(id);
    else {
      const queue = [...directInputs.get(change.input)!];
      while (queue.length) {
        const id = queue.shift()!;
        if (affected.has(id)) continue;
        affected.add(id);
        for (const child of children.get(id)!) queue.push(child);
      }
    }
    for (const id of affected) {
      const nodeReasons = reasons.get(id) ?? new Map<string, MultiChainInputChange>();
      nodeReasons.set(change.input, Object.freeze({ ...change }));
      reasons.set(id, nodeReasons);
    }
  }
  const invalidated = order.filter(id => reasons.has(id)).map(nodeId => Object.freeze({
    nodeId, reasons: Object.freeze([...reasons.get(nodeId)!.values()])
  }));
  const edits = changes.map(change => Object.freeze({ ...change }));
  return freeze({ schema: 'typed-chain-invalidation@1' as const, definitionId: definition.id,
    definitionSHA256: await hash(definition), changes: Object.freeze(edits),
    invalidated: Object.freeze(invalidated), preservedNodeIds: Object.freeze(order.filter(id => !reasons.has(id))),
    reusePolicy: 'refuse-invalidated; recheck-definition-and-artifact-before-retaining-independent' as const });
}

/** Refuse stale descendants; independent outputs still require a caller integrity recheck. */
export function checkMultiChainNodeRetention(plan: MultiChainInvalidationPlan, nodeId: string,
  previousDefinitionSHA256: string) {
  if (!plan || plan.schema !== 'typed-chain-invalidation@1' || !identifier(nodeId) ||
      !/^[a-f0-9]{64}$/.test(previousDefinitionSHA256)) reject('invalidation retention request');
  if (previousDefinitionSHA256 !== plan.definitionSHA256)
    throw Object.assign(new Error('Stale chain output cannot be reused: the typed chain definition changed.'),
      { code: 'STALE_DEFINITION', nodeId });
  const invalidated = plan.invalidated.find(item => item.nodeId === nodeId);
  if (invalidated) throw Object.assign(new Error('Stale chain output cannot be reused: ' +
    invalidated.reasons.map(reason => reason.input + ' changed: ' + reason.reason).join('; ')),
  { code: 'STALE_DEPENDENCY', nodeId, reasons: invalidated.reasons });
  if (!plan.preservedNodeIds.includes(nodeId)) reject('unknown invalidation node');
  return freeze({ nodeId, status: 'independent-of-declared-input-changes' as const, integrityRecheckRequired: true as const });
}
