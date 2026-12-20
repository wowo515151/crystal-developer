import { inspectJson } from '../../contracts/src/json.ts';
import { validatePhase, validateSpecimen } from '../../core/src/structures.ts';
import { ceramicStaticTreatment, deriveEquilibriumDensity, deriveIsotropicElasticity } from '../../ceramics/src/elastic.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { canonical } from '../../imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

/** Synthetic declarations only. No imported record or model can mint a token. */
export type SyntheticCeramicCase = 'reference' | 'unrelaxed-volume' | 'shear-context-mismatch' | 'phase-mismatch' | 'invalid-unit';
export interface SyntheticCeramicToken { readonly kind: 'native-synthetic-ceramic-case' }
export const syntheticCeramicCases: readonly SyntheticCeramicCase[] = Object.freeze([
  'reference', 'unrelaxed-volume', 'shear-context-mismatch', 'phase-mismatch', 'invalid-unit',
]);
const tokens = new WeakMap<object, SyntheticCeramicCase>();
const issued = new WeakSet<object>();
const hash = (value: unknown) => sha256Text(canonical(value));
const method = Object.freeze({ id: 'synthetic-ceramic-handoff', version: '1' });
const operators = Object.freeze({
  'synthetic-density@1': { input: 'synthetic-ceramic-bundle@1', output: 'synthetic-density-result@1',
    kind: 'operator', method: 'equilibrium-density-from-per-atom-mass-volume-v1' },
  'synthetic-elastic@1': { input: 'synthetic-density-result@1', output: 'synthetic-elastic-result@1',
    kind: 'operator', method: 'isotropic-elastic-from-K-G-v1' },
});
function fail(code: string): never {
  throw Object.assign(new Error('Synthetic ceramic handoff rejected.'), { code });
}
function definition(): TypedChainDefinition {
  return { schemaVersion: 1, id: 'syntheticCeramic',
    nodes: [
      { id: 'density', operator: 'synthetic-density@1', parameters: {}, binding: { input: 'bundle' } },
      { id: 'elastic', operator: 'synthetic-elastic@1', parameters: {}, binding: { node: 'density', port: 'result' } },
    ], outputs: ['density', 'elastic'], limits: { maxNodes: 2, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 30000 } };
}
export function createSyntheticCeramicCase(name: SyntheticCeramicCase = 'reference'): SyntheticCeramicToken {
  if (!syntheticCeramicCases.includes(name)) fail('VALIDATION_FAILED');
  const token = Object.freeze({ kind: 'native-synthetic-ceramic-case' as const });
  tokens.set(token, name);
  return token;
}
async function makeBundle(name: SyntheticCeramicCase) {
  // The source declaration is code-owned and hashed before terms are assembled.
  const source = { id: 'fixture:ceramic-source', version: '1', fixture: name,
    origin: 'synthetic-fixture', massKgAtom: 5e-26, volumeA3Atom: 10, bulkPa: 100e9, shearPa: 60e9,
    phaseId: 'fixture:ceramic-phase', specimenId: 'fixture:ceramic-specimen',
    form: 'dense-polycrystalline-pellet', treatment: ceramicStaticTreatment };
  const sourceSHA256 = await hash(source);
  const provenance = { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'exact',
    sources: [{ id: 'fixture:ceramic-source', url: 'https://example.invalid/synthetic-ceramic',
      originalRecord: 'Hand-authored synthetic ceramic fixture', snapshotVersion: '1', snapshotHash: sourceSHA256,
      license: 'CC0-1.0', retrievedAt: '2026-11-30T12:00:00Z' }],
    methodId: 'fixture:ceramic-source', methodVersion: '1', inputIds: [],
    limitations: ['Synthetic arithmetic fixture; no measured material or validated model.'] };
  const phase = validatePhase({ id: source.phaseId, kind: 'phase', compositionId: 'fixture:ceramic-composition',
    formulaLabel: 'Synthetic', structureIds: [], label: 'Fictitious ceramic phase', provenance }, ownedCatalogueContracts);
  const specimen = validateSpecimen({ id: source.specimenId, kind: 'specimen',
    phaseId: name === 'phase-mismatch' ? 'fixture:other-phase' : phase.id, form: source.form,
    processingHistoryIds: [], conditions: { state: 'solid' }, provenance }, ownedCatalogueContracts);
  if (specimen.phaseId !== phase.id) fail('PHASE_MISMATCH');
  const context = { subject: { kind: 'specimen' as const, id: specimen.id },
    method: { id: 'fixture:ceramic-source', version: '1' }, thermodynamic: { kind: ceramicStaticTreatment },
    form: source.form, averaging: 'isotropic' as const };
  const term = (id: string, value: number, unit: string, averaging: 'isotropic' | 'not-applicable') => ({
    id: 'fixture:' + id, version: '1', status: 'known', value, unit,
    context: { ...context, averaging },
    provenance: { origin: 'synthetic-fixture', sourceId: source.id, sourceVersion: source.version, sourceSHA256 },
    uncertainty: { kind: 'unknown' },
  });
  const mass = term('mass', source.massKgAtom, 'kg/atom', 'not-applicable');
  const volume = { ...term('volume', source.volumeA3Atom, 'angstrom^3/atom', 'not-applicable'),
    volumeState: name === 'unrelaxed-volume' ? 'hypothetical-unrelaxed' : 'equilibrium' };
  const bulk = term('bulk', source.bulkPa, name === 'invalid-unit' ? 'GPa' : 'Pa', 'isotropic');
  const shear = term('shear', source.shearPa, 'Pa', 'isotropic');
  if (name === 'shear-context-mismatch') shear.context = { ...shear.context, form: 'other-synthetic-form' };
  return freezeChain({ fixture: name, source, sourceSHA256, phase, specimen, mass, volume, bulk, shear });
}

type Bundle = Awaited<ReturnType<typeof makeBundle>>;
type Density = Awaited<ReturnType<typeof deriveEquilibriumDensity>>;
function elasticInput(bundle: Bundle, density: Density) {
  const result = density.values.density;
  const term = { id: 'derived:density', version: '1', status: result.status, value: result.value, unit: result.unit,
    context: result.context, provenance: { origin: 'synthetic-fixture', sourceId: density.method,
      sourceVersion: density.version, sourceSHA256: density.outputSHA256 },
    ...(result.status === 'unknown' ? { reasons: result.reasons } : {}) };
  return { schemaVersion: 1, bulk: bundle.bulk, shear: bundle.shear, density: term };
}

/** Compose the existing density and elasticity services without accepting imported outputs. */
export async function runSyntheticCeramic(token: SyntheticCeramicToken, signal?: AbortSignal) {
  const name = token && tokens.get(token);
  if (!name) fail('HANDLE_INVALID');
  const bundle = await makeBundle(name);
  const def = definition();
  const order = orderTypedChain(def.nodes, def.outputs, operators, (_node, key, port) => {
    if (key !== 'bundle' || port !== 'synthetic-ceramic-bundle@1') fail('INVALID_PORT');
  });
  inspectJson(bundle, { maxBytes: 65536, maxDepth: 16, maxNodes: 1024 });
  const inputs = { bundle };
  const plan = freezeChain({ definition: def, inputs, order, definitionSHA256: await hash(def), inputsSHA256: await hash(inputs) });
  const run = await executePlannedChain(plan, async (node, parent) => {
    let value: unknown;
    if (node.id === 'density') {
      value = await deriveEquilibriumDensity({ schemaVersion: 1, massPerAtom: bundle.mass, equilibriumVolume: bundle.volume }, sha256Text);
    } else {
      if (parent?.status !== 'succeeded' || !parent.artifact) fail('DEPENDENCY_FAILED');
      const density = parent.artifact.value as Awaited<ReturnType<typeof deriveEquilibriumDensity>>;
      value = await deriveIsotropicElasticity(elasticInput(bundle, density), sha256Text);
    }
    return { value, receipt: { adapter: method, method: operators[node.operator as keyof typeof operators].method,
      inputSHA256: plan.inputsSHA256, parentSHA256: parent?.artifact?.sha256 ?? null, outputSHA256: await hash(value),
      fixture: name, scope: 'synthetic-fixture-only', scientificAdmission: false,
      limitations: ['No validated model, strength, porosity correction or material qualification.'] } };
  }, signal);
  issued.add(run);
  return run;
}
type CeramicRun = Awaited<ReturnType<typeof runSyntheticCeramic>>;
const projectId = 'synthetic-ceramic-study';
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
function requireEvidence(value: unknown): asserts value {
  if (!value) fail('VALIDATION_FAILED');
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireEvidence(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

/** Only results issued by the native runner can be exported as native evidence. */
export async function exportSyntheticCeramicProject(result: CeramicRun) {
  requireEvidence(issued.has(result));
  const evidence = { kind: 'synthetic-ceramic-native', result };
  const source = canonical(result.inputs.bundle), inputs = { definition: result.definition, inputsSHA256: result.inputsSHA256 };
  const document: ProjectDocument = { source: { documentId: 'synthetic-ceramic-source', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: inputs as any, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {},
    authoredRecords: [{ ...evidence, sha256: await hash(evidence) }] as any, preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create(projectId, 'Synthetic ceramic handoff', document);
  return store.export(projectId);
}

/** Inspect portable bindings without running either derivation or issuing a token. */
export async function reopenSyntheticCeramicProject(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const project = await validatePortableProject(text, store.services);
  requireEvidence(project.id === projectId);
  let result: any;
  await store.import(text, projectId, async envelope => {
    const doc = envelope.revisions.at(-1)!.document;
    requireEvidence(doc.authoredRecords.length === 1);
    const record = doc.authoredRecords[0]; fields(record, ['kind','result','sha256']);
    const { sha256, ...body } = record;
    requireEvidence(body.kind === 'synthetic-ceramic-native' && await hash(body) === sha256);
    result = body.result;
    fields(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
    fields(result.inputs, ['bundle']);
    const bundle = result.inputs.bundle, name = bundle?.fixture as SyntheticCeramicCase;
    requireEvidence(syntheticCeramicCases.includes(name) && name !== 'phase-mismatch');
    // Reconstruct declarations only. No token, derivation or imported authority is created.
    requireEvidence(canonical(bundle) === canonical(await makeBundle(name)) &&
      result.schemaVersion === 1 && result.executionKind === 'native' && canonical(result.definition) === canonical(definition()) &&
      await hash(result.definition) === result.definitionSHA256 && await hash(result.inputs) === result.inputsSHA256 &&
      doc.source.source === canonical(bundle) && doc.input.schemaId === 'urn:crystal:v1:JsonRecord' &&
      doc.input.schemaVersion === '1.0.0' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({ definition: result.definition, inputsSHA256: result.inputsSHA256 }) &&
      Array.isArray(result.results) && result.results.length === 2 && Array.isArray(result.outputs) &&
      canonical(result.outputs) === canonical(result.results));
    for (const [index, node] of result.results.entries()) {
      const parent = index ? result.results[0] : undefined;
      requireEvidence(node.id === (index ? 'elastic' : 'density') &&
        ['succeeded','failed','cancelled','timed-out','skipped'].includes(node.status));
      if (node.status !== 'succeeded') { validateUnsuccessfulChainNode(node, parent); continue; }
      fields(node, ['id','status','artifact','receipt']); fields(node.artifact, ['sha256','value']);
      fields(node.receipt, ['adapter','method','inputSHA256','parentSHA256','outputSHA256','fixture','scope','scientificAdmission','limitations']);
      const value = node.artifact.value, receipt = node.receipt;
      fields(value, ['schemaVersion','method','version','evidence','input','inputSHA256','quantitySHA256s','effectiveContextSHA256s',
        'values','numericalErrorBound','experimentalUncertainty','qualifications','limitations','outputSHA256']);
      fields(value.qualifications, ['scientificAdmission','experimentalValidation','productGeometry','productForm','manufacturingCost','strength','porosityCorrection']);
      const { outputSHA256, ...content } = value;
      const expectedMethod = index ? 'isotropic-elastic-from-K-G-v1' : 'equilibrium-density-from-per-atom-mass-volume-v1';
      requireEvidence(!index || parent?.status === 'succeeded' && parent.artifact);
      const expectedInput = index ? elasticInput(bundle, parent.artifact.value) :
        { schemaVersion: 1, massPerAtom: bundle.mass, equilibriumVolume: bundle.volume };
      requireEvidence(value.schemaVersion === 1 && value.method === expectedMethod && value.version === '1.0.0' &&
        value.evidence === 'derived-from-declared-inputs-unverified' && canonical(value.input) === canonical(expectedInput) &&
        value.inputSHA256 === await hash(expectedInput) && outputSHA256 === await hash(content) &&
        value.numericalErrorBound === null && value.experimentalUncertainty === null &&
        Object.values(value.qualifications).every(item => item === false) &&
        await hash(value) === node.artifact.sha256 && receipt.outputSHA256 === node.artifact.sha256 &&
        receipt.inputSHA256 === result.inputsSHA256 && receipt.parentSHA256 === (parent?.artifact?.sha256 ?? null) &&
        canonical(receipt.adapter) === canonical(method) && receipt.method === expectedMethod && receipt.fixture === name &&
        receipt.scope === 'synthetic-fixture-only' && receipt.scientificAdmission === false &&
        canonical(receipt.limitations) === canonical(['No validated model, strength, porosity correction or material qualification.']));
      const roles = index ? ['youngModulus','poissonRatio','specificStiffness'] : ['density'];
      fields(value.values, roles);
      for (const role of roles) {
        const item = value.values[role]; fields(item, ['status','value','unit','context','reasons']);
        const units: Record<string, string> = { density: 'kg/m3', youngModulus: 'Pa', poissonRatio: '1', specificStiffness: 'Pa*m3/kg' };
        requireEvidence(item.unit === units[role] && (item.status === 'known' ? Number.isFinite(item.value) && !!item.context && Array.isArray(item.reasons) :
          item.status === 'unknown' && item.value === null && item.context === null && Array.isArray(item.reasons) && item.reasons.length > 0));
      }
    }
  });
  requireEvidence(result);
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, result: result as CeramicRun });
}
