export const CAFES_PAIR_SELECTIONS = Object.freeze([
  Object.freeze({ sampleId: 'qm9_000014:frame-000270', field: 'rhf-mo', index: 1, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000014:frame-000270', field: 'rhf-mo', index: 14, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000014:frame-000270', field: 'ccsd-density', indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000015:frame-000254', field: 'rhf-mo', index: 1, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000015:frame-000254', field: 'rhf-mo', index: 14, indices: Object.freeze([0, 1]) }),
  Object.freeze({ sampleId: 'qm9_000015:frame-000254', field: 'ccsd-density', indices: Object.freeze([0, 1]) })
]);

const sourceSpinSemantics = 'Source restricted RHF with source spin=0; source spatial MO coefficients, per-orbital alpha/beta labels not supplied.';
const rhfFieldSemantics = 'source RHF spatial molecular-orbital amplitude; source occupation is supplied separately; no orbital-specific alpha/beta channel label';
const expectedSources = Object.freeze({
  'qm9_000014:frame-000270': Object.freeze({
    moleculeId: 'qm9_000014', geometryFrameSHA256: '888245824984ace5ab5d4bcb7f6eea8f28584d9406181cf55f375dc2bf58d015',
    decodedPayloadSHA256: '995c8fc77b91ff6c24ff544e7569c19a583c5c4b3d8035a9b0745af1c688cc53',
    ccsdArraySHA256: '4eb2bf7d90b9e251647bcfaf6f4ed8f9eff61b6fcf5cfc65103fea6815f89102',
    sourceSpin: 0, spinSemantics: sourceSpinSemantics,
    occupations: Object.freeze({ 1: 2, 14: 0 }) }),
  'qm9_000015:frame-000254': Object.freeze({
    moleculeId: 'qm9_000015', geometryFrameSHA256: '40df34763648b0f0f40d99016bbb8f28fd13e731e56d43339bc2f3e4db8379b3',
    decodedPayloadSHA256: 'ae8ffe806baff6be5fa12ba45cfd3ad0d16d0da107ecebe2d8dc864d2a0ef245',
    ccsdArraySHA256: 'c98caee35d1ed0ac5d8e02d2a010698f2a2ae67a4e13cabe49ca11350e04eacc',
    sourceSpin: 0, spinSemantics: sourceSpinSemantics,
    occupations: Object.freeze({ 1: 2, 14: 0 }) })
});
const fail = code => { throw Object.assign(new Error('CAFES pair parity contract failed.'), { code }); };

export function checkCafesPairObservation(selection, value) {
  const expected = expectedSources[selection?.sampleId];
  if (!selection || !value || value.sampleId !== selection.sampleId
    || !expected || value.field !== selection.field || !['rhf-mo','ccsd-density'].includes(selection.field)
    || value.source?.moleculeId !== expected.moleculeId || value.source?.geometryFrameSHA256 !== expected.geometryFrameSHA256
    || value.source?.decodedPayloadSHA256 !== expected.decodedPayloadSHA256
    || value.source?.ccsdArraySHA256 !== expected.ccsdArraySHA256
    || value.source?.license !== 'CC BY 4.0' || value.basis !== 'def2-SVP'
    || value.sourceSpin !== expected.sourceSpin || value.spinSemantics !== expected.spinSemantics) fail('PAIR_IDENTITY');
  if (selection.field === 'rhf-mo') {
    const expectedOccupation = expected.occupations[selection.index];
    if (expectedOccupation === undefined || !Object.hasOwn(value, 'sourceOrbitalOccupation')
      || value.sourceOrbitalIndex !== selection.index || value.sourceOrbitalOccupation !== expectedOccupation
      || value.method !== 'source RHF' || value.units !== 'bohr^-3/2'
      || value.fieldSemantics !== rhfFieldSemantics) fail('PAIR_OCCUPATION');
  } else if (value.sourceOrbitalIndex !== null
    || value.method !== 'source CCSD spin-summed unrelaxed 1-RDM' || value.units !== 'electron/bohr^3'
    || value.sourceOrbitalOccupation !== null || value.fieldSemantics !== 'spin-summed unrelaxed CCSD 1-RDM, includes reference; no orbital response'
    || value.source?.ccsdArraySHA256 !== expected.ccsdArraySHA256) fail('PAIR_DENSITY_IDENTITY');
  if (value.parityEvidence && (!/^[a-f0-9]{64}$/.test(value.parityEvidence.gridComparisonSHA256 || '')
    || !/^[a-f0-9]{64}$/.test(value.parityEvidence.gridDefinitionSHA256 || '')
    || !Number.isFinite(value.parityEvidence.voxelVolumeBohr3) || value.parityEvidence.voxelVolumeBohr3 <= 0
    || selection.field === 'ccsd-density' && (!Number.isFinite(value.parityEvidence.finiteGridIntegralElectronCount)
      || !Number.isFinite(value.parityEvidence.rawSampleSum) || typeof value.parityEvidence.normalizationStatus !== 'string'
      || !validNestedQuadrature(value.parityEvidence.nestedQuadrature, value.parityEvidence.voxelVolumeBohr3,
        value.parityEvidence.finiteGridIntegralElectronCount)))) fail('PAIR_GRID_EVIDENCE');
  return Object.freeze({ sampleId: value.sampleId, field: value.field,
    sourceOrbitalIndex: value.sourceOrbitalIndex,
    sourceOrbitalOccupation: value.sourceOrbitalOccupation, sourceSpin: value.sourceSpin,
    spinSemantics: value.spinSemantics, fieldSemantics: value.fieldSemantics,
    geometryFrameSHA256: value.source.geometryFrameSHA256, derivedCubeSHA256: value.derivedCubeSHA256 });
}

export function projectCafesPairParity(selection, value) {
  const identity = checkCafesPairObservation(selection, value);
  if (!value.parityEvidence) fail('PAIR_GRID_EVIDENCE');
  return Object.freeze({ sampleId: identity.sampleId, field: identity.field, sourceOrbitalIndex: identity.sourceOrbitalIndex,
    sourceOrbitalOccupation: identity.sourceOrbitalOccupation, sourceSpin: identity.sourceSpin,
    spinSemantics: identity.spinSemantics, fieldSemantics: identity.fieldSemantics, units: value.units,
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

function closeNumber(actual, expected) {
  return Number.isFinite(actual) && Number.isFinite(expected)
    && Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(actual), Math.abs(expected));
}

function validNestedQuadrature(value, voxelVolumeBohr3, finiteGridIntegralElectronCount) {
  const coarseIntegral = value?.coarse?.finiteGridIntegralElectronCount;
  const fineIntegral = value?.fine?.finiteGridIntegralElectronCount;
  const difference = Math.abs(fineIntegral - coarseIntegral);
  const expectedRelative = fineIntegral === 0 ? null : difference / Math.abs(fineIntegral);
  return value?.method === 'nested tensor-product trapezoid; coarse nodes at stride 2 plus each terminal index, fine nodes at stride 1'
    && [value.coarse?.weightedDensitySum, value.coarse?.finiteGridIntegralElectronCount,
      value.fine?.weightedDensitySum, value.fine?.finiteGridIntegralElectronCount,
      value.absoluteCoarseFineDifferenceElectronCount].every(Number.isFinite)
    && closeNumber(value.coarse.weightedDensitySum * voxelVolumeBohr3, coarseIntegral)
    && closeNumber(value.fine.weightedDensitySum * voxelVolumeBohr3, fineIntegral)
    && closeNumber(finiteGridIntegralElectronCount, fineIntegral)
    && closeNumber(value.absoluteCoarseFineDifferenceElectronCount, difference)
    && (expectedRelative === null ? value.relativeCoarseFineDifference === null
      : closeNumber(value.relativeCoarseFineDifference, expectedRelative))
    && typeof value.evenDimensionTerminalInterval === 'string' && typeof value.interpretation === 'string';
}

export const CAFES_PAIR_SCIENCE_STATUS = Object.freeze({
  phaseInvariantAgreement: 'exact whole-orbital ± fingerprint retains relative signs; compared per record on the same declared grid, never across molecules',
  densityNormalization: 'withheld: signed finite-grid integral and nested coarse/fine indicator are reported separately; physical error, source rights, and convergence remain unverified',
  gridError: 'withheld: coarse/fine difference is not an error bound; no independent reference grid or declared physical error bound'
});
