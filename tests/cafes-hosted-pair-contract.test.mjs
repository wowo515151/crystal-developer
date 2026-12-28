import assert from 'node:assert/strict';
import test from 'node:test';
import { CAFES_PAIR_SELECTIONS, checkCafesPairObservation, projectCafesPairParity, CAFES_PAIR_SCIENCE_STATUS } from '../scripts/cafes-pair-parity-contract.mjs';

const frame = {
  'qm9_000014:frame-000270': '888245824984ace5ab5d4bcb7f6eea8f28584d9406181cf55f375dc2bf58d015',
  'qm9_000015:frame-000254': '40df34763648b0f0f40d99016bbb8f28fd13e731e56d43339bc2f3e4db8379b3'
};
function observation(selection) {
  const density = selection.field === 'ccsd-density';
  return { sampleId: selection.sampleId, field: selection.field, sourceOrbitalIndex: density ? null : selection.index,
    method: density ? 'source CCSD spin-summed unrelaxed 1-RDM' : 'source RHF',
    units: density ? 'electron/bohr^3' : 'bohr^-3/2', basis: 'def2-SVP',
    derivedCubeSHA256: 'a'.repeat(64), source: { geometryFrameSHA256: frame[selection.sampleId], license: 'CC BY 4.0',
      ccsdArraySHA256: 'b'.repeat(64) } };
}

test('fixed C2H6O pair asks for occupied, virtual and separate density selections on each exact frame', () => {
  assert.equal(CAFES_PAIR_SELECTIONS.length, 6);
  for (const selection of CAFES_PAIR_SELECTIONS) assert.ok(checkCafesPairObservation(selection, observation(selection)));
  assert.deepEqual([...new Set(CAFES_PAIR_SELECTIONS.map(row => row.sampleId))], Object.keys(frame));
  assert.deepEqual(CAFES_PAIR_SCIENCE_STATUS, {
    phaseInvariantAgreement: 'exact whole-orbital ± fingerprint retains relative signs; compared per record on the same declared grid, never across molecules',
    densityNormalization: 'withheld: signed finite-grid integral and nested coarse/fine indicator are reported separately; physical error, source rights, and convergence remain unverified',
    gridError: 'withheld: coarse/fine difference is not an error bound; no independent reference grid or declared physical error bound'
  });
});

test('stale frame, shifted source index, wrong field identity and malformed density identity fail closed', () => {
  const occupied = CAFES_PAIR_SELECTIONS[0], valid = observation(occupied);
  assert.throws(() => checkCafesPairObservation(occupied, { ...valid, source: { ...valid.source,
    geometryFrameSHA256: 'c'.repeat(64) } }), { code: 'PAIR_IDENTITY' });
  assert.throws(() => checkCafesPairObservation(occupied, { ...valid, sourceOrbitalIndex: 2 }), { code: 'PAIR_OCCUPATION' });
  assert.throws(() => checkCafesPairObservation(occupied, { ...valid, field: 'ccsd-density' }), { code: 'PAIR_IDENTITY' });
  const density = CAFES_PAIR_SELECTIONS[2], badDensity = observation(density);
  badDensity.source.ccsdArraySHA256 = 'unavailable';
  assert.throws(() => checkCafesPairObservation(density, badDensity), { code: 'PAIR_DENSITY_IDENTITY' });
});

test('density parity projection carries distinct raw, coarse/fine, volume-weighted and unverified fields', () => {
  const density = CAFES_PAIR_SELECTIONS[2], value = observation(density);
  value.parityEvidence = { gridComparisonSHA256: 'c'.repeat(64), gridDefinitionSHA256: 'd'.repeat(64), voxelVolumeBohr3: 2,
    rawSampleSum: -8, finiteGridIntegralElectronCount: -1,
    normalizationStatus: 'physical error, source rights, and convergence remain unverified',
    nestedQuadrature: { method: 'nested tensor-product trapezoid; coarse nodes at stride 2 plus each terminal index, fine nodes at stride 1',
      coarse: { weightedDensitySum: -0.25, finiteGridIntegralElectronCount: -0.5 },
      fine: { weightedDensitySum: -0.5, finiteGridIntegralElectronCount: -1 },
      absoluteCoarseFineDifferenceElectronCount: 0.5, relativeCoarseFineDifference: 0.5,
      evenDimensionTerminalInterval: 'short final interval', interpretation: 'not a physical error bound' } };
  const projected = projectCafesPairParity(density, value);
  assert.equal(projected.rawSampleSum, -8);
  assert.equal(projected.voxelVolumeBohr3, 2);
  assert.equal(projected.finiteGridIntegralElectronCount, -1);
  assert.equal(projected.nestedQuadrature.coarse.finiteGridIntegralElectronCount, -0.5);
  assert.equal(projected.nestedQuadrature.absoluteCoarseFineDifferenceElectronCount, 0.5);
  assert.throws(() => checkCafesPairObservation(density, { ...value, parityEvidence: { ...value.parityEvidence,
    nestedQuadrature: { ...value.parityEvidence.nestedQuadrature, fine: undefined } } }), { code: 'PAIR_GRID_EVIDENCE' });
});
