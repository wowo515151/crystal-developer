import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calculateFirstPartySignedTorsionGeometry as calculate } from '../dataviewer/solvers/adapters/first-party-signed-torsion-geometry-core.mjs';
import { validateFirstPartySignedTorsionGeometryInput as validate } from '../dataviewer/solvers/adapters/first-party-signed-torsion-geometry-contract.mjs';
import { runFirstPartySignedTorsionGeometry as run } from '../dataviewer/solvers/adapters/first-party-signed-torsion-geometry-adapter.mjs';

const reference = JSON.parse(await readFile(new URL('./fixtures/first-party-signed-torsion-geometry-reference.json', import.meta.url), 'utf8'));
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}, tol=${tolerance}`);
function plainCase(item) { return structuredClone(item.input); }
function errorOf(fn, Type = Error) { assert.throws(fn, Type); }

let metricComparisons = 0;
let coordinateComparisons = 0;
for (const fixture of reference.cases) {
  test(`frozen oracle: ${fixture.id}`, () => {
    const result = calculate(fixture.input);
    assert.equal(result.metrics.length, fixture.metrics.length);
    const toleranceFor = index => index % 4 === 0 ? 1e-9
      : index % 4 === 1 ? 1e-8 : 1e-9;
    for (let index = 0; index < result.metrics.length; index++) {
      const metric = result.metrics[index];
      const expected = fixture.metrics[index];
      assert.equal(metric.label, expected.label);
      assert.equal(metric.units, expected.units);
      near(metric.value, expected.value, toleranceFor(index));
      metricComparisons++;
    }
    assert.deepEqual(result.network.nodeLabels, fixture.input.siteLabels);
    assert.deepEqual(result.network.edges, []);
    assert.equal(result.network.nodeValues, null);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, fixture.input.coordinatesAngstrom.length);
    for (let site = 0; site < result.network.nodeCoordinatesAngstrom.length; site++) {
      for (let axis = 0; axis < 3; axis++) {
        near(result.network.nodeCoordinatesAngstrom[site][axis], fixture.centeredSuppliedCoordinates[site].valueAngstrom[axis], 1e-10);
        coordinateComparisons++;
      }
    }
  });
}
test('frozen oracle totals are 28 metrics and 84 centered coordinates', () => {
  assert.equal(metricComparisons, 28);
  assert.equal(coordinateComparisons, 84);
});

test('input contract rejects extra keys, invalid arrays, indices, and equivalent reverse queries', () => {
  const valid = plainCase(reference.cases[0]);
  errorOf(() => validate({ ...valid, extra: 1 }), TypeError);
  for (const bad of [[], null, Object.assign(Object.create({ inherited: true }), valid)]) errorOf(() => validate(bad), TypeError);
  const duplicateIndex = plainCase(reference.cases[0]); duplicateIndex.torsions = [[0, 1, 2, 0]]; errorOf(() => validate(duplicateIndex), RangeError);
  const outOfRange = plainCase(reference.cases[0]); outOfRange.torsions = [[0, 1, 2, 4]]; errorOf(() => validate(outOfRange), RangeError);
  const reversed = plainCase(reference.cases[0]); reversed.torsions = [[0, 1, 2, 3], [3, 2, 1, 0]]; errorOf(() => validate(reversed), RangeError);
  const duplicate = plainCase(reference.cases[0]); duplicate.torsions = [[0, 1, 2, 3], [0, 1, 2, 3]]; errorOf(() => validate(duplicate), RangeError);
  const repeatedLabels = plainCase(reference.cases[0]); repeatedLabels.siteLabels[1] = repeatedLabels.siteLabels[0]; errorOf(() => validate(repeatedLabels), RangeError);
  const nonfinite = plainCase(reference.cases[0]); nonfinite.coordinatesAngstrom[0][0] = Infinity; errorOf(() => validate(nonfinite), RangeError);
  const tooFar = plainCase(reference.cases[0]); tooFar.coordinatesAngstrom[0][0] = 200.0001; errorOf(() => validate(tooFar), RangeError);
  const wrongCount = plainCase(reference.cases[0]); wrongCount.torsions = []; errorOf(() => validate(wrongCount), RangeError);
});

test('maximum sites, two queries, ASCII name bounds, and coordinate bounds are accepted', () => {
  const source = structuredClone(reference.cases[5].input);
  source.name = 'N'.repeat(48);
  source.coordinatesAngstrom.push(...Array.from({ length: 56 }, () => [200, -200, 0]));
  source.siteLabels.push(...Array.from({ length: 56 }, (_, index) => `P${index}`));
  const result = calculate(source);
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 64);
  assert.equal(result.metrics.length, 8);
  assert.ok(result.network.nodeCoordinatesAngstrom.flat().every(Number.isFinite));
});
test('bounded shape checks reject holes and extra nested array properties', () => {
  const sparse = plainCase(reference.cases[0]); sparse.coordinatesAngstrom[0] = new Array(3); errorOf(() => validate(sparse), TypeError);
  const extra = plainCase(reference.cases[0]); extra.torsions[0].note = 'x'; errorOf(() => validate(extra), TypeError);
  const wrongProto = plainCase(reference.cases[0]); Object.setPrototypeOf(wrongProto.coordinatesAngstrom[0], null); errorOf(() => validate(wrongProto), TypeError);
  const oversite = plainCase(reference.cases[0]); oversite.coordinatesAngstrom = Array(65).fill([0, 0, 0]); errorOf(() => validate(oversite), RangeError);
});

test('top-level input requires exactly Object.prototype; null and inherited prototypes reject', () => {
  const normal = plainCase(reference.cases[0]);
  assert.equal(Object.getPrototypeOf(normal), Object.prototype);
  assert.equal(validate(normal).name, normal.name);
  const nullPrototype = Object.assign(Object.create(null), plainCase(reference.cases[0]));
  errorOf(() => validate(nullPrototype), TypeError);
  const inheritedPrototype = Object.assign(Object.create({ inherited: true }), plainCase(reference.cases[0]));
  errorOf(() => validate(inheritedPrototype), TypeError);
  const customPrototype = Object.assign(Object.create({}), plainCase(reference.cases[0]));
  errorOf(() => validate(customPrototype), TypeError);
});
test('top-level accessors are rejected before execution; positive getter control detects access', () => {
  let calls = 0;
  const base = plainCase(reference.cases[0]);
  Object.defineProperty(base, 'name', { enumerable: true, configurable: true, get() { calls++; return 'x'; } });
  errorOf(() => validate(base), TypeError); assert.equal(calls, 0);
  const control = {}; Object.defineProperty(control, 'value', { get() { calls++; return 1; } });
  void control.value; assert.equal(calls, 1);
});
test('nested coordinate, label, and torsion accessors are rejected without invocation', () => {
  let calls = 0;
  const coordinate = plainCase(reference.cases[0]);
  Object.defineProperty(coordinate.coordinatesAngstrom[0], '0', { enumerable: true, configurable: true, get() { calls++; return 0; } });
  errorOf(() => validate(coordinate), TypeError); assert.equal(calls, 0);
  const label = plainCase(reference.cases[0]);
  Object.defineProperty(label.siteLabels, '0', { enumerable: true, configurable: true, get() { calls++; return 'A'; } });
  errorOf(() => validate(label), TypeError); assert.equal(calls, 0);
  const query = plainCase(reference.cases[0]);
  Object.defineProperty(query.torsions[0], '0', { enumerable: true, configurable: true, get() { calls++; return 0; } });
  errorOf(() => validate(query), TypeError); assert.equal(calls, 0);
});

test('own toJSON hooks are never invoked; positive controls prove counters work', () => {
  let calls = 0;
  const valid = plainCase(reference.cases[0]);
  Object.defineProperty(valid.coordinatesAngstrom, 'toJSON', { enumerable: false, value() { calls++; return []; } });
  errorOf(() => validate(valid), TypeError); assert.equal(calls, 0);
  const control = { toJSON() { calls++; return {}; } };
  JSON.stringify(control); assert.equal(calls, 1); calls = 0;
  const getterControl = {}; Object.defineProperty(getterControl, 'x', { get() { calls++; return 1; } });
  void getterControl.x; assert.equal(calls, 1); calls = 0;
  const copied = validate(plainCase(reference.cases[0]));
  assert.equal(copied.torsions.length, 1);
  assert.ok(Object.isFrozen(copied) && Object.isFrozen(copied.coordinatesAngstrom) && Object.isFrozen(copied.coordinatesAngstrom[0]) && Object.isFrozen(copied.siteLabels) && Object.isFrozen(copied.torsions[0]));
  assert.equal(calls, 0);
});

test('signed geometry, rigid transform, reflection, and query ordering', () => {
  const positive = calculate(reference.cases[1].input).metrics;
  const negative = calculate(reference.cases[2].input).metrics;
  near(positive[0].value, Math.PI / 2, 1e-12);
  near(negative[0].value, -Math.PI / 2, 1e-12);
  const base = plainCase(reference.cases[1]);
  const transformed = structuredClone(base);
  transformed.coordinatesAngstrom = transformed.coordinatesAngstrom.map(([x, y, z]) => [z + 10, x - 3, y + 5]);
  const a = calculate(base).metrics, b = calculate(transformed).metrics;
  for (let i = 0; i < 4; i++) near(a[i].value, b[i].value, 1e-12);
  const mirrored = structuredClone(base);
  mirrored.coordinatesAngstrom = mirrored.coordinatesAngstrom.map(([x, y, z]) => [x, y, -z]);
  const m = calculate(mirrored).metrics;
  near(m[0].value, -a[0].value, 1e-12); near(m[2].value, -a[2].value, 1e-12); near(m[3].value, a[3].value, 1e-12);
  const multi = calculate(reference.cases[5].input);
  assert.equal(multi.metrics.length, 8);
  assert.deepEqual(multi.metrics.map(x => x.label), reference.cases[5].metrics.map(metric => metric.label));
});

function makePoints(leftY, rightZ, centerLength = 1) { return [[0, leftY, 0], [0, 0, 0], [centerLength, 0, 0], [centerLength, 0, rightZ]]; }
function inputWithCoordinates(coords) { return { name: 'threshold', coordinatesAngstrom: coords, siteLabels: ['A', 'B', 'C', 'D'], torsions: [[0, 1, 2, 3]] }; }
test('minimum arm boundaries are inclusive; below-threshold center, terminal, and projected arms reject', () => {
  calculate(inputWithCoordinates(makePoints(0.001, 0.001, 0.001)));
  errorOf(() => calculate(inputWithCoordinates(makePoints(0.000999, 1, 1))), RangeError);
  errorOf(() => calculate(inputWithCoordinates(makePoints(1, 0.000999, 1))), RangeError);
  errorOf(() => calculate(inputWithCoordinates([[0, 1, 0], [0, 0, 0], [1, 0, 0], [2, 0.000999, 0]])), RangeError);
  errorOf(() => calculate(inputWithCoordinates(makePoints(1, 1, 0.000999))), RangeError);
  errorOf(() => calculate(inputWithCoordinates([[-1, 0, 0], [0, 0, 0], [1, 0, 0], [1, 0, 1]])), RangeError);
});

class StubWorker {
  static instances = [];
  constructor(url, options) { this.url = url; this.options = options; this.listeners = new Map(); this.terminated = 0; StubWorker.instances.push(this); }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  emit(type, data = {}) { this.listeners.get(type)?.({ data, message: data.message }); }
  postMessage(message) { this.sent = message; }
  terminate() { this.terminated++; }
}
function lastWorker() { return StubWorker.instances.at(-1); }

test('adapter accepts valid result, ignores stale ids, validates payload, and terminates', async () => {
  StubWorker.instances = [];
  let cleared = 0;
  const promise = run(reference.cases[1].input, { WorkerClass: StubWorker, setTimer: () => 123, clearTimer: id => { assert.equal(id, 123); cleared++; } });
  const worker = lastWorker(); assert.equal(worker.options.type, 'module');
  worker.emit('message', { type: 'result', requestId: 2, result: {} });
  worker.emit('message', { type: 'result', requestId: 1, result: calculate(reference.cases[1].input) });
  const result = await promise;
  assert.equal(result.metrics.length, 4); assert.equal(worker.terminated, 1); assert.equal(cleared, 1);
});

test('adapter handles worker errors, malformed result, sync post throw, and already-aborted signal', async () => {
  StubWorker.instances = [];
  let p = run(reference.cases[0].input, { WorkerClass: StubWorker, setTimer: () => 1, clearTimer() {} });
  let worker = lastWorker(); worker.emit('error', { message: 'load failure' }); await assert.rejects(p, /worker-load/); assert.equal(worker.terminated, 1);
  p = run(reference.cases[0].input, { WorkerClass: StubWorker, setTimer: () => 1, clearTimer() {} });
  worker = lastWorker(); worker.emit('message', { type: 'result', requestId: 1, result: { metrics: [{ label: 'bad', value: Infinity, units: 'rad' }] } }); await assert.rejects(p); assert.equal(worker.terminated, 1);
  class ThrowWorker extends StubWorker { postMessage() { throw new Error('post failed'); } }
  p = run(reference.cases[0].input, { WorkerClass: ThrowWorker, setTimer: () => 8, clearTimer(id) { assert.equal(id, 8); } }); worker = lastWorker(); await assert.rejects(p, /post failed/); assert.equal(worker.terminated, 1);
  const controller = new AbortController(); controller.abort(); await assert.rejects(run(reference.cases[0].input, { signal: controller.signal, WorkerClass: StubWorker }), { name: 'AbortError' });
});

test('adapter cancels promptly and times out through injected timer without waiting', async () => {
  StubWorker.instances = [];
  const controller = new AbortController();
  const p = run(reference.cases[0].input, { signal: controller.signal, WorkerClass: StubWorker, setTimer: () => 9, clearTimer() {} });
  const w = lastWorker(); controller.abort(); await assert.rejects(p, { name: 'AbortError' }); assert.equal(w.terminated, 1);
  let timeout;
  const q = run(reference.cases[0].input, { WorkerClass: StubWorker, setTimer: fn => { timeout = fn; return 10; }, clearTimer() {} });
  const timedWorker = lastWorker(); timeout(); await assert.rejects(q, { name: 'TimeoutError' }); assert.equal(timedWorker.terminated, 1);
});
