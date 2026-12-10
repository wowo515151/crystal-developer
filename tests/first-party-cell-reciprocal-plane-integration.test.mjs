import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getCuratedExample, getSolver, publicSolverList, solverRegistry } from '../dataviewer/solvers/registry.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { runFirstPartyCellReciprocalPlane } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-adapter.mjs';
import { calculateFirstPartyCellReciprocalPlane } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs';
import { buildFirstPartyCellReciprocalPlaneResult } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-result.mjs';
import { validateFirstPartyCellReciprocalPlaneInput } from '../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';
import catalogue from '../dataviewer/solvers/catalogue.json' with { type: 'json' };

const ROUTE_ID = 'first-party-cell-reciprocal-plane-geometry';
const fixtureBytes = readFileSync(new URL('./fixtures/first-party-cell-reciprocal-plane-reference.json', import.meta.url));
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const clone = value => structuredClone(value);

function expectedRaw(input) {
  const request = validateFirstPartyCellReciprocalPlaneInput(input);
  return buildFirstPartyCellReciprocalPlaneResult(request, calculateFirstPartyCellReciprocalPlane(request));
}

function withWorker(WorkerClass, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: WorkerClass });
  return Promise.resolve().then(run).finally(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original);
    else delete globalThis.Worker;
  });
}

function workerClass(replyFor) {
  const workers = [];
  class FakeWorker {
    constructor(url, options) {
      this.url = url;
      this.options = options;
      this.listeners = new Map();
      this.terminationCount = 0;
      workers.push(this);
    }
    addEventListener(type, callback) {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(callback);
      this.listeners.set(type, listeners);
    }
    postMessage(message) {
      this.posted = message;
      if (replyFor) queueMicrotask(() => this.emit('message', { data: replyFor(message) }));
    }
    emit(type, event) { for (const callback of this.listeners.get(type) ?? []) callback(event); }
    terminate() { this.terminationCount++; }
  }
  FakeWorker.workers = workers;
  return FakeWorker;
}

function metric(result, label) {
  const found = result.metrics.find(item => item.label === label);
  assert.ok(found, `metric exists: ${label}`);
  return found;
}

test('cell geometry route, catalogue order, and three curated inputs match the frozen fixture exactly', () => {
  const priorRegistryIds = [
    'openchemlib-mmff94', 'qft-rhf-sto3g', 'nmajs-gnm', 'openmm-lj-pair', 'lammps-lj-pair',
    'webgpu-q-cpu-h2', 'huckel-pi', 'first-party-gnm', 'first-party-anm', 'first-party-distance-geometry',
    'first-party-proper-superposition', 'first-party-mass-inertia', 'first-party-point-charge-coulomb',
    'first-party-debye-point-scattering', 'first-party-pair-distance-histogram', 'first-party-sphere-union-area',
    'first-party-signed-torsion-geometry', 'first-party-morse-bond-graph', 'first-party-graph-automorphism',
    'rdkitjs-structural-descriptors', 'first-party-coulomb-matrix-spectrum', 'first-party-linear-rigid-rotor',
    'first-party-cell-reciprocal-plane-geometry',
  ];
  const priorCatalogueImplementedIds = [
    'openchemlib-mmff94', 'lammps-lj-pair', 'qft-rhf-sto3g', 'nmajs-gnm', 'openmm-lj-pair',
    'webgpu-q-cpu-h2', 'huckel-pi', 'first-party-gnm', 'first-party-anm', 'first-party-distance-geometry',
    'first-party-proper-superposition', 'first-party-mass-inertia', 'first-party-point-charge-coulomb',
    'first-party-debye-point-scattering', 'first-party-pair-distance-histogram', 'first-party-signed-torsion-geometry',
    'first-party-morse-bond-graph', 'first-party-graph-automorphism', 'first-party-sphere-union-area',
    'first-party-coulomb-matrix-spectrum', 'rdkitjs-structural-descriptors', 'first-party-linear-rigid-rotor',
    'first-party-cell-reciprocal-plane-geometry',
  ];
  assert.equal(catalogue.candidates.length, 29);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'implemented').length, 24);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'skipped').length, 5);
  assert.equal(catalogue.archivedCandidates.length, 7);
  assert.equal(solverRegistry.length, 24);
  const route = getSolver(ROUTE_ID);
  const implementedCatalogueIds = catalogue.candidates.filter(item => item.implementationStatus === 'implemented').map(item => item.id);
  assert.deepEqual(solverRegistry.map(item => item.id), [...priorRegistryIds, 'first-party-fractional-phase-sum'],
    'registry order matches its own frozen parent prefix before the appended route');
  assert.deepEqual(implementedCatalogueIds, [...priorCatalogueImplementedIds, 'first-party-fractional-phase-sum'],
    'catalogue order matches its own frozen parent prefix before the appended route');
  assert.equal(solverRegistry.at(-2).id, ROUTE_ID);
  assert.equal(solverRegistry.at(-1).id, 'first-party-fractional-phase-sum');
  assert.equal(route.curatedExamples.length, 3);
  assert.deepEqual(route.curatedExamples.map(item => item.id), fixture.cases.map(item => item.id));
  assert.deepEqual(route.curatedExamples.map(item => item.input), fixture.cases.map(item => item.input));
  assert.deepEqual(route.inputExample, fixture.cases[0].input);
  assert.deepEqual(Object.keys(route.inputExample), ['latticeVectorsAngstrom', 'millerIndices', 'fractionalSites']);
  for (const [index, example] of route.curatedExamples.entries()) {
    assert.deepEqual(getCuratedExample(ROUTE_ID, example.id).input, fixture.cases[index].input);
  }
  const listing = publicSolverList();
  assert.deepEqual(listing.map(item => item.id), [...priorRegistryIds, 'first-party-fractional-phase-sum'],
    'public-list order matches the registry’s frozen parent prefix');
  assert.equal(listing.at(-2).id, ROUTE_ID);
  assert.deepEqual(listing.find(item => item.id === ROUTE_ID).examples.map(item => item.input), fixture.cases.map(item => item.input));
  assert.equal(listing.at(-1).id, 'first-party-fractional-phase-sum');
  const curatedTotal = listing.reduce((count, item) => count + item.examples.length, 0);
  assert.equal(curatedTotal, 121);
  assert.equal(curatedTotal - listing.at(-1).examples.length, 116,
    'the previous 116 curated payloads remain, with only five phase-sum inputs appended');
  assert.match(route.limits.join(' '), /right-handed mathematical primitive basis/u);
  assert.match(route.limits.join(' '), /no 2π factor/u);
  assert.match(route.limits.join(' '), /none are chemical bonds/u);
  assert.match(route.limits.join(' '), /does not infer atoms.*diffraction/u);
  assert.match(route.limits.join(' '), /Packaged and published Chrome verification remains required/u);
  const catalogueCellRoute = catalogue.candidates.find(item => item.id === ROUTE_ID);
  assert.match(catalogueCellRoute.proofStatus, /source proposal.*packaged and published Chrome verification remains required/u);
  assert.equal(catalogueCellRoute, catalogue.candidates.at(-2));
  assert.equal(catalogue.candidates.at(-1).id, 'first-party-fractional-phase-sum');
});

test('route result binds frozen mathematical metrics and meaningful generic scene roles', () => {
  const labels = ['Cell volume', 'Reciprocal-vector magnitude |g|', 'Plane spacing d(hkl)', 'Cell condition estimate'];
  for (const fixtureCase of fixture.cases) {
    const raw = expectedRaw(fixtureCase.input);
    const checked = validateSolverResult(raw);
    assert.deepEqual(checked.metrics.map(({ label }) => label), labels);
    assert.equal(metric(checked, labels[0]).units, 'Å³');
    assert.equal(metric(checked, labels[0]).value, fixtureCase.expected.volumeAngstrom3);
    assert.equal(metric(checked, labels[1]).units, 'Å⁻¹');
    const expectedMagnitude = Number(fixtureCase.expected.gMagnitudeDecimal50);
    assert.ok(Math.abs(metric(checked, labels[1]).value - expectedMagnitude) / expectedMagnitude <= 1e-12);
    assert.equal(metric(checked, labels[2]).units, 'Å');
    const expectedSpacing = Number(fixtureCase.expected.dSpacingDecimal50);
    assert.ok(Math.abs(metric(checked, labels[2]).value - expectedSpacing) / expectedSpacing <= 1e-12);
    assert.equal(metric(checked, labels[3]).units, 'dimensionless');
    assert.match(checked.summary, /Primitive Miller indices/u);
    assert.match(checked.summary, /no 2pi factor/u);
    assert.equal(checked.structure, null);
    assert.ok(checked.network);
    assert.equal(checked.network.nodeCoordinatesAngstrom.length, 8 + fixtureCase.input.fractionalSites.length + 2);
    assert.equal(checked.network.nodeLabels.length, checked.network.nodeCoordinatesAngstrom.length);
    assert.equal(checked.network.nodeValues, null);
    assert.equal(checked.network.edges.length, 13);
    assert.deepEqual(checked.network.nodeLabels.slice(0, 8), ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7']);
    assert.deepEqual(checked.network.nodeLabels.slice(8, 9), ['P0']);
    assert.deepEqual(checked.network.nodeLabels.slice(-2), ['Nminus', 'Nplus']);
    assert.deepEqual(checked.network.edges.at(-1), [9, 10]);
    assert.deepEqual(checked.network.nodeCoordinatesAngstrom[8], fixtureCase.expected.siteCartesianAngstrom);
    assert.match(checked.network.edgeMeaning, /none are chemical bonds/u);
    assert.match(checked.network.coordinatesMeaning, /caller-defined generic fractional points/u);
    assert.equal(checked.provenance.millerH, fixtureCase.input.millerIndices[0]);
    assert.equal(checked.provenance.millerK, fixtureCase.input.millerIndices[1]);
    assert.equal(checked.provenance.millerL, fixtureCase.input.millerIndices[2]);
    assert.equal(checked.provenance.fractionalSiteLabel0, fixtureCase.input.fractionalSites[0].label);
  }
});

test('same-context worker handler uses only the accepted core and emits one bounded generic result', async () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'self');
  const posted = [];
  let listener;
  Object.defineProperty(globalThis, 'self', { configurable: true, value: {
    addEventListener(type, callback) { assert.equal(type, 'message'); listener = callback; },
    postMessage(value) { posted.push(value); },
  } });
  try {
    await import(`../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-worker.mjs?worker-test=${Date.now()}`);
    listener({ data: { type: 'ignored', requestId: 1 } });
    assert.equal(posted.length, 0);
    listener({ data: { type: 'run', requestId: 1, input: fixture.cases[0].input } });
    assert.equal(posted.length, 1);
    assert.equal(posted[0].type, 'result');
    assert.equal(posted[0].requestId, 1);
    assert.deepEqual(posted[0].result, expectedRaw(fixture.cases[0].input));
    listener({ data: { type: 'run', requestId: 1, input: { ...fixture.cases[0].input, unexpected: true } } });
    assert.equal(posted.length, 2);
    assert.equal(posted[1].type, 'error');
    assert.equal(posted[1].code, 'FIRST_PARTY_CELL_RECIPROCAL_PLANE_INPUT_REJECTED');
    assert.ok(posted[1].message.length <= 240);
  } finally {
    if (prior) Object.defineProperty(globalThis, 'self', prior);
    else delete globalThis.self;
  }
});

test('adapter sends validated snapshots to a same-origin module worker and accepts only exact request-bound output', async () => {
  const FakeWorker = workerClass(message => ({ type: 'result', requestId: message.requestId,
    result: expectedRaw(message.input) }));
  await withWorker(FakeWorker, async () => {
    const result = await runFirstPartyCellReciprocalPlane(fixture.cases[2].input);
    const worker = FakeWorker.workers[0];
    assert.equal(worker.options.type, 'module');
    assert.equal(worker.options.name, 'first-party-cell-reciprocal-plane-v1');
    assert.ok(worker.url instanceof URL);
    assert.ok(worker.url.pathname.endsWith('/first-party-cell-reciprocal-plane-worker.mjs'));
    assert.equal(worker.posted.type, 'run');
    assert.equal(worker.posted.requestId, 1);
    assert.equal(Object.isFrozen(worker.posted.input), true);
    assert.deepEqual(worker.posted.input, validateFirstPartyCellReciprocalPlaneInput(fixture.cases[2].input));
    assert.deepEqual(result, validateSolverResult(expectedRaw(fixture.cases[2].input)));
    assert.equal(worker.terminationCount, 1);
  });
});

test('adapter rejects counterfeit metrics, labels, geometry, scene topology, provenance, accessors, and extra results with one termination', async () => {
  const mutations = [
    ['metric-mismatch', result => { result.metrics[0].value += 1; }],
    ['wrong-site-coordinate', result => { result.network.nodeCoordinatesAngstrom[8][0] += 0.01; }],
    ['wrong-node-role', result => { result.network.nodeLabels[8] = 'C8'; }],
    ['wrong-cell-edge', result => { result.network.edges[0] = [0, 7]; }],
    ['wrong-provenance', result => { result.provenance.millerH = 2; }],
    ['wrong-summary', result => { result.summary = 'Other calculation'; }],
  ];
  for (const [id, mutate] of mutations) {
    const FakeWorker = workerClass(message => {
      const result = clone(expectedRaw(message.input)); mutate(result);
      return { type: 'result', requestId: message.requestId, result };
    });
    await withWorker(FakeWorker, async () => {
      await assert.rejects(runFirstPartyCellReciprocalPlane(fixture.cases[0].input), Error, id);
      assert.equal(FakeWorker.workers[0].terminationCount, 1, `${id}: worker terminates exactly once`);
    });
  }
  const extraWorker = workerClass(message => ({ type: 'result', requestId: message.requestId,
    result: { ...expectedRaw(message.input), unreviewed: true } }));
  await withWorker(extraWorker, async () => {
    await assert.rejects(runFirstPartyCellReciprocalPlane(fixture.cases[0].input), /unexpected result shape/u);
    assert.equal(extraWorker.workers[0].terminationCount, 1);
  });
  let getterCalls = 0;
  const accessorWorker = workerClass(message => {
    const result = expectedRaw(message.input);
    Object.defineProperty(result, 'summary', { enumerable: true, get() { getterCalls++; return 'forged'; } });
    return { type: 'result', requestId: message.requestId, result };
  });
  await withWorker(accessorWorker, async () => {
    await assert.rejects(runFirstPartyCellReciprocalPlane(fixture.cases[0].input), /data values/u);
    assert.equal(getterCalls, 0);
    assert.equal(accessorWorker.workers[0].terminationCount, 1);
  });
});

test('adapter rejects invalid/accessor inputs before worker construction and settles abort, timeout, and post failures once', async () => {
  let getterCalls = 0;
  const invalid = { ...fixture.cases[0].input };
  Object.defineProperty(invalid, 'millerIndices', { enumerable: true, get() { getterCalls++; return [1, 1, 1]; } });
  const NeverWorker = workerClass(null);
  await withWorker(NeverWorker, async () => {
    await assert.rejects(runFirstPartyCellReciprocalPlane(invalid), TypeError);
    assert.equal(getterCalls, 0);
    assert.equal(NeverWorker.workers.length, 0);
    const preAborted = new AbortController(); preAborted.abort();
    await assert.rejects(runFirstPartyCellReciprocalPlane(fixture.cases[0].input, { signal: preAborted.signal }), { name: 'AbortError' });
    assert.equal(NeverWorker.workers.length, 0);
    const controller = new AbortController();
    const pending = runFirstPartyCellReciprocalPlane(fixture.cases[0].input, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(NeverWorker.workers[0].terminationCount, 1);
  });

  const oldSetTimeout = globalThis.setTimeout, oldClearTimeout = globalThis.clearTimeout;
  let timeoutCallback, timeoutClears = 0;
  globalThis.setTimeout = callback => { timeoutCallback = callback; return 909; };
  globalThis.clearTimeout = value => { assert.equal(value, 909); timeoutClears++; };
  try {
    const TimeoutWorker = workerClass(null);
    await withWorker(TimeoutWorker, async () => {
      const pending = runFirstPartyCellReciprocalPlane(fixture.cases[0].input);
      timeoutCallback();
      await assert.rejects(pending, { name: 'TimeoutError' });
      assert.equal(TimeoutWorker.workers[0].terminationCount, 1);
      assert.equal(timeoutClears, 1);
    });
  } finally {
    globalThis.setTimeout = oldSetTimeout; globalThis.clearTimeout = oldClearTimeout;
  }

  class PostFailureWorker extends workerClass(null) {
    postMessage() { throw new Error('post failed'); }
  }
  await withWorker(PostFailureWorker, async () => {
    await assert.rejects(runFirstPartyCellReciprocalPlane(fixture.cases[0].input), /post failed/u);
    assert.equal(PostFailureWorker.workers[0].terminationCount, 1);
  });
});

test('maximum bounded scene contains twenty-two nodes and thirteen declared geometric lines', () => {
  const input = clone(fixture.cases[0].input);
  input.fractionalSites = Array.from({ length: 12 }, (_, index) => ({
    label: `site_${index}`,
    fractionalCoordinates: [index / 20, (index + 1) / 20, (index + 2) / 20],
  }));
  const output = validateSolverResult(expectedRaw(input));
  assert.equal(output.network.nodeCoordinatesAngstrom.length, 22);
  assert.equal(output.network.edges.length, 13);
  assert.deepEqual(output.network.nodeLabels.slice(8, 20), Array.from({ length: 12 }, (_, index) => `P${index}`));
  assert.deepEqual(output.network.edges.slice(0, 12), expectedRaw(input).network.edges.slice(0, 12));
  assert.deepEqual(output.network.edges[12], [20, 21]);
});
