import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyANM } from '../dataviewer/solvers/adapters/first-party-anm-core.mjs';
import { validateFirstPartyANMInput } from '../dataviewer/solvers/adapters/first-party-anm-contract.mjs';
import { runFirstPartyANM } from '../dataviewer/solvers/adapters/first-party-anm-adapter.mjs';

const tetrahedron = {
  name: 'regular-tetrahedron',
  coordinatesAngstrom: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
  cutoffAngstrom: 3,
  modeCount: 6,
  springScale: 1,
};

function values(result, prefix) { return result.metrics.filter(item => item.label.startsWith(prefix)).map(item => item.value); }

const referenceBytes = readFileSync(new URL('./fixtures/first-party-anm-tetrahedron-reference.json', import.meta.url));
const referenceSha256 = createHash('sha256').update(referenceBytes).digest('hex');
assert.equal(referenceSha256, '91c84fb9700f0a151305a8c60eda1948cacd6145d5351fd3ff9297d397cbf4f1');
const reference = JSON.parse(referenceBytes.toString('utf8'));

test('both tetrahedron cases match the frozen analytical eigenvalue and fluctuation references', () => {
  assert.deepEqual(reference.inputsExactlyFiveFields, ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'springScale']);
  for (const fixtureCase of reference.positiveCases) {
    const result = validateSolverResult(calculateFirstPartyANM(fixtureCase.input));
    const { expected } = fixtureCase;
    const eigenvalues = values(result, 'ANM positive eigenvalue');
    assert.equal(eigenvalues.length, expected.positiveEigenvalues.length);
    eigenvalues.forEach((value, index) => assert.ok(Math.abs(value - expected.positiveEigenvalues[index]) <= reference.tolerances.positiveEigenvaluesAbsolute));
    assert.equal(values(result, 'Rigid zero mode count')[0], expected.zeroModeCount);
    assert.deepEqual(result.network.edges, expected.contacts);
    assert.deepEqual(result.network.nodeCoordinatesAngstrom, fixtureCase.input.coordinatesAngstrom);
    result.network.nodeValues.forEach((value, index) => assert.ok(Math.abs(value - expected.relativeFluctuations[index]) <= reference.tolerances.relativeFluctuationsAbsolute));
  }
});

test('regular tetrahedron has six contacts, six rigid modes, and six positive modes', () => {
  const result = validateSolverResult(calculateFirstPartyANM(tetrahedron));
  assert.equal(values(result, 'Contact count')[0], 6);
  assert.equal(values(result, 'Rigid zero mode count')[0], 6);
  assert.equal(values(result, 'Selected positive mode count')[0], 6);
  const eigenvalues = values(result, 'ANM positive eigenvalue');
  assert.equal(eigenvalues.length, 6);
  assert.ok(eigenvalues.every(value => Number.isFinite(value) && value > 0));
  assert.equal(result.network.edges.length, 6);
  assert.ok(result.network.nodeValues.every(value => Number.isFinite(value) && value > 0));
  assert.match(result.network.edgeMeaning, /not a chemical bond/u);
  assert.match(result.provenance.limits, /not an nmaJS fallback/u);
});

test('rigid translation and rotation preserve tetrahedral modes and per-site trace values', () => {
  const baseline = calculateFirstPartyANM(tetrahedron);
  const translated = calculateFirstPartyANM({
    ...tetrahedron,
    coordinatesAngstrom: tetrahedron.coordinatesAngstrom.map(([x, y, z]) => [x + 20, y - 7, z + 3]),
  });
  const rotated = calculateFirstPartyANM({
    ...tetrahedron,
    coordinatesAngstrom: tetrahedron.coordinatesAngstrom.map(([x, y, z]) => [-y, x, z]),
  });
  for (const transformed of [translated, rotated]) {
    assert.deepEqual(transformed.network.edges, baseline.network.edges);
    values(transformed, 'ANM positive eigenvalue').forEach((value, i) => {
      assert.ok(Math.abs(value - values(baseline, 'ANM positive eigenvalue')[i]) < 1e-10);
    });
    transformed.network.nodeValues.forEach((value, i) => assert.ok(Math.abs(value - baseline.network.nodeValues[i]) < 1e-10));
  }
});

test('factored springScale doubles eigenvalues and halves trace fluctuations without changing mode classification', () => {
  const baseline = calculateFirstPartyANM(tetrahedron);
  const doubled = calculateFirstPartyANM({ ...tetrahedron, springScale: 2 });
  const small = calculateFirstPartyANM({ ...tetrahedron, springScale: 1e-4 });
  const baseEigenvalues = values(baseline, 'ANM positive eigenvalue');
  const doubledEigenvalues = values(doubled, 'ANM positive eigenvalue');
  const smallEigenvalues = values(small, 'ANM positive eigenvalue');
  baseEigenvalues.forEach((value, i) => {
    assert.ok(Math.abs(doubledEigenvalues[i] - 2 * value) < 1e-11);
    assert.ok(Math.abs(smallEigenvalues[i] - 1e-4 * value) < 1e-14);
  });
  doubled.network.nodeValues.forEach((value, i) => assert.ok(Math.abs(value - baseline.network.nodeValues[i] / 2) < 1e-12));
  small.network.nodeValues.forEach((value, i) => assert.ok(Math.abs(value - baseline.network.nodeValues[i] / 1e-4) < 1e-6));
  assert.equal(values(small, 'Rigid zero mode count')[0], 6);
});

test('connected planar complete graph is rejected for extra floppy zero modes', () => {
  const square = {
    name: 'planar-square', coordinatesAngstrom: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]],
    cutoffAngstrom: 3, modeCount: 6, springScale: 1,
  };
  assert.throws(() => calculateFirstPartyANM(square), /exactly 6 rigid zero modes/u);
});

test('input contract rejects invalid shape, bounds, coincidence, cutoffs, and spring scale', () => {
  assert.deepEqual(validateFirstPartyANMInput(tetrahedron), tetrahedron);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, extra: true }), /exactly/u);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, coordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [-1, 1, -1], [-1, -1, 1]] }), /coincide/u);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, coordinatesAngstrom: [[0, 0, 0], [Infinity, 0, 0], [-1, 1, -1], [-1, -1, 1]] }), /finite/u);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, cutoffAngstrom: 0 }), /Cutoff/u);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, modeCount: 7 }), /Mode count/u);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, springScale: -1 }), /springScale/u);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, springScale: 1e-5 }), /springScale/u);
  assert.throws(() => validateFirstPartyANMInput({ ...tetrahedron, springScale: 101 }), /springScale/u);
  assert.throws(() => calculateFirstPartyANM({ ...tetrahedron, cutoffAngstrom: Math.sqrt(8) }), /connected/u);
});

test('module-worker adapter validates shared results and terminates on success, error, abort, and timeout', async () => {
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
        type: 'result', requestId: 1, result: calculateFirstPartyANM(message.input),
      } }));
      else if (responseMode === 'error') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'error', requestId: 1, phase: 'calculation', code: 'FIRST_PARTY_ANM_CALCULATION_FAILED', message: 'Mock ANM error.',
      } }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const result = await runFirstPartyANM(tetrahedron);
    assert.equal(result.schema, 1);
    assert.equal(result.network.edges.length, 6);
    assert.equal(workers[0].terminated, true);

    responseMode = 'error';
    await assert.rejects(runFirstPartyANM(tetrahedron), /FIRST_PARTY_ANM_CALCULATION_FAILED/u);
    assert.equal(workers[1].terminated, true);

    responseMode = 'never';
    const controller = new AbortController();
    const pending = runFirstPartyANM(tetrahedron, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[2].terminated, true);

    globalThis.setTimeout = callback => { queueMicrotask(callback); return 123; };
    globalThis.clearTimeout = () => {};
    await assert.rejects(runFirstPartyANM(tetrahedron), error => error.name === 'TimeoutError');
    assert.equal(workers[3].terminated, true);
  } finally {
    globalThis.Worker = previousWorker;
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
  }
});
