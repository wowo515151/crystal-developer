import { planMultiChainInvalidation, checkMultiChainNodeRetention } from '../../../packages/sdk/src/chain-invalidation-browser.mjs';

const invalidationInputs = Object.freeze({
  structure: Object.freeze({ scope: 'all', reason: 'The exact retained structure selection or source identity changed.' }),
  projectionInput: Object.freeze({ scope: 'descendants', reason: 'The supplied projection source or ordered basis changed.' }),
  orbitalBasis: Object.freeze({ scope: 'descendants', reason: 'The supplied cell mapping or ordered orbital basis changed.' }),
  projectionSelection: Object.freeze({ scope: 'descendants', reason: 'The selected k point, band, site or orbital changed.' }),
  stateDensityInput: Object.freeze({ scope: 'descendants', reason: 'The supplied single-state density product changed.' }),
  spectralInput: Object.freeze({ scope: 'descendants', reason: 'The supplied pre-binned spectrum changed.' }),
  spectralSelection: Object.freeze({ scope: 'descendants', reason: 'The selected exact spectral energy interval changed.' }),
  motionInput: Object.freeze({ scope: 'descendants', reason: 'The supplied motion arithmetic metadata changed.' }),
  eligibilityInput: Object.freeze({ scope: 'descendants', reason: 'The supplied electronic eligibility declarations changed.' }),
  planeIndices: Object.freeze({ scope: 'descendants', reason: 'The retained-cell plane indices changed.' }),
  transportMesh: Object.freeze({ scope: 'descendants', reason: 'The user-supplied transport mesh changed.' })
});

const invalidationNodes = Object.freeze([
  Object.freeze({ id: 'projection', operator: 'declared-projection-inspection',
    parameters: Object.freeze({ output: 'supplied orbital projection' }),
    bindings: Object.freeze([{ port: 'structure', input: 'structure' }, { port: 'source', input: 'projectionInput' },
      { port: 'basis', input: 'orbitalBasis' }]) }),
  Object.freeze({ id: 'density', operator: 'declared-state-density-inspection',
    parameters: Object.freeze({ output: 'supplied single-state density metadata' }),
    bindings: Object.freeze([{ port: 'projection', node: 'projection', output: 'result' },
      { port: 'selection', input: 'projectionSelection' }, { port: 'product', input: 'stateDensityInput' }]) }),
  Object.freeze({ id: 'densityView', operator: 'declared-state-density-view',
    parameters: Object.freeze({ output: 'displayed density samples and plane' }),
    bindings: Object.freeze([{ port: 'density', node: 'density', output: 'result' }]) }),
  Object.freeze({ id: 'spectrum', operator: 'declared-spectral-interval-inspection',
    parameters: Object.freeze({ output: 'supplied spectral interval metadata' }),
    bindings: Object.freeze([{ port: 'projection', node: 'projection', output: 'result' },
      { port: 'selection', input: 'projectionSelection' }, { port: 'product', input: 'spectralInput' },
      { port: 'interval', input: 'spectralSelection' }]) }),
  Object.freeze({ id: 'spectrumView', operator: 'declared-spectral-interval-view',
    parameters: Object.freeze({ output: 'displayed spectral interval' }),
    bindings: Object.freeze([{ port: 'spectrum', node: 'spectrum', output: 'result' }]) }),
  Object.freeze({ id: 'motion', operator: 'declared-motion-arithmetic-inspection',
    parameters: Object.freeze({ output: 'supplied motion arithmetic metadata' }),
    bindings: Object.freeze([{ port: 'projection', node: 'projection', output: 'result' },
      { port: 'selection', input: 'projectionSelection' }, { port: 'claim', input: 'motionInput' }]) }),
  Object.freeze({ id: 'eligibility', operator: 'declared-electronic-eligibility-inspection',
    parameters: Object.freeze({ output: 'retained electronic prerequisite report' }),
    bindings: Object.freeze([{ port: 'structure', input: 'structure' }, { port: 'declarations', input: 'eligibilityInput' }]) }),
  Object.freeze({ id: 'planeGeometry', operator: 'retained-plane-geometry',
    parameters: Object.freeze({ output: 'retained-source-cell plane geometry' }),
    bindings: Object.freeze([{ port: 'structure', input: 'structure' }, { port: 'indices', input: 'planeIndices' }]) }),
  Object.freeze({ id: 'transport', operator: 'scoped-unsupported-transport',
    parameters: Object.freeze({ availability: 'scoped-unsupported' }),
    bindings: Object.freeze([{ port: 'structure', input: 'structure' }, { port: 'mesh', input: 'transportMesh' }]) }),
  Object.freeze({ id: 'transportView', operator: 'scoped-unsupported-transport-view',
    parameters: Object.freeze({ availability: 'scoped-unsupported' }),
    bindings: Object.freeze([{ port: 'transport', node: 'transport', output: 'result' }]) })
]);

const outputNodes = Object.freeze({ projection: 'projection', density: 'densityView', spectrum: 'spectrumView',
  motion: 'motion', eligibility: 'eligibility', plane: 'planeGeometry', transport: 'transportView' });

function validIdentity(identity) {
  return identity && typeof identity === 'object' && !Array.isArray(identity) &&
    typeof identity.projectId === 'string' && identity.projectId.length <= 160 &&
    Number.isSafeInteger(identity.projectRevision) && identity.projectRevision >= 0 &&
    typeof identity.structureId === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/.test(identity.structureId) &&
    /^[a-f0-9]{64}$/.test(identity.structureSHA256 ?? '') &&
    /^[a-f0-9]{64}$/.test(identity.packSHA256 ?? '');
}

function validDigest(value) { return /^[a-f0-9]{64}$/.test(value ?? ''); }

export function retainedElectronicStudyIdentity(selection) {
  const identity = Object.freeze({ projectId: selection?.projectId, projectRevision: selection?.projectRevision,
    structureId: selection?.structureId, structureSHA256: selection?.structureSHA256,
    packSHA256: selection?.packSHA256 });
  if (!validIdentity(identity)) throw Object.assign(Error('Exact retained electronic study identity is required.'),
    { code: 'STALE_SELECTION' });
  return identity;
}

/** A successful reinspection is reusable only under the same complete study identity. */
export function retainedElectronicFreshnessForIdentity(inspectedIdentity, currentIdentity) {
  let inspected, current;
  try {
    inspected = retainedElectronicStudyIdentity(inspectedIdentity);
    current = retainedElectronicStudyIdentity(currentIdentity);
  } catch {
    return { status: 'stale', code: 'STALE_SELECTION', reason: 'Exact retained study identity is unavailable.' };
  }
  const same = inspected.projectId === current.projectId && inspected.projectRevision === current.projectRevision &&
    inspected.structureId === current.structureId && inspected.structureSHA256 === current.structureSHA256 &&
    inspected.packSHA256 === current.packSHA256;
  return same ? { status: 'freshly-rechecked' } : {
    status: 'stale', code: 'STALE_SELECTION', reason: 'The exact project, revision, retained structure, source or pack identity changed.'
  };
}

export async function planRetainedElectronicInputEdit(identityValue, edit, signal) {
  if (signal?.aborted) throw Object.assign(Error('Invalidation preview cancelled.'), { code: 'CANCELLED' });
  const identity = retainedElectronicStudyIdentity(identityValue);
  if (!edit || typeof edit !== 'object' || Array.isArray(edit) ||
      Object.keys(edit).sort().join(',') !== 'afterSHA256,beforeSHA256,input' ||
      !Object.hasOwn(invalidationInputs, edit.input) || !validDigest(edit.beforeSHA256) || !validDigest(edit.afterSHA256) ||
      edit.beforeSHA256 === edit.afterSHA256)
    throw Object.assign(Error('Invalid typed electronic-study edit.'), { code: 'VALIDATION_FAILED' });
  const definition = { schemaVersion: 2, id: 'retainedElectronicStudy', nodes: invalidationNodes.map(node => ({
    id: node.id, operator: node.operator, parameters: { ...node.parameters, studyIdentity: identity },
    bindings: node.bindings.map(binding => ({ ...binding }))
  })),
    outputs: ['densityView', 'spectrumView', 'motion', 'eligibility', 'planeGeometry', 'transportView'],
    limits: { maxNodes: 16, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } };
  // The shared executor validates the graph. Node parameters bind exact study identity into its digest.
  const rule = invalidationInputs[edit.input];
  const plan = await planMultiChainInvalidation(definition, [{ input: edit.input, scope: rule.scope, reason: rule.reason }]);
  if (signal?.aborted) throw Object.assign(Error('Invalidation preview cancelled.'), { code: 'CANCELLED' });
  const retention = Object.freeze(Object.fromEntries(Object.entries(outputNodes).map(([key, nodeId]) => {
    try { return [key, checkMultiChainNodeRetention(plan, nodeId, plan.definitionSHA256)]; }
    catch (error) { return [key, Object.freeze({ nodeId, status: 'stale', code: error?.code ?? 'STALE_DEPENDENCY',
      reason: error?.message ?? 'Prior output is no longer eligible for reuse.' })]; }
  })));
  return Object.freeze({ schema: 'retained-electronic-invalidation-preview@1', studyIdentity: identity,
    edit: Object.freeze({ input: edit.input, beforeSHA256: edit.beforeSHA256, afterSHA256: edit.afterSHA256,
      scope: rule.scope, reason: rule.reason }), definitionSHA256: plan.definitionSHA256, plan, retention });
}

export function retainedElectronicOutputNode(outputId) {
  return outputNodes[outputId] ?? null;
}
