import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyMassInertia } from '../dataviewer/solvers/adapters/first-party-mass-inertia-core.mjs';
import { validateFirstPartyMassInertiaInput } from '../dataviewer/solvers/adapters/first-party-mass-inertia-contract.mjs';
import { runFirstPartyMassInertia } from '../dataviewer/solvers/adapters/first-party-mass-inertia-adapter.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-mass-inertia-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), 'c67720e480b8d60cbd1d141a042332d9f7ad21106c92d885f3df2726c65103a3');
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const tolerance = fixture.frozenProspectiveTolerances;
const METRIC_LABELS = fixture.outputProtocol.metricLabelsInOrder;

function exactNumber(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') throw new TypeError('Expected exact numeric fixture value.');
  const fraction = /^(-?\d+)\/(\d+)$/u.exec(value);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  if (/^-?\d+$/u.test(value)) return Number(value);
  throw new TypeError(`Unsupported exact fixture number: ${value}`);
}

function close(actual, expected, absoluteTolerance, relativeTolerance = 0) {
  const expectedNumber = exactNumber(expected);
  const limit = Number(absoluteTolerance) + Number(relativeTolerance) * Math.abs(expectedNumber);
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expectedNumber) <= limit,
    `expected ${actual} to be within ${limit} of ${expectedNumber}`);
}

function metric(result, label) {
  const entry = result.metrics.find(item => item.label === label);
  assert.ok(entry, `metric exists: ${label}`);
  return entry;
}

test('six pinned exact references reproduce mass center, centered geometry, tensor, moments, Rg, and relative masses', () => {
  assert.equal(fixture.canonicalTechniqueId, 'first-party-mass-inertia');
  assert.deepEqual(fixture.inputProtocol.exactFields, ['name', 'coordinatesAngstrom', 'massesDalton', 'siteLabels']);
  assert.equal(fixture.outputProtocol.metricCount, 15);
  assert.deepEqual(METRIC_LABELS, [
    'Site count', 'Total supplied mass', 'Center of mass x', 'Center of mass y', 'Center of mass z',
    'Inertia Ixx', 'Inertia Iyy', 'Inertia Izz', 'Inertia Ixy', 'Inertia Ixz', 'Inertia Iyz',
    'Principal moment IA', 'Principal moment IB', 'Principal moment IC', 'Radius of gyration Rg',
  ]);
  for (const reference of fixture.cases) {
    const result = calculateFirstPartyMassInertia(reference.input);
    const checked = validateSolverResult(result);
    assert.deepEqual(checked, validateSolverResult(checked), 'shared validation remains idempotent');
    assert.deepEqual(result.metrics.map(item => item.label), METRIC_LABELS);
    assert.equal(result.metrics.length, 15);
    assert.deepEqual(result.network.nodeLabels, reference.input.siteLabels);
    assert.deepEqual(result.network.edges, []);
    reference.expectedGeometry.nodeCoordinatesCenteredAngstrom.forEach((row, rowIndex) => row.forEach((expected, axisIndex) => {
      close(result.network.nodeCoordinatesAngstrom[rowIndex][axisIndex], expected,
        tolerance.comAndCenteredCoordinateAbsoluteAngstrom);
    }));
    assert.equal(result.network.nodeValues.length, reference.relativeMassNodeValues_massOverMaximum.length);
    assert.match(result.network.nodeValueMeaning, /relative supplied mass.*not physical atomic radius/u);
    assert.match(result.network.coordinatesMeaning, /center of mass/u);
    assert.match(result.network.edgeMeaning, /No graph edges/u);
    assert.equal(Object.hasOwn(result.network, 'axes'), false);
    assert.equal(Object.hasOwn(result.network, 'principalAxes'), false);

    close(metric(result, 'Site count').value, reference.input.siteLabels.length, 0);
    assert.equal(metric(result, 'Site count').units, 'sites');
    close(metric(result, 'Total supplied mass').value, reference.exactTotalMassDalton, tolerance.totalMassAbsoluteDalton);
    assert.equal(metric(result, 'Total supplied mass').units, 'Da');
    for (const [axisIndex, axis] of ['x', 'y', 'z'].entries()) {
      close(metric(result, `Center of mass ${axis}`).value, reference.exactCenterOfMassAngstrom[axisIndex], tolerance.comAndCenteredCoordinateAbsoluteAngstrom);
      assert.equal(metric(result, `Center of mass ${axis}`).units, 'Å');
    }
    const tensorExpected = reference.sixIndependentTensorComponentsDaAngstrom2;
    const tensorLabels = ['Ixx', 'Iyy', 'Izz', 'Ixy', 'Ixz', 'Iyz'];
    tensorLabels.forEach((component, index) => {
      const entry = metric(result, `Inertia ${component}`);
      close(entry.value, tensorExpected[component], tolerance.tensorAndMomentAbsoluteDaltonAngstrom2,
        tolerance.tensorAndMomentRelative);
      assert.equal(entry.units, 'Da Å²');
    });
    reference.principalMomentsSortedDaAngstrom2.forEach((expected, index) => {
      const entry = metric(result, `Principal moment ${['IA', 'IB', 'IC'][index]}`);
      close(entry.value, expected, tolerance.tensorAndMomentAbsoluteDaltonAngstrom2,
        tolerance.tensorAndMomentRelative);
      assert.equal(entry.units, 'Da Å²');
    });
    close(metric(result, 'Radius of gyration Rg').value,
      Math.sqrt(exactNumber(reference.radiusOfGyrationSquaredAngstrom2)),
      tolerance.radiusGyrationAbsoluteAngstrom, tolerance.radiusGyrationRelative);
    assert.equal(metric(result, 'Radius of gyration Rg').units, 'Å');
    result.network.nodeValues.forEach((value, index) => close(value,
      reference.relativeMassNodeValues_massOverMaximum[index], tolerance.relativeMassAbsolute));
    assert.ok(result.network.nodeCoordinatesAngstrom.flat().every(value =>
      Math.abs(value) <= 400 + Number(tolerance.comAndCenteredCoordinateAbsoluteAngstrom)));
    assert.equal(result.provenance.axisPolicy, 'No eigenvectors or principal-axis frame are returned, even when moments are distinct.');
    assert.equal(Object.values(result.provenance).filter(value => value !== undefined).length <= fixture.outputProtocol.provenanceCap, true);
  }
});

test('small transverse inertia remains accurate beside large longitudinal coordinates', () => {
  const input = {
    name: 'small-transverse-four-point-check',
    coordinatesAngstrom: [[-200, -1e-5, 0], [-200, 1e-5, 0], [200, -1e-5, 0], [200, 1e-5, 0]],
    massesDalton: [10_000, 10_000, 10_000, 10_000],
    siteLabels: ['P1', 'P2', 'P3', 'P4'],
  };
  const result = calculateFirstPartyMassInertia(input);
  const absolute = tolerance.tensorAndMomentAbsoluteDaltonAngstrom2;
  const relative = tolerance.tensorAndMomentRelative;
  close(metric(result, 'Inertia Ixx').value, 4e-6, absolute, relative);
  close(metric(result, 'Inertia Iyy').value, 1_600_000_000, absolute, relative);
  close(metric(result, 'Inertia Izz').value, 1_600_000_000.000004, absolute, relative);
  close(metric(result, 'Inertia Ixy').value, 0, absolute, relative);
  close(metric(result, 'Inertia Ixz').value, 0, absolute, relative);
  close(metric(result, 'Inertia Iyz').value, 0, absolute, relative);
});

test('exact input schema, finite bounds, positive caller masses, and compact unique labels are enforced', () => {
  const base = fixture.cases[0].input;
  assert.deepEqual(validateFirstPartyMassInertiaInput(base), base);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, extra: true }), /exactly/u);
  const { siteLabels, ...missingLabels } = base;
  assert.throws(() => validateFirstPartyMassInertiaInput(missingLabels), /exactly/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, name: ' bad' }), /Name/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, coordinatesAngstrom: base.coordinatesAngstrom.slice(0, 1), massesDalton: [1], siteLabels: ['A'] }), /2–64/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, massesDalton: [1] }), /mass/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, coordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [200.01, 0, 0]] }), /±200/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, coordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [Infinity, 0, 0]] }), /finite/u);
  for (const mass of [0, -1, 0.0009, 10000.01, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, massesDalton: [1, 1, 1, mass] }), /mass/u);
  }
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, siteLabels: ['A', 'B', 'C', 'C'] }), /unique/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, siteLabels: ['Site A', 'B', 'C', 'D'] }), /compact/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, siteLabels: ['A'.repeat(21), 'B', 'C', 'D'] }), /compact/u);
  assert.throws(() => validateFirstPartyMassInertiaInput({ ...base, siteLabels: ['A', 'B', 'C', 'λ'] }), /compact/u);
  const sparseCoordinates = { ...base, coordinatesAngstrom: base.coordinatesAngstrom.slice() };
  delete sparseCoordinates.coordinatesAngstrom[2];
  assert.throws(() => validateFirstPartyMassInertiaInput(sparseCoordinates), /2–64/u);
  const sparseMasses = { ...base, massesDalton: base.massesDalton.slice() };
  delete sparseMasses.massesDalton[1];
  assert.throws(() => validateFirstPartyMassInertiaInput(sparseMasses), /mass/u);
  const extraSymbol = { ...base, [Symbol('extra')]: 1 };
  assert.throws(() => validateFirstPartyMassInertiaInput(extraSymbol), /exactly/u);
  assert.equal(siteLabels.length, base.siteLabels.length);
});

test('64 coincident sites at the maximum supplied mass remain valid with 15 metrics and bounded relative mass values', () => {
  const input = {
    name: 'maximum-mass-64',
    coordinatesAngstrom: Array.from({ length: 64 }, () => [200, -200, 200]),
    massesDalton: Array(64).fill(10_000),
    siteLabels: Array.from({ length: 64 }, (_, index) => `P${index + 1}`),
  };
  const result = validateSolverResult(calculateFirstPartyMassInertia(input));
  assert.equal(result.metrics.length, 15);
  assert.equal(metric(result, 'Total supplied mass').value, 640_000);
  assert.deepEqual(result.network.edges, []);
  assert.deepEqual(result.network.nodeValues, Array(64).fill(1));
  assert.ok(result.network.nodeCoordinatesAngstrom.flat().every(value => Math.abs(value) <= 1e-9));
  assert.deepEqual(['IA', 'IB', 'IC'].map(name => metric(result, `Principal moment ${name}`).value), [0, 0, 0]);
  assert.equal(metric(result, 'Radius of gyration Rg').value, 0);
});

test('module-worker adapter validates results and terminates on success, error, abort, and timeout', async () => {
  const previousWorker = globalThis.Worker;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  let responseMode = 'success';
  const workers = [];
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) {
      if (responseMode === 'success') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'result', requestId: 1, result: calculateFirstPartyMassInertia(message.input),
      } }));
      else if (responseMode === 'error') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'error', requestId: 1, code: 'FIRST_PARTY_MASS_INERTIA_CALCULATION_FAILED', message: 'Mock mass-inertia error.',
      } }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const input = fixture.cases[0].input;
    const result = await runFirstPartyMassInertia(input);
    assert.equal(result.schema, 1);
    assert.equal(result.metrics.length, 15);
    assert.equal(workers[0].terminated, true);

    responseMode = 'error';
    await assert.rejects(runFirstPartyMassInertia(input), /FIRST_PARTY_MASS_INERTIA_CALCULATION_FAILED/u);
    assert.equal(workers[1].terminated, true);

    responseMode = 'never';
    const controller = new AbortController();
    const pending = runFirstPartyMassInertia(input, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[2].terminated, true);

    globalThis.setTimeout = callback => { queueMicrotask(callback); return 341; };
    globalThis.clearTimeout = () => {};
    await assert.rejects(runFirstPartyMassInertia(input), error => error.name === 'TimeoutError');
    assert.equal(workers[3].terminated, true);
  } finally {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
  }
});
