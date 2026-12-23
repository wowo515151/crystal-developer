import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';
import { preparePubChemMMFF94GeometryChain, executePubChemMMFF94GeometryChain } from './pubchem-mmff94-geometry-chain.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from './chain-executor.ts';
import { validateFirstPartyGNMInput } from '../../../dataviewer/solvers/adapters/first-party-gnm-contract.mjs';
import { buildFirstPartyGNMContacts, calculateFirstPartyGNM } from '../../../dataviewer/solvers/adapters/first-party-gnm-core.mjs';

const hash = (v: unknown) => sha256Text(canonical(v));
const operators = freezeChain({
  'generated-contacts@1': { input: 'generated-mmff94-geometry@1', output: 'gnm-contacts@1', kind: 'transform', method: 'first-party-gnm-contacts@1' },
  'relative-gnm@1': { input: 'gnm-contacts@1', output: 'relative-gnm-result@1', kind: 'operator', method: 'first-party-gnm@1' }
});
const fail = (code: string) => Object.assign(Error('Generated geometry method is ineligible.'), { code });

/** Eligibility concerns generated coordinates and selected indices only. No execution. */
export async function assessGeneratedGeometryMethods(study: unknown, indices: number[],
  gnm?: { cutoffAngstrom: number; modeCount: number }) {
  const prepared = await preparePubChemMMFF94GeometryChain(study, [0, 1]);
  const points = prepared.geometry.coordinatesAngstrom;
  const valid = Array.isArray(indices) && indices.length >= 2 && new Set(indices).size === indices.length &&
    indices.every(i => Number.isSafeInteger(i) && i >= 0 && i < points.length);
  let gnmReason: string | null = !valid ? 'INVALID_INDICES' : indices.length > 64 ? 'SITE_LIMIT_64' : !gnm ? 'PARAMETERS_REQUIRED' : null;
  if (!gnmReason) {
    try {
      const input = validateFirstPartyGNMInput({ name: 'Generated MMFF94 points', coordinatesAngstrom: indices.map(i => points[i]),
        cutoffAngstrom: gnm!.cutoffAngstrom, modeCount: gnm!.modeCount });
      // The maintained contact adapter checks connectivity without solving modes.
      try { buildFirstPartyGNMContacts(input); } catch { gnmReason = 'CONTACT_GRAPH_DISCONNECTED'; }
    } catch { gnmReason = 'GNM_INPUT_OUTSIDE_PROFILE'; }
  }
  return { studySHA256: prepared.studySHA256, geometrySHA256: prepared.geometry.source.sha256,
    sourcePointCount: points.length, executed: false as const, backend: 'first-party-same-host',
    methods: [
      { id: 'pair-distance-histogram@1', eligible: valid && indices.length <= 32,
        reason: !valid ? 'INVALID_INDICES' : indices.length > 32 ? 'SITE_LIMIT_32' : null,
        units: 'angstrom', maxSelected: 32 },
      { id: 'relative-gnm@1', eligible: gnmReason === null, reason: gnmReason, units: 'angstrom',
        maxSelected: 64, interpretation: 'relative uncalibrated contact-network fluctuations',
        runtimeLimit: 'mode degeneracy and numerical checks remain execution-time conditions' }
    ] };
}

/** Explicit execution. Generated points are not provider atom mappings or chemical bonds. */
export async function runGeneratedGeometryMethod(study: unknown, method: string, indices: number[],
  gnm?: { cutoffAngstrom: number; modeCount: number }, signal?: AbortSignal) {
  const capturedIndices = [...indices], params = gnm && { ...gnm };
  const eligibility = await assessGeneratedGeometryMethods(study, capturedIndices, params);
  const decision = eligibility.methods.find(m => m.id === method);
  if (!decision?.eligible) throw fail(decision?.reason ?? 'UNKNOWN_METHOD');
  if (signal?.aborted) throw fail('CANCELLED');
  if (method === 'pair-distance-histogram@1') return executePubChemMMFF94GeometryChain(study, capturedIndices, signal);
  const prepared = await preparePubChemMMFF94GeometryChain(study, [0, 1]);
  if (prepared.studySHA256 !== eligibility.studySHA256 ||
      prepared.geometry.source.sha256 !== eligibility.geometrySHA256) throw fail('SOURCE_CHANGED');
  const definition: TypedChainDefinition = { schemaVersion: 1, id: 'generatedGnm', nodes: [
    { id: 'contacts', operator: 'generated-contacts@1', parameters: { indices: capturedIndices, ...params }, binding: { input: 'geometry' } },
    { id: 'gnm', operator: 'relative-gnm@1', parameters: {}, binding: { node: 'contacts', port: 'result' } }
  ], outputs: ['gnm'], limits: { maxNodes: 2, concurrency: 1, timeoutMs: 10000, runTimeoutMs: 30000 } };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, input, port) => {
    if (input !== 'geometry' || port !== 'generated-mmff94-geometry@1') throw fail('INPUT_PORT');
  });
  const inputs = { geometry: prepared.geometry };
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  const result = await executePlannedChain(plan, async (node, parent) => {
    if (node.id === 'contacts') {
      const points = capturedIndices.map(i => prepared.geometry.coordinatesAngstrom[i]);
      const contacts = buildFirstPartyGNMContacts({ name: 'Generated MMFF94 points', coordinatesAngstrom: points, ...params });
      const mapping = capturedIndices.map(i => ({ index: i, label: prepared.geometry.siteLabels[i] }));
      return { value: { input: contacts.input, edges: contacts.edges, mapping, source: prepared.geometry.source },
        receipt: { method: operators['generated-contacts@1'].method, studySHA256: prepared.studySHA256,
          geometrySHA256: prepared.geometry.source.sha256, mapping } };
    }
    const projection = parent!.artifact!.value as any;
    const output = calculateFirstPartyGNM(projection.input);
    if (canonical(output.network.edges) !== canonical(projection.edges)) throw fail('CONTACT_MISMATCH');
    return { value: output, receipt: { method: operators['relative-gnm@1'].method,
      inputSHA256: parent!.artifact!.sha256, interpretation: 'Relative uncalibrated fluctuations; contacts are not bonds.' } };
  }, signal);
  return { prepared, eligibility, result, trust: 'caller-unverified', scientificQualification: false };
}
