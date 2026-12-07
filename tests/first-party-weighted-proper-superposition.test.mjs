import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import {
  calculateFirstPartyProperSuperposition,
  fitFirstPartyProperSuperposition,
} from '../dataviewer/solvers/adapters/first-party-proper-superposition-core.mjs';
import { validateFirstPartyProperSuperpositionInput } from '../dataviewer/solvers/adapters/first-party-proper-superposition-contract.mjs';
import { runFirstPartyProperSuperposition } from '../dataviewer/solvers/adapters/first-party-proper-superposition-adapter.mjs';

const weightedFixtureBytes = readFileSync(new URL('./fixtures/first-party-weighted-proper-superposition-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(weightedFixtureBytes).digest('hex'), 'b7d45d107dd895e7e8255cc619913b0f7319725eac6e57eb40df1fe82c2da3d2');
const weightedFixture = JSON.parse(weightedFixtureBytes.toString('utf8'));
const defaultFixtureBytes = readFileSync(new URL('./fixtures/first-party-proper-rigid-superposition-reference.json', import.meta.url));
const defaultFixture = JSON.parse(defaultFixtureBytes.toString('utf8'));
const FIT_TOLERANCE = 1e-9;
const LEGACY_DEFAULT_PROVENANCE = {
  engine: 'Original first-party Horn unit-quaternion proper rigid fit',
  method: 'equal-weight least-squares rotation and translation at fixed scale 1',
  pairedSiteConvention: 'same array index in source and target; no correspondence or atom mapping is inferred',
  quaternionMatrixConvention: 'H_ab=sum centeredSource[a]*centeredTarget[b]; source maps to target by q*r*q-conjugate',
  properRotationConstraint: 'unit quaternion only; determinant +1; mirror/reflection fitting is forbidden',
  nonUniqueOrientationPolicy: 'reject top eigenvalue gap <= 1e-8 * max(1, Horn matrix infinity norm)',
  rmsdDefinition: 'square root of mean squared Euclidean residual across caller-ordered pairs, in Angstroms',
  limits: 'Coordinate registration only. No scale fitting, molecular energy, atom matching, mirror fit, bond inference, or physical-accuracy claim.',
};

function numberFromExact(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') throw new TypeError('Expected exact fixture number.');
  const rational = /^(-?\d+)\/(\d+)$/u.exec(value);
  if (rational) return Number(rational[1]) / Number(rational[2]);
  if (/^-?\d+$/u.test(value)) return Number(value);
  throw new TypeError(`Unsupported exact fixture number: ${value}`);
}

function expectArrayClose(actual, expected, tolerance = FIT_TOLERANCE, path = 'array') {
  assert.equal(Array.isArray(actual), true, `${path} is an array`);
  assert.equal(actual.length, expected.length, `${path} length`);
  expected.forEach((value, index) => {
    if (Array.isArray(value)) expectArrayClose(actual[index], value, tolerance, `${path}[${index}]`);
    else assert.ok(Math.abs(actual[index] - numberFromExact(value)) <= tolerance, `${path}[${index}]`);
  });
}

test('frozen weighted references verify centering, Horn maximum, proper transform, residuals, and objective', () => {
  assert.equal(weightedFixture.schemaVersion, 1);
  assert.deepEqual(weightedFixture.cases.map(item => item.id), [
    'weighted-tetra-exact-rigid',
    'weighted-axis-compromise',
    'weighted-axis-compromise-scale2',
    'weighted-axis-reflection-proper-only',
  ]);
  for (const reference of weightedFixture.cases) {
    const fit = fitFirstPartyProperSuperposition(reference.input);
    const result = calculateFirstPartyProperSuperposition(reference.input);
    const exact = reference.exact;
    const expected = reference.binary64Expected;
    expectArrayClose(fit.crossSum, exact.crossSumH_sourceRow_targetColumn);
    expectArrayClose(fit.hornMatrix, exact.hornMatrix);
    expectArrayClose(fit.rotation, exact.rotationSourceToTarget);
    expectArrayClose(fit.translation.map(value => [value]), exact.translationAngstrom.map(value => [value]));
    expectArrayClose(fit.alignedSource, exact.alignedSourceCoordinatesAngstrom);
    expectArrayClose(fit.residualVectors, exact.residualVectorsTargetMinusAlignedAngstrom);
    expectArrayClose(fit.residualDistances.map(value => [value * value]), exact.perPairResidualSquaredAngstrom2.map(value => [value]));
    assert.ok(Math.abs(fit.rotationDeterminant - 1) <= 1e-9);
    assert.ok(fit.rotationOrthogonalityError <= 1e-9);
    assert.ok(Math.abs(fit.hornMatrixInfinityNorm - numberFromExact(exact.hornMatrixInfinityNorm)) <= 1e-9);
    assert.ok(Math.abs(fit.maximumEigenvalue - numberFromExact(exact.maximumEigenvalue)) <= 1e-8);
    assert.ok(fit.largestEigenvalueGap > 1e-8 * Math.max(1, fit.hornMatrixInfinityNorm));
    assert.ok(Math.abs(fit.objectiveNormalizedSumSquaredResiduals - numberFromExact(exact.normalizedWeightedSumSquaredResidualsAngstrom2)) <= FIT_TOLERANCE);
    assert.ok(Math.abs(fit.objectiveMeanSquaredResiduals - numberFromExact(exact.weightedMeanSquaredResidualsAngstrom2)) <= FIT_TOLERANCE);
    assert.ok(Math.abs(fit.objectiveRmsd ** 2 - fit.objectiveMeanSquaredResiduals) <= FIT_TOLERANCE);
    assert.ok(Math.abs(fit.sumSquaredResiduals - numberFromExact(exact.unweightedSumSquaredResidualsAngstrom2)) <= FIT_TOLERANCE);
    assert.ok(Math.abs(fit.rmsd - expected.unweightedResidualRmsd.binary64) <= FIT_TOLERANCE);
    const validated = validateSolverResult(result);
    assert.match(result.provenance.rmsdDefinition, /^Weighted RMSD/u);
    assert.match(result.provenance.quaternionMatrixConvention, /alpha_i/u);
    assert.match(result.provenance.unweightedFitHelperFields, /remain unweighted/u);
    assert.equal(validated.metrics.length, expected.metrics.length);
    expected.metrics.forEach((item, index) => {
      assert.equal(validated.metrics[index].label, item.label);
      assert.equal(validated.metrics[index].units, item.units);
      assert.ok(Math.abs(validated.metrics[index].value - item.value) <= FIT_TOLERANCE);
    });
    expectArrayClose(validated.network.nodeCoordinatesAngstrom, expected.alignedSourceCoordinatesAngstrom);
    expectArrayClose(fit.rotation, expected.rotationSourceToTarget);
    expectArrayClose(fit.translation.map(value => [value]), expected.translationAngstrom.map(value => [value]));
    assert.equal(validated.network.nodeLabels.join(','), reference.input.siteLabels.join(','));
    assert.deepEqual(validated.network.edges, []);
    assert.equal(validated.network.nodeCoordinatesAngstrom.length, reference.input.siteLabels.length);
  }
  assert.equal(weightedFixture.cases.reduce((sum, item) => sum + item.numericReferenceScalarCountPerActorPhase, 0), 92);
});

test('omitted weights preserve legacy defaults and explicit uniform weights shortcut to the same fit', () => {
  const oldInput = defaultFixture.cases[0].input;
  const omitted = fitFirstPartyProperSuperposition(oldInput);
  const result = calculateFirstPartyProperSuperposition(oldInput);
  assert.deepEqual(omitted.input, oldInput);
  assert.equal(Object.hasOwn(omitted.input, 'relativeWeights'), false);
  assert.equal(omitted.sumSquaredResiduals, omitted.objectiveNormalizedSumSquaredResiduals);
  assert.equal(omitted.rmsd, omitted.objectiveRmsd);
  assert.equal(result.metrics[0].label, 'RMSD');
  assert.equal(result.summary, `Proper rigid superposition of ${oldInput.siteLabels.length} caller-ordered point pairs; RMSD ${omitted.rmsd} Å at fixed scale 1.`);
  assert.deepEqual(result.provenance, LEGACY_DEFAULT_PROVENANCE);
  const uniform = fitFirstPartyProperSuperposition({ ...oldInput, relativeWeights: oldInput.siteLabels.map(() => 7) });
  expectArrayClose(uniform.rotation, omitted.rotation);
  expectArrayClose(uniform.translation.map(value => [value]), omitted.translation.map(value => [value]));
  expectArrayClose(uniform.alignedSource, omitted.alignedSource);
  assert.equal(uniform.objectiveMeanSquaredResiduals, omitted.objectiveMeanSquaredResiduals);
  assert.equal(calculateFirstPartyProperSuperposition({ ...oldInput, relativeWeights: [7, 7, 7, 7] }).metrics[0].label, 'Weighted RMSD');
});

test('weight-scale twin preserves normalized matrix, fit, residuals, and objective', () => {
  const first = weightedFixture.cases.find(item => item.id === 'weighted-axis-compromise');
  const doubled = weightedFixture.cases.find(item => item.id === 'weighted-axis-compromise-scale2');
  const a = fitFirstPartyProperSuperposition(first.input);
  const b = fitFirstPartyProperSuperposition(doubled.input);
  expectArrayClose(b.input.relativeWeights.map((value, index) => [value]), a.input.relativeWeights.map(value => [value * 2]));
  expectArrayClose(a.rotation, b.rotation);
  expectArrayClose(a.translation.map(value => [value]), b.translation.map(value => [value]));
  expectArrayClose(a.hornMatrix, b.hornMatrix);
  expectArrayClose(a.residualDistances.map(value => [value]), b.residualDistances.map(value => [value]));
  assert.equal(a.objectiveMeanSquaredResiduals, b.objectiveMeanSquaredResiduals);
  assert.equal(a.objectiveNormalizedSumSquaredResiduals, b.objectiveNormalizedSumSquaredResiduals);
});

test('relative weights require a dense ordinary positive bounded array without invoking caller hooks', () => {
  const base = weightedFixture.cases[0].input;
  const invalid = [null, 0, -1, NaN, Infinity, 1e-5, 1e5];
  for (const bad of invalid) {
    assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, relativeWeights: [1, 1, bad, 1] }), /relative weight/u);
  }
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, relativeWeights: [1, 1, 1] }), /relative weight/u);
  const sparse = [1, 2, 3, 4];
  delete sparse[2];
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, relativeWeights: sparse }), /relative weight/u);

  let invoked = 0;
  const accessorWeights = [1, 2, 3, 4];
  Object.defineProperty(accessorWeights, '2', { get() { invoked++; return 3; } });
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, relativeWeights: accessorWeights }), /relative weight/u);
  const hookedWeights = [1, 2, 3, 4];
  Object.defineProperty(hookedWeights, 'toJSON', { value() { invoked++; return this; } });
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, relativeWeights: hookedWeights }), /relative weight/u);
  const iteratedWeights = [1, 2, 3, 4];
  Object.defineProperty(iteratedWeights, Symbol.iterator, { get() { invoked++; return Array.prototype[Symbol.iterator]; } });
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, relativeWeights: iteratedWeights }), /relative weight/u);
  const topLevelGetter = { ...base };
  Object.defineProperty(topLevelGetter, 'relativeWeights', { get() { invoked++; return [1, 2, 3, 4]; } });
  assert.throws(() => validateFirstPartyProperSuperpositionInput(topLevelGetter), /data properties/u);
  assert.equal(invoked, 0);
});

test('unequal positive weights do not make collapsed or collinear orientations unique', () => {
  const common = weightedFixture.cases[1].input;
  const collinear = {
    ...common,
    sourceCoordinatesAngstrom: [[-1, 0, 0], [0, 0, 0], [1, 0, 0], [2, 0, 0]],
    targetCoordinatesAngstrom: [[0, -1, 0], [0, 0, 0], [0, 1, 0], [0, 2, 0]],
    siteLabels: ['C1', 'C2', 'C3', 'C4'],
    relativeWeights: [1, 2, 3, 4],
  };
  const collapsed = {
    ...collinear,
    sourceCoordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
    targetCoordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
  };
  assert.throws(() => fitFirstPartyProperSuperposition(collinear), /nonunique orientation/u);
  assert.throws(() => fitFirstPartyProperSuperposition(collapsed), /nonunique orientation/u);
});

test('weighted 64-site rigid fit stays within existing metric and viewer limits', () => {
  const source = Array.from({ length: 64 }, (_, index) => [
    index - 32,
    (index * index) % 31 - 15,
    (index * index * index) % 37 - 18,
  ]);
  const target = source.map(([x, y, z]) => [x + 3, y - 2, z + 5]);
  const input = {
    name: 'weighted-translated-cloud-64',
    sourceCoordinatesAngstrom: source,
    targetCoordinatesAngstrom: target,
    siteLabels: source.map((_, index) => `P${index + 1}`),
    relativeWeights: source.map((_, index) => 1 + (index % 5)),
  };
  const result = validateSolverResult(calculateFirstPartyProperSuperposition(input));
  assert.equal(result.metrics.length, 65);
  assert.equal(result.metrics[0].label, 'Weighted RMSD');
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 64);
  assert.deepEqual(result.network.nodeLabels, input.siteLabels);
  assert.deepEqual(result.network.edges, []);
  assert.ok(result.network.nodeCoordinatesAngstrom.flat().every(value => Number.isFinite(value) && Math.abs(value) <= 1000));
  const fit = fitFirstPartyProperSuperposition(input);
  expectArrayClose(fit.translation.map(value => [value]), [[3], [-2], [5]]);
  assert.ok(fit.objectiveRmsd <= FIT_TOLERANCE);
});

test('module-worker adapter round-trips explicit weights through the existing mock-worker boundary', async () => {
  const oldWorker = globalThis.Worker;
  const workers = [];
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) {
      assert.equal(Object.hasOwn(message.input, 'relativeWeights'), true);
      queueMicrotask(() => this.listeners.get('message')?.({
        data: { type: 'result', requestId: message.requestId, result: calculateFirstPartyProperSuperposition(message.input) },
      }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const input = weightedFixture.cases.find(item => item.id === 'weighted-axis-compromise').input;
    const result = await runFirstPartyProperSuperposition(input);
    assert.equal(result.metrics[0].label, 'Weighted RMSD');
    assert.equal(result.network.nodeCoordinatesAngstrom.length, input.siteLabels.length);
    assert.equal(workers.length, 1);
    assert.equal(workers[0].terminated, true);
  } finally {
    globalThis.Worker = oldWorker;
  }
});
