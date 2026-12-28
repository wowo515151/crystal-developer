export const CAFES_PAIR_SELECTIONS = Object.freeze([
  Object.freeze({ sampleId: 'qm9_000014:frame-000270', field: 'rhf-mo', index: 1, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000014:frame-000270', field: 'rhf-mo', index: 14, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000014:frame-000270', field: 'ccsd-density', indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000015:frame-000254', field: 'rhf-mo', index: 1, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000015:frame-000254', field: 'rhf-mo', index: 14, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000015:frame-000254', field: 'ccsd-density', indices: Object.freeze([0, 1]) })
]);

const expectedFrames = Object.freeze({
  'qm9_000014:frame-000270': '888245824984ace5ab5d4bcb7f6eea8f28584d9406181cf55f375dc2bf58d015',
  'qm9_000015:frame-000254': '40df34763648b0f0f40d99016bbb8f28fd13e731e56d43339bc2f3e4db8379b3'
});
const fail = code => { throw Object.assign(new Error('CAFES pair parity contract failed.'), { code }); };

export function checkCafesPairObservation(selection, value) {
  if (!selection || !value || value.sampleId !== selection.sampleId
    || value.field !== selection.field || value.source?.geometryFrameSHA256 !== expectedFrames[selection.sampleId]
    || value.source?.license !== 'CC BY 4.0' || value.basis !== 'def2-SVP') fail('PAIR_IDENTITY');
  if (selection.field === 'rhf-mo') {
    const expectedOccupation = selection.index === 1 ? 2 : selection.index === 14 ? 0 : null;
    if (expectedOccupation === null || value.sourceOrbitalIndex !== selection.index
      || value.method !== 'source RHF') fail('PAIR_OCCUPATION');
  } else if (value.sourceOrbitalIndex !== null
    || value.method !== 'source CCSD spin-summed unrelaxed 1-RDM' || value.units !== 'electron/bohr^3'
    || !/^[a-f0-9]{64}$/.test(value.source?.ccsdArraySHA256 || '')) fail('PAIR_DENSITY_IDENTITY');
  if (value.parityEvidence && (!/^[a-f0-9]{64}$/.test(value.parityEvidence.gridComparisonSHA256 || '')
    || !/^[a-f0-9]{64}$/.test(value.parityEvidence.gridDefinitionSHA256 || '')
    || !Number.isFinite(value.parityEvidence.voxelVolumeBohr3) || value.parityEvidence.voxelVolumeBohr3 <= 0
    || selection.field === 'ccsd-density' && (!Number.isFinite(value.parityEvidence.finiteGridIntegralElectronCount)
      || !Number.isFinite(value.parityEvidence.rawSampleSum) || typeof value.parityEvidence.normalizationStatus !== 'string'
      || !validNestedQuadrature(value.parityEvidence.nestedQuadrature)))) fail('PAIR_GRID_EVIDENCE');
  return Object.freeze({ sampleId: value.sampleId, field: value.field,
    sourceOrbitalIndex: value.sourceOrbitalIndex,
    geometryFrameSHA256: value.source.geometryFrameSHA256, derivedCubeSHA256: value.derivedCubeSHA256 });
}

export function projectCafesPairParity(selection, value) {
  const identity = checkCafesPairObservation(selection, value);
  if (!value.parityEvidence) fail('PAIR_GRID_EVIDENCE');
  return Object.freeze({ sampleId: identity.sampleId, field: identity.field, sourceOrbitalIndex: identity.sourceOrbitalIndex,
    geometryFrameSHA256: identity.geometryFrameSHA256, gridComparisonSHA256: value.parityEvidence.gridComparisonSHA256,
    gridDefinitionSHA256: value.parityEvidence.gridDefinitionSHA256,
    voxelVolumeBohr3: value.parityEvidence.voxelVolumeBohr3,
    ...(selection.field === 'ccsd-density' ? {
      rawSampleSum: value.parityEvidence.rawSampleSum,
      finiteGridIntegralElectronCount: value.parityEvidence.finiteGridIntegralElectronCount,
      nestedQuadrature: value.parityEvidence.nestedQuadrature,
      normalizationStatus: value.parityEvidence.normalizationStatus
    } : {}) });
}

function validNestedQuadrature(value) {
  return value?.method === 'nested tensor-product trapezoid; coarse nodes at stride 2 plus each terminal index, fine nodes at stride 1'
    && [value.coarse?.weightedDensitySum, value.coarse?.finiteGridIntegralElectronCount,
      value.fine?.weightedDensitySum, value.fine?.finiteGridIntegralElectronCount,
      value.absoluteCoarseFineDifferenceElectronCount].every(Number.isFinite)
    && (value.relativeCoarseFineDifference === null || Number.isFinite(value.relativeCoarseFineDifference))
    && typeof value.evenDimensionTerminalInterval === 'string' && typeof value.interpretation === 'string';
}

export const CAFES_PAIR_SCIENCE_STATUS = Object.freeze({
  phaseInvariantAgreement: 'exact whole-orbital ± fingerprint retains relative signs; compared per record on the same declared grid, never across molecules',
  densityNormalization: 'withheld: signed finite-grid integral and nested coarse/fine indicator are reported separately; physical error, source rights, and convergence remain unverified',
  gridError: 'withheld: coarse/fine difference is not an error bound; no independent reference grid or declared physical error bound'
});
