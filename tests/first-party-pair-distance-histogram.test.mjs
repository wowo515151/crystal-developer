import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyPairDistanceHistogram } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';
import { firstPartyPairDistanceHistogramInputLimits, validateFirstPartyPairDistanceHistogramInput } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-pair-distance-histogram-reference.json', import.meta.url));
const reference = JSON.parse(fixtureBytes.toString('utf8'));

function resultFor(input) {
  return validateSolverResult(calculateFirstPartyPairDistanceHistogram(input));
}

function binValues(result) {
  return result.metrics.slice(6, -4).map(item => item.value);
}

test('hand-derived reference fixture remains pinned', () => {
  assert.equal(fixtureBytes.length, 3291);
  assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), '78f29379a53d26e2f639d256a67f6b5608c57ca473b51a56171bb268b8c381be');
  assert.equal(reference.schema, 'crystaldeveloper.first-party-pair-distance-histogram-reference.v1');
  assert.equal(reference.cases.length, 4);
});

for (const referenceCase of reference.cases) {
  test(`matches hand-derived pair counts: ${referenceCase.id}`, () => {
    const result = resultFor(referenceCase.input);
    const expected = referenceCase.expected;
    assert.equal(result.metrics.length, 10 + expected.binCounts.length);
    assert.deepEqual(binValues(result), expected.binCounts);
    assert.deepEqual(result.metrics.slice(1, 6).map(item => item.value), [
      expected.totalUnorderedPairCount,
      expected.binCounts.reduce((sum, count) => sum + count, 0),
      expected.underflowPairCount,
      expected.overflowPairCount,
      expected.binCounts.filter(count => count > 0).length,
    ]);
    assert.equal(result.metrics[0].label, 'Point count');
    assert.equal(result.metrics[0].value, referenceCase.input.siteLabels.length);
    assert.ok(result.metrics.slice(0, 6 + expected.binCounts.length).every(item => Number.isSafeInteger(item.value)));
    assert.equal(result.pairMeasurement.kind, 'geometric-point-pair-distance');
    assert.equal(result.pairMeasurement.meaning, 'Geometric point-pair measurement; not a chemical bond.');
    assert.equal(result.pairMeasurement.distanceAngstrom, result.metrics.at(-1).value);
    assert.deepEqual(result.network.nodeLabels, referenceCase.input.siteLabels);
    assert.deepEqual(result.network.edges, []);
    assert.equal(result.network.nodeValues, null);
    assert.match(result.network.coordinatesMeaning, /display only; histogram uses the original coordinates/u);
    assert.match(result.network.edgeMeaning, /no pair links or bonds are implied/u);
    for (let axis = 0; axis < 3; axis++) {
      const centeredSum = result.network.nodeCoordinatesAngstrom.reduce((sum, point) => sum + point[axis], 0);
      assert.ok(Math.abs(centeredSum) < 1e-12, 'display-only coordinates have arithmetic centroid zero');
    }
    assert.match(result.provenance.histogramConvention, /no tolerance/u);
  });
}

test('exact interior edges enter the next bin and the final edge stays in the last bin', () => {
  const result = resultFor(reference.cases[1].input);
  assert.deepEqual(binValues(result), [0, 1, 2]);
  assert.equal(result.metrics[7].label, 'Bin 2 pair count [2, 3) Å');
  assert.equal(result.metrics[8].label, 'Bin 3 pair count [3, 5] Å');
});

test('all unordered pairs are accounted for, including coincident, underflow, and overflow pairs', () => {
  for (const referenceCase of reference.cases) {
    const result = resultFor(referenceCase.input);
    const values = result.metrics.map(item => item.value);
    assert.equal(values[1], referenceCase.input.siteLabels.length * (referenceCase.input.siteLabels.length - 1) / 2);
    assert.equal(values[2] + values[3] + values[4], values[1]);
  }
  assert.deepEqual(binValues(resultFor(reference.cases[2].input)), [0, 3]);
  assert.deepEqual(binValues(resultFor(reference.cases[3].input)), [1, 0]);
});

test('integer translations, proper axis rotation, reflection, and point permutation preserve this interior histogram', () => {
  const input = reference.cases[0].input;
  const expected = resultFor(input);
  const transforms = [
    { ...input, coordinatesAngstrom: input.coordinatesAngstrom.map(([x, y, z]) => [x + 20, y - 10, z + 3]) },
    { ...input, coordinatesAngstrom: input.coordinatesAngstrom.map(([x, y, z]) => [-y, x, z]) },
    { ...input, coordinatesAngstrom: input.coordinatesAngstrom.map(([x, y, z]) => [-x, y, z]) },
  ];
  const order = [2, 0, 3, 1];
  transforms.push({
    ...input,
    coordinatesAngstrom: order.map(index => input.coordinatesAngstrom[index]),
    siteLabels: order.map(index => input.siteLabels[index]),
  });
  for (const transformed of transforms) {
    const actual = resultFor(transformed);
    assert.deepEqual(actual.metrics.slice(0, -4).map(item => [item.label, item.value]),
      expected.metrics.slice(0, -4).map(item => [item.label, item.value]));
    actual.metrics.slice(-4).forEach((item, index) => {
      const baseline = expected.metrics.at(-4 + index).value;
      assert.ok(Math.abs(item.value - baseline) <= 1e-12 * Math.max(Math.abs(item.value), Math.abs(baseline)));
    });
    assert.deepEqual([actual.pairMeasurement.firstLabel, actual.pairMeasurement.secondLabel],
      [expected.pairMeasurement.firstLabel, expected.pairMeasurement.secondLabel]);
  }
});

test('maximum points and bins remain within the shared numeric-result limit', () => {
  const input = {
    name: 'bounded maximum',
    coordinatesAngstrom: Array.from({ length: 32 }, () => [0, 0, 0]),
    siteLabels: Array.from({ length: 32 }, (_, index) => `P${String(index + 1).padStart(2, '0')}`),
    binEdgesAngstrom: Array.from({ length: 33 }, (_, index) => index),
  };
  const result = resultFor(input);
  assert.equal(result.metrics.length, 42);
  assert.equal(firstPartyPairDistanceHistogramInputLimits.maxMetrics, 42);
  assert.equal(result.metrics[1].value, 496);
  assert.equal(result.metrics[2].value, 496);
  assert.equal(result.metrics[3].value, 0);
  assert.equal(result.metrics[4].value, 0);
  assert.equal(result.metrics[6].value, 496);
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 32);
  assert.deepEqual(result.metrics.slice(6, 38).map(item => item.value), [496, ...Array(31).fill(0)]);
  assert.deepEqual(result.metrics.slice(-4).map(item => item.value), [0, 0, 0, 0]);
});

test('validator rejects malformed bounds and never invokes input getters', () => {
  const base = structuredClone(reference.cases[0].input);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({ ...base, extra: true }), TypeError);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...base, binEdgesAngstrom: [0, 2, 2],
  }), RangeError);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...base, coordinatesAngstrom: [[0, 0, 0], [201, 0, 0], [0, 4, 0], [0, 0, 4]],
  }), RangeError);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...base, binEdgesAngstrom: [0, 701],
  }), RangeError);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...base,
    coordinatesAngstrom: Array.from({ length: 33 }, () => [0, 0, 0]),
    siteLabels: Array.from({ length: 33 }, (_, index) => `P${index + 1}`),
  }), RangeError);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...base, binEdgesAngstrom: Array.from({ length: 34 }, (_, index) => index),
  }), RangeError);

  let getterCalls = 0;
  const getterInput = { ...base };
  Object.defineProperty(getterInput, 'coordinatesAngstrom', {
    enumerable: true,
    get() { getterCalls++; return base.coordinatesAngstrom; },
  });
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput(getterInput), TypeError);
  assert.equal(getterCalls, 0);

  const toJSONInput = { ...base, toJSON() { getterCalls++; return {}; } };
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput(toJSONInput), TypeError);
  assert.equal(getterCalls, 0);

  const nullPrototypeInput = Object.assign(Object.create(null), base);
  assert.equal(validateFirstPartyPairDistanceHistogramInput(nullPrototypeInput).siteLabels.length, 4);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput(
    Object.assign(Object.create({ inherited: true }), base)), TypeError);

  const nestedGetterPoint = [0, 0, 0];
  Object.defineProperty(nestedGetterPoint, '0', {
    enumerable: true,
    configurable: true,
    get() { getterCalls++; return 0; },
  });
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...base, coordinatesAngstrom: [nestedGetterPoint, [3, 0, 0], [0, 4, 0], [0, 0, 4]],
  }), TypeError);
  assert.equal(getterCalls, 0);
});

test('normalizes negative zero and rejects duplicate or malformed site labels', () => {
  const input = structuredClone(reference.cases[3].input);
  const normalized = validateFirstPartyPairDistanceHistogramInput(input);
  assert.equal(Object.is(normalized.coordinatesAngstrom[0][0], -0), false);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...input, siteLabels: ['same', 'same'],
  }), RangeError);
  assert.throws(() => validateFirstPartyPairDistanceHistogramInput({
    ...input, siteLabels: ['A', 'has space'],
  }), TypeError);
});
