import assert from 'node:assert/strict';
import test from 'node:test';
import { CAFES_PAIR_SELECTIONS, checkCafesPairObservation, CAFES_PAIR_SCIENCE_STATUS } from '../scripts/cafes-pair-parity-contract.mjs';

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
    densityNormalization: 'withheld: finite-grid integral is reported separately and lacks declared quadrature error',
    gridError: 'withheld: no independent reference grid or declared error bound'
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
