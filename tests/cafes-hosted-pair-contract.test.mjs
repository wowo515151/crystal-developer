import assert from 'node:assert/strict';
import test from 'node:test';
import { CAFES_PAIR_SELECTIONS, checkCafesPairObservation, projectCafesPairParity, CAFES_PAIR_SCIENCE_STATUS } from '../scripts/cafes-pair-parity-contract.mjs';

const retained = {
  'qm9_000014:frame-000270': { moleculeId: 'qm9_000014', frame: '888245824984ace5ab5d4bcb7f6eea8f28584d9406181cf55f375dc2bf58d015',
    decoded: '995c8fc77b91ff6c24ff544e7569c19a583c5c4b3d8035a9b0745af1c688cc53', ccsd: '4eb2bf7d90b9e251647bcfaf6f4ed8f9eff61b6fcf5cfc65103fea6815f89102' },
  'qm9_000015:frame-000254': { moleculeId: 'qm9_000015', frame: '40df34763648b0f0f40d99016bbb8f28fd13e731e56d43339bc2f3e4db8379b3',
    decoded: 'ae8ffe806baff6be5fa12ba45cfd3ad0d16d0da107ecebe2d8dc864d2a0ef245', ccsd: 'c98caee35d1ed0ac5d8e02d2a010698f2a2ae67a4e13cabe49ca11350e04eacc' }
};
const spinSemantics = 'Source restricted RHF with source spin=0; source spatial MO coefficients, per-orbital alpha/beta labels not supplied.';
const rhfSemantics = 'source RHF spatial molecular-orbital amplitude; source occupation is supplied separately; no orbital-specific alpha/beta channel label';
const densitySemantics = 'spin-summed unrelaxed CCSD 1-RDM, includes reference; no orbital response';
function observation(selection) {
  const source = retained[selection.sampleId];
  const density = selection.field === 'ccsd-density';
  return { sampleId: selection.sampleId, field: selection.field, sourceOrbitalIndex: density ? null : selection.index,
    sourceOrbitalOccupation: density ? null : ({ 1: 2, 14: 0 })[selection.index],
    sourceSpin: 0, spinSemantics, fieldSemantics: density ? densitySemantics : rhfSemantics,
    method: density ? 'source CCSD spin-summed unrelaxed 1-RDM' : 'source RHF',
    units: density ? 'electron/bohr^3' : 'bohr^-3/2', basis: 'def2-SVP',
    derivedCubeSHA256: 'a'.repeat(64), source: { moleculeId: source.moleculeId,
      geometryFrameSHA256: source.frame, decodedPayloadSHA256: source.decoded, license: 'CC BY 4.0', ccsdArraySHA256: source.ccsd } };
}

test('fixed C2H6O pair asks for occupied, virtual and separate density selections on each exact frame', () => {
  assert.equal(CAFES_PAIR_SELECTIONS.length, 6);
  for (const selection of CAFES_PAIR_SELECTIONS) assert.ok(checkCafesPairObservation(selection, observation(selection)));
  assert.deepEqual([...new Set(CAFES_PAIR_SELECTIONS.map(row => row.sampleId))], Object.keys(retained));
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
  assert.throws(() => checkCafesPairObservation(density, badDensity), { code: 'PAIR_IDENTITY' });
});

test('all pinned RHF comparisons require the observed retained occupation and reject arbitrary or swapped selections', () => {
  const orbitals = CAFES_PAIR_SELECTIONS.filter(selection => selection.field === 'rhf-mo');
  assert.equal(orbitals.length, 4);
  for (const selection of orbitals) {
    const valid = observation(selection);
    const oppositeOccupation = valid.sourceOrbitalOccupation === 2 ? 0 : 2;
    assert.throws(() => projectCafesPairParity(selection, { ...valid, sourceOrbitalOccupation: oppositeOccupation }),
      { code: 'PAIR_OCCUPATION' });
    assert.throws(() => projectCafesPairParity(selection, { ...valid, units: 'electron/bohr^3' }),
      { code: 'PAIR_OCCUPATION' });
    const missing = { ...valid }; delete missing.sourceOrbitalOccupation;
    assert.throws(() => projectCafesPairParity(selection, missing), { code: 'PAIR_OCCUPATION' });
    assert.throws(() => projectCafesPairParity({ ...selection, index: 15 }, valid), { code: 'PAIR_OCCUPATION' });
  }
  const first = orbitals[0], repeatedFormula = orbitals[2];
  assert.equal(retained[first.sampleId].moleculeId, 'qm9_000014');
  assert.equal(retained[repeatedFormula.sampleId].moleculeId, 'qm9_000015');
  assert.notEqual(retained[first.sampleId].frame, retained[repeatedFormula.sampleId].frame);
  assert.throws(() => checkCafesPairObservation(first, observation(repeatedFormula)), { code: 'PAIR_IDENTITY' });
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
  assert.equal(projected.sourceOrbitalOccupation, null);
  assert.equal(projected.fieldSemantics, densitySemantics);
  assert.equal(projected.sourceSpin, 0);
  assert.equal(projected.units, 'electron/bohr^3');
  assert.equal(projected.spinSemantics, spinSemantics);
  assert.equal(projected.rawSampleSum, -8);
  assert.equal(projected.voxelVolumeBohr3, 2);
  assert.equal(projected.finiteGridIntegralElectronCount, -1);
  assert.equal(projected.nestedQuadrature.coarse.finiteGridIntegralElectronCount, -0.5);
  assert.equal(projected.nestedQuadrature.absoluteCoarseFineDifferenceElectronCount, 0.5);
  assert.throws(() => checkCafesPairObservation(density, { ...value, parityEvidence: { ...value.parityEvidence,
    nestedQuadrature: { ...value.parityEvidence.nestedQuadrature, fine: undefined } } }), { code: 'PAIR_GRID_EVIDENCE' });
  for (const mutate of [
    row => { row.nestedQuadrature.coarse.weightedDensitySum += 1; },
    row => { row.nestedQuadrature.coarse.finiteGridIntegralElectronCount += 1; },
    row => { row.finiteGridIntegralElectronCount += 1; },
    row => { row.nestedQuadrature.absoluteCoarseFineDifferenceElectronCount += 1; },
    row => { row.nestedQuadrature.relativeCoarseFineDifference += 1; }
  ]) {
    const forged = structuredClone(value.parityEvidence);
    mutate(forged);
    assert.throws(() => checkCafesPairObservation(density, { ...value, parityEvidence: forged }), { code: 'PAIR_GRID_EVIDENCE' });
  }
  const zero = structuredClone(value.parityEvidence);
  zero.finiteGridIntegralElectronCount = 0;
  zero.nestedQuadrature.fine = { weightedDensitySum: 0, finiteGridIntegralElectronCount: 0 };
  zero.nestedQuadrature.coarse = { weightedDensitySum: 0, finiteGridIntegralElectronCount: 0 };
  zero.nestedQuadrature.absoluteCoarseFineDifferenceElectronCount = 0;
  zero.nestedQuadrature.relativeCoarseFineDifference = null;
  assert.doesNotThrow(() => checkCafesPairObservation(density, { ...value, parityEvidence: zero }));
  zero.nestedQuadrature.relativeCoarseFineDifference = 0;
  assert.throws(() => checkCafesPairObservation(density, { ...value, parityEvidence: zero }), { code: 'PAIR_GRID_EVIDENCE' });
});
