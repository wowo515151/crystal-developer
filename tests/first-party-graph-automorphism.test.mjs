import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { createFirstPartyGraphAutomorphismAdapterForTest } from '../dataviewer/solvers/adapters/first-party-graph-automorphism-adapter.mjs';
import { calculateFirstPartyGraphAutomorphism } from '../dataviewer/solvers/adapters/first-party-graph-automorphism-core.mjs';
import { validateFirstPartyGraphAutomorphismInput } from '../dataviewer/solvers/adapters/first-party-graph-automorphism-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-graph-automorphism-reference.json', import.meta.url));
const fixtureSha256 = createHash('sha256').update(fixtureBytes).digest('hex');
const reference = JSON.parse(fixtureBytes.toString('utf8'));
const originalSelfDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'self');
let workerMessageHandler;
let activeStubWorker;
const strayWorkerMessages = [];
const selfShim = {
  addEventListener(type, listener) {
    if (type === 'message') workerMessageHandler = listener;
  },
  postMessage(message) {
    if (activeStubWorker) activeStubWorker.emit('message', message);
    else strayWorkerMessages.push(message);
  },
};
Object.defineProperty(globalThis, 'self', {
  configurable: true, enumerable: true, writable: true, value: selfShim,
});
await import('../dataviewer/solvers/adapters/first-party-graph-automorphism-worker.mjs?graph-unit=1');
after(() => {
  if (originalSelfDescriptor) Object.defineProperty(globalThis, 'self', originalSelfDescriptor);
  else delete globalThis.self;
});

class StubModuleWorker {
  static mode = 'respond';
  static last = null;
  static onConstruct = null;

  constructor(url, options) {
    if (StubModuleWorker.mode === 'construct-failure') throw new Error('mock construction failure');
    this.url = url;
    this.options = options;
    this.listeners = new Map();
    this.terminated = false;
    StubModuleWorker.last = this;
    if (StubModuleWorker.mode === 'construct-abort') StubModuleWorker.onConstruct?.(this);
  }

  addEventListener(type, listener) {
    if (StubModuleWorker.mode === 'setup-failure') throw new Error('mock listener setup failure');
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type, payload) {
    const event = type === 'message'
      ? { type, data: payload }
      : { type, message: payload?.message || '', data: payload };
    for (const listener of this.listeners.get(type) || []) listener(event);
  }

  postMessage(message) {
    const mode = StubModuleWorker.mode;
    if (mode === 'post-failure') throw new Error('mock postMessage failure '.repeat(80));
    if (mode === 'silent') return;
    queueMicrotask(() => {
      if (mode === 'worker-error') { this.emit('error', { message: 'mock load error' }); return; }
      if (mode === 'message-error') { this.emit('messageerror', {}); return; }
      if (mode === 'worker-code-error') {
        this.emit('message', { type: 'error', requestId: 1, code: 'UNEXPECTED', message: 'mock worker code error' });
        return;
      }
      if (mode === 'worker-input-error') {
        this.emit('message', { type: 'error', requestId: 1,
          code: 'FIRST_PARTY_GRAPH_AUTOMORPHISM_INPUT_OR_MODEL_REJECTED', message: 'invalid graph input' });
        return;
      }
      if (mode === 'invalid-result') {
        this.emit('message', { type: 'result', requestId: 1, result: { metrics: [{ label: '', value: 1 }] } });
        return;
      }
      activeStubWorker = this;
      try { workerMessageHandler({ data: message }); }
      finally { activeStubWorker = null; }
    });
  }

  terminate() { this.terminated = true; }
}

function inputFrom(referenceCase) { return structuredClone(referenceCase.input); }
function resultFor(input) { return validateSolverResult(calculateFirstPartyGraphAutomorphism(input)); }
function metricValue(result, label) {
  const metric = result.metrics.find(item => item.label === label);
  assert.ok(metric, `missing metric ${label}`);
  return metric.value;
}
function assertCenteredCoordinates(actual, expected) {
  assert.equal(actual.length, expected.length);
  for (let vertex = 0; vertex < expected.length; vertex += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      assert.ok(Number.isFinite(actual[vertex][axis]));
      assert.ok(Math.abs(actual[vertex][axis] - expected[vertex][axis]) <= 1e-12,
        `centered coordinate ${vertex},${axis} exceeded frozen absolute tolerance 1e-12`);
    }
  }
}
function cloneInput(input) { return structuredClone(input); }
function translate(points, offset) { return points.map(point => point.map((value, axis) => value + offset[axis])); }
function rotateZ90(points) { return points.map(([x, y, z]) => [-y, x, z]); }

test('frozen fixture bytes, reference totals and unchanged shared normalizer stay pinned', () => {
  assert.equal(fixtureBytes.length, 19_764);
  assert.equal(fixtureSha256, '55389de6eb09f46cb69e0a7935070266512f31ad364b904855a7dbc47c6c7291');
  assert.equal(fixtureBytes.includes(0x0d), false);
  assert.equal(reference.cases.length, 4);
  assert.deepEqual(reference.counts, {
    cases: 4,
    metricsPerActorPerPhase: 62,
    coordinateComponentsPerActorPerPhase: 42,
    combinedComparisonsPerActorPerPhase: 104,
    conditionalBothActorsBothPhases: 416,
    rawBrowserObservations: 0,
  });
  const sharedBytes = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url));
  assert.equal(sharedBytes.length, 11_381);
  assert.equal(createHash('sha256').update(sharedBytes).digest('hex'),
    '917293a43fc03c7a274efc9cebfe5cabcda2eca5d3266e7f4b8c63edfcad7153');
});

for (const referenceCase of reference.cases) {
  test(`frozen graph references match exactly: ${referenceCase.id}`, () => {
    const result = resultFor(inputFrom(referenceCase));
    assert.equal(result.metrics.length, referenceCase.expectedMetrics.length);
    for (let index = 0; index < result.metrics.length; index += 1) {
      const expected = referenceCase.expectedMetrics[index];
      const actual = result.metrics[index];
      assert.equal(actual.label, expected.label);
      assert.equal(actual.units, expected.units);
      assert.equal(actual.value, expected.value);
    }
    assert.equal(result.structure, null);
    assert.deepEqual(result.network.nodeLabels, referenceCase.input.siteLabels);
    assert.deepEqual(result.network.edges, referenceCase.input.edges);
    assert.equal(result.network.nodeValues, null);
    assert.equal(result.network.nodeValueMeaning, '');
    assertCenteredCoordinates(result.network.nodeCoordinatesAngstrom, referenceCase.expectedNetwork.nodeCoordinatesAngstrom);
    assert.equal(result.network.label, referenceCase.expectedNetwork.label);
    assert.equal(result.network.edgeMeaning, referenceCase.expectedNetwork.edgeMeaning);
    assert.equal(result.network.coordinatesMeaning, referenceCase.expectedNetwork.coordinatesMeaning);
    assert.match(result.summary, /no chemistry is inferred/u);
    assert.equal(result.metrics.length, 5 + 3 * referenceCase.input.siteLabels.length);
  });
}

test('labels and display coordinates do not constrain the graph group or vertex orbits', () => {
  const input = inputFrom(reference.cases[2]);
  const original = resultFor(input);
  const relabeled = cloneInput(input);
  relabeled.name = 'same abstract cycle';
  relabeled.siteLabels = ['w', 'x', 'y', 'z'];
  relabeled.coordinatesAngstrom = [[20, -20, 1], [-20, 20, 3], [8, 9, -5], [-8, -9, 1]];
  const changed = resultFor(relabeled);
  assert.equal(metricValue(changed, 'Class-preserving automorphism group order'),
    metricValue(original, 'Class-preserving automorphism group order'));
  assert.equal(metricValue(changed, 'Vertex orbit count'), metricValue(original, 'Vertex orbit count'));
  assert.deepEqual(changed.metrics.slice(5).map(item => item.value), original.metrics.slice(5).map(item => item.value));
  assert.deepEqual(changed.network.nodeLabels, relabeled.siteLabels);
  assert.deepEqual(changed.network.edges, input.edges);
});

test('relabeling vertex order maps orbit sizes while retaining stable input-index representatives', () => {
  const input = inputFrom(reference.cases[3]);
  const original = resultFor(input);
  const order = [2, 0, 3, 1];
  const oldToNew = new Map(order.map((oldIndex, newIndex) => [oldIndex, newIndex]));
  const permuted = cloneInput(input);
  permuted.coordinatesAngstrom = order.map(index => input.coordinatesAngstrom[index]);
  permuted.siteLabels = order.map(index => input.siteLabels[index]);
  permuted.vertexClasses = order.map(index => input.vertexClasses[index]);
  permuted.edges = input.edges.map(([left, right]) => {
    const pair = [oldToNew.get(left), oldToNew.get(right)].sort((a, b) => a - b);
    return pair;
  });
  const changed = resultFor(permuted);
  assert.equal(metricValue(changed, 'Class-preserving automorphism group order'), 4);
  assert.equal(metricValue(changed, 'Vertex orbit count'), 2);
  assert.deepEqual(permuted.siteLabels.map(label => metricValue(changed, `Orbit representative for ${label}`)), [1, 1, 3, 3]);
  assert.deepEqual(permuted.siteLabels.map(label => metricValue(changed, `Orbit size at ${label}`)), [2, 2, 2, 2]);
  for (let oldIndex = 0; oldIndex < order.length; oldIndex += 1) {
    const oldLabel = input.siteLabels[oldIndex];
    const newLabel = permuted.siteLabels[oldToNew.get(oldIndex)];
    assert.equal(metricValue(changed, `Orbit size at ${newLabel}`), metricValue(original, `Orbit size at ${oldLabel}`));
    assert.equal(permuted.vertexClasses[oldToNew.get(oldIndex)], input.vertexClasses[oldIndex]);
  }
});

test('zero-edge class buckets and the eight-vertex enumeration bound remain exact', () => {
  const empty = resultFor({
    name: 'empty graph', coordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [1, 0, 0], [-1, 0, 0]],
    siteLabels: ['a', 'b', 'c', 'd'], vertexClasses: [0, 0, 1, 1], edges: [],
  });
  assert.equal(metricValue(empty, 'Class-preserving automorphism group order'), 4);
  assert.equal(metricValue(empty, 'Vertex orbit count'), 2);
  assert.deepEqual(['a', 'b', 'c', 'd'].map(label => metricValue(empty, `Orbit size at ${label}`)), [2, 2, 2, 2]);
  assert.deepEqual(empty.network.edges, []);

  const completeEdges = [];
  for (let left = 0; left < 8; left += 1) {
    for (let right = left + 1; right < 8; right += 1) completeEdges.push([left, right]);
  }
  const complete = resultFor({
    name: 'complete eight', coordinatesAngstrom: Array.from({ length: 8 }, (_, index) => [index, 0, 0]),
    siteLabels: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], vertexClasses: Array(8).fill(0), edges: completeEdges,
  });
  assert.equal(metricValue(complete, 'Class-preserving automorphism group order'), 40_320);
  assert.equal(metricValue(complete, 'Vertex orbit count'), 1);
  assert.equal(complete.metrics.length, 29);
});

test('input bounds accept limits and reject invalid names, classes, coordinates and vertex counts', () => {
  const minimum = validateFirstPartyGraphAutomorphismInput({
    name: '1', coordinatesAngstrom: [[-20, 0, 0], [20, 0, 0]],
    siteLabels: ['a', 'b'], vertexClasses: [0, 7], edges: [],
  });
  assert.equal(minimum.vertexClasses.length, 2);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, name: 'bad\n' }), /ASCII/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, name: 'bad\r' }), /ASCII/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, siteLabels: ['a', 'b\n'] }), /ASCII labels/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, siteLabels: ['a', 'b\r'] }), /ASCII labels/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, vertexClasses: [0, 8] }), /class IDs/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, vertexClasses: [0, 1.5] }), /class IDs/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, coordinatesAngstrom: [[20.0001, 0, 0], [0, 0, 0]] }), /within \+\/-20/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, coordinatesAngstrom: [[NaN, 0, 0], [0, 0, 0]] }), /finite triples/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, coordinatesAngstrom: [[0, 0, 0]] }), /2-8 vertices/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...minimum, siteLabels: ['a', 'a'] }), /siteLabels must be unique/u);
});

test('exact keys, array shape, prototypes and caller hooks are rejected without invocation', () => {
  const base = inputFrom(reference.cases[0]);
  let calls = 0;
  const getter = { ...base };
  Object.defineProperty(getter, 'name', { enumerable: true, get() { calls += 1; return 'x'; } });
  assert.throws(() => validateFirstPartyGraphAutomorphismInput(getter), /data properties/u);
  const withToJson = { ...base, toJSON() { calls += 1; return {}; } };
  assert.throws(() => validateFirstPartyGraphAutomorphismInput(withToJson), /exactly name/u);
  const extraArrayKey = cloneInput(base);
  extraArrayKey.vertexClasses.extra = 1;
  assert.throws(() => validateFirstPartyGraphAutomorphismInput(extraArrayKey), /dense ordinary array/u);
  const sparse = cloneInput(base);
  delete sparse.siteLabels[1];
  assert.throws(() => validateFirstPartyGraphAutomorphismInput(sparse), /dense ordinary array/u);
  const customPrototype = Object.assign(Object.create({ inherited: true }), base);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput(customPrototype), /plain JSON object/u);
  assert.equal(calls, 0);
});

test('edge arrays reject reversal, duplicates, loops, invalid indices and non-dense pairs', () => {
  const base = inputFrom(reference.cases[0]);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...base, edges: [[1, 0], [1, 2]] }), /ascending order/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...base, edges: [[0, 1], [0, 1]] }), /unique/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...base, edges: [[1, 1]] }), /distinct/u);
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...base, edges: [[0, 3]] }), /distinct/u);
  const sparsePair = [0, 1];
  delete sparsePair[1];
  assert.throws(() => validateFirstPartyGraphAutomorphismInput({ ...base, edges: [sparsePair] }), /dense pair/u);
});

test('validated snapshots revalidate and serialize inert copies without invoking caller toJSON', () => {
  let calls = 0;
  const raw = inputFrom(reference.cases[2]);
  const snapshot = validateFirstPartyGraphAutomorphismInput(raw);
  assert.deepEqual(validateFirstPartyGraphAutomorphismInput(snapshot), snapshot);
  assert.equal(calls, 0);
  const malicious = inputFrom(reference.cases[0]);
  Object.defineProperty(malicious, 'toJSON', { enumerable: false, value() { calls += 1; return {}; } });
  assert.throws(() => validateFirstPartyGraphAutomorphismInput(malicious), /exactly name/u);
  const originalArrayToJSON = Object.getOwnPropertyDescriptor(Array.prototype, 'toJSON');
  const originalObjectToJSON = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
  try {
    Object.defineProperty(Array.prototype, 'toJSON', {
      configurable: true, enumerable: false, value() { calls += 1; return []; },
    });
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true, enumerable: false, value() { calls += 1; return {}; },
    });
    const inheritedHooks = inputFrom(reference.cases[0]);
    assert.doesNotThrow(() => validateFirstPartyGraphAutomorphismInput(inheritedHooks));
  } finally {
    if (originalArrayToJSON) Object.defineProperty(Array.prototype, 'toJSON', originalArrayToJSON);
    else delete Array.prototype.toJSON;
    if (originalObjectToJSON) Object.defineProperty(Object.prototype, 'toJSON', originalObjectToJSON);
    else delete Object.prototype.toJSON;
  }
  assert.equal(calls, 0);
});

test('worker adapter returns normalized results and terminates its module worker', async () => {
  StubModuleWorker.mode = 'respond';
  const adapter = createFirstPartyGraphAutomorphismAdapterForTest({ WorkerClass: StubModuleWorker });
  const result = await adapter.run(inputFrom(reference.cases[2]));
  assert.equal(result.metrics.length, 17);
  assert.equal(result.network.nodeValues, null);
  assert.equal(StubModuleWorker.last.terminated, true);
  assert.equal(StubModuleWorker.last.options.type, 'module');
  assert.ok(String(StubModuleWorker.last.url).endsWith('/first-party-graph-automorphism-worker.mjs'));
});

test('worker errors, setup and post failures stay classified and terminate resources', async () => {
  const adapter = createFirstPartyGraphAutomorphismAdapterForTest({ WorkerClass: StubModuleWorker });
  StubModuleWorker.mode = 'construct-failure';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), /CALCULATION_FAILED \(worker-load\)/u);
  for (const [mode, fragment] of [
    ['worker-error', 'CALCULATION_FAILED (worker-load)'],
    ['message-error', 'CALCULATION_FAILED (worker-message)'],
    ['worker-code-error', 'CALCULATION_FAILED (calculation)'],
    ['worker-input-error', 'INPUT_OR_MODEL_REJECTED (calculation)'],
    ['setup-failure', 'CALCULATION_FAILED (worker-setup)'],
    ['post-failure', 'CALCULATION_FAILED (worker-post)'],
    ['invalid-result', 'Metric 1 label'],
  ]) {
    StubModuleWorker.mode = mode;
    await assert.rejects(adapter.run(inputFrom(reference.cases[0])), new RegExp(fragment.replace(/[()]/gu, '\\$&'), 'u'));
    if (StubModuleWorker.last) assert.equal(StubModuleWorker.last.terminated, true, mode);
  }
});

test('pre-abort, in-flight abort and timeout settle once and clean up the worker', async () => {
  const adapter = createFirstPartyGraphAutomorphismAdapterForTest({ WorkerClass: StubModuleWorker, runLimitMs: 5 });
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(adapter.run(inputFrom(reference.cases[0]), { signal: preAborted.signal }), { name: 'AbortError' });

  const controller = new AbortController();
  StubModuleWorker.mode = 'silent';
  const pending = adapter.run(inputFrom(reference.cases[0]), { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(StubModuleWorker.last.terminated, true);

  const constructorAbort = new AbortController();
  StubModuleWorker.mode = 'construct-abort';
  StubModuleWorker.onConstruct = () => constructorAbort.abort();
  await assert.rejects(adapter.run(inputFrom(reference.cases[0]), { signal: constructorAbort.signal }), { name: 'AbortError' });
  assert.equal(StubModuleWorker.last.terminated, true);
  StubModuleWorker.onConstruct = null;

  StubModuleWorker.mode = 'silent';
  const timeout = createFirstPartyGraphAutomorphismAdapterForTest({ WorkerClass: StubModuleWorker, runLimitMs: 1 });
  await assert.rejects(timeout.run(inputFrom(reference.cases[0])), { name: 'TimeoutError' });
  assert.equal(StubModuleWorker.last.terminated, true);
  assert.deepEqual(strayWorkerMessages, []);
});
