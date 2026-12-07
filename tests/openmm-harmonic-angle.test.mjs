import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOpenMMLjInput } from '../dataviewer/solvers/adapters/openmm-lj-contract.mjs';
import { validateOpenMMHarmonicBondInput } from '../dataviewer/solvers/adapters/openmm-harmonic-bond-contract.mjs';
import { validateOpenMMHarmonicAngleInput as input, openmmHarmonicAnglePositionsAngstrom as positions,
  openmmHarmonicAngleBridgeArrays as arrays, openmmHarmonicAngleInitializeArguments as args,
  buildOpenMMHarmonicAngleResult as result, validateOpenMMHarmonicAngleReply as reply,
  openmmHarmonicAngleMetricShape } from '../dataviewer/solvers/adapters/openmm-harmonic-angle-contract.mjs';
import { createOpenMMHarmonicAngleAdapterForTest as adapter } from '../dataviewer/solvers/adapters/openmm-harmonic-angle-adapter.mjs';
import { createOpenMMDispatcherForTest as dispatcher } from '../dataviewer/solvers/adapters/openmm-dispatcher.mjs';

// Original independently reviewed references, MOCK transport values only.
// Frozen reference SHA256 798c0fb4a655fa4a1028542fefe0cb9e5af24f6bb9b29bf13423359f0dce226f.
// 40 energy/force values +36 positions; no native qualification is implied.
// Derivation/units verified 2026-12-07 against original exact arithmetic and:
// https://docs.openmm.org/8.2.0/userguide/theory/02_standard_forces.html#harmonicangleforce
// https://docs.openmm.org/8.2.0/userguide/theory/01_introduction.html#units
const request = (angleDegrees = 60, equilibriumAngleDegrees = 30, forceConstantKjMolRad2 = 100) => ({
  mode: 'harmonic-angle', armLengthAngstrom: 1, angleDegrees, equilibriumAngleDegrees, forceConstantKjMolRad2,
});
const REFERENCES = [
  { id: 'angle-equilibrium-right', input: request(90, 90), energy: 0,
    forces: [0, 0, 0, 0, 0, 0, 0, 0, 0], positions: [1, 0, 0, 0, 0, 0, 0, 1, 0] },
  { id: 'angle-widened-sixty', input: request(), energy: 13.707783890401886,
    forces: [0, 523.5987755982989, 0, -453.44984105855445, -261.79938779914943, 0, 453.44984105855445, -261.79938779914943, 0],
    positions: [1, 0, 0, 0, 0, 0, 0.5, 0.8660254037844386, 0] },
  { id: 'angle-compressed-sixty', input: request(60, 90), energy: 13.707783890401886,
    forces: [0, -523.5987755982989, 0, 453.44984105855445, 261.79938779914943, 0, -453.44984105855445, 261.79938779914943, 0],
    positions: [1, 0, 0, 0, 0, 0, 0.5, 0.8660254037844386, 0] },
  { id: 'angle-stiffness-doubled-sixty', input: request(60, 30, 200), energy: 27.415567780803773,
    forces: [0, 1047.1975511965977, 0, -906.8996821171089, -523.5987755982989, 0, 906.8996821171089, -523.5987755982989, 0],
    positions: [1, 0, 0, 0, 0, 0, 0.5, 0.8660254037844386, 0] },
];
const native = reference => ({ energyKjMol: reference.energy, forcesKjMolNm: [...reference.forces],
  positionsAngstrom: [...reference.positions], openmmVersion: '8.2.0' });
const clone = value => JSON.parse(JSON.stringify(value));
const active = [0, 1, 9, 10, 11, 12, 13, 21, 22, 23];
const pointers = () => Array.from({ length: 31 }, (_, i) => active.includes(i) ? 1024 + i * 128 : 0);

test('five-key angle snapshots and numeric bounds are strict; old modes stay separate', () => {
  const original = request(), snapshot = input(original);
  original.angleDegrees = 120;
  assert.equal(snapshot.angleDegrees, 60); assert.ok(Object.isFrozen(snapshot));
  for (const key of ['armLengthAngstrom', 'angleDegrees', 'equilibriumAngleDegrees', 'forceConstantKjMolRad2']) {
    for (const value of [NaN, Infinity, -Infinity, '1', null, {}, 0, 1e9]) assert.throws(() => input({ ...request(), [key]: value }));
  }
  assert.doesNotThrow(() => input({ ...request(), armLengthAngstrom: 0.5, angleDegrees: 30, equilibriumAngleDegrees: 10, forceConstantKjMolRad2: 0.1 }));
  assert.doesNotThrow(() => input({ ...request(), armLengthAngstrom: 8, angleDegrees: 150, equilibriumAngleDegrees: 170, forceConstantKjMolRad2: 1000 }));
  assert.throws(() => validateOpenMMLjInput(request()));
  assert.throws(() => validateOpenMMHarmonicBondInput(request()));
  assert.throws(() => input({ separationAngstrom: 2, sigmaNm: 0.3, epsilonKjMol: 0.5 }));
});

test('input rejects alternate keys, prototypes, symbols and accessors without coercion', () => {
  for (const value of [null, [], Object.create(null), { ...request(), extra: 1 }, { ...request(), mode: 'harmonic-bond' },
    { ...request(), [Symbol('extra')]: 1 }, Object.assign(Object.create({ inherited: 1 }), request())]) assert.throws(() => input(value));
  let calls = 0;
  const accessor = request(); Object.defineProperty(accessor, 'angleDegrees', { enumerable: true, get() { calls++; return 60; } });
  assert.throws(() => input(accessor)); assert.equal(calls, 0);
  const coercion = { ...request(), angleDegrees: { valueOf() { calls++; return 60; } } };
  assert.throws(() => input(coercion)); assert.equal(calls, 0);
});

test('fixed four scaffolds use exactly ten active arrays, 196 bytes, one angle and zero other terms', () => {
  for (const reference of REFERENCES) {
    const data = arrays(reference.input); assert.equal(data.length, 31);
    assert.deepEqual(data.flatMap((a, i) => a.length ? [i] : []), active);
    assert.equal(data.reduce((bytes, a) => bytes + a.byteLength, 0), 196);
    assert.deepEqual([...data[0]], [1, 1, 1]);
    assert.deepEqual([...data[9]], [0]); assert.deepEqual([...data[10]], [1]); assert.deepEqual([...data[11]], [2]);
    assert.ok(data[9] instanceof Int32Array); assert.ok(data[12] instanceof Float64Array);
    assert.equal(data[12][0], reference.input.equilibriumAngleDegrees * Math.PI / 180);
    assert.equal(data[13][0], reference.input.forceConstantKjMolRad2);
    assert.deepEqual([...data[21]], [0, 0, 0]); assert.deepEqual([...data[22]], [0.3, 0.3, 0.3]); assert.deepEqual([...data[23]], [0, 0, 0]);
    positions(reference.input).forEach((v, i) => assert.ok(Math.abs(v - reference.positions[i]) <= 1e-8));
    assert.deepEqual([...data[1]], positions(reference.input));
  }
});

test('40 C arguments preserve zero-based JS12/C13 angle count and p9 through p13', () => {
  const p = pointers(), a = args(p);
  assert.equal(a.length, 40); assert.equal(a[0], 3); assert.equal(a[12], 1);
  assert.deepEqual(a.slice(13, 18), p.slice(9, 14));
  assert.deepEqual([a[3], a[7], a[18], a[29], a[35]], [0, 0, 0, 0, 0]);
  assert.deepEqual(a.slice(26, 29), p.slice(21, 24)); assert.deepEqual(a.slice(38), [0.001, 0]);
  for (const mutation of [p => p.pop(), p => p.push(0), p => { delete p[4]; }, p => { p[2] = 8; },
    p => { p[9] = 0; }, p => { p[12] += 4; }, p => { p[10] = p[9]; }, p => { p[0] = 2 ** 32; }]) {
    const bad = pointers(); mutation(bad); assert.throws(() => args(bad));
  }
});

test('all 76 frozen mock values transport without energy/force substitution or extra metrics', () => {
  let count = 0;
  for (const reference of REFERENCES) {
    const output = reply(result(reference.input, native(reference)), reference.input);
    assert.deepEqual(output.metrics.map(row => row.value), [reference.energy, ...reference.forces]);
    assert.deepEqual(output.network.nodeCoordinatesAngstrom.flat(), reference.positions);
    assert.equal(output.metrics.length, 10); assert.equal(openmmHarmonicAngleMetricShape.length, 10);
    assert.deepEqual(output.network.edges, [[0, 1], [1, 2]]); assert.equal(output.network.nodeValues, null);
    assert.equal(output.provenance.sourceAssetCorrespondence, false); count += 19;
  }
  assert.equal(count, 76);
  const altered = native(REFERENCES[1]); altered.energyKjMol = 123.25; altered.forcesKjMolNm = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const output = reply(result(request(), altered), request());
  assert.deepEqual(output.metrics.map(row => row.value), [123.25, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('native output must be complete, finite, exact-version and preserve scaffold', () => {
  for (const mutate of [n => { n.energyKjMol = NaN; }, n => n.forcesKjMolNm.pop(), n => { n.forcesKjMolNm[4] = Infinity; },
    n => { n.positionsAngstrom[2] = 1e-7; }, n => { n.openmmVersion = '8.3'; }, n => { n.extra = 1; },
    n => { delete n.positionsAngstrom[0]; }, n => { n.forcesKjMolNm.extra = 1; }]) {
    const bad = native(REFERENCES[1]); mutate(bad); assert.throws(() => result(request(), bad));
  }
  let called = 0; const bad = native(REFERENCES[1]);
  Object.defineProperty(bad, 'energyKjMol', { enumerable: true, get() { called++; return 1; } });
  assert.throws(() => result(request(), bad)); assert.equal(called, 0);
});

test('reply checks exact metric meaning, native provenance, generic labels and model edges', () => {
  const valid = result(request(), native(REFERENCES[1]));
  for (const mutate of [v => { v.metrics[1].units = 'kJ/mol'; }, v => { v.metrics[1].label = 'other'; },
    v => { v.provenance.wasmSha256 = 'wrong'; }, v => { v.provenance.angleCount = 2; }, v => { v.provenance.extra = 1; },
    v => { v.network.nodeLabels[0] = 'C'; }, v => { v.network.edges[1] = [0, 2]; }, v => { v.network.nodeValues = [0, 0, 0]; },
    v => { v.network.nodeCoordinatesAngstrom[0][0] += 0.01; }, v => { v.structure = {}; }, v => { v.summary += ' modified'; },
    v => { v.metrics[0].extra = true; }, v => { v.network.coordinatesMeaning = 'optimized'; }]) {
    const changed = clone(valid); mutate(changed); assert.throws(() => reply(changed, request()));
  }
});

test('dispatcher preserves three disjoint schemas/options with no fallback', async () => {
  const calls = [], options = { signal: 'sentinel' };
  const dispatch = dispatcher(Object.fromEntries(['lj', 'harmonic', 'angle'].map(name => [name, (value, opts) => {
    calls.push([name, value, opts]); return Promise.resolve(name);
  }])));
  const lj = { separationAngstrom: 2, sigmaNm: 0.3, epsilonKjMol: 0.5 };
  const bond = { mode: 'harmonic-bond', separationAngstrom: 2, equilibriumDistanceNm: 0.2, forceConstantKjMolNm2: 100 };
  assert.equal(await dispatch.run(lj, options), 'lj'); assert.equal(await dispatch.run(bond, options), 'harmonic');
  assert.equal(await dispatch.run(request(), options), 'angle');
  assert.deepEqual(calls.map(call => call[0]), ['lj', 'harmonic', 'angle']); assert.ok(calls.every(call => call[2] === options));
  for (const value of [{ ...request(), sigmaNm: 0.3 }, { ...request(), mode: 'other' }, { mode: 'harmonic-angle' }]) await assert.rejects(dispatch.run(value), /match exactly/);
  assert.equal(calls.length, 3);
  const failing = dispatcher({ lj: () => { throw Error('no fallback'); }, harmonic: () => assert.fail(), angle: () => assert.fail() });
  assert.throws(() => failing.run(lj), /no fallback/);
});

function harness(behavior = {}) {
  const workers = [], timers = [], cleared = [];
  class FakeWorker {
    constructor(url, options) {
      if (behavior.construct) throw Error('constructor failure');
      this.url = url; this.options = options; this.listeners = {}; this.terminated = 0; workers.push(this);
    }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    postMessage(message) { if (behavior.post) throw Error('post failure'); this.sent = message; }
    terminate() { this.terminated++; }
    emit(data) { this.listeners.message({ data }); }
  }
  const runner = adapter({ WorkerClass: FakeWorker, setTimer(fn, ms) { timers.push({ fn, ms }); return timers.length; }, clearTimer(id) { cleared.push(id); } });
  return { runner, workers, timers, cleared };
}

test('fake worker gets only validated scalar snapshot and one disposable request', async () => {
  const h = harness(), original = request(), pending = h.runner.run(original), worker = h.workers[0];
  original.angleDegrees = 120;
  assert.equal(worker.sent.request.angleDegrees, 60); assert.equal(worker.sent.requestId, 1);
  assert.equal(worker.options.type, 'module'); assert.ok(worker.url.pathname.endsWith('/openmm-harmonic-angle-worker.mjs'));
  assert.equal(h.timers[0].ms, 30000);
  worker.emit({ type: 'result', requestId: 2, result: null }); assert.equal(worker.terminated, 0);
  worker.emit({ type: 'result', requestId: 1, result: result(request(), native(REFERENCES[1])) });
  assert.equal((await pending).metrics.length, 10); assert.equal(worker.terminated, 1); assert.deepEqual(h.cleared, [1]);
  worker.emit({ type: 'error', requestId: 1, message: 'late' }); assert.equal(worker.terminated, 1);
});

test('fake worker error, malformed transport and accessor identities fail or ignore safely', async () => {
  for (const type of ['native', 'malformed', 'reply', 'error', 'messageerror']) {
    const h = harness(), pending = h.runner.run(request()), worker = h.workers[0];
    let calls = 0; worker.emit({ type: 'result', get requestId() { calls++; return 1; }, result: null }); assert.equal(calls, 0);
    if (type === 'native') worker.emit({ type: 'error', requestId: 1, message: 'x'.repeat(1000) });
    if (type === 'malformed') worker.emit({ type: 'result', requestId: 1, result: null, extra: 1 });
    if (type === 'reply') worker.emit({ type: 'result', requestId: 1, result: {} });
    if (type === 'error') worker.listeners.error({ message: 'load failure' });
    if (type === 'messageerror') worker.listeners.messageerror({});
    await assert.rejects(pending, error => error.message.length <= 400); assert.equal(worker.terminated, 1);
  }
});

test('invalid input/abort precede Worker; cancellation/timeout/post failures settle once', async () => {
  const invalid = harness(); await assert.rejects(invalid.runner.run({})); assert.equal(invalid.workers.length, 0);
  const aborted = new AbortController(); aborted.abort(); await assert.rejects(invalid.runner.run(request(), { signal: aborted.signal }), { name: 'AbortError' }); assert.equal(invalid.workers.length, 0);
  for (const action of ['abort', 'timeout']) {
    const h = harness(), controller = new AbortController(), pending = h.runner.run(request(), { signal: controller.signal });
    if (action === 'abort') controller.abort(); else h.timers[0].fn();
    await assert.rejects(pending, { name: action === 'abort' ? 'AbortError' : 'TimeoutError' });
    assert.equal(h.workers[0].terminated, 1); controller.abort(); h.timers[0].fn(); assert.equal(h.workers[0].terminated, 1);
  }
  for (const behavior of [{ post: true }, { construct: true }]) await assert.rejects(harness(behavior).runner.run(request()), /failure/);
  for (const limit of [0, -1, 30001, Infinity]) assert.throws(() => adapter({ runLimitMs: limit }));
});
