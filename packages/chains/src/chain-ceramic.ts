import { inspectJson } from '../../contracts/src/json.ts';
import { validatePhase, validateSpecimen } from '../../core/src/structures.ts';
import { ceramicStaticTreatment, deriveEquilibriumDensity, deriveIsotropicElasticity } from '../../ceramics/src/elastic.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

/** Synthetic declarations only. No imported record or model can mint a token. */
export type SyntheticCeramicCase = 'reference' | 'unrelaxed-volume' | 'shear-context-mismatch' | 'phase-mismatch' | 'invalid-unit';
export interface SyntheticCeramicToken { readonly kind: 'native-synthetic-ceramic-case' }
export const syntheticCeramicCases: readonly SyntheticCeramicCase[] = Object.freeze([
  'reference', 'unrelaxed-volume', 'shear-context-mismatch', 'phase-mismatch', 'invalid-unit',
]);
const tokens = new WeakMap<object, SyntheticCeramicCase>();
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
  return executePlannedChain(plan, async (node, parent) => {
    let value: unknown;
    if (node.id === 'density') {
      value = await deriveEquilibriumDensity({ schemaVersion: 1, massPerAtom: bundle.mass, equilibriumVolume: bundle.volume }, sha256Text);
    } else {
      if (parent?.status !== 'succeeded' || !parent.artifact) fail('DEPENDENCY_FAILED');
      const density = parent.artifact.value as Awaited<ReturnType<typeof deriveEquilibriumDensity>>;
      const result = density.values.density;
      // Preserve the density result's own context and hash. Unknown never becomes zero.
      const term = { id: 'derived:density', version: '1', status: result.status, value: result.value, unit: result.unit,
        context: result.context, provenance: { origin: 'synthetic-fixture', sourceId: density.method,
          sourceVersion: density.version, sourceSHA256: density.outputSHA256 },
        ...(result.status === 'unknown' ? { reasons: result.reasons } : {}) };
      value = await deriveIsotropicElasticity({ schemaVersion: 1, bulk: bundle.bulk, shear: bundle.shear, density: term }, sha256Text);
    }
    return { value, receipt: { adapter: method, method: operators[node.operator as keyof typeof operators].method,
      inputSHA256: plan.inputsSHA256, parentSHA256: parent?.artifact?.sha256 ?? null, outputSHA256: await hash(value),
      fixture: name, scope: 'synthetic-fixture-only', scientificAdmission: false,
      limitations: ['No validated model, strength, porosity correction or material qualification.'] } };
  }, signal);
}
