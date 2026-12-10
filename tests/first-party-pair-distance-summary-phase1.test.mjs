import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { firstPartyPairDistanceHistogramInputLimits } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs';
import { calculateFirstPartyPairDistanceHistogram } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';
import { validateFirstPartyPairDistanceHistogramInput } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs';

const solverReadme = readFileSync(new URL('../dataviewer/solvers/README.md', import.meta.url), 'utf8');

const base = {
  name: 'pair summary',
  coordinatesAngstrom: [[0, 0, 0], [3, 0, 0], [0, 4, 0], [0, 0, 4]],
  siteLabels: ['A', 'B', 'C', 'D'],
  binEdgesAngstrom: [0, 2.5, 3.5, 4.5, 5.5, 6],
};

function result(input) {
  return validateSolverResult(calculateFirstPartyPairDistanceHistogram(validateFirstPartyPairDistanceHistogramInput(input)));
}

function summary(resultValue) {
  return resultValue.metrics.slice(-4).map(({ value }) => value);
}

function assertRelative(actual, expected, tolerance = 1e-12) {
  if (expected === 0) assert.equal(actual, 0);
  else assert.ok(Math.abs(actual - expected) / Math.abs(expected) <= tolerance,
    `${actual} differs from ${expected} by more than relative ${tolerance}`);
}

test('four-point hand reference appends all-pair summaries and first maximum pair provenance', () => {
  const value = result(base);
  assert.deepEqual(value.metrics.slice(0, 6).map(item => item.value), [4, 6, 6, 0, 0, 4]);
  assert.deepEqual(value.metrics.slice(6, 11).map(item => item.value), [0, 1, 2, 2, 1]);
  assert.deepEqual(value.metrics.slice(-4).map(item => [item.label, item.units]), [
    ['Minimum pair separation', 'Å'], ['Mean pair separation', 'Å'],
    ['RMS pair separation', 'Å'], ['Maximum pair separation', 'Å'],
  ]);
  const [minimum, mean, rms, maximum] = summary(value);
  assert.equal(minimum, 3);
  assertRelative(mean, (21 + Math.sqrt(32)) / 6);
  assertRelative(rms, Math.sqrt(20.5));
  assertRelative(maximum, Math.sqrt(32));
  assert.deepEqual({
    first: value.provenance.maximumPairFirstIndex,
    second: value.provenance.maximumPairSecondIndex,
    firstLabel: value.provenance.maximumPairFirstLabel,
    secondLabel: value.provenance.maximumPairSecondLabel,
  }, { first: 2, second: 3, firstLabel: 'C', secondLabel: 'D' });
});

test('two-point 13 Å reference makes all four summaries exact', () => {
  const value = result({
    ...base,
    coordinatesAngstrom: [[1, 2, 2], [4, 6, 14]],
    siteLabels: ['L', 'R'],
    binEdgesAngstrom: [0, 13],
  });
  assert.deepEqual(summary(value), [13, 13, 13, 13]);
  assert.deepEqual([value.provenance.maximumPairFirstIndex, value.provenance.maximumPairSecondIndex], [0, 1]);
});

test('tiny positive distances retain a positive RMS without squaring underflow', () => {
  const value = result({
    ...base,
    coordinatesAngstrom: [[0, 0, 0], [1e-200, 0, 0]],
    siteLabels: ['L', 'R'],
    binEdgesAngstrom: [0, 1],
  });
  assert.deepEqual(summary(value), [1e-200, 1e-200, 1e-200, 1e-200]);
});

test('coincident points produce exact zero summaries and a zero-length first maximum pair', () => {
  const value = result({
    ...base,
    coordinatesAngstrom: [[0, 0, 0], [0, 0, 0]],
    siteLabels: ['L', 'R'],
    binEdgesAngstrom: [0, 0.5, 1],
  });
  assert.deepEqual(summary(value), [0, 0, 0, 0]);
  assert.deepEqual([value.provenance.maximumPairFirstIndex, value.provenance.maximumPairSecondIndex,
    value.provenance.maximumPairFirstLabel, value.provenance.maximumPairSecondLabel], [0, 1, 'L', 'R']);
});

test('underflow and overflow distances still contribute to every summary', () => {
  const input = {
    ...base,
    coordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [2, 0, 0], [4, 0, 0]],
    siteLabels: ['A', 'B', 'C', 'D'],
    binEdgesAngstrom: [1, 2, 3],
  };
  const value = result(input);
  assert.deepEqual(value.metrics.slice(0, 6).map(item => item.value), [4, 6, 3, 1, 2, 1]);
  assert.deepEqual(value.metrics.slice(6, 8).map(item => item.value), [0, 3]);
  const [minimum, mean, rms, maximum] = summary(value);
  assert.equal(minimum, 0);
  assertRelative(mean, 7 / 3);
  assertRelative(rms, Math.sqrt(22 / 3));
  assert.equal(maximum, 4);
  assert.deepEqual([value.provenance.maximumPairFirstIndex, value.provenance.maximumPairSecondIndex,
    value.provenance.maximumPairFirstLabel, value.provenance.maximumPairSecondLabel], [0, 3, 'A', 'D']);
});

test('summaries survive translation, oblique proper rotation, and point permutation', () => {
  const expected = summary(result(base));
  const transformed = base.coordinatesAngstrom.map(([x, y, z]) => {
    const rx = 0.6 * x - 0.8 * y;
    const ry = 0.8 * x + 0.6 * y;
    return [rx + 30, ry - 17, z + 9];
  });
  const rotated = result({ ...base, coordinatesAngstrom: transformed });
  summary(rotated).forEach((value, index) => assertRelative(value, expected[index]));
  const order = [2, 0, 3, 1];
  const permuted = result({
    ...base,
    coordinatesAngstrom: order.map(index => base.coordinatesAngstrom[index]),
    siteLabels: order.map(index => base.siteLabels[index]),
  });
  summary(permuted).forEach((value, index) => assertRelative(value, expected[index]));
  assert.deepEqual([permuted.provenance.maximumPairFirstLabel, permuted.provenance.maximumPairSecondLabel], ['C', 'D']);
  assert.deepEqual(permuted.metrics.slice(0, 11).map(item => item.value), result(base).metrics.slice(0, 11).map(item => item.value));
});

test('exact maximum ties retain the first lexicographic i<j pair', () => {
  const value = result({
    ...base,
    coordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    siteLabels: ['A', 'B', 'C', 'D'],
    binEdgesAngstrom: [0, 1, 2],
  });
  assert.equal(summary(value)[3], Math.sqrt(2));
  assert.deepEqual([value.provenance.maximumPairFirstIndex, value.provenance.maximumPairSecondIndex,
    value.provenance.maximumPairFirstLabel, value.provenance.maximumPairSecondLabel], [0, 2, 'A', 'C']);
});

test('exact interior edges and the final edge preserve existing histogram bin membership', () => {
  const value = result({
    ...base,
    coordinatesAngstrom: [[0, 0, 0], [2, 0, 0], [5, 0, 0]],
    siteLabels: ['A', 'B', 'C'],
    binEdgesAngstrom: [0, 2, 3, 5],
  });
  assert.deepEqual(value.metrics.slice(6, 9).map(item => item.value), [0, 1, 2]);
  assert.equal(value.metrics[7].label, 'Bin 2 pair count [2, 3) Å');
  assert.equal(value.metrics[8].label, 'Bin 3 pair count [3, 5] Å');
  assert.deepEqual(summary(value), [2, 10 / 3, Math.sqrt(38 / 3), 5]);
});

test('existing 32-point by 32-bin limits produce only 42 bounded metrics', () => {
  const input = {
    ...base,
    coordinatesAngstrom: Array.from({ length: 32 }, () => [0, 0, 0]),
    siteLabels: Array.from({ length: 32 }, (_, index) => `P${String(index + 1).padStart(2, '0')}`),
    binEdgesAngstrom: Array.from({ length: 33 }, (_, index) => index),
  };
  const value = result(input);
  assert.equal(value.metrics.length, 42);
  assert.equal(firstPartyPairDistanceHistogramInputLimits.maxMetrics, 42);
  assert.match(solverReadme, /maximum-size result has 42 numeric metrics: six count metrics, 32 bin-count metrics, and four all-pair distance summaries/u);
  assert.equal(value.metrics[1].value, 496);
  assert.equal(value.metrics[2].value + value.metrics[3].value + value.metrics[4].value, 496);
  assert.deepEqual(value.metrics.slice(6, 38).map(item => item.value), [496, ...Array(31).fill(0)]);
  assert.deepEqual(summary(value), [0, 0, 0, 0]);
  assert.deepEqual([value.provenance.maximumPairFirstIndex, value.provenance.maximumPairSecondIndex], [0, 1]);
});
