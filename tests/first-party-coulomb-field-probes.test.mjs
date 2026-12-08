import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { runFirstPartyPointChargeCoulomb } from '../dataviewer/solvers/adapters/first-party-point-charge-coulomb-adapter.mjs';
import { calculateFirstPartyPointChargeCoulomb } from '../dataviewer/solvers/adapters/first-party-point-charge-coulomb-core.mjs';
import { validateFirstPartyPointChargeCoulombInput } from '../dataviewer/solvers/adapters/first-party-point-charge-coulomb-contract.mjs';

const referenceBytes = readFileSync(new URL('./fixtures/first-party-coulomb-field-probes-reference.json', import.meta.url));
const referenceSha256 = createHash('sha256').update(referenceBytes).digest('hex');
const reference = JSON.parse(referenceBytes.toString('utf8'));
const legacyFixtureBytes = readFileSync(new URL('./fixtures/first-party-point-charge-coulomb-reference.json', import.meta.url));

function within(actual, expected, tolerance) {
  assert.ok(Number.isFinite(actual));
  assert.ok(Math.abs(actual - expected) <= tolerance.absolute + tolerance.relative * Math.abs(expected),
    `${actual} differs from ${expected} beyond ${JSON.stringify(tolerance)}`);
}

function resultFor(input) {
  return validateSolverResult(calculateFirstPartyPointChargeCoulomb(input));
}

test('frozen probe reference is the approved exact-copy fixture', () => {
  assert.equal(referenceBytes.length, 108_742);
  assert.equal(referenceSha256, 'f0cbb43bf31680b3a81a081858fd46ce97b88b6c23a19a5b34eeac15a5dd102b');
  assert.equal(referenceBytes.includes(0x0d), false);
  assert.equal(reference.cases.length, 4);
  assert.equal(reference.countSummary.orderedMetricsPerCase, 27);
  assert.equal(reference.countSummary.orderedMetricValues, 108);
  assert.equal(reference.countSummary.centeredCoordinateComponents, 48);
  assert.equal(legacyFixtureBytes.length, 58_182);
  assert.equal(createHash('sha256').update(legacyFixtureBytes).digest('hex'),
    '230a832790474ab0318de757c3978953788a2af17208beabbe3ad750f6398003');
});

test('all four original cases match all 108 metric and 48 centered coordinate references', () => {
  let metricScalars = 0;
  let coordinateScalars = 0;
  for (const referenceCase of reference.cases) {
    const result = resultFor(structuredClone(referenceCase.input));
    assert.equal(result.metrics.length, 27);
    for (let index = 0; index < referenceCase.metricsInContractOrder.length; index++) {
      const expected = referenceCase.metricsInContractOrder[index];
      const actual = result.metrics[index];
      assert.equal(actual.label, expected.label);
      assert.equal(actual.units, expected.unit);
      within(actual.value, expected.expected, expected.tolerance);
      metricScalars++;
    }
    assert.equal(result.network.nodeCoordinatesAngstrom.length, referenceCase.centeredCoordinates.length);
    assert.deepEqual(result.network.nodeLabels, referenceCase.centeredCoordinates.map(point => point.siteLabel));
    for (let point = 0; point < referenceCase.centeredCoordinates.length; point++) {
      for (let axis = 0; axis < 3; axis++) {
        within(result.network.nodeCoordinatesAngstrom[point][axis],
          referenceCase.centeredCoordinates[point].expected[axis], referenceCase.centeredCoordinates[point].tolerance);
        coordinateScalars++;
      }
    }
    assert.deepEqual(result.network.edges, []);
    assert.equal(result.network.nodeValues, null);
    assert.match(result.provenance.queryPolicy, /do not enter source interactions/u);
  }
  assert.equal(metricScalars, 108);
  assert.equal(coordinateScalars, 48);
});

test('probe addition preserves every legacy source metric, centered source point, and provenance string', () => {
  for (const referenceCase of reference.cases) {
    const withProbes = structuredClone(referenceCase.input);
    const withoutProbes = { ...withProbes };
    delete withoutProbes.probeCoordinatesReduced;
    delete withoutProbes.probeLabels;
    const legacy = resultFor(withoutProbes);
    const queried = resultFor(withProbes);
    assert.deepEqual(queried.metrics.slice(0, legacy.metrics.length), legacy.metrics);
    assert.deepEqual(queried.network.nodeCoordinatesAngstrom.slice(0, legacy.network.nodeCoordinatesAngstrom.length),
      legacy.network.nodeCoordinatesAngstrom);
    assert.deepEqual(queried.network.nodeLabels.slice(0, legacy.network.nodeLabels.length), legacy.network.nodeLabels);
    for (const key of ['engine', 'model', 'inputProvenance', 'coordinateUnits', 'chargeUnits', 'energyUnits', 'forceUnits', 'potentialUnits', 'limits']) {
      assert.equal(queried.provenance[key], legacy.provenance[key], key);
    }
    assert.equal(legacy.provenance.fieldUnits, undefined);
    assert.equal(legacy.provenance.queryPolicy, undefined);
  }
  const legacyDefault = resultFor({ name: 'legacy-default', coordinatesReduced: [[-1, 0, 0], [1, 0, 0]],
    chargesReduced: [1, -1], siteLabels: ['L', 'R'] });
  assert.equal(legacyDefault.metrics.length, 19);
  assert.equal(legacyDefault.network.nodeLabels.length, 2);
  assert.equal(legacyDefault.provenance.method,
    'Pair energy k*q_i*q_j/r, per-site potential, and central Coulomb pair forces');
});

test('legacy core and adapter results do not read inherited optional probe getters', async () => {
  const descriptors = ['probeCoordinatesReduced', 'probeLabels'].map(key =>
    [key, Object.getOwnPropertyDescriptor(Object.prototype, key)]);
  const previousWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  let getterCalls = 0;
  let workerTerminated = false;
  const input = { name: 'inherited-probe-getter-control', coordinatesReduced: [[-1, 0, 0], [1, 0, 0]],
    chargesReduced: [1, -1], siteLabels: ['L', 'R'] };
  class MockWorker {
    constructor() { this.listeners = new Map(); }
    addEventListener(type, listener) {
      const entries = this.listeners.get(type) || [];
      entries.push(listener); this.listeners.set(type, entries);
    }
    emit(type, data) {
      for (const listener of this.listeners.get(type) || []) listener({ type, data, message: data?.message });
    }
    postMessage(message) {
      queueMicrotask(() => this.emit('message', { type: 'result', requestId: 1,
        result: calculateFirstPartyPointChargeCoulomb(message.input) }));
    }
    terminate() { workerTerminated = true; }
  }
  try {
    for (const [key] of descriptors) {
      Object.defineProperty(Object.prototype, key, { configurable: true, get() { getterCalls++; return undefined; } });
    }
    Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: MockWorker });
    const coreResult = resultFor(input);
    assert.equal(coreResult.metrics.length, 19);
    const adapterResult = await runFirstPartyPointChargeCoulomb(input);
    assert.equal(adapterResult.metrics.length, 19);
    assert.deepEqual(adapterResult.network.nodeLabels, ['L', 'R']);
    assert.equal(workerTerminated, true);
    assert.equal(getterCalls, 0);
  } finally {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(Object.prototype, key, descriptor);
      else delete Object.prototype[key];
    }
    if (previousWorker) Object.defineProperty(globalThis, 'Worker', previousWorker);
    else delete globalThis.Worker;
  }
});

test('charge scaling and geometric scale twin preserve signed potential and field laws', () => {
  const base = structuredClone(reference.cases[2].input);
  const baseline = resultFor(base);
  const negated = structuredClone(base);
  negated.chargesReduced = negated.chargesReduced.map(value => -2 * value);
  const scaled = resultFor(negated);
  for (let index = 19; index < 27; index++) within(scaled.metrics[index].value, -2 * baseline.metrics[index].value,
    { absolute: 1e-12, relative: 1e-10 });
  const twin = resultFor(structuredClone(reference.cases[3].input));
  for (let probe = 0; probe < 2; probe++) {
    const at = 19 + probe * 4;
    within(twin.metrics[at].value, baseline.metrics[at].value / 2, { absolute: 1e-12, relative: 1e-10 });
    for (let axis = 1; axis < 4; axis++) within(twin.metrics[at + axis].value,
      baseline.metrics[at + axis].value / 4, { absolute: 1e-12, relative: 1e-10 });
  }
});

test('zero source charges still return zero probe values and enforce the 32-source, 15-probe result cap', () => {
  const zero = resultFor({ name: 'zero-probe', coordinatesReduced: [[0, 0, 0], [2, 0, 0]],
    chargesReduced: [0, 0], siteLabels: ['S0', 'S1'], probeCoordinatesReduced: [[0, 2, 0]], probeLabels: ['Q0'] });
  assert.deepEqual(zero.metrics.slice(-4).map(metric => metric.value), [0, 0, 0, 0]);
  assert.equal(zero.network.nodeLabels.length, 3);
  const coordinatesReduced = Array.from({ length: 32 }, (_, index) => [index * 3, 0, 0]);
  const probeCoordinatesReduced = Array.from({ length: 15 }, (_, index) => [index * 3, 10, 0]);
  const maximum = resultFor({ name: 'bounded-max', coordinatesReduced, chargesReduced: Array(32).fill(0),
    siteLabels: Array.from({ length: 32 }, (_, index) => `S${index}`), probeCoordinatesReduced,
    probeLabels: Array.from({ length: 15 }, (_, index) => `Q${index}`) });
  assert.equal(maximum.metrics.length, 199);
  assert.equal(maximum.network.nodeCoordinatesAngstrom.length, 47);
  assert.equal(maximum.network.nodeLabels.length, 47);
  assert.ok(maximum.metrics.every(item => Number.isFinite(item.value)));
});

test('probe contract rejects partial, empty, out-of-range, duplicate, malformed, and singular probes', () => {
  const base = structuredClone(reference.cases[0].input);
  const reject = input => assert.throws(() => validateFirstPartyPointChargeCoulombInput(input));
  const oneOptional = { ...base }; delete oneOptional.probeLabels; reject(oneOptional);
  const labelsOnly = { ...base }; delete labelsOnly.probeCoordinatesReduced; reject(labelsOnly);
  reject({ ...base, probeCoordinatesReduced: null, probeLabels: null });
  reject({ ...base, probeCoordinatesReduced: undefined, probeLabels: undefined });
  reject({ ...base, probeLabels: ['OnlyOne'] });
  reject({ ...base, probeCoordinatesReduced: [], probeLabels: [] });
  reject({ ...base, probeCoordinatesReduced: Array.from({ length: 16 }, (_, index) => [0, index + 8, 0]),
    probeLabels: Array.from({ length: 16 }, (_, index) => `Q${index}`) });
  reject({ ...base, probeLabels: ['SrcL', 'QryY'] });
  reject({ ...base, probeCoordinatesReduced: [[-3, 0, 0], [0, 4, 0]] });
  reject({ ...base, probeCoordinatesReduced: [[-2.999001, 0, 0], [0, 4, 0]] });
  const zeroSource = { name: 'zero-source-boundary', coordinatesReduced: [[0, 0, 0], [2, 0, 0]],
    chargesReduced: [0, 1], siteLabels: ['Zero', 'Live'], probeCoordinatesReduced: [[0.000999, 0, 0]], probeLabels: ['Query'] };
  reject(zeroSource);
  const exactBoundary = { ...zeroSource, probeCoordinatesReduced: [[0.001, 0, 0]] };
  assert.equal(validateFirstPartyPointChargeCoulombInput(exactBoundary).probeLabels[0], 'Query');
  reject({ ...base, probeCoordinatesReduced: [[0, 4, 0], [0, 4, 0]] });
  reject({ ...base, probeCoordinatesReduced: [[0, 4, 0], [0, 4.000999, 0]] });
  reject({ ...base, probeCoordinatesReduced: [[201, 0, 0], [0, 4, 0]] });
  reject({ ...base, probeCoordinatesReduced: [[NaN, 4, 0], [0, 5, 0]] });
  reject({ ...base, probeCoordinatesReduced: [[Infinity, 4, 0], [0, 5, 0]] });
  reject({ ...base, probeCoordinatesReduced: [[true, 4, 0], [0, 5, 0]] });
  reject({ ...base, [Symbol('extra')]: true });
  const sparse = [[0, 4, 0], new Array(3)]; reject({ ...base, probeCoordinatesReduced: sparse });
  const extra = [[0, 4, 0], [0, 5, 0]]; extra.extra = true; reject({ ...base, probeCoordinatesReduced: extra });
  const symbolTriple = [0, 4, 0]; symbolTriple[Symbol('extra')] = true;
  reject({ ...base, probeCoordinatesReduced: [symbolTriple, [0, 5, 0]] });
  const customPrototype = [[0, 4, 0], [0, 5, 0]];
  Object.setPrototypeOf(customPrototype, Object.create(Array.prototype));
  reject({ ...base, probeCoordinatesReduced: customPrototype });
  const accessorTriple = [0, 4, 0]; let calls = 0;
  Object.defineProperty(accessorTriple, '0', { enumerable: true, get() { calls++; return 0; } });
  reject({ ...base, probeCoordinatesReduced: [accessorTriple, [0, 5, 0]] });
  assert.equal(calls, 0);
  const accessorTop = { ...base }; Object.defineProperty(accessorTop, 'probeLabels', {
    enumerable: true, get() { calls++; return ['Q0', 'Q1']; },
  });
  reject(accessorTop); assert.equal(calls, 0);
  const hooked = { ...base, probeCoordinatesReduced: [[0, 4, 0], [0, 5, 0]], probeLabels: ['Q0', 'Q1'] };
  let toJSONCalls = 0;
  const priorArrayToJSON = Object.getOwnPropertyDescriptor(Array.prototype, 'toJSON');
  Object.defineProperty(Array.prototype, 'toJSON', { configurable: true, value() { toJSONCalls++; throw new Error('must not call'); } });
  try {
    assert.equal(validateFirstPartyPointChargeCoulombInput(hooked).probeLabels.length, 2);
  } finally {
    if (priorArrayToJSON) Object.defineProperty(Array.prototype, 'toJSON', priorArrayToJSON);
    else delete Array.prototype.toJSON;
  }
  assert.equal(toJSONCalls, 0);
});

test('validated probe arrays are inert owned copies and no display arrows or source graph are added', () => {
  const input = structuredClone(reference.cases[0].input);
  const validated = validateFirstPartyPointChargeCoulombInput(input);
  assert.notEqual(validated.probeCoordinatesReduced, input.probeCoordinatesReduced);
  assert.notEqual(validated.probeCoordinatesReduced[0], input.probeCoordinatesReduced[0]);
  assert.notEqual(validated.probeLabels, input.probeLabels);
  const result = resultFor(input);
  assert.deepEqual(result.network.edges, []);
  assert.equal(result.network.nodeValues, null);
  assert.match(result.network.coordinatesMeaning, /source-only/u);
  assert.equal(result.provenance.fieldUnits, 'reduced field');
  assert.equal(result.provenance.queryPolicy,
    'Uncharged query points report the source-charge potential and signed field; they do not enter source interactions.');
  assert.equal(result.metrics.length, 27);
});

test('adapter transports optional probes through one mocked worker response', async () => {
  const previousWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  let posted;
  let terminated = false;
  class MockWorker {
    constructor() { this.listeners = new Map(); }
    addEventListener(type, listener) {
      const entries = this.listeners.get(type) || [];
      entries.push(listener); this.listeners.set(type, entries);
    }
    emit(type, data) {
      for (const listener of this.listeners.get(type) || []) listener({ type, data, message: data?.message });
    }
    postMessage(message) {
      posted = message;
      queueMicrotask(() => this.emit('message', { type: 'result', requestId: 1,
        result: calculateFirstPartyPointChargeCoulomb(message.input) }));
    }
    terminate() { terminated = true; }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: MockWorker });
  try {
    const input = structuredClone(reference.cases[0].input);
    const result = await runFirstPartyPointChargeCoulomb(input);
    assert.equal(posted.type, 'run');
    assert.deepEqual(posted.input.probeLabels, input.probeLabels);
    assert.equal(result.metrics.length, 27);
    assert.equal(terminated, true);
  } finally {
    if (previousWorker) Object.defineProperty(globalThis, 'Worker', previousWorker);
    else delete globalThis.Worker;
  }
});
