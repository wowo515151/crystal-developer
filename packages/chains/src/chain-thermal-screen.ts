import { inspectJson } from '../../contracts/src/json.ts';
import { validatePhase, validateSpecimen } from '../../core/src/structures.ts';
import { assessThermalSubstrate } from '../../applications/src/thermal-substrate.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { validateUnsuccessfulChainNode } from './chain-outcome.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

export type SyntheticThermalCase = 'reference' | 'strength-required' | 'elastic-not-thermal' | 'wrong-form' | 'bounds-required' | 'missing-thermal';
export interface SyntheticThermalToken { readonly kind: 'native-synthetic-thermal-case' }
export const syntheticThermalCases: readonly SyntheticThermalCase[] = Object.freeze([
  'reference','strength-required','elastic-not-thermal','wrong-form','bounds-required','missing-thermal',
]);
const tokens = new WeakMap<object, SyntheticThermalCase>();
const issued = new WeakSet<object>();
const hash = (value: unknown) => sha256Text(canonical(value));
const adapter = { id: 'synthetic-thermal-handoff', version: '1' };
const method = 'declared-thermal-substrate-screen-v1';
const operators = { 'synthetic-thermal@1': { input: 'synthetic-thermal-bundle@1', output: 'synthetic-thermal-result@1', kind: 'operator', method } };
function fail(code: string): never { throw Object.assign(new Error('Synthetic thermal handoff rejected.'), { code }); }

export function createSyntheticThermalCase(name: SyntheticThermalCase = 'reference'): SyntheticThermalToken {
  if (!syntheticThermalCases.includes(name)) fail('VALIDATION_FAILED');
  const token = Object.freeze({ kind: 'native-synthetic-thermal-case' as const });
  tokens.set(token, name); return token;
}
async function makeBundle(name: SyntheticThermalCase) {
  const source = { id: 'fixture:thermal-source', version: '1', fixture: name, phaseId: 'fixture:thermal-phase',
    specimenId: 'fixture:thermal-specimen', form: 'dense-polycrystalline-pellet', temperatureK: 300,
    totalConductivity: 20, electricalConductivity: 1e-8, thicknessM: 0.02, areaM2: 0.02 };
  const sourceSHA256 = await hash(source);
  const provenance = { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'exact',
    sources: [{ id: source.id, url: 'https://example.invalid/synthetic-thermal', originalRecord: 'Hand-authored synthetic fixture',
      snapshotVersion: '1', snapshotHash: sourceSHA256, license: 'CC0-1.0', retrievedAt: '2026-11-30T12:00:00Z' }],
    methodId: 'fixture:thermal-source', methodVersion: '1', inputIds: [], limitations: ['Synthetic declared inputs only.'] };
  const phase = validatePhase({ id: source.phaseId, kind: 'phase', compositionId: 'fixture:thermal-composition',
    formulaLabel: 'Synthetic', structureIds: [], label: 'Fictitious thermal phase', provenance }, ownedCatalogueContracts);
  const specimen = validateSpecimen({ id: source.specimenId, kind: 'specimen', phaseId: phase.id,
    form: source.form, processingHistoryIds: [], conditions: { state: 'solid' }, provenance }, ownedCatalogueContracts);
  if (specimen.phaseId !== phase.id) fail('PHASE_MISMATCH');
  const subject = { kind: 'specimen', id: specimen.id };
  const common = { temperature: { value: source.temperatureK, unit: 'K' }, direction: 'z',
    tensorConvention: 'Cartesian specimen axes', form: specimen.form };
  const thermal = { ...common, contribution: 'total', measurementMethod: 'synthetic:thermal' };
  const electrical = { ...common, doping: 'declared-undoped', carrierType: 'declared-insulating',
    carrierConcentration: { value: 0, unit: '1/m3' }, measurementMethod: 'synthetic:electrical', electricalBoundary: 'declared DC field' };
  const record = (id: string, propertyId: string, unit: string, value: number, conditions: unknown) => ({
    id, subject, propertyId, unit, conditions, method: { id: source.id, version: source.version },
    value: { kind: 'scalar', value: { status: 'known', value } },
    uncertainty: { kind: 'unknown', reasons: ['Synthetic uncertainty unavailable'] }, provenance,
    applicability: { requiredConditions: [], limitations: ['Synthetic fixture'] } });
  let thermalEvidence: any = record('fixture:k', 'thermal_conductivity', 'W/(m*K)', source.totalConductivity, thermal);
  if (name === 'elastic-not-thermal') thermalEvidence = record('fixture:E', 'elastic_modulus', 'Pa', 150e9, thermal);
  if (name === 'wrong-form') thermalEvidence = { ...thermalEvidence, conditions: { ...thermal, form: 'powder' } };
  const request = { schemaVersion: 1, subject, conditions: common,
    thermal: { conditions: thermal, minimum: { value: 15, unit: 'W/(m*K)' }, evidence: name === 'missing-thermal' ? null : thermalEvidence },
    insulation: { conditions: electrical, maximum: { value: 2e-8, unit: 'S/m' },
      evidence: record('fixture:sigma', 'electrical_conductivity', 'S/m', source.electricalConductivity, electrical) },
    uncertaintyPolicy: name === 'bounds-required' ? 'require-bounds' : 'nominal',
    additionalRequiredGates: name === 'strength-required' ? ['strength'] : [],
    geometry: { subject, form: specimen.form, direction: 'z', thickness: { value: source.thicknessM, unit: 'm' },
      area: { value: source.areaM2, unit: 'm2' } } };
  return freezeChain({ fixture: name, source, sourceSHA256, phase, specimen, request,
    applicability: 'Synthetic dense specimen only; no porosity correction or equilibrium density inference.' });
}
function definition(): TypedChainDefinition {
  return { schemaVersion: 1, id: 'syntheticThermal',
    nodes: [{ id: 'screen', operator: 'synthetic-thermal@1', parameters: {}, binding: { input: 'bundle' } }],
    outputs: ['screen'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 30000 } };
}
const limitations = ['No validated model, material, strength, device or manufacturing qualification.'];
export async function runSyntheticThermal(token: SyntheticThermalToken, signal?: AbortSignal) {
  const name = token && tokens.get(token); if (!name) fail('HANDLE_INVALID');
  const bundle = await makeBundle(name);
  inspectJson(bundle, { maxBytes: 65536, maxDepth: 24, maxNodes: 2048 });
  const def = definition();
  const order = orderTypedChain(def.nodes, def.outputs, operators, (_node, key, port) => {
    if (key !== 'bundle' || port !== 'synthetic-thermal-bundle@1') fail('INVALID_PORT');
  });
  const inputs = { bundle };
  const plan = freezeChain({ definition: def, inputs, order, definitionSHA256: await hash(def), inputsSHA256: await hash(inputs) });
  const run = await executePlannedChain(plan, async () => {
    const value = assessThermalSubstrate(bundle.request, ownedCatalogueContracts);
    return { value, receipt: { adapter, method, fixture: name, sourceSHA256: bundle.sourceSHA256,
      inputSHA256: plan.inputsSHA256, outputSHA256: await hash(value), scope: 'synthetic-conditional-screen-only',
      scientificAdmission: false, limitations } };
  }, signal);
  issued.add(run);
  return run;
}

type ThermalRun = Awaited<ReturnType<typeof runSyntheticThermal>>;
const projectId = 'synthetic-thermal-study';
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
function requireEvidence(value: unknown): asserts value { if (!value) fail('VALIDATION_FAILED'); }
function fields(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireEvidence(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

/** Export authority belongs only to results issued by this native runner. */
export async function exportSyntheticThermalProject(result: ThermalRun) {
  requireEvidence(issued.has(result));
  const evidence = { kind: 'synthetic-thermal-native', result };
  const source = canonical(result.inputs.bundle), inputs = { definition: result.definition, inputsSHA256: result.inputsSHA256 };
  const document: ProjectDocument = { source: { documentId: 'synthetic-thermal-source', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: inputs as any, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {},
    authoredRecords: [{ ...evidence, sha256: await hash(evidence) }] as any, preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create(projectId, 'Synthetic thermal handoff', document);
  return store.export(projectId);
}

/** Predeclared fixed-fixture expectations for inert inspection. No service invocation. */
function expectedScreen(name: SyntheticThermalCase, input: unknown) {
  const knownThermal = name === 'reference' || name === 'strength-required' || name === 'bounds-required';
  const bounds = name === 'bounds-required';
  const unknown = (reasons: string[]) => ({ status: 'unknown', reasons, nominal: null, bounds: null });
  const thermal = !knownThermal ? unknown(name === 'missing-thermal' ? ['EVIDENCE_MISSING'] :
    name === 'wrong-form' ? ['conditions.form: Condition differs; no implicit applicability transfer'] :
      ['propertyId: Different physical property','unit: Incompatible dimensions']) :
    { status: bounds ? 'unknown' : 'pass', reasons: bounds ? ['UNCERTAINTY_BOUNDS_MISSING'] : [],
      nominal: { value: 20, unit: 'W/(m*K)' }, bounds: null };
  const insulation = { status: bounds ? 'unknown' : 'pass', reasons: bounds ? ['UNCERTAINTY_BOUNDS_MISSING'] : [],
    nominal: { value: 1e-8, unit: 'S/m' }, bounds: null };
  const additional = name === 'strength-required' ? [{ kind: 'strength', status: 'unknown', reasons: ['NO_SUPPORTED_EVIDENCE_PATH'] }] : [];
  const resistance = knownThermal ?
    { status: 'known', value: 0.049999999999999996, unit: 'K/W', reasons: [] } :
    { status: 'unknown', value: null, unit: 'K/W', reasons: ['COMPATIBLE_TOTAL_CONDUCTIVITY_REQUIRED'] };
  return { schemaVersion: 1, method, evidence: 'conditional-declared-inputs-unverified', input, thermal, insulation, additional,
    status: name === 'reference' ? 'pass' : 'unknown',
    resistance: { ...resistance, approximation: 'one-dimensional-steady-conduction-L-over-kA', uncertainty: 'not-propagated' },
    qualifications: { scientificAdmission: false, electricalBreakdown: false, applicationQualification: false, manufacturingCost: false },
    limitations: ['Electrical conductivity limit is a conditional insulation screen only.',
      'Resistance uses nominal total directional conductivity and uniform one-dimensional geometry.',
      'No contact resistance, spreading, dielectric breakdown, strength, lifetime or device performance is inferred.',
      'Additional requested gates remain unknown until a supported evidence path is supplied.'] };
}

/** Check portable declarations and retained output context without running the screen. */
export async function reopenSyntheticThermalProject(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const project = await validatePortableProject(text, store.services);
  requireEvidence(project.id === projectId);
  let result: any;
  await store.import(text, projectId, async envelope => {
    const doc = envelope.revisions.at(-1)!.document;
    requireEvidence(doc.authoredRecords.length === 1);
    const record = doc.authoredRecords[0]; fields(record, ['kind','result','sha256']);
    const { sha256, ...body } = record;
    requireEvidence(body.kind === 'synthetic-thermal-native' && await hash(body) === sha256);
    result = body.result;
    fields(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
    fields(result.inputs, ['bundle']);
    const bundle = result.inputs.bundle, name = bundle?.fixture as SyntheticThermalCase;
    requireEvidence(syntheticThermalCases.includes(name));
    // Reconstruct only code-owned declarations and check fixed expected output bindings.
    requireEvidence(canonical(bundle) === canonical(await makeBundle(name)) &&
      result.schemaVersion === 1 && result.executionKind === 'native' && canonical(result.definition) === canonical(definition()) &&
      await hash(result.definition) === result.definitionSHA256 && await hash(result.inputs) === result.inputsSHA256 &&
      doc.source.source === canonical(bundle) && doc.input.schemaId === 'urn:crystal:v1:JsonRecord' &&
      doc.input.schemaVersion === '1.0.0' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      canonical(doc.input.inputs) === canonical({ definition: result.definition, inputsSHA256: result.inputsSHA256 }) &&
      Array.isArray(result.results) && result.results.length === 1 && Array.isArray(result.outputs) &&
      canonical(result.outputs) === canonical(result.results));
    const node = result.results[0];
    requireEvidence(node.id === 'screen');
    if (node.status !== 'succeeded') { validateUnsuccessfulChainNode(node); return; }
    fields(node, ['id','status','artifact','receipt']); fields(node.artifact, ['sha256','value']);
    fields(node.receipt, ['adapter','method','fixture','sourceSHA256','inputSHA256','outputSHA256','scope','scientificAdmission','limitations']);
    const receipt = node.receipt, value = node.artifact.value;
    requireEvidence(canonical(value) === canonical(expectedScreen(name, bundle.request)) &&
      await hash(value) === node.artifact.sha256 && receipt.outputSHA256 === node.artifact.sha256 &&
      canonical(receipt.adapter) === canonical(adapter) && receipt.method === method && receipt.fixture === name &&
      receipt.sourceSHA256 === bundle.sourceSHA256 && receipt.inputSHA256 === result.inputsSHA256 &&
      receipt.scope === 'synthetic-conditional-screen-only' && receipt.scientificAdmission === false &&
      canonical(receipt.limitations) === canonical(limitations));
  });
  requireEvidence(result);
  return freezeChain({ trust: 'integrity-checked-untrusted' as const, result: result as ThermalRun });
}
