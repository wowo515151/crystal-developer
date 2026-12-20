import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { inspectOptimadeGeometry } from '../../../dataviewer/crystal/record-geometry.mjs';
import { calculateFirstPartyCellReciprocalPlane } from '../../../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs';
import { validateFirstPartyCellReciprocalPlaneInput } from '../../../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { sha256Text } from './sha256.ts';
import { verifyExternalStructureReference } from '../../data/src/external-periodic-structure.ts';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const hash = (value: unknown) => sha256Text(canonical(value));
function requireE(value: unknown, message: string, code = 'VALIDATION_FAILED'): asserts value {
  if (!value) throw Object.assign(new Error('Chain E: ' + message), { code });
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireE(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'unexpected fields');
}
export const chainEOperators = freezeChain({
  'record-geometry@1': { input: 'declared-xyz-record@1', output: 'periodic-cell-geometry@1', kind: 'transform', method: 'dataviewer-record-geometry@1' },
  'reciprocal-plane@1': { input: 'periodic-cell-geometry@1', output: 'reciprocal-plane-geometry@1', kind: 'operator', method: 'first-party-cell-reciprocal-plane@1' }
} as const);
export interface ChainERecord {
  source: { id: string; representation: 'declared-synthetic-optimade-xyz@1' | 'retained-nomad-normalized-xyz@1'; sha256: string };
  frame: 'cartesian';
  externalReference?: Record<string, unknown>;
  record: { format: 'xyz'; data: string; metadata: { sourceFormat: 'OPTIMADE JSON' | 'NOMAD Graph metadata.optimade'; coordinateUnits: 'angstrom';
    dimensionTypes: number[] | null; latticeVectors: number[][] } };
}
const externalInputs = new WeakSet<object>();
async function buildExternalChainERecord(reference: Record<string, any>, projectId: string): Promise<ChainERecord> {
  inspectJson(reference, { maxBytes: 65536, maxDepth: 20, maxNodes: 2048 });
  requireE(await verifyExternalStructureReference(reference, projectId, sha256Text), 'external reference is invalid or belongs to another project');
  const r = reference.representation;
  requireE(r.siteCount >= 1 && r.siteCount <= 12 && Array.isArray(r.dimensionTypes) && r.dimensionTypes.length === 3 && r.dimensionTypes.every((x: number) => x === 1),
    'complete bounded three-dimensional periodic reference required', 'UNSUPPORTED_CAPABILITY');
  const body = { source: { id: reference.id, representation: 'retained-nomad-normalized-xyz@1' as const }, frame: 'cartesian' as const,
    externalReference: copy(reference), record: { format: 'xyz' as const, data: r.data,
      metadata: { sourceFormat: 'NOMAD Graph metadata.optimade' as const, coordinateUnits: 'angstrom' as const,
        dimensionTypes: copy(r.dimensionTypes), latticeVectors: copy(r.latticeVectors) } } };
  inspectJson(body, { maxBytes: 65536, maxDepth: 20, maxNodes: 2048 });
  return freezeChain({ ...body, source: { ...body.source, sha256: await hash(body) } });
}
/** Prepare only from the selected project's retained reference. The host owns selection. */
export async function prepareExternalChainERecord(reference: Record<string, any>, projectId: string): Promise<ChainERecord> {
  const input = await buildExternalChainERecord(reference, projectId);
  externalInputs.add(input); return input;
}
/** Seal a declared mathematical fixture. The digest establishes content consistency only. */
export async function sealChainERecord(raw: Omit<ChainERecord, 'source'> & { source: Omit<ChainERecord['source'], 'sha256'> }): Promise<ChainERecord> {
  requireE(raw.source.representation === 'declared-synthetic-optimade-xyz@1' && !raw.externalReference, 'only declared synthetic records may be sealed');
  inspectJson(raw, { maxBytes: 65536, maxDepth: 12, maxNodes: 512 });
  const snapshot = copy(raw);
  return freezeChain({ ...snapshot, source: { ...snapshot.source, sha256: await hash(snapshot) } });
}
async function validateRecord(raw: unknown): Promise<ChainERecord> {
  inspectJson(raw, { maxBytes: 65536, maxDepth: 20, maxNodes: 2048 });
  const input = copy(raw) as ChainERecord;
  if (input?.source?.representation === 'retained-nomad-normalized-xyz@1') {
    exact(input, ['source','frame','record','externalReference']);
    const ref = input.externalReference;
    requireE(ref && typeof ref.projectId === 'string', 'external reference missing');
    const expected = await buildExternalChainERecord(ref, ref.projectId);
    requireE(canonical(input) === canonical(expected), 'external source binding mismatch');
    return expected;
  }
  exact(input, ['source','frame','record']); exact(input.source, ['id','representation','sha256']);
  exact(input.record, ['format','data','metadata']);
  exact(input.record.metadata, ['sourceFormat','coordinateUnits','dimensionTypes','latticeVectors']);
  const metadata = input.record.metadata;
  requireE(typeof input.source.id === 'string' && /^synthetic:[A-Za-z0-9_.-]{1,100}$/.test(input.source.id) &&
    input.source.representation === 'declared-synthetic-optimade-xyz@1' && input.frame === 'cartesian' &&
    input.record.format === 'xyz' && metadata.sourceFormat === 'OPTIMADE JSON' &&
    metadata.coordinateUnits === 'angstrom' && typeof input.record.data === 'string' && input.record.data.length <= 8192,
    'declared source, frame or units mismatch');
  const { sha256: _digest, ...source } = input.source;
  requireE(await hash({ ...input, source }) === input.source.sha256, 'source content hash mismatch');
  requireE(Array.isArray(metadata.dimensionTypes) && metadata.dimensionTypes.length === 3 &&
    metadata.dimensionTypes.every(axis => axis === 1), 'explicit three-dimensional periodic lattice axes required', 'UNSUPPORTED_CAPABILITY');
  return freezeChain(input);
}
export function chainEDefinition(millerIndices: number[]): TypedChainDefinition {
  return { schemaVersion: 1, id: 'chainE', nodes: [
    { id: 'geometry', operator: 'record-geometry@1', parameters: {}, binding: { input: 'record' } },
    { id: 'plane', operator: 'reciprocal-plane@1', parameters: { millerIndices,
      reciprocalConvention: 'A^-T-no-2pi', reciprocalUnits: 'inverse-angstrom' }, binding: { node: 'geometry', port: 'result' } }
  ], outputs: ['plane'], limits: { maxNodes: 2, concurrency: 2, timeoutMs: 1000, runTimeoutMs: 5000 } };
}
function planDefinition(raw: unknown) {
  inspectJson(raw, { maxBytes: 32768, maxDepth: 12, maxNodes: 1024 });
  const definition = copy(raw) as TypedChainDefinition;
  exact(definition, ['schemaVersion','id','nodes','outputs','limits']);
  exact(definition.limits, ['maxNodes','concurrency','timeoutMs','runTimeoutMs']);
  const { maxNodes, concurrency, timeoutMs, runTimeoutMs } = definition.limits;
  requireE(definition.schemaVersion === 1 && typeof definition.id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(definition.id) &&
    Number.isSafeInteger(maxNodes) && maxNodes >= 1 && maxNodes <= 16 &&
    Number.isSafeInteger(concurrency) && concurrency >= 1 && concurrency <= 4 &&
    Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 30000 &&
    Number.isSafeInteger(runTimeoutMs) && runTimeoutMs >= 1 && runTimeoutMs <= 60000 &&
    Array.isArray(definition.nodes) && definition.nodes.length > 0 && definition.nodes.length <= maxNodes &&
    Array.isArray(definition.outputs), 'invalid definition or limits');
  for (const node of definition.nodes) {
    exact(node, ['id','operator','parameters','binding']);
    requireE(Object.hasOwn(chainEOperators, node.operator), 'unknown operator');
    if (node.operator === 'record-geometry@1') exact(node.parameters, []);
    else {
      exact(node.parameters, ['millerIndices','reciprocalConvention','reciprocalUnits']);
      requireE(node.parameters.reciprocalConvention === 'A^-T-no-2pi' && node.parameters.reciprocalUnits === 'inverse-angstrom',
        'unsupported reciprocal convention or units', 'UNSUPPORTED_CAPABILITY');
    }
  }
  const order = orderTypedChain(definition.nodes, definition.outputs, chainEOperators, (_node, input, port) => {
    requireE(input === 'record' && port === 'declared-xyz-record@1', 'incompatible input port');
  });
  return { definition, order };
}
const issued = new WeakSet<object>();
/** Execute the fixed native operators. Display geometry is never fed back into the calculation. */
export async function runChainE(rawDefinition: unknown, rawRecord: unknown, signal?: AbortSignal) {
  const { definition, order } = planDefinition(rawDefinition);
  if ((rawRecord as ChainERecord | null)?.source?.representation === 'retained-nomad-normalized-xyz@1')
    requireE(typeof rawRecord === 'object' && rawRecord !== null && externalInputs.has(rawRecord), 'external input was not prepared by the native host');
  const record = await validateRecord(rawRecord), inputs = { record };
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  const result = await executePlannedChain(plan, async (node, parent) => {
    const method = chainEOperators[node.operator as keyof typeof chainEOperators].method;
    if (node.operator === 'record-geometry@1') {
      const metadata = record.record.metadata;
      const lines = record.record.data.trimEnd().split(/\r?\n/);
      const count = Number(lines[0]);
      requireE(/^\d+$/.test(lines[0]) && Number.isSafeInteger(count) && count >= 1 && count <= 12 && lines.length === count + 2,
        'bounded complete XYZ record required');
      const inspected = inspectOptimadeGeometry(record.record);
      requireE(inspected?.structure && !inspected.error, inspected?.error ?? 'record geometry unavailable');
      const structure = inspected.structure;
      requireE(structure.sites.length === count && structure.dimensionTypes?.every((axis: number) => axis === 1),
        'site deduplication or missing periodic axes prevents one-to-one mapping', 'UNSUPPORTED_CAPABILITY');
      const vectors = structure.cell.vectors;
      const sites = structure.sites.map((site: any, index: number) => ({ label: 'site-' + (index + 1), fractionalCoordinates: site.fractional }));
      const mapping = structure.sites.map((site: any, index: number) => ({ sourceIndex: index, projectedIndex: index,
        label: 'site-' + (index + 1), element: site.element }));
      const value = { source: record.source, frame: 'fractional-in-source-lattice', lengthUnits: 'angstrom', periodicAxes: [...metadata.dimensionTypes!],
        latticeVectorsAngstrom: { a: vectors[0], b: vectors[1], c: vectors[2] }, fractionalSites: sites, siteMapping: mapping };
      return { value, receipt: { method, source: record.source, inputSHA256: await hash(record),
        mapping, informationLoss: 'Periodic fractional coordinates may be wrapped into [0,1); original Cartesian XYZ remains in inputs. No symmetry or display expansion.' } };
    }
    const geometry = parent!.artifact!.value as any;
    const projected = validateFirstPartyCellReciprocalPlaneInput({ latticeVectorsAngstrom: geometry.latticeVectorsAngstrom,
      fractionalSites: geometry.fractionalSites, millerIndices: node.parameters.millerIndices });
    const plane = calculateFirstPartyCellReciprocalPlane(projected);
    return { value: { source: record.source, geometrySHA256: parent!.artifact!.sha256, plane },
      receipt: { method, inputSHA256: parent!.artifact!.sha256, convention: node.parameters.reciprocalConvention,
        reciprocalUnits: node.parameters.reciprocalUnits, informationLoss: 'Plane geometry only. Display corners and normal indicator are not source sites or physical measurements.' } };
  }, signal);
  issued.add(result);
  return result;
}
const projectId = 'chain-e-study';
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
export async function exportChainEProject(result: Awaited<ReturnType<typeof runChainE>>) {
  requireE(issued.has(result), 'native result not issued');
  const evidence = { kind: 'chain-e-native', result };
  const source = canonical(result.inputs.record), inputs = { definition: result.definition, inputsSHA256: result.inputsSHA256 };
  const doc: ProjectDocument = { source: { documentId: 'chain-e-source', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: copy(inputs) as any, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {},
    authoredRecords: [{ ...copy(evidence), sha256: await hash(evidence) }] as any, preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create(projectId, 'Declared reciprocal geometry', doc);
  return store.export(projectId);
}
/** Inspect a portable result without running geometry or granting native authority. */
export async function reopenChainEProject(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const project = await validatePortableProject(text, store.services);
  requireE(project.id === projectId, 'foreign project');
  let result: any;
  await store.import(text, projectId, async envelope => {
    const doc = envelope.revisions.at(-1)!.document;
    requireE(doc.authoredRecords.length === 1, 'one evidence record required');
    const record = doc.authoredRecords[0]; exact(record, ['kind','result','sha256']);
    const { sha256, ...body } = record;
    requireE(body.kind === 'chain-e-native' && await hash(body) === sha256, 'evidence digest mismatch');
    result = body.result as any;
    exact(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
    exact(result.inputs, ['record']);
    const input = await validateRecord(result.inputs.record);
    const planned = planDefinition(result.definition);
    requireE(result.schemaVersion === 1 && result.executionKind === 'native' && await hash(result.inputs) === result.inputsSHA256 &&
      await hash(result.definition) === result.definitionSHA256 && doc.source.source === canonical(input) &&
      doc.input.schemaId === 'urn:crystal:v1:JsonRecord' && doc.input.schemaVersion === '1.0.0' &&
      doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({ definition: result.definition, inputsSHA256: result.inputsSHA256 }) &&
      Array.isArray(result.results) && result.results.length === planned.order.length &&
      Array.isArray(result.outputs) && result.outputs.length === planned.definition.outputs.length, 'execution binding mismatch');
    for (const [index, node] of result.results.entries()) {
      requireE(node.id === planned.order[index] && ['succeeded','failed','cancelled','timed-out','skipped'].includes(node.status), 'node identity mismatch');
      if (node.status === 'succeeded') {
        const definition = planned.definition.nodes.find(item => item.id === node.id)!;
        const method = chainEOperators[definition.operator as keyof typeof chainEOperators].method;
        requireE(node.artifact && node.receipt?.method === method && await hash(node.artifact.value) === node.artifact.sha256, 'artifact or method mismatch');
        if ('node' in definition.binding) {
          const parentId = definition.binding.node, parent = result.results.find((item: any) => item.id === parentId);
          requireE(parent?.status === 'succeeded' && node.receipt.inputSHA256 === parent.artifact.sha256, 'input binding mismatch');
        } else requireE(canonical(node.receipt.source) === canonical(input.source) &&
          node.receipt.inputSHA256 === await hash(input), 'source binding mismatch');
      } else {
        const definition = planned.definition.nodes.find(item => item.id === node.id)!;
        const parentId = 'node' in definition.binding ? definition.binding.node : null;
        const parent = parentId ? result.results.find((item: any) => item.id === parentId) : undefined;
        validateUnsuccessfulChainNode(node, parent);
      }
    }
    for (const [index, output] of result.outputs.entries()) requireE(output.id === planned.definition.outputs[index] &&
      result.results.some((node: unknown) => canonical(node) === canonical(output)), 'output binding mismatch');
  });
  requireE(result, 'missing result');
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, result: copy(result) });
}
