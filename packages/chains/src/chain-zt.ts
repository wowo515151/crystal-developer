import { inspectJson } from '../../contracts/src/json.ts';
import { deriveZT, ztMethod } from '../../core/src/derive.ts';
import { validatePropertyRecord } from '../../core/src/properties.ts';
import { createOwnedProjectStore, ownedCatalogueContracts, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { sha256Text } from './sha256.ts';

/** Finite, code-owned synthetic cases only. No imported record can mint a case. */
export type SyntheticZTCase = 'reference' | 'thermal-boundary' | 'phase-mismatch' | 'temperature-mismatch';
export interface SyntheticZTToken { readonly kind: 'native-synthetic-zt-case' }
const cases = new WeakMap<object, ReturnType<typeof makeInputs>>();
const issued = new WeakSet<object>();
export const syntheticZTCases: readonly SyntheticZTCase[] = Object.freeze(['reference', 'thermal-boundary', 'phase-mismatch', 'temperature-mismatch']);
const hash = (value: unknown) => sha256Text(canonical(value));
const method = Object.freeze({ id: 'synthetic-zt-handoff', version: '1' });
const operators = Object.freeze({
  'synthetic-zt@1': Object.freeze({ input: 'synthetic-transport-bundle@1', output: 'synthetic-zt-result@1',
    kind: 'operator', method: 'derive:zt-total-open-circuit@1.0.0' }),
});

function makeInputs(name: SyntheticZTCase) {
  const provenance = (id: string) => ({
    origin: 'synthetic_fixture', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'exact',
    sources: [{ id: 'fixture:source:' + id, url: 'https://example.invalid/synthetic-property',
      originalRecord: 'Hand-authored conformance fixture', snapshotVersion: '1', snapshotHash: '0'.repeat(64),
      license: 'CC0-1.0', retrievedAt: '2026-11-30T12:00:00Z' }],
    methodId: 'fixture:hand-entered', methodVersion: '1', inputIds: [],
    limitations: ['Synthetic numerical fixture; not a measured material'],
  });
  const properties = ['seebeck', 'electrical_conductivity', 'thermal_conductivity'];
  const units = ['uV/K', 'S/m', 'W/(m*K)'], values = [200, 100000, 2];
  const records = properties.map((propertyId, index) => ({
    id: 'fixture:transport:' + index, subject: { kind: 'specimen', id: 'fixture:pellet' }, propertyId, unit: units[index],
    value: { kind: 'scalar', value: { status: 'known', value: values[index] } },
    conditions: { temperature: { value: name === 'temperature-mismatch' && index === 2 ? 501 : 500, unit: 'K' },
      direction: 'synthetic-isotropic-average', tensorConvention: 'scalar-isotropic', doping: 'synthetic-undoped',
      carrierType: 'synthetic-electrons', carrierConcentration: { value: 1e25, unit: '1/m3' },
      form: 'dense-polycrystalline-pellet', measurementMethod: 'synthetic:hand-transport',
      ...(index === 2 ? { contribution: 'total', electricalBoundary: name === 'thermal-boundary' ? 'zero-field' : 'open-circuit' } : {}) },
    method: { id: 'fixture:hand-entered', version: '1' }, uncertainty: { kind: 'unknown', reasons: ['Synthetic fixture'] },
    provenance: provenance(String(index)), applicability: { requiredConditions: [], limitations: ['Synthetic fixture'] },
  }));
  const phase = { id: 'fixture:phase', kind: 'phase', compositionId: 'fixture:composition', formulaLabel: 'Al2O3',
    structureIds: [], label: 'Fictitious phase, not measured alumina', provenance: provenance('phase') };
  const specimen = { id: 'fixture:pellet', kind: 'specimen',
    phaseId: name === 'phase-mismatch' ? 'fixture:other-phase' : phase.id, form: 'dense-polycrystalline-pellet',
    processingHistoryIds: [], conditions: { state: 'solid', transportModel: 'synthetic-fixture' }, provenance: provenance('specimen') };
  return freezeChain({ records, phase, specimen, outputId: 'fixture:zt', fixture: name });
}

/** A host-selected fixture token is process-local and cannot be reconstructed from JSON. */
export function createSyntheticZTCase(name: SyntheticZTCase = 'reference'): SyntheticZTToken {
  if (!syntheticZTCases.includes(name))
    throw Object.assign(new Error('Unknown synthetic ZT case'), { code: 'VALIDATION_FAILED' });
  const token = Object.freeze({ kind: 'native-synthetic-zt-case' as const });
  cases.set(token, makeInputs(name));
  return token;
}

/** Run the existing native derivation on one reviewed synthetic fixture through the shared executor. */
function ztDefinition(): TypedChainDefinition {
  return { schemaVersion: 1, id: 'syntheticZT',
    nodes: [{ id: 'zt', operator: 'synthetic-zt@1', parameters: {}, binding: { input: 'bundle' } }],
    outputs: ['zt'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 30000 } };
}
export async function runSyntheticZT(token: SyntheticZTToken, signal?: AbortSignal) {
  const input = token && cases.get(token);
  if (!input) throw Object.assign(new Error('Native synthetic ZT token required'), { code: 'HANDLE_INVALID' });
  const definition = ztDefinition();
  inspectJson(input, { maxBytes: 65536, maxDepth: 16, maxNodes: 1024 });
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, key, port) => {
    if (key !== 'bundle' || port !== 'synthetic-transport-bundle@1') throw new Error('Invalid ZT input port');
  });
  const inputs = { bundle: input };
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  const run = await executePlannedChain(plan, async () => {
    const result = deriveZT(input.records[0], input.records[1], input.records[2], ownedCatalogueContracts,
      { phase: input.phase, specimen: input.specimen, outputId: input.outputId });
    return { value: result, receipt: { adapter: method, method: ztMethod, inputSHA256: plan.inputsSHA256,
      outputSHA256: await hash(result), fixture: input.fixture, scope: 'synthetic-fixture-only',
      scientificAdmission: false, limitations: ['No measured transport, material qualification or device performance.'] } };
  }, signal);
  issued.add(run);
  return run;
}

type ZTRun = Awaited<ReturnType<typeof runSyntheticZT>>;
const projectId = 'synthetic-zt-study';
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
function requireZT(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid synthetic ZT evidence.'), { code: 'VALIDATION_FAILED' });
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireZT(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
/** Export only an issued result. Serialized data never creates a fixture token. */
export async function exportSyntheticZTProject(result: ZTRun) {
  requireZT(issued.has(result));
  const evidence = { kind: 'synthetic-zt-native', result };
  const source = canonical(result.inputs.bundle), inputs = { definition: result.definition, inputsSHA256: result.inputsSHA256 };
  const document: ProjectDocument = { source: { documentId: 'synthetic-zt-source', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: inputs as any, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {},
    authoredRecords: [{ ...evidence, sha256: await hash(evidence) }] as any, preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create(projectId, 'Synthetic ZT handoff', document);
  return store.export(projectId);
}
/** Inspect bound data only. No derivation, token issuance or source retrieval occurs. */
export async function reopenSyntheticZTProject(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const project = await validatePortableProject(text, store.services);
  requireZT(project.id === projectId);
  let result: any;
  await store.import(text, projectId, async envelope => {
    const doc = envelope.revisions.at(-1)!.document;
    requireZT(doc.authoredRecords.length === 1);
    const record = doc.authoredRecords[0]; fields(record, ['kind','result','sha256']);
    const { sha256, ...body } = record;
    requireZT(body.kind === 'synthetic-zt-native' && await hash(body) === sha256);
    result = body.result;
    fields(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
    fields(result.inputs, ['bundle']);
    const input = result.inputs.bundle, name = input?.fixture as SyntheticZTCase;
    requireZT(syntheticZTCases.includes(name) && canonical(input) === canonical(makeInputs(name)) &&
      result.schemaVersion === 1 && result.executionKind === 'native' && canonical(result.definition) === canonical(ztDefinition()) &&
      await hash(result.definition) === result.definitionSHA256 && await hash(result.inputs) === result.inputsSHA256 &&
      doc.source.source === canonical(input) && doc.input.schemaId === 'urn:crystal:v1:JsonRecord' &&
      doc.input.schemaVersion === '1.0.0' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({ definition: result.definition, inputsSHA256: result.inputsSHA256 }) &&
      Array.isArray(result.results) && result.results.length === 1 && Array.isArray(result.outputs) && result.outputs.length === 1 &&
      canonical(result.outputs[0]) === canonical(result.results[0]));
    const node = result.results[0];
    requireZT(node.id === 'zt' && ['succeeded','failed','cancelled','timed-out','skipped'].includes(node.status));
    if (node.status !== 'succeeded') { validateUnsuccessfulChainNode(node); return; }
    fields(node, ['id','status','artifact','receipt']); fields(node.artifact, ['sha256','value']);
    const value = node.artifact.value, receipt = node.receipt;
    fields(value, value?.status === 'known' ? ['status','record','inputIds','method'] : ['status','reasons','inputIds','method']);
    fields(receipt, ['adapter','method','inputSHA256','outputSHA256','fixture','scope','scientificAdmission','limitations']);
    requireZT(['known','unknown'].includes(value.status) && canonical(value.method) === canonical(ztMethod) &&
      canonical(value.inputIds) === canonical(input.records.map((item: any) => item.id)) &&
      await hash(value) === node.artifact.sha256 && receipt.outputSHA256 === node.artifact.sha256 &&
      receipt.inputSHA256 === result.inputsSHA256 && canonical(receipt.adapter) === canonical(method) &&
      canonical(receipt.method) === canonical(ztMethod) && receipt.fixture === name && receipt.scope === 'synthetic-fixture-only' &&
      receipt.scientificAdmission === false && canonical(receipt.limitations) === canonical(['No measured transport, material qualification or device performance.']));
    if (value.status === 'known') {
      const property = validatePropertyRecord(value.record, ownedCatalogueContracts);
      requireZT(name === 'reference' && property.id === input.outputId && property.propertyId === 'zt' && property.unit === '1' &&
        property.subject.kind === 'specimen' && property.subject.id === input.specimen.id && property.uncertainty.kind === 'unknown' &&
        property.provenance.origin === 'synthetic_fixture' && property.conditions.electricalBoundary === 'open-circuit' &&
        canonical(property.method) === canonical(ztMethod) && property.value.kind === 'scalar' && property.value.value.status === 'known');
    } else {
      const codes: Record<SyntheticZTCase, string | null> = { reference: null, 'thermal-boundary': 'OPEN_CIRCUIT_REQUIRED',
        'phase-mismatch': 'PHASE_MISMATCH', 'temperature-mismatch': 'CONTEXT_MISMATCH' };
      requireZT(codes[name] && Array.isArray(value.reasons) && value.reasons.length > 0 && value.reasons.length <= 32 &&
        value.reasons.every((reason: any) => { fields(reason, ['code','field','message']); return typeof reason.code === 'string' &&
          typeof reason.field === 'string' && typeof reason.message === 'string' && reason.message.length <= 2048; }) &&
        value.reasons.some((reason: any) => reason.code === codes[name]));
    }
  });
  requireZT(result);
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, result: result as ZTRun });
}
