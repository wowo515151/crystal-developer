import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { inspectMaterialsProjectBands } from '../packages/sdk/src/materials-project-bands.mjs';
import { planMultiChainInvalidation } from '../packages/sdk/src/chain-invalidation-native.mjs';

const root = new URL('./', import.meta.url);
const hash = text => createHash('sha256').update(text).digest('hex');

const invalidationDefinition = { schemaVersion: 2, id: 'InspectedBandStudy', nodes: [
  { id: 'Projection', operator: 'MaterialsProjectBandInspectionV1', parameters: {},
    bindings: [{ port: 'request', input: 'projection' }] },
  { id: 'Energy', operator: 'MaterialsProjectBandInspectionV1', parameters: {},
    bindings: [{ port: 'request', input: 'energy' }] },
  { id: 'Pair', operator: 'PairV1', parameters: {}, bindings: [
    { port: 'projection', node: 'Projection', output: 'result' },
    { port: 'energy', node: 'Energy', output: 'result' }
  ] }
], outputs: ['Projection', 'Energy', 'Pair'], limits: { maxNodes: 3, concurrency: 2,
  timeoutMs: 3000, runTimeoutMs: 12000, maxArtifactBytes: 32768, maxTotalArtifactBytes: 65536, maxArtifactDepth: 20 } };

/** Human-readable dependency explanation; validates both inputs, never runs the study graph. */
export async function explainInspectedBandProjectionChange(previousRequest, nextRequest) {
  const [before, after] = await Promise.all([
    inspectMaterialsProjectBands(previousRequest), inspectMaterialsProjectBands(nextRequest)
  ]);
  const digestChanged = before.exportSHA256 !== after.exportSHA256;
  const selectedValueChanged = before.projection.rawValue !== after.projection.rawValue;
  if (!digestChanged) return Object.freeze({ changed: false,
    explanation: 'Projection input bytes match; no dependency step is invalidated.',
    invalidatedNodeIds: Object.freeze([]), preservedNodeIds: Object.freeze(['Projection', 'Energy', 'Pair']) });
  const kind = selectedValueChanged ? 'The selected projected raw value changed.' :
    'The exact export bytes changed while the selected projected raw value stayed the same.';
  const plan = await planMultiChainInvalidation(invalidationDefinition, [
    { input: 'projection', scope: 'descendants', reason: kind }
  ]);
  return Object.freeze({ changed: true, inputPort: 'Projection.request',
    exportDigestChanged: true, selectedRawValueChanged: selectedValueChanged,
    explanation: `${kind} Reinspect Projection.request and rebuild its dependent Pair.projection; retain Energy after its independent artifact check.`,
    invalidatedNodeIds: Object.freeze(plan.invalidated.map(row => row.nodeId)),
    preservedNodeIds: plan.preservedNodeIds });
}

// Both requests come from the documented fabricated fixture. The second
// projection-free request is an energy-only sibling with its own exact-byte
// digest and independently retained source/method/rights pins.
export async function loadInspectedBandStudy() {
  const slicePath = fileURLToPath(new URL('materials-project-bands-synthetic-slice.json', root));
  const receiptPath = fileURLToPath(new URL('materials-project-bands-synthetic-receipt.json', root));
  const sourceText = await readFile(slicePath, 'utf8');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  const base = JSON.parse(sourceText);
  const energy = structuredClone(base);
  energy.orbitals = null;
  energy.projections = null;
  energy.sourceIndices.orbitals = null;
  delete energy.projectorDefinition;
  const energyText = JSON.stringify(energy);
  const energyRequest = {
    expected: {
      materialId: energy.materialId,
      taskId: energy.taskId,
      structureSHA256: energy.structureSHA256,
      exportSHA256: hash(energyText),
      methodSHA256: energy.methodSHA256,
      sourceSHA256: energy.sourceSHA256,
      rightsSHA256: energy.rightsSHA256,
      sourcePoint: {
        spin: 'nonpolarized', sampling: 'line', bandIndex: 14, kIndex: 58,
        kFractional: [0, 0, 0], energyEV: 2, energyZero: 'original-file-zero'
      }
    },
    sourceText: energyText,
    selection: { spin: 'nonpolarized', bandIndex: 1, kIndex: 2, siteId: null, orbital: null }
  };
  const projectionRequest = { ...receipt, sourceText };
  const projectInput = async (request, signal) => {
    const value = await inspectMaterialsProjectBands(request, signal);
    return {
      identity: value.identity,
      exportSHA256: value.exportSHA256,
      inspectionSHA256: value.inspectionSHA256,
      sourcePosition: value.sourcePosition,
      kFractional: value.kFractional,
      energyEV: value.energyEV,
      projection: value.projection,
      projectionGap: value.projectionGap,
      normalized: value.normalized,
      sourceVerified: value.sourceVerified,
      rightsVerified: value.rightsVerified,
      motionQualified: value.motionQualified,
      scope: value.scope
    };
  };
  return Object.freeze({
    fixture: Object.freeze({ slicePath, receiptPath }),
    requests: Object.freeze({ projection: projectionRequest, energy: energyRequest }),
    projectInput
  });
}
