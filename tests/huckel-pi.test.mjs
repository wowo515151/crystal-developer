import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateHuckelPi } from '../dataviewer/solvers/adapters/huckel-pi-core.mjs';
import { validateHuckelPiInput } from '../dataviewer/solvers/adapters/huckel-pi-contract.mjs';
import { runHuckelPi } from '../dataviewer/solvers/adapters/huckel-pi-adapter.mjs';

function ringCoordinates(size, radius = 1.4) {
  return Array.from({ length: size }, (_, index) => [
    radius * Math.cos(2 * Math.PI * index / size),
    radius * Math.sin(2 * Math.PI * index / size),
    0,
  ]);
}

const benzeneEdges = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [0, 5]];
const benzene = {
  name: 'benzene-ring', coordinatesAngstrom: ringCoordinates(6), conjugationEdges: benzeneEdges,
  electronCount: 6, alphaEv: 0, betaEv: -1,
};

function metric(result, label) { return result.metrics.find(item => item.label === label)?.value; }

const fusedFixtureBytes = readFileSync(new URL('./fixtures/huckel-fused-graph-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(fusedFixtureBytes).digest('hex'), 'db99fdbf12d6fd2aa6b406122244af857ebd8a743d59573e428e25ff38418b31');
const fusedFixture = JSON.parse(fusedFixtureBytes.toString('utf8'));

test('benzene six-cycle matches closed-shell Hückel analytic energy, populations, and edge orders', () => {
  const result = validateSolverResult(calculateHuckelPi(benzene));
  const energies = result.metrics.filter(item => /^Orbital \d+ energy$/u.test(item.label)).map(item => item.value);
  assert.deepEqual(energies.map(value => Number(value.toFixed(10))), [-2, -1, -1, 1, 1, 2]);
  assert.ok(Math.abs(metric(result, 'Total pi-electronic energy') + 8) < 1e-12);
  assert.ok(Math.abs(metric(result, 'Maximum eigenpair residual') ?? Infinity) < 1e-12);
  assert.ok(result.network.nodeValues.every(value => Math.abs(value - 1) < 1e-12));
  const bondOrders = result.metrics.filter(item => item.label.startsWith('Pi bond order edge')).map(item => item.value);
  assert.equal(bondOrders.length, 6);
  assert.ok(bondOrders.every(value => Math.abs(value - 2 / 3) < 1e-12));
  assert.deepEqual(result.network.edges, benzeneEdges);
  assert.match(result.provenance.limits, /No ab initio, SCF/u);
  assert.match(result.network.nodeValueMeaning, /not spatially calibrated density/u);
});

test('six-site chain follows analytic cosine spectrum and differs from the ring', () => {
  const chain = {
    name: 'six-site-chain', coordinatesAngstrom: Array.from({ length: 6 }, (_, i) => [1.4 * i, 0, 0]),
    conjugationEdges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]],
    electronCount: 6, alphaEv: 0, betaEv: -1,
  };
  const chainResult = calculateHuckelPi(chain);
  const energies = chainResult.metrics.filter(item => /^Orbital \d+ energy$/u.test(item.label)).map(item => item.value);
  const expected = Array.from({ length: 6 }, (_, k) => -2 * Math.cos((k + 1) * Math.PI / 7)).sort((a, b) => a - b);
  energies.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-11));
  assert.notEqual(chainResult.metrics.find(item => item.label === 'Total pi-electronic energy').value, metric(calculateHuckelPi(benzene), 'Total pi-electronic energy'));
  assert.equal(chainResult.network.edges.length, 5);
});

test('two fused ten-site graphs match all frozen analytic metrics and preserve supplied graph geometry', () => {
  assert.deepEqual(fusedFixture.cases.map(item => item.input.name), ['fused-six-six-c10', 'fused-five-seven-c10']);
  const countLabels = new Set(['Site count', 'Conjugation edge count', 'Electron count', 'Occupied orbital count']);
  for (const fixtureCase of fusedFixture.cases) {
    const result = validateSolverResult(calculateHuckelPi(fixtureCase.input));
    const expected = fixtureCase.expectedMetricsExcludingResidual;
    assert.equal(result.metrics.length, 38);
    assert.deepEqual(result.metrics.slice(0, 37).map(({ label, units }) => ({ label, units })),
      expected.map(({ label, units }) => ({ label, units })));
    for (let index = 0; index < expected.length; index++) {
      const item = expected[index], actual = result.metrics[index];
      if (countLabels.has(item.label)) assert.equal(actual.value, item.value, item.label);
      else {
        const tolerance = item.label.startsWith('Orbital ') ? fusedFixture.tolerances.orbitalEnergyEv
          : item.label === 'Total pi-electronic energy' ? fusedFixture.tolerances.totalPiEnergyEv
            : item.label === 'Closed-shell frontier gap' ? fusedFixture.tolerances.frontierGapEv
              : item.label.startsWith('Pi population') ? fusedFixture.tolerances.sitePopulation
                : fusedFixture.tolerances.bondOrder;
        assert.ok(Math.abs(actual.value - item.value) <= tolerance, `${fixtureCase.input.name}: ${item.label}`);
      }
    }
    assert.equal(result.metrics[37].label, 'Maximum eigenpair residual');
    assert.equal(result.metrics[37].units, 'eV (2-norm)');
    assert.ok(Number.isFinite(result.metrics[37].value) && result.metrics[37].value >= 0 && result.metrics[37].value <= 1e-10);
    assert.deepEqual(result.network.nodeCoordinatesAngstrom, fixtureCase.expectedNetwork.nodeCoordinatesAngstrom);
    assert.deepEqual(result.network.nodeLabels, fixtureCase.expectedNetwork.nodeLabels);
    assert.deepEqual(result.network.edges, fixtureCase.expectedNetwork.edges);
    assert.equal(result.network.nodeValues.length, 10);
    assert.match(result.network.nodeValueMeaning, /closed-shell pi population per carbon pz site in this Hückel model; not spatially calibrated density/u);
    result.network.nodeValues.forEach((value, index) => assert.ok(Math.abs(value - fixtureCase.expectedNetwork.nodeValues[index]) <= fusedFixture.tolerances.sitePopulation));
  }
});

test('permuting edge list preserves graph results and keeps bond-order output aligned to caller order', () => {
  const baseline = calculateHuckelPi(benzene);
  const permutedEdges = [[3, 4], [0, 5], [1, 2], [4, 5], [0, 1], [2, 3]];
  const permuted = calculateHuckelPi({ ...benzene, conjugationEdges: permutedEdges });
  const orbitalEnergies = result => result.metrics.filter(item => /^Orbital \d+ energy$/u.test(item.label)).map(item => item.value);
  assert.deepEqual(permuted.network.edges, permutedEdges);
  assert.deepEqual(permuted.network.nodeValues, baseline.network.nodeValues);
  assert.deepEqual(orbitalEnergies(permuted), orbitalEnergies(baseline));
  assert.equal(metric(permuted, 'Total pi-electronic energy'), metric(baseline, 'Total pi-electronic energy'));
  const bondMap = result => Object.fromEntries(result.metrics.filter(item => item.label.startsWith('Pi bond order edge'))
    .map(item => [item.label.slice('Pi bond order edge '.length), item.value]));
  assert.deepEqual(bondMap(permuted), bondMap(baseline));
  assert.deepEqual(permuted.metrics.filter(item => item.label.startsWith('Pi bond order edge')).map(item => item.label),
    permutedEdges.map(([left, right]) => `Pi bond order edge ${left + 1}-${right + 1}`));
});

test('rejects a partially occupied degenerate square frontier and permits full occupation without LUMO gap', () => {
  const square = {
    name: 'square-four', coordinatesAngstrom: ringCoordinates(4),
    conjugationEdges: [[0, 1], [0, 3], [1, 2], [2, 3]], electronCount: 4, alphaEv: 0, betaEv: -1,
  };
  assert.throws(() => calculateHuckelPi(square), /degenerate frontier/u);
  const full = calculateHuckelPi({ ...benzene, electronCount: 12 });
  assert.equal(full.metrics.some(item => /frontier gap|LUMO/iu.test(item.label)), false);
  assert.equal(full.metrics.find(item => item.label === 'Occupied orbital count').value, 6);
});

test('large alpha with small beta retains accurate dimensionless graph eigenvectors', () => {
  const shifted = calculateHuckelPi({ ...benzene, alphaEv: 90, betaEv: -0.0001 });
  assert.ok(shifted.network.nodeValues.every(value => Math.abs(value - 1) < 1e-10));
  assert.ok(Math.abs(metric(shifted, 'Total pi-electronic energy') - (90 * 6 - 8 * 0.0001)) < 1e-10);
  assert.ok(metric(shifted, 'Maximum eigenpair residual') < 1e-12);
});

test('input validation enforces exact schema, connected unique edges, degree, finite display sites and parameter bounds', () => {
  assert.deepEqual(validateHuckelPiInput(benzene).conjugationEdges, benzeneEdges);
  assert.throws(() => validateHuckelPiInput({ ...benzene, extra: true }), /exactly/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, electronCount: 5 }), /even/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, electronCount: 14 }), /even/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, alphaEv: Infinity }), /alphaEv/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, betaEv: 0 }), /betaEv/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, coordinatesAngstrom: [[0, 0, 0], [0, 0, 0], ...ringCoordinates(4)] }), /coincide/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, coordinatesAngstrom: [[0, 0, 0], [Number.NaN, 0, 0], ...ringCoordinates(4).slice(2)] }), /finite/u);
  const sparsePoint = [0, 0, 0]; delete sparsePoint[1];
  assert.throws(() => validateHuckelPiInput({ ...benzene, coordinatesAngstrom: [[0, 0, 0], sparsePoint, ...ringCoordinates(4).slice(2)] }), /finite/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, conjugationEdges: [[0, 1], [0, 2], [0, 3], [0, 4], [1, 5], [2, 5]] }), /degree/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, conjugationEdges: [[0, 1], [0, 5], [1, 2], [2, 3], [3, 5]] }), /connected/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, conjugationEdges: [[0, 1], [0, 1], [0, 5], [1, 2], [2, 3], [3, 4], [4, 5]] }), /duplicate edge/u);
  assert.throws(() => validateHuckelPiInput({ ...benzene, coordinatesAngstrom: Array.from({ length: 33 }, (_, i) => [i, 0, 0]), conjugationEdges: [] }), /2–32/u);
});

test('module-worker adapter validates the shared result and terminates on success and abort', async () => {
  const previousWorker = globalThis.Worker;
  const workers = [];
  let responseMode = 'success';
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type, listener) { if (this.listeners.get(type) === listener) this.listeners.delete(type); }
    postMessage(message) {
      if (responseMode === 'success') queueMicrotask(() => this.listeners.get('message')?.({ data: { type: 'result', requestId: 1, result: calculateHuckelPi(message.input) } }));
      else if (responseMode === 'error') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'error', requestId: 1, phase: 'calculation', code: 'HUCKEL_CALCULATION_FAILED', message: 'Mock calculation error.',
      } }));
      else if (responseMode === 'bad-result') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'result', requestId: 1, result: { summary: '', metrics: [{ label: 'bad', value: Number.NaN }] },
      } }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const result = await runHuckelPi(benzene);
    assert.equal(result.schema, 1);
    assert.ok(Math.abs(metric(result, 'Total pi-electronic energy') + 8) < 1e-12);
    assert.equal(workers[0].terminated, true);

    responseMode = 'never';
    const controller = new AbortController();
    const pending = runHuckelPi(benzene, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[1].terminated, true);
    await assert.rejects(runHuckelPi({ ...benzene, electronCount: 7 }), /even/u);

    responseMode = 'error';
    await assert.rejects(runHuckelPi(benzene), /HUCKEL_CALCULATION_FAILED \(calculation\)/u);
    assert.equal(workers[2].terminated, true);

    responseMode = 'bad-result';
    await assert.rejects(runHuckelPi(benzene), /finite numeric value/u);
    assert.equal(workers[3].terminated, true);
  } finally {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
  }
});

test('adapter timeout terminates the disposable worker', async () => {
  const previousWorker = globalThis.Worker;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  let worker;
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; worker = this; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type, listener) { if (this.listeners.get(type) === listener) this.listeners.delete(type); }
    postMessage() {}
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  globalThis.setTimeout = callback => { queueMicrotask(callback); return 99; };
  globalThis.clearTimeout = () => {};
  try {
    await assert.rejects(runHuckelPi(benzene), error => error.name === 'TimeoutError');
    assert.equal(worker.terminated, true);
  } finally {
    globalThis.Worker = previousWorker;
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
  }
});
