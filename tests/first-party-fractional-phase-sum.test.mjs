import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateFirstPartyFractionalPhaseSumInput } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-contract.mjs';
import { calculateFirstPartyFractionalPhaseSum } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-core.mjs';

const reference = JSON.parse(readFileSync(new URL('./fixtures/first-party-fractional-phase-sum-reference.json', import.meta.url), 'utf8'));
const expectedNodeVersion = 'v24.22.3';

function metric(result, label) {
  const matches = result.metrics.filter(item => item.label === label);
  assert.equal(matches.length, 1, `one metric named ${label}`);
  return matches[0].value;
}

function assertReference(actual, expected) {
  const { absolute, relative } = reference.tolerance;
  for (const [key, label] of [
    ['real', 'Real part of S(h)'],
    ['imaginary', 'Imaginary part of S(h)'],
    ['squaredAmplitude', 'Squared amplitude |S(h)|^2'],
  ]) {
    const observed = metric(actual, label);
    assert.ok(Math.abs(observed - expected[key]) <= absolute + relative * Math.abs(expected[key]),
      `${label}: ${observed} is outside the frozen tolerance for ${expected[key]}`);
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test('uses the declared pinned Node runtime', () => {
  console.log(`OBSERVED_NODE_VERSION=${process.version}`);
  assert.equal(process.version, expectedNodeVersion);
});

test('matches the five frozen independent phase and skew-geometry references', () => {
  assert.equal(reference.cases.length, 5);
  for (const fixtureCase of reference.cases) {
    const result = calculateFirstPartyFractionalPhaseSum(fixtureCase.input);
    assertReference(result, fixtureCase.expected);
    assert.equal(result.metrics.length, 3);
    assert.ok(result.metrics.every(item => item.units === 'dimensionless'));
    if (fixtureCase.id === 'skew-cell-quarter-phase') {
      assert.equal(result.geometry.cellVolumeAngstrom3, 12);
      assert.deepEqual(result.geometry.siteNodes[1].cartesianCoordinatesAngstrom, [0.5, 0, 0]);
    }
  }
});

test('preserves canonical a/b/c vector keys through validation and public core calls', () => {
  for (const fixtureCase of reference.cases) {
    const normalized = validateFirstPartyFractionalPhaseSumInput(fixtureCase.input);
    assert.deepEqual(Object.keys(normalized.latticeVectorsAngstrom), ['a', 'b', 'c']);
    assert.ok(Object.isFrozen(normalized));
    assert.ok(Object.isFrozen(normalized.latticeVectorsAngstrom));
    assert.ok(Object.isFrozen(normalized.latticeVectorsAngstrom.a));
    assert.ok(Object.isFrozen(normalized.millerIndices));
    assert.ok(Object.isFrozen(normalized.fractionalSites));
    assert.deepEqual(normalized, validateFirstPartyFractionalPhaseSumInput(clone(normalized)));
    assert.deepEqual(calculateFirstPartyFractionalPhaseSum(fixtureCase.input), calculateFirstPartyFractionalPhaseSum(normalized));
  }
});

test('accepts zero and nonprimitive integer tuples and all-zero supplied weights', () => {
  const zero = calculateFirstPartyFractionalPhaseSum(reference.cases[0].input);
  const nonprimitive = calculateFirstPartyFractionalPhaseSum(reference.cases[2].input);
  assert.equal(metric(zero, 'Real part of S(h)'), 1.5);
  assert.equal(metric(nonprimitive, 'Real part of S(h)'), 2);

  const allZero = clone(reference.cases[0].input);
  allZero.millerIndices = [4, -2, 0];
  allZero.fractionalSites = [{ label: 'Only', fractionalCoordinates: [0.2, 0.3, 0.4], weightReduced: 0 }];
  const result = calculateFirstPartyFractionalPhaseSum(allZero);
  assert.deepEqual(result.metrics.map(item => item.value), [0, 0, 0]);
  assert.equal(result.geometry.siteNodes.length, 1);
});

test('returns only cell boundaries in the cell overlay and no point-graph edges', () => {
  const result = calculateFirstPartyFractionalPhaseSum(reference.cases[4].input);
  assert.equal(result.geometry.cellCornersAngstrom.length, 8);
  assert.equal(result.geometry.cellBoundarySegments.length, 12);
  assert.equal(new Set(result.geometry.cellBoundarySegments.map(edge => edge.join(':'))).size, 12);
  assert.deepEqual(result.geometry.siteEdges, []);
  assert.equal(result.geometry.siteNodes.length, 2);
});

test('obeys signed-index conjugacy and supplied-weight scaling', () => {
  const request = clone(reference.cases[3].input);
  const positive = calculateFirstPartyFractionalPhaseSum(request);
  request.millerIndices = request.millerIndices.map(value => -value);
  const negativeIndex = calculateFirstPartyFractionalPhaseSum(request);
  assert.equal(metric(negativeIndex, 'Real part of S(h)'), metric(positive, 'Real part of S(h)'));
  assert.equal(metric(negativeIndex, 'Imaginary part of S(h)'), -metric(positive, 'Imaginary part of S(h)'));
  assert.equal(metric(negativeIndex, 'Squared amplitude |S(h)|^2'), metric(positive, 'Squared amplitude |S(h)|^2'));

  const scaled = clone(reference.cases[3].input);
  scaled.fractionalSites = scaled.fractionalSites.map(site => ({ ...site, weightReduced: -2 * site.weightReduced }));
  const scaledResult = calculateFirstPartyFractionalPhaseSum(scaled);
  assert.equal(metric(scaledResult, 'Real part of S(h)'), -2 * metric(positive, 'Real part of S(h)'));
  assert.equal(metric(scaledResult, 'Imaginary part of S(h)'), -2 * metric(positive, 'Imaginary part of S(h)'));
  assert.equal(metric(scaledResult, 'Squared amplitude |S(h)|^2'), 4 * metric(positive, 'Squared amplitude |S(h)|^2'));
});

test('accepts the 32-site upper bound with exactly 32 generic nodes', () => {
  const request = clone(reference.cases[0].input);
  request.fractionalSites = Array.from({ length: 32 }, (_, index) => ({
    label: `P${String(index).padStart(2, '0')}`,
    fractionalCoordinates: [0, 0, 0],
    weightReduced: 0,
  }));
  const result = calculateFirstPartyFractionalPhaseSum(request);
  assert.equal(result.geometry.siteNodes.length, 32);
  assert.deepEqual(result.metrics.map(item => item.value), [0, 0, 0]);
});

test('rejects accessors before invoking top-level, nested-record, or coordinate getters', () => {
  let getterCalls = 0;
  const topLevel = clone(reference.cases[0].input);
  Object.defineProperty(topLevel, 'millerIndices', {
    enumerable: true,
    get() { getterCalls++; return [0, 0, 0]; },
  });
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(topLevel), /contract/u);

  const nestedRecord = clone(reference.cases[0].input);
  const site = { label: 'X', fractionalCoordinates: [0, 0, 0] };
  Object.defineProperty(site, 'weightReduced', {
    enumerable: true,
    get() { getterCalls++; return 1; },
  });
  nestedRecord.fractionalSites = [site];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(nestedRecord), /contract/u);

  const nestedArray = clone(reference.cases[0].input);
  const coordinate = [0, 0, 0];
  Object.defineProperty(coordinate, '1', {
    enumerable: true,
    get() { getterCalls++; return 0.25; },
  });
  nestedArray.fractionalSites[0].fractionalCoordinates = coordinate;
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(nestedArray), /contract/u);
  assert.equal(getterCalls, 0);
});

test('rejects malformed shapes, unsafe indices, and out-of-range sites or weights', () => {
  const extraKey = clone(reference.cases[0].input);
  extraKey.name = 'not part of the exact request schema';
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(extraKey), /contract/u);

  const noninteger = clone(reference.cases[0].input);
  noninteger.millerIndices = [1, 0.5, 0];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(noninteger), /contract/u);

  const unsafe = clone(reference.cases[0].input);
  unsafe.millerIndices = [Number.MAX_SAFE_INTEGER + 1, 0, 0];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(unsafe), /contract/u);

  const tooLargeIndex = clone(reference.cases[0].input);
  tooLargeIndex.millerIndices = [21, 0, 0];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(tooLargeIndex), /contract/u);

  const outsideFractionalCell = clone(reference.cases[0].input);
  outsideFractionalCell.fractionalSites[0].fractionalCoordinates[0] = 1;
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(outsideFractionalCell), /contract/u);

  const tooHeavy = clone(reference.cases[0].input);
  tooHeavy.fractionalSites[0].weightReduced = 8.01;
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(tooHeavy), /contract/u);

  const duplicateLabel = clone(reference.cases[0].input);
  duplicateLabel.fractionalSites[1].label = duplicateLabel.fractionalSites[0].label;
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(duplicateLabel), /contract/u);

  const tooManySites = clone(reference.cases[0].input);
  tooManySites.fractionalSites = Array.from({ length: 33 }, (_, index) => ({
    label: `P${index}`,
    fractionalCoordinates: [0, 0, 0],
    weightReduced: 0,
  }));
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(tooManySites), /contract/u);
});

test('rejects degenerate, left-handed, and out-of-bounds cell geometries', () => {
  const degenerate = clone(reference.cases[0].input);
  degenerate.latticeVectorsAngstrom.c = [2, 0, 0];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(degenerate), /contract/u);

  const leftHanded = clone(reference.cases[0].input);
  leftHanded.latticeVectorsAngstrom.c = [0, 0, -4];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(leftHanded), /contract/u);

  const shortEdge = clone(reference.cases[0].input);
  shortEdge.latticeVectorsAngstrom.a = [0.09, 0, 0];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(shortEdge), /contract/u);

  const oversizedComponent = clone(reference.cases[0].input);
  oversizedComponent.latticeVectorsAngstrom.a = [101, 0, 0];
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(oversizedComponent), /contract/u);

  const tooSmallVolume = clone(reference.cases[0].input);
  tooSmallVolume.latticeVectorsAngstrom = {
    a: [0.1, 0, 0],
    b: [0.1, 0.1, 0],
    c: [0.1, 0.1, 0.00009],
  };
  assert.throws(() => validateFirstPartyFractionalPhaseSumInput(tooSmallVolume), /contract/u);
});
