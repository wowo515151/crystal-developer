import { preparePubChemMMFF94GeometryChain, executePubChemMMFF94GeometryChain } from './pubchem-mmff94-geometry-chain.ts';
import { validateFirstPartyGNMInput } from '../../../dataviewer/solvers/adapters/first-party-gnm-contract.mjs';
import { buildFirstPartyGNMContacts } from '../../../dataviewer/solvers/adapters/first-party-gnm-core.mjs';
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
      { id: 'relative-gnm@1', eligible: false, inputEligible: gnmReason === null,
        reason: gnmReason ?? 'GENERATED_GNM_UNQUALIFIED', status: 'experimental-unavailable', units: 'angstrom',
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
  throw fail('UNKNOWN_METHOD');
}
