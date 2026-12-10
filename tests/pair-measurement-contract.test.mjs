import assert from 'node:assert/strict';
import test from 'node:test';
import { PAIR_MEASUREMENT_KIND, PAIR_MEASUREMENT_MEANING, validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

function result() {
  return {
    summary: 'two caller points',
    metrics: [{ label: 'Maximum pair separation', value: 5, units: 'Å' }],
    network: { label: 'points', nodeCoordinatesAngstrom: [[-2.5, 0, 0], [2.5, 0, 0]],
      nodeLabels: ['left', 'right'], edges: [], nodeValues: null },
    provenance: { maximumPairFirstIndex: 0, maximumPairSecondIndex: 1,
      maximumPairFirstLabel: 'left', maximumPairSecondLabel: 'right' },
    pairMeasurement: { kind: PAIR_MEASUREMENT_KIND, firstIndex: 0, secondIndex: 1,
      firstLabel: 'left', secondLabel: 'right', distanceAngstrom: 5, meaning: PAIR_MEASUREMENT_MEANING },
  };
}

test('generic result contract preserves an exact seven-field measurement for compatible routes', () => {
  const normalized = validateSolverResult(result());
  assert.deepEqual(normalized.pairMeasurement, result().pairMeasurement);
  assert.deepEqual(normalized.network.edges, []);
});

test('generic result contract leaves legacy routes without the optional field unchanged', () => {
  const legacy = result(); delete legacy.pairMeasurement;
  const normalized = validateSolverResult(legacy);
  assert.equal(Object.hasOwn(normalized, 'pairMeasurement'), false);
});

test('generic measurement validation rejects null, extra fields, invalid indices, labels, geometry, and metric mismatch', () => {
  const malformed = [
    value => { value.pairMeasurement = null; },
    value => { value.pairMeasurement.extra = true; },
    value => { value.pairMeasurement.firstIndex = 1; value.pairMeasurement.secondIndex = 0; },
    value => { value.pairMeasurement.secondIndex = 2; },
    value => { value.pairMeasurement.secondLabel = 'wrong'; },
    value => { value.pairMeasurement.distanceAngstrom = 4; },
    value => { value.metrics[0].value = 4; },
    value => { value.network.edges = [[0, 1]]; },
    value => { value.pairMeasurement.meaning = 'bond'; },
  ];
  for (const mutate of malformed) {
    const value = result(); mutate(value);
    assert.throws(() => validateSolverResult(value));
  }
});

test('generic contract accepts a matching exact-zero measurement without requiring a rendered line', () => {
  const value = result();
  value.network.nodeCoordinatesAngstrom = [[0, 0, 0], [0, 0, 0]];
  value.metrics[0].value = 0;
  value.pairMeasurement.distanceAngstrom = 0;
  const normalized = validateSolverResult(value);
  assert.equal(normalized.pairMeasurement.distanceAngstrom, 0);
});

test('measurement accessors are rejected before their getter executes', () => {
  const value = result();
  delete value.pairMeasurement;
  let calls = 0;
  Object.defineProperty(value, 'pairMeasurement', {
    enumerable: true,
    get() { calls++; return result().pairMeasurement; },
  });
  assert.throws(() => validateSolverResult(value), /data property/u);
  assert.equal(calls, 0);
});

test('plain null-prototype seven-field measurement records are supported', () => {
  const value = result();
  value.pairMeasurement = Object.assign(Object.create(null), value.pairMeasurement);
  assert.equal(validateSolverResult(value).pairMeasurement.meaning, PAIR_MEASUREMENT_MEANING);
});

function networkMeasurementResult(pointCount, { includeMeasurement = true } = {}) {
  const coordinates = Array.from({ length: pointCount }, (_, index) => [index, 0, 0]);
  const labels = Array.from({ length: pointCount }, (_, index) => `P${index}`);
  const firstIndex = 0, secondIndex = pointCount - 1;
  const distance = secondIndex;
  const value = {
    summary: 'caller point set',
    metrics: [{ label: 'Maximum pair separation', value: distance, units: 'Å' }],
    network: { label: 'points', nodeCoordinatesAngstrom: coordinates, nodeLabels: labels, edges: [], nodeValues: null },
    provenance: { maximumPairFirstIndex: firstIndex, maximumPairSecondIndex: secondIndex,
      maximumPairFirstLabel: labels[firstIndex], maximumPairSecondLabel: labels[secondIndex] },
  };
  if (includeMeasurement) value.pairMeasurement = {
    kind: PAIR_MEASUREMENT_KIND, firstIndex, secondIndex,
    firstLabel: labels[firstIndex], secondLabel: labels[secondIndex],
    distanceAngstrom: distance, meaning: PAIR_MEASUREMENT_MEANING,
  };
  return value;
}

test('generic measurement accepts its exact 32-point cap and rejects 33 and 64 points', () => {
  assert.equal(validateSolverResult(networkMeasurementResult(32)).network.nodeCoordinatesAngstrom.length, 32);
  for (const pointCount of [33, 64]) {
    assert.throws(() => validateSolverResult(networkMeasurementResult(pointCount)), /2–32 points/u);
  }
});

test('legacy generic networks retain their 64-point cap when measurement is absent', () => {
  assert.equal(validateSolverResult(networkMeasurementResult(64, { includeMeasurement: false }))
    .network.nodeCoordinatesAngstrom.length, 64);
});

test('generic measurement rejects conflicting or missing maximum-pair provenance', () => {
  for (const mutate of [
    value => { value.provenance.maximumPairFirstIndex = 1; },
    value => { value.provenance.maximumPairSecondIndex = 0; },
    value => { value.provenance.maximumPairFirstLabel = 'other'; },
    value => { value.provenance.maximumPairSecondLabel = 'other'; },
    value => { delete value.provenance.maximumPairFirstIndex; },
    value => { delete value.provenance.maximumPairSecondIndex; },
    value => { delete value.provenance.maximumPairFirstLabel; },
    value => { delete value.provenance.maximumPairSecondLabel; },
  ]) {
    const value = result(); mutate(value);
    assert.throws(() => validateSolverResult(value), /maximum-pair provenance/u);
  }
});
