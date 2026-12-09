import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { runFirstPartyDebyePointScattering } from '../dataviewer/solvers/adapters/first-party-debye-point-scattering-adapter.mjs';
import { calculateFirstPartyDebyePointScattering } from '../dataviewer/solvers/adapters/first-party-debye-point-scattering-core.mjs';
import { validateFirstPartyDebyePointScatteringInput } from '../dataviewer/solvers/adapters/first-party-debye-point-scattering-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-debye-point-scattering-reference.json', import.meta.url));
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
await import('../dataviewer/solvers/adapters/first-party-debye-point-scattering-worker.mjs?node-unit=1');
after(() => {
  if (originalSelfDescriptor) Object.defineProperty(globalThis, 'self', originalSelfDescriptor);
  else delete globalThis.self;
});

class StubModuleWorker {
  static mode = 'respond';
  static last = null;

  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.listeners = new Map();
    this.terminated = false;
    StubModuleWorker.last = this;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type, data) {
    for (const listener of this.listeners.get(type) || []) listener({ type, data, message: data?.message });
  }

  postMessage(message) {
    if (StubModuleWorker.mode === 'silent') return;
    queueMicrotask(() => {
      if (StubModuleWorker.mode === 'error') {
        this.emit('message', {
          type: 'error', requestId: 1, code: 'UNEXPECTED_TEST_CODE', message: 'stubbed worker failure',
        });
        return;
      }
      if (StubModuleWorker.mode === 'malformed-result') {
        this.emit('message', { type: 'result', requestId: 1, result: { metrics: [{ label: 'bad', value: NaN, units: '' }] } });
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

function assertWithinTolerance(actual, expected, tolerance) {
  const allowance = tolerance.absolute + tolerance.relative * Math.abs(expected);
  assert.ok(Number.isFinite(actual), `expected finite actual number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= allowance,
    `actual ${actual} differs from expected ${expected} by more than ${allowance}`);
}

function resultFor(input) {
  return validateSolverResult(calculateFirstPartyDebyePointScattering(input));
}

function validSmallInput() {
  return inputFrom(reference.cases[0]);
}

test('frozen reference and shared adapter-contract snapshots retain exact approved pins', () => {
  assert.equal(fixtureBytes.length, 48_707);
  assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'),
    'f4ed5a6cde02a644cc48c4da0be6263d8707a6e8cb40c8b6b45cb24dd32f9581');
  assert.equal(fixtureBytes.includes(0x0d), false, 'reference must be LF-only');
  assert.equal(reference.cases.length, 4);
  assert.equal(reference.orderedMetricCount, 28);
  assert.equal(reference.centeredCoordinateComponentCount, 30);
  const contractBytes = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url));
  assert.equal(contractBytes.length, 11_381);
  assert.equal(createHash('sha256').update(contractBytes).digest('hex'),
    '917293a43fc03c7a274efc9cebfe5cabcda2eca5d3266e7f4b8c63edfcad7153');
});

for (const referenceCase of reference.cases) {
  test(`matches every frozen metric and centered coordinate: ${referenceCase.name}`, () => {
    const result = resultFor(inputFrom(referenceCase));
    const expectedMetrics = referenceCase.expectedOutput.metrics;
    assert.equal(result.metrics.length, expectedMetrics.length);
    for (let index = 0; index < expectedMetrics.length; index++) {
      const expected = expectedMetrics[index];
      const actual = result.metrics[index];
      assert.equal(actual.label, expected.label);
      assert.equal(actual.units, expected.units);
      const tolerance = index === 0 ? reference.tolerances.siteCount
        : index === 1 ? reference.tolerances.totalWeight : reference.tolerances.intensity;
      assertWithinTolerance(actual.value, expected.value, tolerance);
    }
    const expectedNodes = referenceCase.expectedOutput.nodes;
    assert.equal(result.network.nodeCoordinatesAngstrom.length, expectedNodes.length);
    assert.deepEqual(result.network.nodeLabels, expectedNodes.map(node => node.label));
    for (let site = 0; site < expectedNodes.length; site++) {
      for (let axis = 0; axis < 3; axis++) {
        assertWithinTolerance(result.network.nodeCoordinatesAngstrom[site][axis],
          expectedNodes[site].coordinatesReduced[axis], reference.tolerances.centeredCoordinate);
      }
    }
    assert.deepEqual(result.network.edges, []);
    assert.equal(result.network.nodeValues, null);
    assert.match(result.network.coordinatesMeaning, /display uses one Angstrom per reduced length only/u);
    assert.match(result.provenance.limits, /no physical calibration/u);
    assert.equal(result.metrics.length, 2 + referenceCase.input.qValuesReduced.length);
  });
}

test('q=0 is the squared total weight; signed zero-forward case remains raw', () => {
  const result = resultFor({
    name: 'zero-forward', coordinatesReduced: [[0, 0, 0], [3, 4, 0]],
    weightsReduced: [1, -1], qValuesReduced: [0, 0.5], siteLabels: ['A', 'B'],
  });
  assert.equal(result.metrics[0].label, 'Site count');
  assert.equal(result.metrics[1].value, 0);
  assert.equal(result.metrics[2].label, 'Intensity at q=0');
  assert.equal(result.metrics[2].value, 0);
  assert.equal(result.metrics[3].label, 'Intensity at q=0.5');
  assert.ok(result.metrics[3].value > 0);
  assert.equal(result.metrics.length, 4);
});

test('coincident points are retained as separate supplied scatterers with sinc(0)=1', () => {
  const result = resultFor({
    name: 'coincident', coordinatesReduced: [[1, 2, 3], [1, 2, 3]],
    weightsReduced: [1, 2], qValuesReduced: [0, 1], siteLabels: ['left', 'right'],
  });
  assert.deepEqual(result.network.nodeLabels, ['left', 'right']);
  assert.deepEqual(result.network.nodeCoordinatesAngstrom, [[0, 0, 0], [0, 0, 0]]);
  assert.equal(result.metrics[2].value, 9);
  assert.equal(result.metrics[3].value, 9);
});

test('all-zero weights are valid and return exact zero raw intensities', () => {
  const result = resultFor({
    name: 'zero-weights', coordinatesReduced: [[0, 0, 0], [0, 0, 0], [1, 2, 3]],
    weightsReduced: [0, 0, 0], qValuesReduced: [0, 0.25, 2], siteLabels: ['A', 'B', 'C'],
  });
  assert.deepEqual(result.metrics.slice(2).map(item => item.value), [0, 0, 0]);
});

test('32 sites and 64 q values fit exactly 66 metrics and shared result limits', () => {
  const input = {
    name: 'maximum-grid',
    coordinatesReduced: Array.from({ length: 32 }, () => [0, 0, 0]),
    weightsReduced: Array(32).fill(0),
    qValuesReduced: Array.from({ length: 64 }, (_, index) => index * 20 / 63),
    siteLabels: Array.from({ length: 32 }, (_, index) => `S${String(index).padStart(2, '0')}`),
  };
  const result = resultFor(input);
  assert.equal(result.metrics.length, 66);
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 32);
  assert.ok(result.metrics.every(item => Number.isFinite(item.value)));
  assert.equal(result.metrics.at(-1).label, `Intensity at q=${String(input.qValuesReduced.at(-1))}`);
});

test('inclusive scalar bounds and normalized negative zero are accepted', () => {
  const validated = validateFirstPartyDebyePointScatteringInput({
    name: 'inclusive-bounds',
    coordinatesReduced: [[-200, 0, 0], [200, 0, 0]],
    weightsReduced: [-8, 8], qValuesReduced: [-0, 20], siteLabels: ['L', 'R'],
  });
  assert.deepEqual(validated.coordinatesReduced, [[-200, 0, 0], [200, 0, 0]]);
  assert.deepEqual(validated.weightsReduced, [-8, 8]);
  assert.deepEqual(validated.qValuesReduced, [0, 20]);
  assert.equal(resultFor({
    name: 'negative-zero-q', coordinatesReduced: [[0, 0, 0], [1, 0, 0]],
    weightsReduced: [1, 1], qValuesReduced: [-0, 1], siteLabels: ['A', 'B'],
  }).metrics[2].label, 'Intensity at q=0');
});

test('input rejects invalid keys, prototypes, sparse shapes, and scalar domains', () => {
  const base = validSmallInput();
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, extra: true }), TypeError);
  const missing = { ...base }; delete missing.siteLabels;
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(missing), TypeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(Object.assign(Object.create({ inherited: true }), base)), TypeError);
  const customPrototype = Object.assign(Object.create(null), base);
  Object.setPrototypeOf(customPrototype, { unsupported: true });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(customPrototype), TypeError);
  const nullPrototype = Object.assign(Object.create(null), base);
  assert.equal(validateFirstPartyDebyePointScatteringInput(nullPrototype).siteLabels.length, 2);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, [Symbol('extra')]: true }), TypeError);

  const sparseCoordinates = [[0, 0, 0], new Array(3)];
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: sparseCoordinates }), TypeError);
  const sparseWeights = [1, ,];
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, weightsReduced: sparseWeights }), TypeError);
  const extraQProperty = [0, 1]; extraQProperty.note = true;
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, qValuesReduced: extraQProperty }), TypeError);
  const unsupportedArrayPrototype = [[0, 0, 0], [3, 4, 0]];
  Object.setPrototypeOf(unsupportedArrayPrototype, Object.create(Array.prototype));
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: unsupportedArrayPrototype }), TypeError);

  for (const badCoordinates of [
    [[true, 0, 0], [3, 4, 0]], [[NaN, 0, 0], [3, 4, 0]],
    [[Infinity, 0, 0], [3, 4, 0]], [[200.001, 0, 0], [3, 4, 0]],
    [[0, 0], [3, 4, 0]],
  ]) assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: badCoordinates }));
  for (const badWeights of [[true, 1], [NaN, 1], [Infinity, 1], [8.001, 1], [1]]) {
    assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, weightsReduced: badWeights }));
  }
  for (const badQ of [[-0.001], [20.001], [0, 0], [1, 0], [NaN], [Infinity], [], Array(65).fill(0)]) {
    assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, qValuesReduced: badQ }));
  }
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, name: '1'.repeat(49) }), TypeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, siteLabels: ['same', 'same'] }), RangeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, siteLabels: ['not allowed', 'R'] }), TypeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: [[0, 0, 0]] }), RangeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base,
    coordinatesReduced: Array.from({ length: 33 }, (_, index) => [index, 0, 0]),
    weightsReduced: Array(33).fill(0), siteLabels: Array.from({ length: 33 }, (_, index) => `S${index}`),
  }), RangeError);
});

test('top-level and nested index getters are rejected without invocation', () => {
  const base = validSmallInput();
  let calls = 0;
  const top = { ...base };
  Object.defineProperty(top, 'name', { enumerable: true, get() { calls++; return 'bad'; } });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(top), TypeError);
  assert.equal(calls, 0);

  const coordinateGetter = structuredClone(base);
  Object.defineProperty(coordinateGetter.coordinatesReduced[0], '0', {
    enumerable: true, configurable: true, get() { calls++; return 0; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(coordinateGetter), TypeError);
  const weightGetter = structuredClone(base);
  Object.defineProperty(weightGetter.weightsReduced, '0', {
    enumerable: true, configurable: true, get() { calls++; return 1; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(weightGetter), TypeError);
  const qGetter = structuredClone(base);
  Object.defineProperty(qGetter.qValuesReduced, '0', {
    enumerable: true, configurable: true, get() { calls++; return 0; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(qGetter), TypeError);
  const labelGetter = structuredClone(base);
  Object.defineProperty(labelGetter.siteLabels, '0', {
    enumerable: true, configurable: true, get() { calls++; return 'A'; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(labelGetter), TypeError);
  assert.equal(calls, 0);
});

test('array toJSON hooks and over-limit arrays are rejected before hook invocation', () => {
  const base = validSmallInput();
  let calls = 0;
  for (const key of ['coordinatesReduced', 'weightsReduced', 'qValuesReduced', 'siteLabels']) {
    const input = structuredClone(base);
    Object.defineProperty(input[key], 'toJSON', { configurable: true, get() { calls++; return () => input[key]; } });
    assert.throws(() => validateFirstPartyDebyePointScatteringInput(input), TypeError);
  }
  const rowHook = structuredClone(base);
  Object.defineProperty(rowHook.coordinatesReduced[0], 'toJSON', {
    configurable: true, get() { calls++; return () => rowHook.coordinatesReduced[0]; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(rowHook), TypeError);

  const tooManySites = {
    name: 'too-many-sites',
    coordinatesReduced: Array.from({ length: 33 }, (_, index) => [index, 0, 0]),
    weightsReduced: Array(33).fill(0), qValuesReduced: [0],
    siteLabels: Array.from({ length: 33 }, (_, index) => `S${index}`),
  };
  Object.defineProperty(tooManySites.coordinatesReduced, 'toJSON', {
    configurable: true, get() { calls++; return () => tooManySites.coordinatesReduced; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(tooManySites), RangeError);

  const tooManyQ = { ...base, qValuesReduced: Array.from({ length: 65 }, (_, index) => index / 4) };
  Object.defineProperty(tooManyQ.qValuesReduced, 'toJSON', {
    configurable: true, get() { calls++; return () => tooManyQ.qValuesReduced; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(tooManyQ), RangeError);
  assert.equal(calls, 0);
});

test('worker handler ignores unrelated requests and returns scoped errors for invalid input', () => {
  const before = strayWorkerMessages.length;
  workerMessageHandler({ data: { type: 'skip', requestId: 1, input: {} } });
  workerMessageHandler({ data: { type: 'run', requestId: 2, input: {} } });
  assert.equal(strayWorkerMessages.length, before);
  workerMessageHandler({ data: { type: 'run', requestId: 1, input: {} } });
  assert.equal(strayWorkerMessages.length, before + 1);
  assert.equal(strayWorkerMessages.at(-1).type, 'error');
  assert.equal(strayWorkerMessages.at(-1).code,
    'FIRST_PARTY_DEBYE_POINT_SCATTERING_INPUT_OR_MODEL_REJECTED');
});

test('module adapter validates successful worker result and terminates disposable worker', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  StubModuleWorker.mode = 'respond';
  globalThis.Worker = StubModuleWorker;
  try {
    const result = await runFirstPartyDebyePointScattering(inputFrom(reference.cases[0]));
    assert.equal(result.metrics[2].value, 4);
    assert.equal(StubModuleWorker.last.options.type, 'module');
    assert.equal(StubModuleWorker.last.options.name, 'first-party-debye-point-scattering-v1');
    assert.equal(StubModuleWorker.last.terminated, true);
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
  }
});

test('adapter maps worker errors and cancels pending work with cleanup', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  globalThis.Worker = StubModuleWorker;
  try {
    StubModuleWorker.mode = 'error';
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0])),
      /FIRST_PARTY_DEBYE_POINT_SCATTERING_CALCULATION_FAILED/);
    assert.equal(StubModuleWorker.last.terminated, true);

    StubModuleWorker.mode = 'malformed-result';
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0])), TypeError);
    assert.equal(StubModuleWorker.last.terminated, true);

    StubModuleWorker.mode = 'silent';
    const controller = new AbortController();
    const pending = runFirstPartyDebyePointScattering(inputFrom(reference.cases[0]), { signal: controller.signal });
    const worker = StubModuleWorker.last;
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(worker.terminated, true);

    const preAborted = new AbortController();
    preAborted.abort();
    const previous = StubModuleWorker.last;
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0]), { signal: preAborted.signal }),
      error => error.name === 'AbortError');
    assert.equal(StubModuleWorker.last, previous);
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
    StubModuleWorker.mode = 'respond';
  }
});

test('adapter timeout terminates its worker and rejects with TimeoutError', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  StubModuleWorker.mode = 'silent';
  globalThis.Worker = StubModuleWorker;
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 30_000) {
      queueMicrotask(() => callback(...args));
      return 987654;
    }
    return Reflect.apply(originalSetTimeout, globalThis, [callback, delay, ...args]);
  };
  globalThis.clearTimeout = id => {
    if (id !== 987654) Reflect.apply(originalClearTimeout, globalThis, [id]);
  };
  try {
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0])),
      error => error.name === 'TimeoutError');
    assert.equal(StubModuleWorker.last.terminated, true);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
    StubModuleWorker.mode = 'respond';
  }
});