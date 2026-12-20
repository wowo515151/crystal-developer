import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { buildFirstPartyGNMContacts, calculateFirstPartyGNM } from '../../../dataviewer/solvers/adapters/first-party-gnm-core.mjs';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
import { projectPubChemCapture, type PubChemCapture } from './chain-a-study.ts';
import { chainDDefinition, chainDOperators, chainDMethodContracts, reopenChainDProject } from './chain-d.ts';
import { executePlannedChain, freezeChain, orderTypedChain } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { sha256Text } from './sha256.ts';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hash = (value: unknown) => sha256Text(canonical(value));
function check(value: unknown, message: string): asserts value {
  if (!value) throw Object.assign(new Error('Acquired Chain D: ' + message), { code: 'VALIDATION_FAILED' });
}
function exact(value: unknown, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'unexpected fields');
}
const projectionVersion = 'pubchem-v2000-sites@1';
const projectionOperator = 'pubchem-contact-projection@1';
const projectionMethod = freezeChain({ input: 'acquired-pubchem-sites@1', output: 'gnm-contact-input@1',
  kind: 'transform', method: 'first-party-pubchem-gnm-contacts@1',
  backend: 'first-party-gnm-core/buildFirstPartyGNMContacts',
  rule: 'validated retained V2000 atom order; undirected distance strictly less than cutoff in angstrom' });
const operators = freezeChain({ [projectionOperator]: projectionMethod,
  'relative-gnm@1': chainDOperators['relative-gnm@1'] });

async function derive(capture: PubChemCapture) {
  inspectJson(capture, { maxBytes: 65536, maxDepth: 8, maxNodes: 256 });
  const retained = copy(capture);
  const geometry = await projectPubChemCapture(retained);
  const body = { source: { id: 'pubchem' + retained.cid, representation: 'retained-pubchem-sdf@1' as const },
    frame: 'cartesian' as const, coordinateUnits: 'angstrom' as const, projectionVersion,
    capture: retained, geometry, sites: geometry.siteLabels.map((id, index) => ({ id, position: geometry.coordinatesAngstrom[index] })) };
  const record = { ...body, source: { ...body.source, sha256: await hash(body) } };
  inspectJson(record, { maxBytes: 65536, maxDepth: 16, maxNodes: 2048 });
  return freezeChain(record);
}
type AcquiredRecord = Awaited<ReturnType<typeof derive>>;
export type PreparedChainDAcquisition = Readonly<{ record: AcquiredRecord }>;
const prepared = new WeakSet<object>(), issued = new WeakSet<object>();

/** Explicit native preparation. Inspection and JSON import never issue this handle. */
export async function prepareChainDAcquisition(capture: PubChemCapture): Promise<PreparedChainDAcquisition> {
  const handle = freezeChain({ record: await derive(capture) });
  prepared.add(handle);
  return handle;
}
function definition(siteIds: string[], cutoff: number, modes: number) {
  check(Array.isArray(siteIds) && siteIds.length >= 2 && siteIds.length <= 32 &&
    new Set(siteIds).size === siteIds.length && siteIds.every(id => typeof id === 'string' && /^[A-Z][a-z]?[1-9]\d?$/.test(id)) &&
    Number.isFinite(cutoff) && cutoff > 0 && cutoff <= 100 &&
    Number.isSafeInteger(modes) && modes >= 1 && modes < siteIds.length, 'invalid selection or limits');
  const value = chainDDefinition([...siteIds], cutoff, modes);
  value.id = 'chainDAcquired'; value.nodes[0].operator = projectionOperator;
  return value;
}
async function plan(raw: AcquiredRecord, ids: string[], cutoff: number, modes: number) {
  const record = raw, inputs = { record }, def = definition(ids, cutoff, modes);
  const order = orderTypedChain(def.nodes, def.outputs, operators, (_node, input, port) => {
    check(input === 'record' && port === 'acquired-pubchem-sites@1', 'incompatible source port');
  });
  check(ids.every(id => record.sites.some(site => site.id === id)), 'unknown source site');
  return freezeChain({ definition: def, inputs, order, definitionSHA256: await hash(def), inputsSHA256: await hash(inputs) });
}
export async function runChainDAcquired(handle: PreparedChainDAcquisition, ids: string[], cutoff: number, modes: number, signal?: AbortSignal) {
  check(prepared.has(handle), 'native prepared handle required');
  const planned = await plan(handle.record, [...ids], cutoff, modes);
  const result = await executePlannedChain(planned, async (node, parent) => {
    if (node.operator === projectionOperator) {
      const record = planned.inputs.record, p = node.parameters;
      const mapping = (p.siteIds as string[]).map((id, modelIndex) => ({
        sourceId: id, sourceIndex: record.sites.findIndex(site => site.id === id), modelIndex }));
      const contacts = buildFirstPartyGNMContacts({ name: 'Declared Chain D',
        coordinatesAngstrom: mapping.map(entry => record.sites[entry.sourceIndex].position),
        cutoffAngstrom: p.cutoffAngstrom, modeCount: p.modeCount });
      return { value: { source: record.source, frame: record.frame, coordinateUnits: record.coordinateUnits,
        projectionVersion, geometrySHA256: record.geometry.source.sha256, mapping,
        contactRule: 'distance-lt-cutoff', input: contacts.input, edges: contacts.edges },
        receipt: { method: projectionMethod.method, methodContractSHA256: await hash(projectionMethod),
          source: record.source, captureTextSHA256: record.capture.sha256, geometrySHA256: record.geometry.source.sha256,
          projectionVersion, inputSHA256: await hash(record), mapping,
          informationLoss: 'Only selected sites and strict-cutoff contacts enter the model; contacts are not chemical bonds.' } };
    }
    check(node.operator === 'relative-gnm@1' && parent?.artifact, 'missing contact input');
    const projection = parent.artifact.value as any, output = calculateFirstPartyGNM(projection.input);
    check(canonical(output.network.edges) === canonical(projection.edges), 'contact graph mismatch');
    return { value: { source: planned.inputs.record.source, projectionSHA256: parent.artifact.sha256, result: output },
      receipt: { method: chainDOperators['relative-gnm@1'].method,
        methodContractSHA256: await hash(chainDMethodContracts['relative-gnm@1']),
        inputSHA256: parent.artifact.sha256, interpretation: 'Relative uncalibrated model quantities only; no physical dynamics or transport.' } };
  }, signal);
  issued.add(result);
  return result;
}
type AcquiredResult = Awaited<ReturnType<typeof runChainDAcquired>>;
const projectId = 'chain-d-study';
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
export async function exportChainDAcquiredProject(result: AcquiredResult) {
  check(issued.has(result), 'native result not issued');
  const evidence = { kind: 'chain-d-acquired-native', result };
  const source = canonical(result.inputs.record), inputs = { definition: result.definition, inputsSHA256: result.inputsSHA256 };
  const doc: ProjectDocument = { source: { documentId: 'chain-d-source', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: copy(inputs) as any, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {},
    authoredRecords: [{ ...copy(evidence), sha256: await hash(evidence) }] as any, preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create(projectId, 'Acquired relative network', doc);
  return store.export(projectId);
}

/** Re-derive the source and check lineage only. No contacts, model, fetch or native handle is issued. */
async function reopenAcquired(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const project = await validatePortableProject(text, store.services);
  check(project.id === projectId, 'foreign project');
  let result: AcquiredResult | undefined;
  await store.import(text, projectId, async envelope => {
    const doc = envelope.revisions.at(-1)!.document, entry = doc.authoredRecords[0] as any;
    check(doc.authoredRecords.length === 1 && entry && Object.keys(entry).length === 3, 'invalid evidence');
    const { sha256, ...body } = entry;
    check(body.kind === 'chain-d-acquired-native' && await hash(body) === sha256, 'evidence digest mismatch');
    const raw = body.result;
    check(raw?.inputs?.record?.capture && Array.isArray(raw.definition?.nodes), 'missing acquired source');
    exact(raw, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
    exact(raw.inputs, ['record']);
    const record = await derive(raw.inputs.record.capture);
    check(canonical(record) === canonical(raw.inputs.record), 'source derivation mismatch');
    const p = raw.definition.nodes[0].parameters;
    const planned = await plan(record, p.siteIds, p.cutoffAngstrom, p.modeCount);
    check(raw.schemaVersion === 1 && raw.executionKind === 'native' && canonical(raw.definition) === canonical(planned.definition) &&
      canonical(raw.inputs) === canonical(planned.inputs) && raw.definitionSHA256 === planned.definitionSHA256 &&
      raw.inputsSHA256 === planned.inputsSHA256 && doc.source.source === canonical(record) &&
      doc.input.schemaId === 'urn:crystal:v1:JsonRecord' && doc.input.schemaVersion === '1.0.0' &&
      doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({ definition: planned.definition, inputsSHA256: planned.inputsSHA256 }) &&
      Array.isArray(raw.results) && raw.results.length === 2 && Array.isArray(raw.outputs) && raw.outputs.length === 1,
      'execution binding mismatch');
    for (const [i, node] of raw.results.entries()) {
      check(node.id === planned.order[i], 'node order mismatch');
      if (node.status !== 'succeeded') { validateUnsuccessfulChainNode(node, i ? raw.results[0] : undefined); continue; }
      exact(node, ['id','status','artifact','receipt']); exact(node.artifact, ['sha256','value']);
      check(node.receipt &&
        await hash(node.artifact.value) === node.artifact.sha256, 'artifact mismatch');
      if (!i) {
        const value = node.artifact.value, receipt = node.receipt;
        exact(value, ['source','frame','coordinateUnits','projectionVersion','geometrySHA256','mapping','contactRule','input','edges']);
        exact(receipt, ['method','methodContractSHA256','source','captureTextSHA256','geometrySHA256','projectionVersion','inputSHA256','mapping','informationLoss']);
        const mapping = p.siteIds.map((id: string, modelIndex: number) => ({
          sourceId: id, sourceIndex: record.sites.findIndex(site => site.id === id), modelIndex }));
        check(receipt.method === projectionMethod.method && receipt.methodContractSHA256 === await hash(projectionMethod) &&
          canonical(receipt.source) === canonical(record.source) && receipt.inputSHA256 === await hash(record) &&
          receipt.captureTextSHA256 === record.capture.sha256 && receipt.geometrySHA256 === record.geometry.source.sha256 &&
          receipt.projectionVersion === projectionVersion && canonical(receipt.mapping) === canonical(mapping) &&
          canonical(value.source) === canonical(record.source) && value.projectionVersion === projectionVersion &&
          value.geometrySHA256 === record.geometry.source.sha256 && canonical(value.mapping) === canonical(mapping) &&
          value.frame === record.frame && value.coordinateUnits === record.coordinateUnits && value.contactRule === 'distance-lt-cutoff' &&
          canonical(value.input) === canonical({ name: 'Declared Chain D', cutoffAngstrom: p.cutoffAngstrom, modeCount: p.modeCount,
            coordinatesAngstrom: mapping.map((m: { sourceIndex: number }) => record.sites[m.sourceIndex].position) }) &&
          receipt.informationLoss === 'Only selected sites and strict-cutoff contacts enter the model; contacts are not chemical bonds.',
          'projection binding mismatch');
        check(Array.isArray(value.edges) && value.edges.length <= mapping.length * (mapping.length - 1) / 2 &&
          value.edges.every((edge: number[], j: number) => Array.isArray(edge) && edge.length === 2 &&
            Number.isSafeInteger(edge[0]) && Number.isSafeInteger(edge[1]) && edge[0] >= 0 && edge[0] < edge[1] &&
            edge[1] < mapping.length && (!j || value.edges[j-1][0] < edge[0] ||
              value.edges[j-1][0] === edge[0] && value.edges[j-1][1] < edge[1])), 'contact mapping mismatch');
      } else {
        const parent = raw.results[0], value = node.artifact.value;
        exact(value, ['source','projectionSHA256','result']);
        exact(node.receipt, ['method','methodContractSHA256','inputSHA256','interpretation']);
        validateSolverResult(value.result);
        check(parent.status === 'succeeded' && node.receipt.method === chainDOperators['relative-gnm@1'].method &&
          node.receipt.methodContractSHA256 === await hash(chainDMethodContracts['relative-gnm@1']) &&
          node.receipt.inputSHA256 === parent.artifact.sha256 && value.projectionSHA256 === parent.artifact.sha256 &&
          canonical(value.source) === canonical(record.source) &&
          canonical(value.result.network.nodeCoordinatesAngstrom) === canonical(parent.artifact.value.input.coordinatesAngstrom) &&
          canonical(value.result.network.edges) === canonical(parent.artifact.value.edges) &&
          value.result.provenance.cutoffAngstrom === p.cutoffAngstrom &&
          value.result.provenance.selectedPositiveModeCount === p.modeCount &&
          node.receipt.interpretation === 'Relative uncalibrated model quantities only; no physical dynamics or transport.', 'model binding mismatch');
      }
    }
    check(canonical(raw.outputs[0]) === canonical(raw.results[1]), 'output mismatch');
    result = freezeChain(copy(raw)) as AcquiredResult;
  });
  check(result, 'missing result');
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, result });
}

/** Select only the inert decoder by bounded document kind. Both decoders validate the entire project. */
export async function reopenAnyChainDProject(text: string) {
  check(typeof text === 'string' && text.length <= 8388608 && new TextEncoder().encode(text).length <= 8388608, 'project exceeds byte limit');
  const raw = JSON.parse(text);
  const kind = raw?.revisions?.at(-1)?.document?.authoredRecords?.[0]?.kind;
  return kind === 'chain-d-acquired-native' ? reopenAcquired(text) : reopenChainDProject(text);
}
