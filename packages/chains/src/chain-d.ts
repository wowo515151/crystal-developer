import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { buildFirstPartyGNMContacts, calculateFirstPartyGNM } from '../../../dataviewer/solvers/adapters/first-party-gnm-core.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { sha256Text } from './sha256.ts';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hash = (value: unknown) => sha256Text(canonical(value));
function requireD(value: unknown, message: string, code = 'VALIDATION_FAILED'): asserts value {
  if (!value) throw Object.assign(new Error('Chain D: ' + message), { code });
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireD(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'unexpected fields');
}
export const chainDOperators = freezeChain({
  'contact-projection@1': { input: 'declared-sites@1', output: 'gnm-contact-input@1', kind: 'transform', method: 'first-party-gnm-contacts@1' },
  'relative-gnm@1': { input: 'gnm-contact-input@1', output: 'relative-gnm-result@1', kind: 'operator', method: 'first-party-gnm@1' }
} as const);
// Hash the declared method contract, not an assertion of binary or source-code authenticity.
export const chainDMethodContracts = freezeChain({
  'contact-projection@1': { ...chainDOperators['contact-projection@1'], backend: 'first-party-gnm-core/buildFirstPartyGNMContacts',
    rule: 'undirected Euclidean distance strictly less than cutoff in angstrom; no chemical bonds' },
  'relative-gnm@1': { ...chainDOperators['relative-gnm@1'], backend: 'first-party-gnm-core/calculateFirstPartyGNM',
    rule: 'unweighted Kirchhoff positive modes; relative uncalibrated fluctuations' }
} as const);
export interface ChainDRecord {
  source: { id: string; representation: 'declared-synthetic-sites@1'; sha256: string };
  frame: 'cartesian'; coordinateUnits: 'angstrom';
  sites: { id: string; position: number[] }[];
}
export async function sealChainDRecord(raw: Omit<ChainDRecord, 'source'> & { source: Omit<ChainDRecord['source'], 'sha256'> }): Promise<ChainDRecord> {
  inspectJson(raw, { maxBytes: 65536, maxDepth: 12, maxNodes: 1024 });
  const snapshot = copy(raw);
  return freezeChain({ ...snapshot, source: { ...snapshot.source, sha256: await hash(snapshot) } });
}
async function validateRecord(raw: unknown): Promise<ChainDRecord> {
  inspectJson(raw, { maxBytes: 65536, maxDepth: 12, maxNodes: 1024 });
  const record = copy(raw) as ChainDRecord;
  exact(record, ['source','frame','coordinateUnits','sites']); exact(record.source, ['id','representation','sha256']);
  requireD(typeof record.source.id === 'string' && /^synthetic:[A-Za-z0-9_.-]{1,100}$/.test(record.source.id) &&
    record.source.representation === 'declared-synthetic-sites@1' && record.frame === 'cartesian' &&
    record.coordinateUnits === 'angstrom' && Array.isArray(record.sites) && record.sites.length >= 2 && record.sites.length <= 64,
    'source, frame or units mismatch');
  const ids = new Set<string>();
  for (const site of record.sites) {
    exact(site, ['id','position']);
    requireD(typeof site.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(site.id) && !ids.has(site.id) &&
      Array.isArray(site.position) && site.position.length === 3 &&
      site.position.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000), 'invalid or duplicate source site');
    ids.add(site.id);
  }
  const { sha256: _digest, ...source } = record.source;
  requireD(await hash({ ...record, source }) === record.source.sha256, 'source content hash mismatch');
  return freezeChain(record);
}
export function chainDDefinition(siteIds: string[], cutoffAngstrom: number, modeCount: number): TypedChainDefinition {
  return { schemaVersion: 1, id: 'chainD', nodes: [
    { id: 'contacts', operator: 'contact-projection@1', parameters: { siteIds, cutoffAngstrom, modeCount, contactRule: 'distance-lt-cutoff' }, binding: { input: 'record' } },
    { id: 'gnm', operator: 'relative-gnm@1', parameters: {}, binding: { node: 'contacts', port: 'result' } }
  ], outputs: ['gnm'], limits: { maxNodes: 2, concurrency: 2, timeoutMs: 10000, runTimeoutMs: 30000 } };
}
function contactParameters(parameters: Record<string, unknown>) {
  exact(parameters, ['siteIds','cutoffAngstrom','modeCount','contactRule']);
  const { siteIds, cutoffAngstrom, modeCount, contactRule } = parameters;
  requireD(Array.isArray(siteIds) && siteIds.length >= 2 && siteIds.length <= 64 && new Set(siteIds).size === siteIds.length &&
    siteIds.every(id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id)) &&
    typeof cutoffAngstrom === 'number' && Number.isFinite(cutoffAngstrom) && cutoffAngstrom > 0 && cutoffAngstrom <= 100 &&
    typeof modeCount === 'number' && Number.isSafeInteger(modeCount) && modeCount >= 1 && modeCount < siteIds.length &&
    contactRule === 'distance-lt-cutoff', 'invalid selection or contact rule');
  return { siteIds: siteIds.map((id: unknown) => { requireD(typeof id === 'string', 'invalid site id'); return id; }),
    cutoffAngstrom, modeCount, contactRule };
}
function planDefinition(raw: unknown) {
  inspectJson(raw, { maxBytes: 32768, maxDepth: 12, maxNodes: 1024 });
  const definition = copy(raw) as TypedChainDefinition;
  exact(definition, ['schemaVersion','id','nodes','outputs','limits']); exact(definition.limits, ['maxNodes','concurrency','timeoutMs','runTimeoutMs']);
  const { maxNodes, concurrency, timeoutMs, runTimeoutMs } = definition.limits;
  requireD(definition.schemaVersion === 1 && typeof definition.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(definition.id) &&
    Number.isSafeInteger(maxNodes) && maxNodes >= 1 && maxNodes <= 16 && Number.isSafeInteger(concurrency) && concurrency >= 1 && concurrency <= 4 &&
    Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 30000 &&
    Number.isSafeInteger(runTimeoutMs) && runTimeoutMs >= 1 && runTimeoutMs <= 60000 &&
    Array.isArray(definition.nodes) && definition.nodes.length > 0 && definition.nodes.length <= maxNodes &&
    Array.isArray(definition.outputs), 'invalid definition or limits');
  for (const node of definition.nodes) {
    exact(node, ['id','operator','parameters','binding']);
    requireD(Object.hasOwn(chainDOperators, node.operator), 'unknown operator');
    if (node.operator === 'contact-projection@1') {
      contactParameters(node.parameters);
    } else exact(node.parameters, []);
  }
  const order = orderTypedChain(definition.nodes, definition.outputs, chainDOperators, (_node, input, port) => {
    requireD(input === 'record' && port === 'declared-sites@1', 'incompatible input port');
  });
  return { definition, order };
}
const issued = new WeakSet<object>();
export async function runChainD(rawDefinition: unknown, rawRecord: unknown, signal?: AbortSignal) {
  const { definition, order } = planDefinition(rawDefinition);
  const record = await validateRecord(rawRecord), inputs = { record };
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  const result = await executePlannedChain(plan, async (node, parent) => {
    const method = chainDOperators[node.operator as keyof typeof chainDOperators].method;
    const methodContractSHA256 = await hash(chainDMethodContracts[node.operator as keyof typeof chainDMethodContracts]);
    if (node.operator === 'contact-projection@1') {
      const { siteIds, cutoffAngstrom, modeCount } = contactParameters(node.parameters);
      const mapping = siteIds.map((id: string, index: number) => {
        const sourceIndex = record.sites.findIndex(site => site.id === id);
        requireD(sourceIndex >= 0, 'selected site not in source');
        return { sourceId: id, sourceIndex, modelIndex: index };
      });
      const coordinatesAngstrom = mapping.map((entry: { sourceIndex: number }) => record.sites[entry.sourceIndex].position);
      const contacts = buildFirstPartyGNMContacts({ name: 'Declared Chain D', coordinatesAngstrom, cutoffAngstrom, modeCount });
      const input = contacts.input;
      return { value: { source: record.source, frame: record.frame, coordinateUnits: record.coordinateUnits, mapping,
        contactRule: 'distance-lt-cutoff', input, edges: contacts.edges },
        receipt: { method, methodContractSHA256, source: record.source, inputSHA256: await hash(record), mapping,
          informationLoss: 'Only selected sites and strict-cutoff contacts enter the model; original positions remain in inputs. Contacts are not chemical bonds.' } };
    }
    const projection = parent!.artifact!.value as any;
    const output = calculateFirstPartyGNM(projection.input);
    requireD(canonical(output.network.edges) === canonical(projection.edges), 'GNM contact graph mismatch');
    return { value: { source: record.source, projectionSHA256: parent!.artifact!.sha256, result: output },
      receipt: { method, methodContractSHA256, inputSHA256: parent!.artifact!.sha256, interpretation: 'Relative uncalibrated model quantities only; no physical dynamics or transport.' } };
  }, signal);
  issued.add(result);
  return result;
}
const projectId = 'chain-d-study';
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
export async function exportChainDProject(result: Awaited<ReturnType<typeof runChainD>>) {
  requireD(issued.has(result), 'native result not issued');
  const evidence = { kind: 'chain-d-native', result };
  const source = canonical(result.inputs.record), inputs = { definition: result.definition, inputsSHA256: result.inputsSHA256 };
  const doc: ProjectDocument = { source: { documentId: 'chain-d-source', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: copy(inputs) as any, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {},
    authoredRecords: [{ ...copy(evidence), sha256: await hash(evidence) }] as any, preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create(projectId, 'Declared relative network', doc);
  return store.export(projectId);
}
/** Inert integrity and lineage inspection. Does not run the projection or GNM. */
export async function reopenChainDProject(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const project = await validatePortableProject(text, store.services);
  requireD(project.id === projectId, 'foreign project');
  let result: any;
  await store.import(text, projectId, async envelope => {
    const doc = envelope.revisions.at(-1)!.document;
    requireD(doc.authoredRecords.length === 1, 'one evidence record required');
    const record = doc.authoredRecords[0]; exact(record, ['kind','result','sha256']);
    const { sha256, ...body } = record;
    requireD(body.kind === 'chain-d-native' && await hash(body) === sha256, 'evidence digest mismatch');
    result = body.result;
    exact(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
    exact(result.inputs, ['record']);
    const input = await validateRecord(result.inputs.record), planned = planDefinition(result.definition);
    requireD(result.schemaVersion === 1 && result.executionKind === 'native' && await hash(result.inputs) === result.inputsSHA256 &&
      await hash(result.definition) === result.definitionSHA256 && doc.source.source === canonical(input) &&
      doc.input.schemaId === 'urn:crystal:v1:JsonRecord' && doc.input.schemaVersion === '1.0.0' &&
      doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({ definition: result.definition, inputsSHA256: result.inputsSHA256 }) &&
      Array.isArray(result.results) && result.results.length === planned.order.length &&
      Array.isArray(result.outputs) && result.outputs.length === planned.definition.outputs.length, 'execution binding mismatch');
    for (const [index, node] of result.results.entries()) {
      requireD(node.id === planned.order[index] && ['succeeded','failed','cancelled','timed-out','skipped'].includes(node.status), 'node identity mismatch');
      if (node.status === 'succeeded') {
        const definition = planned.definition.nodes.find(item => item.id === node.id)!;
        const method = chainDOperators[definition.operator as keyof typeof chainDOperators].method;
        requireD(node.artifact && node.receipt?.method === method &&
          node.receipt.methodContractSHA256 === await hash(chainDMethodContracts[definition.operator as keyof typeof chainDMethodContracts]) &&
          await hash(node.artifact.value) === node.artifact.sha256, 'artifact or method mismatch');
        if ('node' in definition.binding) {
          const parentId = definition.binding.node, parent = result.results.find((item: any) => item.id === parentId);
          requireD(parent?.status === 'succeeded' && node.receipt.inputSHA256 === parent.artifact.sha256 &&
            node.artifact.value.projectionSHA256 === parent.artifact.sha256, 'input binding mismatch');
          const projection = parent.artifact.value, value = node.artifact.value;
          requireD(canonical(value.source) === canonical(input.source) &&
            canonical(value.result.network.nodeCoordinatesAngstrom) === canonical(projection.input.coordinatesAngstrom) &&
            canonical(value.result.network.edges) === canonical(projection.edges) &&
            value.result.provenance.cutoffAngstrom === projection.input.cutoffAngstrom &&
            value.result.provenance.selectedPositiveModeCount === projection.input.modeCount, 'model projection mismatch');
        } else {
          const projection = node.artifact.value, parameters = contactParameters(definition.parameters);
          const mapping = parameters.siteIds.map((id: string, modelIndex: number) => ({
            sourceId: id, sourceIndex: input.sites.findIndex(site => site.id === id), modelIndex
          }));
          requireD(mapping.every((entry: { sourceIndex: number }) => entry.sourceIndex >= 0) &&
            canonical(node.receipt.source) === canonical(input.source) && node.receipt.inputSHA256 === await hash(input) &&
            canonical(projection.source) === canonical(input.source) &&
            canonical(projection.mapping) === canonical(mapping) && canonical(node.receipt.mapping) === canonical(mapping) &&
            projection.frame === input.frame && projection.coordinateUnits === input.coordinateUnits &&
            projection.contactRule === parameters.contactRule && projection.input.cutoffAngstrom === parameters.cutoffAngstrom &&
            projection.input.modeCount === parameters.modeCount &&
            canonical(projection.input.coordinatesAngstrom) === canonical(mapping.map((entry: { sourceIndex: number }) => input.sites[entry.sourceIndex].position)),
            'source projection mismatch');
          requireD(Array.isArray(projection.edges) && projection.edges.length <= mapping.length * (mapping.length - 1) / 2 &&
            projection.edges.every((edge: unknown, i: number) => Array.isArray(edge) && edge.length === 2 &&
              Number.isSafeInteger(edge[0]) && Number.isSafeInteger(edge[1]) && edge[0] >= 0 &&
              edge[0] < edge[1] && edge[1] < mapping.length &&
              (i === 0 || projection.edges[i - 1][0] < edge[0] ||
                (projection.edges[i - 1][0] === edge[0] && projection.edges[i - 1][1] < edge[1]))), 'invalid contact edge mapping');
        }
      } else {
        const definition = planned.definition.nodes.find(item => item.id === node.id)!;
        const parentId = 'node' in definition.binding ? definition.binding.node : null;
        const parent = parentId ? result.results.find((item: any) => item.id === parentId) : undefined;
        validateUnsuccessfulChainNode(node, parent);
      }
    }
    for (const [index, output] of result.outputs.entries()) requireD(output.id === planned.definition.outputs[index] &&
      result.results.some((node: unknown) => canonical(node) === canonical(output)), 'output binding mismatch');
  });
  requireD(result, 'missing result');
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, result: copy(result) });
}
