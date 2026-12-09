import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { runFirstPartyPointChargeCoulomb } from '../dataviewer/solvers/adapters/first-party-point-charge-coulomb-adapter.mjs';
import { calculateFirstPartyPointChargeCoulomb } from '../dataviewer/solvers/adapters/first-party-point-charge-coulomb-core.mjs';
import { validateFirstPartyPointChargeCoulombInput } from '../dataviewer/solvers/adapters/first-party-point-charge-coulomb-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-point-charge-coulomb-reference.json', import.meta.url));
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
await import('../dataviewer/solvers/adapters/first-party-point-charge-coulomb-worker.mjs?node-unit=1');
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
        this.emit('message', { type: 'error', requestId: 1, code: 'UNEXPECTED', message: 'worker supplied error' });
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

function toleranceTypeForMetric(index) {
  if (index === 0) return 'integer';
  if (index === 1) return 'totalCharge';
  if (index === 2) return 'energyPotentialForceTorqueVirial';
  if (index === 3) return 'minimumSeparation';
  return 'energyPotentialForceTorqueVirial';
}

function assertWithinTolerance(actual, expected, tolerance) {
  const allowance = tolerance.absolute + tolerance.relative * Math.abs(expected);
  assert.ok(Number.isFinite(actual), `expected finite actual number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= allowance,
    `actual ${actual} differs from expected ${expected} by more than ${allowance}`);
}

function resultFor(input) {
  return validateSolverResult(calculateFirstPartyPointChargeCoulomb(input));
}

test('copied frozen reference and adapter-contract snapshot retain approved raw pins', () => {
  assert.equal(fixtureBytes.length, 58_182);
  assert.equal(fixtureSha256, '230a832790474ab0318de757c3978953788a2af17208beabbe3ad750f6398003');
  assert.equal(fixtureBytes.includes(0x0d), false, 'fixture must retain LF-only bytes');
  assert.equal(reference.cases.length, 4);
  const contractBytes = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url));
  assert.equal(contractBytes.length, 11_381);
  assert.equal(createHash('sha256').update(contractBytes).digest('hex'),
    '917293a43fc03c7a274efc9cebfe5cabcda2eca5d3266e7f4b8c63edfcad7153');
});

for (const referenceCase of reference.cases) {
  test(`component output matches all frozen fields: ${referenceCase.id}`, () => {
    const result = resultFor(inputFrom(referenceCase));
    const expectedMetrics = referenceCase.metricsInContractOrder;
    assert.equal(result.metrics.length, expectedMetrics.length);
    for (let index = 0; index < expectedMetrics.length; index++) {
      const expected = expectedMetrics[index];
      const actual = result.metrics[index];
      assert.equal(actual.label, expected.label);
      assert.equal(actual.units, expected.unit);
      const toleranceType = toleranceTypeForMetric(index);
      assertWithinTolerance(actual.value, expected.expected,
        reference.materializedTolerancesByType[toleranceType]);
    }
    const centered = referenceCase.centeredCoordinates;
    assert.equal(centered.length * 3, referenceCase.input.coordinatesReduced.length * 3);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, centered.length);
    for (let site = 0; site < centered.length; site++) {
      assert.equal(result.network.nodeLabels[site], centered[site].siteLabel);
      for (let axis = 0; axis < 3; axis++) {
        assertWithinTolerance(result.network.nodeCoordinatesAngstrom[site][axis], centered[site].expected[axis],
          reference.materializedTolerancesByType.centeredCoordinate);
      }
    }
    assert.deepEqual(result.network.edges, []);
    assert.equal(result.network.nodeValues, null);
    assert.match(result.network.coordinatesMeaning, /display uses one Angstrom per reduced length only/u);
    assert.match(result.provenance.limits, /no .*molecular-accuracy claim/u);
    assert.equal(result.metrics.length, 11 + 4 * referenceCase.input.siteLabels.length);
  });
}

test('all-zero charges are valid and preserve the exact zero energy, potentials, and forces', () => {
  const result = resultFor({
    name: 'zero-charge', coordinatesReduced: [[0, 0, 0], [1, 0, 0], [0, 2, 0]],
    chargesReduced: [0, 0, 0], siteLabels: ['A', 'B', 'C'],
  });
  assert.equal(result.metrics[2].value, 0);
  assert.deepEqual(result.metrics.slice(4, 11).map(item => item.value), Array(7).fill(0));
  assert.deepEqual(result.metrics.slice(11).map(item => item.value), Array(12).fill(0));
});

test('zero-charge probe sites retain nonzero potential from caller-supplied source charges', () => {
  const result = resultFor({
    name: 'zero-charge-probe', coordinatesReduced: [[0, 0, 0], [2, 0, 0], [0, 3, 0]],
    chargesReduced: [0, 1, 2], siteLabels: ['probe', 'source1', 'source2'],
  });
  const probe = result.metrics.find(item => item.label === 'Potential at probe');
  assertWithinTolerance(probe.value, 7 / 6, { absolute: 1e-15, relative: 0 });
  assert.deepEqual(result.metrics.slice(12, 15).map(item => item.value), [0, 0, 0]);
});

test('exact minimum-separation boundary is accepted and reports 0.001 reduced length', () => {
  const input = { name: 'boundary', coordinatesReduced: [[0, 0, 0], [0.001, 0, 0]],
    chargesReduced: [1, -1], siteLabels: ['A', 'B'] };
  const accepted = validateFirstPartyPointChargeCoulombInput(input);
  assert.equal(accepted.coordinatesReduced[1][0], 0.001);
  const result = resultFor(input);
  assert.equal(result.metrics[3].value, 0.001);
});

test('32 sites stay inside the 139-metric budget and shared result contract', () => {
  const coordinatesReduced = Array.from({ length: 32 }, (_, index) => [index, 0, 0]);
  const chargesReduced = Array(32).fill(0);
  const siteLabels = Array.from({ length: 32 }, (_, index) => `S${index}`);
  const result = resultFor({ name: 'max-sites', coordinatesReduced, chargesReduced, siteLabels });
  assert.equal(result.metrics.length, 139);
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 32);
  assert.ok(result.metrics.every(item => Number.isFinite(item.value)));
});

test('inclusive coordinate and charge bounds are accepted', () => {
  const validated = validateFirstPartyPointChargeCoulombInput({
    name: 'inclusive-limits', coordinatesReduced: [[-200, 0, 0], [200, 0, 0]],
    chargesReduced: [-8, 8], siteLabels: ['L', 'R'],
  });
  assert.deepEqual(validated.coordinatesReduced, [[-200, 0, 0], [200, 0, 0]]);
  assert.deepEqual(validated.chargesReduced, [-8, 8]);
});

test('input rejects key, prototype, density, scalar type, bound, label, and singularity violations', () => {
  const base = inputFrom(reference.cases[0]);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, extra: true }), TypeError);
  const missing = { ...base }; delete missing.siteLabels;
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(missing), TypeError);
  const inherited = Object.assign(Object.create({ inherited: true }), base);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(inherited), TypeError);
  const customPrototype = Object.assign(Object.create({}), base);
  Object.setPrototypeOf(customPrototype, { supported: false });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(customPrototype), TypeError);
  const nullPrototype = Object.assign(Object.create(null), base);
  assert.equal(validateFirstPartyPointChargeCoulombInput(nullPrototype).siteLabels.length, 2);
  const symbolKey = { ...base, [Symbol('extra')]: true };
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(symbolKey), TypeError);
  const accessor = { ...base };
  let topLevelGetterCalls = 0;
  Object.defineProperty(accessor, 'name', { enumerable: true, get() { topLevelGetterCalls++; return 'accessor'; } });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(accessor), TypeError);
  assert.equal(topLevelGetterCalls, 0);

  const sparseCoordinates = [[0, 0, 0], new Array(3)];
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: sparseCoordinates }), error => error instanceof TypeError || error instanceof RangeError);
  const sparseCharges = [1, ,];
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, chargesReduced: sparseCharges }), error => error instanceof TypeError || error instanceof RangeError);
  const extraArrayProperty = [[0, 0, 0], [3, 4, 0]];
  extraArrayProperty.note = 'extra';
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: extraArrayProperty }), error => error instanceof TypeError || error instanceof RangeError);
  const unsupportedArrayPrototype = [[0, 0, 0], [3, 4, 0]];
  Object.setPrototypeOf(unsupportedArrayPrototype, Object.create(Array.prototype));
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: unsupportedArrayPrototype }), error => error instanceof TypeError || error instanceof RangeError);

  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: [[true, 0, 0], [3, 4, 0]] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: [[NaN, 0, 0], [3, 4, 0]] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: [[Infinity, 0, 0], [3, 4, 0]] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, chargesReduced: [true, 1] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, chargesReduced: [NaN, 1] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, chargesReduced: [Infinity, 1] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: [[200.001, 0, 0], [3, 4, 0]] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, chargesReduced: [8.001, 1] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, siteLabels: ['not allowed', 'R'] }), TypeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, siteLabels: ['same', 'same'] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: [[0, 0, 0], [0.000999, 0, 0]] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: [[0, 0, 0], [0, 0, 0]], chargesReduced: [0, 1] }), RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, name: 'x'.repeat(32_000) }), error => error instanceof TypeError || error instanceof RangeError);
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: [[0, 0, 0]] }), RangeError);
  const tooMany = {
    name: 'too-many', coordinatesReduced: Array.from({ length: 33 }, (_, index) => [index, 0, 0]),
    chargesReduced: Array(33).fill(0), siteLabels: Array.from({ length: 33 }, (_, index) => `S${index}`),
  };
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(tooMany), RangeError);
});

test('nested getters and caller array toJSON hooks are rejected without invocation', () => {
  const base = inputFrom(reference.cases[0]);
  let coordinateGetterCalls = 0;
  const coordinateRows = [[0, 0, 0], [3, 4, 0]];
  Object.defineProperty(coordinateRows[0], '0', { enumerable: true, configurable: true,
    get() { coordinateGetterCalls++; return 0; } });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, coordinatesReduced: coordinateRows }), TypeError);
  assert.equal(coordinateGetterCalls, 0);

  let chargeGetterCalls = 0;
  const chargeArray = [1, 1];
  Object.defineProperty(chargeArray, '0', { enumerable: true, configurable: true,
    get() { chargeGetterCalls++; return 1; } });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, chargesReduced: chargeArray }), error => error instanceof TypeError || error instanceof RangeError);
  assert.equal(chargeGetterCalls, 0);

  let labelGetterCalls = 0;
  const labelArray = ['L', 'R'];
  Object.defineProperty(labelArray, '0', { enumerable: true, configurable: true,
    get() { labelGetterCalls++; return 'L'; } });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput({ ...base, siteLabels: labelArray }), error => error instanceof TypeError || error instanceof RangeError);
  assert.equal(labelGetterCalls, 0);

  let arrayToJSONCalls = 0;
  for (const key of ['coordinatesReduced', 'chargesReduced', 'siteLabels']) {
    const hooked = inputFrom(reference.cases[0]);
    Object.defineProperty(hooked[key], 'toJSON', { configurable: true,
      value() { arrayToJSONCalls++; return this; } });
    assert.throws(() => validateFirstPartyPointChargeCoulombInput(hooked), error => error instanceof TypeError || error instanceof RangeError);
  }
  const rowHooked = inputFrom(reference.cases[0]);
  Object.defineProperty(rowHooked.coordinatesReduced[0], 'toJSON', { configurable: true,
    value() { arrayToJSONCalls++; return this; } });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(rowHooked),
    error => error instanceof TypeError || error instanceof RangeError);
  assert.equal(arrayToJSONCalls, 0);

  let oversizedHookCalls = 0;
  const oversized = inputFrom(reference.cases[0]);
  oversized.name = 'x'.repeat(32_000);
  Object.defineProperty(oversized.coordinatesReduced, 'toJSON', { configurable: true,
    value() { oversizedHookCalls++; return this; } });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(oversized),
    error => error instanceof TypeError || error instanceof RangeError);
  assert.equal(oversizedHookCalls, 0);

  let siteCountHookCalls = 0;
  const tooMany = {
    name: 'too-many-hooked',
    coordinatesReduced: Array.from({ length: 33 }, (_, index) => [index, 0, 0]),
    chargesReduced: Array(33).fill(0),
    siteLabels: Array.from({ length: 33 }, (_, index) => `S${index}`),
  };
  Object.defineProperty(tooMany.coordinatesReduced, 'toJSON', { configurable: true,
    value() { siteCountHookCalls++; return this; } });
  assert.throws(() => validateFirstPartyPointChargeCoulombInput(tooMany), RangeError);
  assert.equal(siteCountHookCalls, 0);
});
test('worker ignores unrelated messages and reports malformed run inputs with scoped error code', () => {
  const before = strayWorkerMessages.length;
  workerMessageHandler({ data: { type: 'skip', requestId: 1, input: {} } });
  workerMessageHandler({ data: { type: 'run', requestId: 2, input: {} } });
  assert.equal(strayWorkerMessages.length, before);
  workerMessageHandler({ data: { type: 'run', requestId: 1, input: {} } });
  assert.equal(strayWorkerMessages.length, before + 1);
  assert.equal(strayWorkerMessages.at(-1).type, 'error');
  assert.equal(strayWorkerMessages.at(-1).code, 'FIRST_PARTY_POINT_CHARGE_COULOMB_INPUT_OR_MODEL_REJECTED');
});

test('module adapter validates worker result and terminates disposable worker', async () => {
  const originalWorker = globalThis.Worker;
  StubModuleWorker.mode = 'respond';
  globalThis.Worker = StubModuleWorker;
  try {
    const result = await runFirstPartyPointChargeCoulomb(inputFrom(reference.cases[0]));
    assert.equal(result.metrics[2].value, 0.2);
    assert.equal(StubModuleWorker.last.options.type, 'module');
    assert.equal(StubModuleWorker.last.options.name, 'first-party-point-charge-coulomb-v1');
    assert.equal(StubModuleWorker.last.terminated, true);
  } finally {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  }
});

test('adapter maps worker errors and aborts pending requests with worker cleanup', async () => {
  const originalWorker = globalThis.Worker;
  globalThis.Worker = StubModuleWorker;
  try {
    StubModuleWorker.mode = 'error';
    await assert.rejects(runFirstPartyPointChargeCoulomb(inputFrom(reference.cases[0])),
      /FIRST_PARTY_POINT_CHARGE_COULOMB_CALCULATION_FAILED/);
    assert.equal(StubModuleWorker.last.terminated, true);

    StubModuleWorker.mode = 'silent';
    const controller = new AbortController();
    const pending = runFirstPartyPointChargeCoulomb(inputFrom(reference.cases[0]), { signal: controller.signal });
    const worker = StubModuleWorker.last;
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(worker.terminated, true);

    const preAborted = new AbortController();
    preAborted.abort();
    const before = StubModuleWorker.last;
    await assert.rejects(runFirstPartyPointChargeCoulomb(inputFrom(reference.cases[0]), { signal: preAborted.signal }),
      error => error.name === 'AbortError');
    assert.equal(StubModuleWorker.last, before);
  } finally {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
    StubModuleWorker.mode = 'respond';
  }
});