import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { inspectJson } from '../packages/contracts/src/json.ts';
import { canonical, freeze } from '../packages/imports/src/json.ts';
import { inspectMaterialsProjectBands } from '../packages/sdk/src/materials-project-bands.mjs';
import { planMultiChainInvalidation } from '../packages/sdk/src/chain-invalidation-native.mjs';

const root = new URL('./', import.meta.url);
const hash = text => createHash('sha256').update(text).digest('hex');
const definition = { schemaVersion: 2, id: 'InspectedBandStudy', nodes: [
  { id: 'Projection', operator: 'MaterialsProjectBandInspection@2', parameters: {},
    bindings: [{ port: 'request', input: 'projection' }] },
  { id: 'Energy', operator: 'MaterialsProjectBandInspection@2', parameters: {},
    bindings: [{ port: 'request', input: 'energy' }] },
  { id: 'Pair', operator: 'Pair@2', parameters: {}, bindings: [
    { port: 'projection', node: 'Projection', output: 'result' },
    { port: 'energy', node: 'Energy', output: 'result' }
  ] }
], outputs: ['Projection', 'Energy', 'Pair'], limits: { maxNodes: 3, concurrency: 2,
  timeoutMs: 3000, runTimeoutMs: 12000, maxArtifactBytes: 32768, maxTotalArtifactBytes: 65536, maxArtifactDepth: 20 } };

function boundedRequest(group) {
  inspectJson(group, { maxBytes: 1048576, maxDepth: 14, maxNodes: 50000,
    maxArrayLength: 1024, maxProperties: 64 });
  if (!group || typeof group !== 'object' || Array.isArray(group) ||
      Object.keys(group).sort().join(',') !== 'selection,sliceText' ||
      typeof group.sliceText !== 'string' || !group.selection || typeof group.selection !== 'object' ||
      Array.isArray(group.selection) || Object.keys(group.selection).sort().join(',') !== 'expected,selection') {
    throw Object.assign(new Error('Provide one bounded slice and its saved selection.'), { code: 'VALIDATION_FAILED' });
  }
  const request = { ...group.selection, sourceText: group.sliceText };
  inspectJson(request, { maxBytes: 1048576, maxDepth: 14, maxNodes: 50000,
    maxArrayLength: 1024, maxProperties: 64 });
  return freeze(structuredClone(request));
}

function planFor(inputs) {
  inspectJson(inputs, { maxBytes: 1048576, maxDepth: 20, maxNodes: 80000,
    maxArrayLength: 1024, maxProperties: 64 });
  const planDefinition = freeze(structuredClone(definition));
  const digest = value => hash(canonical(value));
  return Object.freeze({ definition: planDefinition, order: Object.freeze(planDefinition.nodes.map(node => node.id)),
    inputs, definitionSHA256: digest(planDefinition), inputsSHA256: digest(inputs) });
}

/** Compare two reader results in their supplied frame, without converting units or aligning phases. */
export function compareInspectedBandPoints(left, right) {
  const unavailable = reason => Object.freeze({ reason, energyAgreement: null });
  if (!left || !right) return unavailable('MISSING_BRANCH');
  if (!left.matchedSourcePoint || !right.matchedSourcePoint || !left.sourcePosition || !right.sourcePosition)
    return unavailable('MISSING_SOURCE_POINT');
  for (const key of ['materialId','taskId','structureSHA256','methodSHA256','sourceSHA256']) {
    if (left.identity[key] !== right.identity[key]) return unavailable('DIFFERENT_CALCULATION');
  }
  for (const key of ['spin','bandIndex','kIndex']) {
    if (left.sourcePosition[key] !== right.sourcePosition[key]) return unavailable('DIFFERENT_OCCURRENCE');
  }
  if (left.identity.sampling !== right.identity.sampling ||
      left.identity.coordinateConvention !== right.identity.coordinateConvention ||
      left.kFractional.some((value,index) => value !== right.kFractional[index]))
    return unavailable('DIFFERENT_SAMPLING');
  if (left.identity.energyZero !== right.identity.energyZero || left.identity.energyUnit !== right.identity.energyUnit)
    return unavailable('DIFFERENT_ENERGY_REFERENCE');
  return Object.freeze({ reason: 'SAME_SUPPLIED_POINT', energyAgreement: left.energyEV === right.energyEV });
}

/** Build the two independently selected, bounded inputs for the native typed study host. */
export function createInspectedBandStudy({ projection, energy }) {
  const requests = Object.freeze({ projection: boundedRequest(projection), energy: boundedRequest(energy) });
  const projectInput = async (request, signal) => {
    const value = await inspectMaterialsProjectBands(request, signal);
    return {
      identity: value.identity,
      exportSHA256: value.exportSHA256,
      inspectionSHA256: value.inspectionSHA256,
      selection: value.selection,
      sourcePosition: value.sourcePosition ?? null,
      matchedSourcePoint: value.matchedSourcePoint ?? null,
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
  async function invoke(node, parents, signal, ports) {
    signal?.throwIfAborted();
    if (node.operator === 'MaterialsProjectBandInspection@2' && ['Projection','Energy'].includes(node.id)) {
      return { value: await projectInput(ports.request, signal), receipt: { sourceVerified: false, rightsVerified: false } };
    }
    if (node.id !== 'Pair' || node.operator !== 'Pair@2') {
      throw Object.assign(Error('Unknown study operation.'), { code: 'UNSUPPORTED_CAPABILITY' });
    }
    const projected = parents.projection.artifact.value, energy = parents.energy.artifact.value;
    const comparison = compareInspectedBandPoints(projected, energy);
    const point = reading => ({
      energyEV: reading.energyEV, energyZero: reading.identity.energyZero,
      kFractional: reading.kFractional, sourcePosition: reading.sourcePosition,
      projectionGap: reading.projectionGap, rawValue: reading.projection?.rawValue ?? null,
      siteIndex: reading.projection?.siteIndex ?? null, orbitalIndex: reading.projection?.orbitalIndex ?? null
    });
    return { value: {
      projectedInspectionSHA256: projected.inspectionSHA256, energyInspectionSHA256: energy.inspectionSHA256,
      projected: point(projected), energy: point(energy),
      ...comparison, sourceVerified: false, rightsVerified: false,
      scope: 'Supplied energy consistency only. No independent validation or physical qualification.'
    }, receipt: { sourceVerified: false, rightsVerified: false } };
  }
  return Object.freeze({ requests, plan: planFor(requests), projectInput, invoke });
}

/** Compare both bound ports, including unavailable replacements, without executing either branch. */
export async function planInspectedBandEdits(previousInputs, nextInputs) {
  const ports = ['energy', 'projection'];
  for (const inputs of [previousInputs, nextInputs]) {
    inspectJson(inputs, { maxBytes: 1048576, maxDepth: 20, maxNodes: 80000,
      maxArrayLength: 1024, maxProperties: 64 });
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) ||
        Object.keys(inputs).length !== ports.length || !ports.every(port => Object.hasOwn(inputs, port))) {
      throw Object.assign(Error('Both study input ports are required.'), { code: 'VALIDATION_FAILED' });
    }
  }
  const edits = ports.filter(input => canonical(previousInputs[input]) !== canonical(nextInputs[input]))
    .map(input => ({ input, scope: 'descendants', reason: 'Bound study request changed.' }));
  return planMultiChainInvalidation(definition, edits);
}

/** Human-readable dependency explanation; validates both inputs, never runs the study graph. */
export async function explainInspectedBandProjectionChange(previousRequest, nextRequest, boundInput) {
  if (boundInput !== undefined && !['projection','energy'].includes(boundInput)) {
    throw Object.assign(Error('Unknown study input.'), { code: 'VALIDATION_FAILED' });
  }
  const [before, after] = await Promise.all([
    inspectMaterialsProjectBands(previousRequest), inspectMaterialsProjectBands(nextRequest)
  ]);
  const exportDigestChanged = before.exportSHA256 !== after.exportSHA256;
  const inspectionChanged = before.inspectionSHA256 !== after.inspectionSHA256;
  const selectionChanged = canonical(before.selection) !== canonical(after.selection);
  const projectionAvailableBefore = before.projection !== null;
  const projectionAvailableAfter = after.projection !== null;
  const selectedValueChanged = projectionAvailableBefore && projectionAvailableAfter &&
    before.projection.rawValue !== after.projection.rawValue;
  const input = boundInput ?? (!projectionAvailableBefore && !projectionAvailableAfter ? 'energy' : 'projection');
  if (!inspectionChanged) return Object.freeze({ changed: false,
    explanation: 'Inspection identities match; no inspected value changed.',
    invalidatedNodeIds: Object.freeze([]), preservedNodeIds: Object.freeze(['Projection', 'Energy', 'Pair']) });
  const availabilityChanged = projectionAvailableBefore !== projectionAvailableAfter;
  const port = input === 'energy' ? 'Energy.request' : 'Projection.request';
  const kind = availabilityChanged ? 'Projection availability changed; reinspection is required and a selected raw value may be unavailable.' :
    !projectionAvailableBefore ? 'The energy-only selection or exact export bytes changed; site projection values are unavailable.' :
    selectionChanged ? `The selected site, orbital or band position changed${selectedValueChanged ? '; its selected projected raw value changed too.' : '.'}` :
    selectedValueChanged ? 'The selected projected raw value changed.' :
    exportDigestChanged ? 'The exact export bytes changed while the selected projected raw value stayed the same.' :
    'The inspected selection identity changed.';
  const plan = await planMultiChainInvalidation(definition, [
    { input, scope: 'descendants', reason: kind }
  ]);
  const pairPort = input === 'energy' ? 'Pair.energy' : 'Pair.projection';
  const preservedBranch = input === 'energy' ? 'Projection' : 'Energy';
  return Object.freeze({ changed: true, inputPort: port,
    exportDigestChanged, inspectionChanged, selectionChanged,
    projectionAvailableBefore, projectionAvailableAfter, selectedRawValueChanged: selectedValueChanged,
    explanation: `${kind} Reinspect ${port} and rebuild its dependent ${pairPort}; retain ${preservedBranch} after its independent artifact check.`,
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
  const study = createInspectedBandStudy({
    projection: { selection: receipt, sliceText: sourceText },
    energy: { selection: { expected: energyRequest.expected, selection: energyRequest.selection }, sliceText: energyText }
  });
  return Object.freeze({
    fixture: Object.freeze({ slicePath, receiptPath }),
    ...study
  });
}
