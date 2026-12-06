import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyGNM } from '../dataviewer/solvers/adapters/first-party-gnm-core.mjs';
import { validateFirstPartyGNMInput } from '../dataviewer/solvers/adapters/first-party-gnm-contract.mjs';
import { runFirstPartyGNM } from '../dataviewer/solvers/adapters/first-party-gnm-adapter.mjs';

function metric(result, label) { return result.metrics.find(item => item.label === label)?.value; }

test('two-site pair has one contact, eigenvalue 2, and equal 1/4 relative fluctuations', () => {
  const result = validateSolverResult(calculateFirstPartyGNM({
    name: 'pair', coordinatesAngstrom: [[0, 0, 0], [0.5, 0, 0]], cutoffAngstrom: 1, modeCount: 1,
  }));
  assert.equal(metric(result, 'Contact count'), 1);
  assert.equal(metric(result, 'GNM positive eigenvalue 1'), 2);
  assert.ok(result.network.nodeValues.every(value => Math.abs(value - 0.25) < 1e-14));
  assert.deepEqual(result.network.edges, [[0, 1]]);
});

test('three-site path full and selected modes match analytic spectrum and diagonal values', () => {
  const input = { name: 'path-three', coordinatesAngstrom: [[0, 0, 0], [1.5, 0, 0], [3, 0, 0]], cutoffAngstrom: 2, modeCount: 2 };
  const full = calculateFirstPartyGNM(input);
  assert.ok(Math.abs(metric(full, 'GNM positive eigenvalue 1') - 1) < 1e-12);
  assert.ok(Math.abs(metric(full, 'GNM positive eigenvalue 2') - 3) < 1e-12);
  const expected = [5 / 9, 2 / 9, 5 / 9];
  full.network.nodeValues.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-12));

  const selected = calculateFirstPartyGNM({ ...input, modeCount: 1 });
  assert.deepEqual(selected.network.nodeValues.map(value => Number(value.toFixed(12))), [0.5, 0, 0.5]);
  assert.equal(metric(selected, 'Selected positive mode count'), 1);
});

test('triangle accepts all positive modes and rejects a selection splitting its degenerate pair', () => {
  const input = {
    name: 'triangle', coordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [0.5, Math.sqrt(3) / 2, 0]],
    cutoffAngstrom: 1.1, modeCount: 2,
  };
  const full = calculateFirstPartyGNM(input);
  assert.deepEqual([metric(full, 'GNM positive eigenvalue 1'), metric(full, 'GNM positive eigenvalue 2')], [3, 3]);
  assert.ok(full.network.nodeValues.every(value => Math.abs(value - 2 / 9) < 1e-12));
  assert.throws(() => calculateFirstPartyGNM({ ...input, modeCount: 1 }), /split a degenerate/u);
});

test('64-site path matches analytic eigenvalues and independent path pseudoinverse diagonal', () => {
  const count = 64;
  const input = {
    name: 'path-64', coordinatesAngstrom: Array.from({ length: count }, (_, index) => [index, 0, 0]),
    cutoffAngstrom: 1.1, modeCount: count - 1,
  };
  const result = calculateFirstPartyGNM(input);
  const eigenvalues = result.metrics.filter(item => /^GNM positive eigenvalue \d+$/u.test(item.label)).map(item => item.value);
  for (let k = 1; k < count; k++) {
    const expected = 2 - 2 * Math.cos(k * Math.PI / count);
    assert.ok(Math.abs(eigenvalues[k - 1] - expected) < 2e-10, `path eigenvalue ${k}`);
  }
  for (let i = 0; i < count; i++) {
    const expected = (i * (i + 1) / 2 + (count - 1 - i) * (count - i) / 2) / count - (count * count - 1) / (6 * count);
    assert.ok(Math.abs(result.network.nodeValues[i] - expected) < 2e-9, `path pseudoinverse diagonal ${i}`);
  }
  assert.equal(result.network.edges.length, count - 1);
});

test('input contract enforces exact shape, bounded geometry, cutoff, mode count, and noncoincident sites', () => {
  const input = { name: 'pair', coordinatesAngstrom: [[0, 0, 0], [0.5, 0, 0]], cutoffAngstrom: 1, modeCount: 1 };
  assert.deepEqual(validateFirstPartyGNMInput(input), input);
  assert.throws(() => validateFirstPartyGNMInput({ ...input, extra: true }), /exactly/u);
  assert.throws(() => validateFirstPartyGNMInput({ ...input, cutoffAngstrom: 0 }), /Cutoff/u);
  assert.throws(() => validateFirstPartyGNMInput({ ...input, modeCount: 0 }), /Mode count/u);
  assert.throws(() => validateFirstPartyGNMInput({ ...input, coordinatesAngstrom: [[0, 0, 0], [0.0005, 0, 0]] }), /coincide/u);
  assert.throws(() => validateFirstPartyGNMInput({ ...input, coordinatesAngstrom: [[0, 0, 0], [Infinity, 0, 0]] }), /finite/u);
  assert.throws(() => calculateFirstPartyGNM({ ...input, coordinatesAngstrom: [[0, 0, 0], [1, 0, 0]], cutoffAngstrom: 1 }), /connected/u);
  assert.throws(() => validateFirstPartyGNMInput({ ...input, coordinatesAngstrom: Array.from({ length: 65 }, (_, index) => [index, 0, 0]), modeCount: 1 }), /2–64/u);
});

test('frozen synthetic cube references match full spectra, relative fluctuations, and negative gates', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/first-party-gnm-cube-reference.json', import.meta.url), 'utf8'));
  assert.equal(fixture.protocol.eigenvalueTolerance, 1e-9);
  assert.equal(fixture.protocol.relativeFluctuationTolerance, 1e-9);
  for (const fixtureCase of fixture.cases.filter(item => item.reference.accepted)) {
    const result = calculateFirstPartyGNM(fixtureCase.input);
    assert.equal(metric(result, 'Contact count'), fixtureCase.reference.contactCount);
    const values = result.metrics.filter(item => /^GNM positive eigenvalue \d+$/u.test(item.label)).map(item => item.value);
    const expectedEigenvalues = fixtureCase.reference.laplacianEigenvalues.slice(1);
    assert.equal(values.length, expectedEigenvalues.length);
    values.forEach((value, index) => assert.ok(Math.abs(value - expectedEigenvalues[index]) <= fixture.protocol.eigenvalueTolerance));
    const expected = fixtureCase.reference.dimensionlessFullRelativeFluctuations;
    result.network.nodeValues.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= fixture.protocol.relativeFluctuationTolerance));
    const expectedEdges = [];
    for (let left = 0; left < fixtureCase.input.coordinatesAngstrom.length; left++) {
      for (let right = left + 1; right < fixtureCase.input.coordinatesAngstrom.length; right++) {
        const a = fixtureCase.input.coordinatesAngstrom[left], b = fixtureCase.input.coordinatesAngstrom[right];
        if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < fixtureCase.input.cutoffAngstrom) expectedEdges.push([left, right]);
      }
    }
    assert.deepEqual(result.network.edges, expectedEdges);
    assert.deepEqual(result.network.nodeCoordinatesAngstrom, fixtureCase.input.coordinatesAngstrom);
  }
  for (const fixtureCase of fixture.cases.filter(item => !item.reference.accepted)) {
    assert.throws(() => calculateFirstPartyGNM(fixtureCase.input));
  }
});

test('previously exposed 1CRN development case reproduces frozen graph invariants and fluctuations', () => {
  const inputPath = new URL('./fixtures/first-party-gnm-1crn-input.json', import.meta.url);
  const referencePath = new URL('./fixtures/first-party-gnm-1crn-reference.json', import.meta.url);
  const input = JSON.parse(readFileSync(inputPath, 'utf8'));
  const reference = JSON.parse(readFileSync(referencePath, 'utf8'));
  const result = calculateFirstPartyGNM(input);
  assert.equal(input.name, '1crn-chain-a-ca');
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 46);
  assert.equal(result.network.edges.length, 186);
  const expectedEdges = reference.contactPairsResidueNumbers.map(([left, right]) => [left - 1, right - 1]);
  assert.deepEqual(result.network.edges, expectedEdges, 'all 186 contact pairs must match the frozen one-based residue-pair list');
  const spectrum = result.metrics.filter(item => /^GNM positive eigenvalue \d+$/u.test(item.label)).map(item => item.value);
  assert.equal(spectrum.length, 45, 'the connected 46-node graph must expose the full positive spectrum');
  assert.ok(spectrum.every(value => Number.isFinite(value) && value > 0));
  const degrees = Array(46).fill(0);
  for (const [left, right] of expectedEdges) { degrees[left]++; degrees[right]++; }
  const trace = spectrum.reduce((sum, value) => sum + value, 0);
  const traceSquared = spectrum.reduce((sum, value) => sum + value * value, 0);
  assert.ok(Math.abs(trace - 2 * expectedEdges.length) < 1e-8, 'Laplacian eigenvalue trace must equal the independently counted degree sum');
  const expectedTraceSquared = degrees.reduce((sum, degree) => sum + degree * degree, 0) + 2 * expectedEdges.length;
  assert.ok(Math.abs(traceSquared - expectedTraceSquared) < 1e-7, 'squared-eigenvalue trace must match the frozen graph degree invariant');
  const expected = reference.relativeFluctuationReference.map(row => row.value);
  assert.equal(expected.length, 46);
  for (let i = 0; i < expected.length; i++) {
    const relativeError = Math.abs(result.network.nodeValues[i] - expected[i]) / Math.abs(expected[i]);
    assert.ok(relativeError <= reference.relativeFluctuationComparisonTolerance, `previously exposed site ${i + 1}: ${relativeError}`);
  }
  assert.equal(reference.relativeFluctuationComparisonTolerance, 0.0002);
});

test('module-worker adapter validates results and terminates workers on success, error, abort, and timeout', async () => {
  const previousWorker = globalThis.Worker;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  let responseMode = 'success';
  const workers = [];
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type, listener) { if (this.listeners.get(type) === listener) this.listeners.delete(type); }
    postMessage(message) {
      if (responseMode === 'success') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'result', requestId: 1, result: calculateFirstPartyGNM(message.input),
      } }));
      else if (responseMode === 'error') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'error', requestId: 1, phase: 'calculation', code: 'FIRST_PARTY_GNM_CALCULATION_FAILED', message: 'Mock GNM error.',
      } }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const path = { name: 'path-three', coordinatesAngstrom: [[0, 0, 0], [1.5, 0, 0], [3, 0, 0]], cutoffAngstrom: 2, modeCount: 2 };
    const result = await runFirstPartyGNM(path);
    assert.equal(result.schema, 1);
    assert.equal(result.network.edges.length, 2);
    assert.equal(workers[0].terminated, true);

    responseMode = 'error';
    await assert.rejects(runFirstPartyGNM(path), /FIRST_PARTY_GNM_CALCULATION_FAILED/u);
    assert.equal(workers[1].terminated, true);

    responseMode = 'never';
    const controller = new AbortController();
    const pending = runFirstPartyGNM(path, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[2].terminated, true);

    globalThis.setTimeout = callback => { queueMicrotask(callback); return 123; };
    globalThis.clearTimeout = () => {};
    await assert.rejects(runFirstPartyGNM(path), error => error.name === 'TimeoutError');
    assert.equal(workers[3].terminated, true);
  } finally {
    globalThis.Worker = previousWorker;
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
  }
});
