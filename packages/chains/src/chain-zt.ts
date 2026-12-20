import { inspectJson } from '../../contracts/src/json.ts';
import { deriveZT, ztMethod } from '../../core/src/derive.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { canonical } from '../../imports/src/json.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { sha256Text } from './sha256.ts';

/** Finite, code-owned synthetic cases only. No imported record can mint a case. */
export type SyntheticZTCase = 'reference' | 'thermal-boundary' | 'phase-mismatch' | 'temperature-mismatch';
export interface SyntheticZTToken { readonly kind: 'native-synthetic-zt-case' }
const cases = new WeakMap<object, ReturnType<typeof makeInputs>>();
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
  if (!['reference', 'thermal-boundary', 'phase-mismatch', 'temperature-mismatch'].includes(name))
    throw Object.assign(new Error('Unknown synthetic ZT case'), { code: 'VALIDATION_FAILED' });
  const token = Object.freeze({ kind: 'native-synthetic-zt-case' as const });
  cases.set(token, makeInputs(name));
  return token;
}

/** Run the existing native derivation on one reviewed synthetic fixture through the shared executor. */
export async function runSyntheticZT(token: SyntheticZTToken, signal?: AbortSignal) {
  const input = token && cases.get(token);
  if (!input) throw Object.assign(new Error('Native synthetic ZT token required'), { code: 'HANDLE_INVALID' });
  const definition: TypedChainDefinition = { schemaVersion: 1, id: 'syntheticZT',
    nodes: [{ id: 'zt', operator: 'synthetic-zt@1', parameters: {}, binding: { input: 'bundle' } }],
    outputs: ['zt'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 30000 } };
  inspectJson(input, { maxBytes: 65536, maxDepth: 16, maxNodes: 1024 });
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, key, port) => {
    if (key !== 'bundle' || port !== 'synthetic-transport-bundle@1') throw new Error('Invalid ZT input port');
  });
  const inputs = { bundle: input };
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  return executePlannedChain(plan, async () => {
    const result = deriveZT(input.records[0], input.records[1], input.records[2], ownedCatalogueContracts,
      { phase: input.phase, specimen: input.specimen, outputId: input.outputId });
    return { value: result, receipt: { adapter: method, method: ztMethod, inputSHA256: plan.inputsSHA256,
      outputSHA256: await hash(result), fixture: input.fixture, scope: 'synthetic-fixture-only',
      scientificAdmission: false, limitations: ['No measured transport, material qualification or device performance.'] } };
  }, signal);
}
