import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { executePlannedChain, freezeChain, orderTypedChain, type TypedChainDefinition } from '../../chains/src/chain-executor.ts';
import { calculateFirstPartyCellReciprocalPlane } from '../../../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs';
import { validateFirstPartyCellReciprocalPlaneInput } from '../../../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';
import { projectVerifiedRetainedGeometry } from './retained-geometry-projection.ts';
import type { NativeCatalogue } from '../../data/src/catalogue.ts';

const method = 'first-party-cell-reciprocal-plane@1';
// Match the established bounded graph output ceilings for this fixed single step.
const outputBounds = Object.freeze({ maxArtifactBytes: 262144, maxTotalArtifactBytes: 1048576, maxArtifactDepth: 20 });
const operators = Object.freeze({ 'reciprocal-plane@1': {
  input: 'periodic-cell-geometry@1', output: 'reciprocal-plane-geometry@1', kind: 'operator', method
} });
const hash = (value: unknown) => sha256Text(canonical(value));
function fail(code: string): never { throw Object.assign(Error('Retained reciprocal plane unavailable'), { code }); }
function active(signal?: AbortSignal) { if (signal?.aborted) fail('CANCELLED'); }

/** Application-free, fixed-source single-step execution using the shared scheduler. */
export async function executeVerifiedRetainedReciprocalPlane(catalogue: NativeCatalogue, request: unknown, signal?: AbortSignal) {
  active(signal);
  inspectJson(request, { maxBytes: 2048, maxDepth: 4, maxNodes: 12 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const r = request as Record<string, unknown>;
  if (Object.keys(r).sort().join(',') !== 'millerIndices,structureId' || typeof r.structureId !== 'string'
    || !Array.isArray(r.millerIndices)) fail('VALIDATION_FAILED');
  const indices = [...r.millerIndices] as number[];
  const projection = await projectVerifiedRetainedGeometry(catalogue, { structureIds: [r.structureId], millerIndices: indices }, signal);
  active(signal);
  const selected = projection.entries[0] as { status: string; reason?: string; operatorInput?: unknown; bindingSHA256?: string };
  if (selected.status === 'missing') fail('NOT_FOUND');
  if (selected.status !== 'projected' || !selected.operatorInput || !selected.bindingSHA256) fail('UNSUPPORTED_CAPABILITY');
  const input = validateFirstPartyCellReciprocalPlaneInput(selected.operatorInput);
  const definition: TypedChainDefinition = { schemaVersion: 1, id: 'retainedPlane',
    nodes: [{ id: 'plane', operator: 'reciprocal-plane@1', binding: { input: 'geometry' },
      parameters: { millerIndices: indices, reciprocalConvention: 'A^-T-no-2pi', reciprocalUnits: 'inverse-angstrom' } }],
    outputs: ['plane'], limits: { maxNodes: 1, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } };
  const order = orderTypedChain(definition.nodes, definition.outputs, operators, (_node, name, port) => {
    if (name !== 'geometry' || port !== 'periodic-cell-geometry@1') fail('VALIDATION_FAILED');
  });
  const inputs = { projection: selected };
  const plan = freezeChain({ definition, inputs, order, definitionSHA256: await hash(definition), inputsSHA256: await hash(inputs) });
  active(signal);
  const result = await executePlannedChain(plan, async (_node, _parent, taskSignal) => {
    active(taskSignal);
    const plane = calculateFirstPartyCellReciprocalPlane(input);
    active(taskSignal);
    return { value: { projectionSHA256: selected.bindingSHA256, plane },
      receipt: { method, inputSHA256: await hash(selected), projectionSHA256: selected.bindingSHA256,
        reciprocalConvention: 'A^-T-no-2pi', reciprocalUnits: 'inverse-angstrom',
        scope: 'cell-plane-geometry-only' } };
  }, signal, undefined, outputBounds);
  active(signal);
  if (result.outputs[0].status !== 'succeeded') fail(result.outputs[0].code ?? 'OPERATOR_FAILED');
  return { scope: 'retained-source-cell-plane-geometry', operatorExecution: 'completed', method,
    measuredPropertyInheritance: false, result };
}
