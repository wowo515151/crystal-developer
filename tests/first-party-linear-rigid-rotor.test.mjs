import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateFirstPartyLinearRigidRotor } from '../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-core.mjs';
import { FirstPartyLinearRigidRotorInputLimits, validateFirstPartyLinearRigidRotorInput } from '../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-contract.mjs';
import { symmetricEigenDecomposition } from '../dataviewer/solvers/adapters/first-party-symmetric-eigen.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/first-party-linear-rigid-rotor-reference.json', import.meta.url), 'utf8'));
function within(actual, expectedText, absolute = Number(fixture.comparisonTolerance.absoluteCmInverse), relative = Number(fixture.comparisonTolerance.relative)) {
  const expected = Number(expectedText);
  const tolerance = absolute + relative * Math.abs(expected);
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${actual} within ${tolerance} of ${expectedText}`);
}
function byLabel(result, label) {
  const found = result.metrics.find(item => item.label === label);
  assert.ok(found, `metric exists: ${label}`);
  return found;
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }

test('three independent 65-digit Decimal-derived references match B, J=1/J=2 levels, and supplied perpendicular moments', () => {
  for (const reference of fixture.cases) {
    const result = calculateFirstPartyLinearRigidRotor(reference.input);
    assert.equal(result.rotor.maximumJ, 2);
    within(result.rotor.perpendicularMomentDaltonAngstrom2, reference.perpendicularMomentDaltonAngstrom2, 1e-14, 1e-14);
    within(result.rotor.rotationalConstantCmInverse, reference.rotationalConstantCmInverse);
    within(result.rotor.levels.find(level => level.J === 1).energyCmInverse, reference.levelJ1CmInverse);
    within(result.rotor.levels.find(level => level.J === 2).energyCmInverse, reference.levelJ2CmInverse);
    assert.equal(result.rotor.adjacentLevelGaps.length, 2);
    for (const gap of result.rotor.adjacentLevelGaps) {
      assert.equal(gap.upperJ, gap.lowerJ + 1);
      within(gap.gapCmInverse, String(2 * result.rotor.rotationalConstantCmInverse * (gap.lowerJ + 1)), 0, 1e-15);
    }
    assert.ok(result.rotor.linearityResidual <= result.rotor.linearityTolerance);
    assert.ok(Number.isFinite(result.rotor.normalizedEigenResidual));
    assert.match(result.provenance.tableMeaning, /not allowed or observable spectral lines/u);
    assert.match(result.provenance.excludedPhysics, /No dipole or selection rule, intensity, population, spin weight, vibration, centrifugal distortion/u);
    assert.deepEqual(result.network.edges, []);
  }
  assert.equal(fixture.limits.adjacentLevelGapsAreNotObservableLines, true);
});

test('rotational levels and adjacent gaps obey the declared formula through J=20 with finite units', () => {
  const input = { ...fixture.cases[0].input, maximumJ: 20 };
  const result = calculateFirstPartyLinearRigidRotor(input);
  assert.equal(result.rotor.levels.length, 21);
  assert.equal(result.rotor.adjacentLevelGaps.length, 20);
  assert.deepEqual(result.rotor.levels[0], { J: 0, energyCmInverse: 0 });
  for (let J = 0; J <= 20; J++) {
    const level = result.rotor.levels.find(entry => entry.J === J);
    assert.ok(level && Number.isFinite(level.energyCmInverse));
    within(level.energyCmInverse, String(result.rotor.rotationalConstantCmInverse * J * (J + 1)), 0, 1e-15);
    if (J < 20) {
      const gap = result.rotor.adjacentLevelGaps.find(entry => entry.lowerJ === J);
      assert.ok(gap && Number.isFinite(gap.gapCmInverse));
      within(gap.gapCmInverse, String(2 * result.rotor.rotationalConstantCmInverse * (J + 1)), 0, 1e-15);
    }
  }
  assert.equal(byLabel(result, 'Rigid-rotor constant B').units, 'cm⁻¹');
  assert.equal(byLabel(result, 'Perpendicular moment mean').units, 'Da Å²');
});

test('oblique proper rotation and translation preserve B and center output by COM only', () => {
  const source = {
    name: 'oblique-rotor-source',
    coordinatesAngstrom: [[-0.5,0,0],[0.5,0,0]],
    massesDalton: [1,1],
    siteLabels: ['A','B'],
    maximumJ: 2,
  };
  const transformed = {
    ...source,
    name: 'rigidly-transformed',
    coordinatesAngstrom: source.coordinatesAngstrom.map(([x, y, z]) => [0.6*x - 0.8*y + 11, 0.8*x + 0.6*y - 7, z + 5]),
  };
  const originalResult = calculateFirstPartyLinearRigidRotor(source);
  const transformedResult = calculateFirstPartyLinearRigidRotor(transformed);
  within(transformedResult.rotor.rotationalConstantCmInverse, String(originalResult.rotor.rotationalConstantCmInverse), 0, 2e-14);
  within(transformedResult.rotor.linearityResidual, String(originalResult.rotor.linearityResidual), 1e-15, 2e-10);
  const mappedBack = transformedResult.network.nodeCoordinatesAngstrom.map(([x, y, z]) => [0.6*x + 0.8*y, -0.8*x + 0.6*y, z]);
  originalResult.network.nodeCoordinatesAngstrom.forEach((point, i) => point.forEach((value, axis) => within(mappedBack[i][axis], String(value), 1e-14, 1e-14)));
  within(transformedResult.rotor.perpendicularMomentDaltonAngstrom2, '0.5', 1e-14, 1e-14);
  assert.deepEqual(transformedResult.network.nodeLabels, source.siteLabels);
  assert.deepEqual(transformedResult.network.edges, []);
  assert.match(transformedResult.network.coordinatesMeaning, /translated by the supplied-mass center of mass only/u);
});

test('tensor normalization preserves a tiny oblique rotor that legacy max-one convergence misclassifies', () => {
  const normalInput = {
    name: 'oblique-normal-scale', coordinatesAngstrom: [[-0.3,-0.4,0],[0.3,0.4,0]],
    massesDalton: [1,1], siteLabels: ['A','B'], maximumJ: 2,
  };
  const tinyInput = { ...normalInput, name: 'tiny-oblique-scale', coordinatesAngstrom: [[-0.3e-8,-0.4e-8,0],[0.3e-8,0.4e-8,0]] };
  const normal = calculateFirstPartyLinearRigidRotor(normalInput);
  const tiny = calculateFirstPartyLinearRigidRotor(tinyInput);
  const scaleSquared = 1e-16;
  const unnormalizedTinyTensor = [
    0.32*scaleSquared, -0.24*scaleSquared, 0,
    -0.24*scaleSquared, 0.18*scaleSquared, 0,
    0, 0, 0.5*scaleSquared,
  ];
  const legacyScaleEigenvalues = symmetricEigenDecomposition(unnormalizedTinyTensor, 3).eigenvalues;
  const legacyScaleMeanPerpendicular = (legacyScaleEigenvalues[1] + legacyScaleEigenvalues[2]) / 2;
  const legacyScaleResidual = Math.max(Math.abs(legacyScaleEigenvalues[0]),
    Math.abs(legacyScaleEigenvalues[2] - legacyScaleEigenvalues[1])) / legacyScaleMeanPerpendicular;
  assert.ok(legacyScaleResidual > tiny.rotor.linearityTolerance,
    'the unnormalized tensor is below the Jacobi solver max-one convergence threshold and is incorrectly non-linear');
  assert.ok(tiny.rotor.perpendicularMomentDaltonAngstrom2 > 0);
  within(tiny.rotor.perpendicularMomentDaltonAngstrom2, String(normal.rotor.perpendicularMomentDaltonAngstrom2 * 1e-16), 0, 1e-13);
  within(tiny.rotor.rotationalConstantCmInverse, String(normal.rotor.rotationalConstantCmInverse * 1e16), 0, 2e-13);
  assert.ok(tiny.rotor.linearityResidual <= tiny.rotor.linearityTolerance);
  assert.ok(tiny.rotor.normalizedPrincipalMoments.every(Number.isFinite));
});

test('near-linear residual is accepted just inside and rejected just outside the frozen relative tolerance', () => {
  const tolerance = Number(fixture.constants.linearityRelativeTolerance);
  const makeInput = (residualTarget, name) => {
    // For this symmetric three-site perturbation the normalized minimum
    // inertia eigenvalue ratio is delta^2/(3 + delta^2/2).
    const deltaSquared = 3 * residualTarget / (1 - residualTarget / 2);
    const delta = Math.sqrt(deltaSquared);
    return {
      name,
      coordinatesAngstrom: [[-1,0,0],[0,delta,0],[1,0,0]],
      massesDalton: [1,1,1],
      siteLabels: ['A','B','C'],
      maximumJ: 1,
    };
  };
  const inside = calculateFirstPartyLinearRigidRotor(makeInput(tolerance * 0.99, 'near-linear-inside'));
  assert.ok(inside.rotor.linearityResidual <= tolerance);
  assert.ok(inside.rotor.linearityResidual > tolerance * 0.98);
  assert.throws(() => calculateFirstPartyLinearRigidRotor(makeInput(tolerance * 1.01, 'near-linear-outside')), /not linear/u);
});

test('coincident, non-linear and unrepresentable zero-moment inputs reject', () => {
  const base = fixture.cases[0].input;
  assert.throws(() => calculateFirstPartyLinearRigidRotor({
    ...base, coordinatesAngstrom: [[4,5,6],[4,5,6]],
  }), /positive finite inertia tensor/u);
  assert.throws(() => calculateFirstPartyLinearRigidRotor({
    name:'triangle', coordinatesAngstrom:[[0,0,0],[1,0,0],[0,1,0]], massesDalton:[1,1,1], siteLabels:['A','B','C'], maximumJ:3,
  }), /not linear/u);
  assert.throws(() => calculateFirstPartyLinearRigidRotor({
    ...base, name:'underflow-moment', coordinatesAngstrom:[[-5e-201,0,0],[5e-201,0,0]],
  }), /positive finite inertia tensor/u);
});

test('strict shared point-mass limits, exact fields, dense arrays, and maximumJ bounds are enforced', () => {
  const base = fixture.cases[0].input;
  assert.equal(Object.isFrozen(FirstPartyLinearRigidRotorInputLimits.exactKeys), true);
  assert.throws(() => FirstPartyLinearRigidRotorInputLimits.exactKeys.push('unexpected'), TypeError);
  assert.throws(() => { FirstPartyLinearRigidRotorInputLimits.exactKeys[0] = 'unexpected'; }, TypeError);
  assert.deepEqual(validateFirstPartyLinearRigidRotorInput(base), base);
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, extra: true }), /exactly/u);
  const { maximumJ, ...missing } = base;
  assert.throws(() => validateFirstPartyLinearRigidRotorInput(missing), /exactly/u);
  for (const value of [0, 21, 1.5, '2', Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, maximumJ: value }), /maximumJ/u);
  }
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, coordinatesAngstrom: [[0,0,0],[200.01,0,0]] }), /±200/u);
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, massesDalton: [0,1] }), /mass/u);
  const sparse = { ...base, coordinatesAngstrom: base.coordinatesAngstrom.slice() };
  delete sparse.coordinatesAngstrom[1];
  assert.throws(() => validateFirstPartyLinearRigidRotorInput(sparse), /dense|2–64/u);
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, name: 'x'.repeat(32_001) }), /at most 32000/u);
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, [Symbol('extra')]: 1 }), /exactly/u);
  assert.deepEqual(validateFirstPartyLinearRigidRotorInput(Object.assign(Object.create(null), base)), base,
    'the shared legacy validator intentionally permits null-prototype plain records');
});

test('rotor input snapshots only enumerable data descriptors before serialization or bounded copies', () => {
  const base = fixture.cases[0].input;
  let rootGetterCalls = 0;
  const rootAccessor = { ...base };
  Object.defineProperty(rootAccessor, 'maximumJ', { enumerable: true, get() { rootGetterCalls++; return rootGetterCalls === 1 ? 2 : 21; } });
  assert.throws(() => validateFirstPartyLinearRigidRotorInput(rootAccessor), /only enumerable data fields/u);
  assert.equal(rootGetterCalls, 0, 'maximumJ accessor is rejected without invocation');

  let massGetterCalls = 0;
  const masses = [...base.massesDalton];
  Object.defineProperty(masses, '0', { enumerable: true, configurable: true, get() { massGetterCalls++; return massGetterCalls === 1 ? 1 : 10_001; } });
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, massesDalton: masses }), /data values/u);
  assert.equal(massGetterCalls, 0, 'nested changing mass accessor is rejected before it runs');

  let coordinateGetterCalls = 0;
  const rows = base.coordinatesAngstrom.map(point => [...point]);
  Object.defineProperty(rows[0], '0', { enumerable: true, configurable: true, get() { coordinateGetterCalls++; return coordinateGetterCalls === 1 ? -0.5 : 200; } });
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, coordinatesAngstrom: rows }), /data values/u);
  assert.equal(coordinateGetterCalls, 0, 'nested changing coordinate accessor is rejected before it runs');

  let iteratorCalls = 0;
  const customIterator = [...base.siteLabels];
  Object.defineProperty(customIterator, Symbol.iterator, { enumerable: false, value() { iteratorCalls++; return [][Symbol.iterator](); } });
  assert.throws(() => validateFirstPartyLinearRigidRotorInput({ ...base, siteLabels: customIterator }), /extra properties/u);
  assert.equal(iteratorCalls, 0, 'an own iterator hook is rejected without invocation');

  let toJSONCalls = 0;
  const customJSON = { ...base, toJSON() { toJSONCalls++; return base; } };
  assert.throws(() => validateFirstPartyLinearRigidRotorInput(customJSON), /exactly/u);
  assert.equal(toJSONCalls, 0, 'input toJSON hooks are rejected before JSON.stringify');
  assert.deepEqual(validateFirstPartyLinearRigidRotorInput(Object.assign(Object.create(null), base)), base,
    'null-prototype JSON records remain supported');
});


