import { inspectJson } from '../../contracts/src/json.ts';
import { validatePhase, validateSpecimen } from '../../core/src/structures.ts';
import { assessThermalSubstrate } from '../../applications/src/thermal-substrate.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

export type SyntheticThermalCase = 'reference' | 'strength-required' | 'elastic-not-thermal' | 'wrong-form' | 'bounds-required' | 'missing-thermal';
export interface SyntheticThermalToken { readonly kind: 'native-synthetic-thermal-case' }
export const syntheticThermalCases: readonly SyntheticThermalCase[] = Object.freeze([
  'reference','strength-required','elastic-not-thermal','wrong-form','bounds-required','missing-thermal',
]);
const tokens = new WeakMap<object, SyntheticThermalCase>();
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
export async function runSyntheticThermal(token: SyntheticThermalToken, signal?: AbortSignal) {
  const name = token && tokens.get(token); if (!name) fail('HANDLE_INVALID');
  const bundle = await makeBundle(name);
  inspectJson(bundle, { maxBytes: 65536, maxDepth: 24, maxNodes: 2048 });
  const definition: TypedChainDefinition = { schemaVersion: 1, id: 'syntheticThermal',
    nodes: [{ id: 'screen', operator: 'synthetic-thermal@1', parameters: {}, binding: { input: 'bundle' } }],
    outputs: ['screen'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 30000 } };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, key, port) => {
    if (key !== 'bundle' || port !== 'synthetic-thermal-bundle@1') fail('INVALID_PORT');
  });
  const inputs = { bundle };
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  return executePlannedChain(plan, async () => {
    const value = assessThermalSubstrate(bundle.request, ownedCatalogueContracts);
    return { value, receipt: { adapter, method, fixture: name, sourceSHA256: bundle.sourceSHA256,
      inputSHA256: plan.inputsSHA256, outputSHA256: await hash(value), scope: 'synthetic-conditional-screen-only',
      scientificAdmission: false, limitations: ['No validated model, material, strength, device or manufacturing qualification.'] } };
  }, signal);
}
