import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { canonical } from '../packages/imports/src/json.ts';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { inspectMaterialsProjectBands } from '../packages/sdk/src/materials-project-bands.mjs';
import { planMultiChainInvalidation } from '../packages/sdk/src/chain-invalidation-native.mjs';

const root = new URL('./', import.meta.url);
const hash = text => createHash('sha256').update(text).digest('hex');
const digest = value => hash(canonical(value));
const definition = { schemaVersion: 2, id: 'PathSelectionStudy', nodes: [
  { id: 'Projection', operator: 'MaterialsProjectBandInspection', parameters: {},
    bindings: [{ port: 'request', input: 'projection' }] },
  { id: 'Energy', operator: 'MaterialsProjectBandInspection', parameters: {},
    bindings: [{ port: 'request', input: 'energy' }] },
  { id: 'Pair', operator: 'Pair', parameters: {}, bindings: [
    { port: 'projection', node: 'Projection', output: 'result' },
    { port: 'energy', node: 'Energy', output: 'result' }
  ] }
], outputs: ['Projection', 'Energy', 'Pair'], limits: { maxNodes: 3, concurrency: 2,
  timeoutMs: 3000, runTimeoutMs: 12000, maxArtifactBytes: 32768, maxTotalArtifactBytes: 65536, maxArtifactDepth: 20 } };

function requestAtPoint(template, data, bandIndex, kIndex) {
  const request = structuredClone(template);
  const spin = request.selection.spin === 'nonpolarized' ? '1' : request.selection.spin;
  const siteIndex = data.siteIds.indexOf(request.selection.siteId);
  const orbitalIndex = data.orbitals.indexOf(request.selection.orbital);
  const energyEV = data.bands[spin][bandIndex][kIndex];
  request.selection.bandIndex = bandIndex;
  request.selection.kIndex = kIndex;
  request.expected.sourcePoint = {
    spin: request.selection.spin,
    sampling: data.sampling,
    bandIndex: data.sourceIndices.bands[bandIndex],
    kIndex: data.sourceIndices.kpoints[kIndex],
    kFractional: data.kpoints[kIndex],
    energyEV,
    energyZero: data.energyZero
  };
  request.expected.sourceChecks = [
    { siteId: request.selection.siteId, siteIndex,
      sourceSiteIndex: data.sourceIndices.sites[siteIndex],
      orbital: request.selection.orbital, orbitalIndex,
      sourceOrbitalIndex: data.sourceIndices.orbitals[orbitalIndex], energyEV,
      rawValue: data.projections[spin][bandIndex][kIndex][orbitalIndex][siteIndex] },
    { siteId: data.siteIds[1], siteIndex: 1, sourceSiteIndex: data.sourceIndices.sites[1],
      orbital: data.orbitals[0], orbitalIndex: 0,
      sourceOrbitalIndex: data.sourceIndices.orbitals[0], energyEV,
      rawValue: data.projections[spin][bandIndex][kIndex][0][1] }
  ];
  return request;
}

/** Validates a same-export path-point edit and describes its graph effects. */
export async function explainPathPointChange(previousRequest, nextRequest) {
  const [before, after] = await Promise.all([
    inspectMaterialsProjectBands(previousRequest), inspectMaterialsProjectBands(nextRequest)
  ]);
  if (before.exportSHA256 !== after.exportSHA256) {
    const error = new Error('Path-point comparison requires the same exact export bytes.');
    error.code = 'STALE_SELECTION';
    throw error;
  }
  if (before.identity.sampling !== 'line' || after.identity.sampling !== 'line' ||
      before.sourcePosition?.kIndex === after.sourcePosition?.kIndex) {
    const error = new Error('Select a different mapped point in one line-sampled export.');
    error.code = 'STALE_SELECTION';
    throw error;
  }
  const plan = await planMultiChainInvalidation(definition, [
    { input: 'projection', scope: 'descendants', reason: 'Mapped line-path point selection changed.' }
  ]);
  return Object.freeze({
    inputPort: 'Projection.request', exportSHA256: before.exportSHA256,
    sampling: before.identity.sampling,
    previous: Object.freeze({ sourcePosition: before.sourcePosition,
      kFractional: before.kFractional, energyEV: before.energyEV,
      projection: before.projection }),
    next: Object.freeze({ sourcePosition: after.sourcePosition,
      kFractional: after.kFractional, energyEV: after.energyEV,
      projection: after.projection }),
    invalidatedNodeIds: Object.freeze(plan.invalidated.map(row => row.nodeId)),
    preservedNodeIds: plan.preservedNodeIds,
    explanation: 'The mapped line-path point changed. Reinspect Projection.request and rebuild Pair.projection; retain Energy after its independent artifact check.'
  });
}

export async function loadPathSelectionStudy() {
  const slicePath = fileURLToPath(new URL('materials-project-bands-synthetic-slice.json', root));
  const receiptPath = fileURLToPath(new URL('materials-project-bands-synthetic-receipt.json', root));
  const sourceText = await readFile(slicePath, 'utf8');
  const data = JSON.parse(sourceText);
  const template = { ...JSON.parse(await readFile(receiptPath, 'utf8')), sourceText };
  const firstOccurrence = requestAtPoint(template, data, 1, 0);
  const secondOccurrence = requestAtPoint(template, data, 1, 2);
  const middlePoint = requestAtPoint(template, data, 1, 1);
  return Object.freeze({
    fixture: Object.freeze({ slicePath, receiptPath }),
    sourceLineage: Object.freeze({ sampling: data.sampling,
      sourcePointIndices: Object.freeze([...data.sourceIndices.kpoints]),
      repeatedEndpoint: Object.freeze({ firstLocalIndex: 0, lastLocalIndex: 2,
        firstSourceIndex: data.sourceIndices.kpoints[0], lastSourceIndex: data.sourceIndices.kpoints[2] }) }),
    requests: Object.freeze({ firstOccurrence, secondOccurrence, middlePoint })
  });
}

const studyOwner = attemptId => ({ studyId: 'MappedLinePathStudy', attemptId,
  sourceSHA256: hash('synthetic source inventory'), methodSHA256: hash('slice reader contract'),
  runtimeSHA256: hash(process.version), environmentSHA256: hash('local fixture host'),
  permissionsSHA256: hash('fixture-only; no source authenticity or redistribution claim') });

function planFor(inputs) {
  const executionDefinition = { ...definition, nodes: definition.nodes.map(node => ({ ...node,
    operator: node.id === 'Pair' ? 'Pair@1' : 'MaterialsProjectBandInspection@1' })) };
  return { definition: executionDefinition, order: definition.nodes.map(node => node.id), inputs,
    definitionSHA256: digest(executionDefinition), inputsSHA256: digest(inputs) };
}

function makeHost(study, allowReuse = () => true) {
  let held = null;
  return {
    authorize: ({ action, node, attempt }) => attempt.studyId === 'MappedLinePathStudy' &&
      (action === 'reuse' ? allowReuse(node) : action === 'execute'),
    async invoke(node, _parents, signal, ports) {
      if (node.id === 'Pair') {
        const projection = _parents.projection.artifact.value;
        const energy = _parents.energy.artifact.value;
        return { value: {
          projection: { energyEV: projection.energyEV, kFractional: projection.kFractional,
            rawValue: projection.projection.rawValue, sourcePosition: projection.sourcePosition },
          energy: { energyEV: energy.energyEV, kFractional: energy.kFractional,
            sourcePosition: energy.sourcePosition },
          energyAgreement: projection.energyEV === energy.energyEV,
          sourceVerified: false, rightsVerified: false
        }, receipt: { fixtureOnly: true } };
      }
      return { value: await inspectMaterialsProjectBands(ports.request, signal),
        receipt: { fixtureOnly: true, sourceVerified: false, rightsVerified: false } };
    },
    publish(text, custody, previous) {
      if (previous !== (held ? held.custody.checkpointSHA256 : null)) return false;
      held = { text, custody: structuredClone(custody) };
      return true;
    },
    readCustody: () => held && structuredClone(held)
  };
}

/** Runs a point edit from a bound checkpoint and compares it with a clean execution. */
export async function runPathPointRecovery(previousRequest, nextRequest, energyRequest) {
  const study = await loadPathSelectionStudy();
  const beforeInputs = { projection: previousRequest, energy: energyRequest };
  const afterInputs = { projection: nextRequest, energy: energyRequest };
  const beforePlan = planFor(beforeInputs);
  const afterPlan = planFor(afterInputs);
  const firstHost = makeHost(study);
  const first = await runCheckpointedStudy(beforePlan, studyOwner('FirstEndpoint'), firstHost);
  const checkpoint = firstHost.readCustody();
  if (!checkpoint) {
    const error = new Error('Checkpoint host did not return its published custody.');
    error.code = 'STALE_SELECTION';
    throw error;
  }
  const recoveryHost = makeHost(study);
  recoveryHost.authenticateInputRebind = () => ({ owner: studyOwner('FirstEndpoint'), preflight: beforePlan });
  const recovered = await runCheckpointedStudy(afterPlan, studyOwner('SecondEndpoint'), recoveryHost, checkpoint);
  const clean = await runCheckpointedStudy(afterPlan, studyOwner('CleanSecondEndpoint'), makeHost(study));
  let staleReceiptCode = null;
  try {
    await runCheckpointedStudy(afterPlan, studyOwner('StaleEndpointReceipt'), makeHost(study), checkpoint);
  } catch (error) {
    if (error.code !== 'STALE_CHECKPOINT') throw error;
    staleReceiptCode = error.code;
  }
  const revokedHost = makeHost(study, node => node.id !== 'Energy');
  revokedHost.authenticateInputRebind = () => ({ owner: studyOwner('FirstEndpoint'), preflight: beforePlan });
  const revoked = await runCheckpointedStudy(afterPlan, studyOwner('RevokedEnergyReuse'), revokedHost, checkpoint);
  return Object.freeze({
    reused: Object.freeze(recovered.reused), dispatched: Object.freeze(recovered.dispatched),
    recovery: recovered, clean,
    outputParity: JSON.stringify(recovered.settlement.outputs) === JSON.stringify(clean.settlement.outputs),
    resultParity: JSON.stringify(recovered.settlement.results) === JSON.stringify(clean.settlement.results),
    staleReceiptCode,
    revoked: Object.freeze({ reused: Object.freeze(revoked.reused),
      energyStatus: revoked.settlement.results.find(row => row.id === 'Energy')?.status,
      pairStatus: revoked.settlement.results.find(row => row.id === 'Pair')?.status })
  });
}
