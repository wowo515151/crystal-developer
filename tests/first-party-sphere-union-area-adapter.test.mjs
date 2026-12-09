import test from 'node:test';
import assert from 'node:assert/strict';
import { runFirstPartySphereUnionArea } from '../dataviewer/solvers/adapters/first-party-sphere-union-area-adapter.mjs';
import { calculateFirstPartySphereUnionArea } from '../dataviewer/solvers/adapters/first-party-sphere-union-area-core.mjs';

const input = { name: 'Adapter test', coordinatesAngstrom: [[0,0,0]], siteLabels: ['A'], sphereRadiiAngstrom: [1] };
function installWorker({ fail = false, silent = false } = {}) {
  const prior = globalThis.Worker, workers = [], postedMessages = [];
  globalThis.Worker = class {
    listeners = new Map(); terminated = false; terminateCalls = 0;
    constructor(url, options) { this.url = url; this.options = options; workers.push(this); }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    removeEventListener() {}
    terminate() { this.terminated = true; this.terminateCalls++; }
    postMessage(message) {
      postedMessages.push(message);
      if (silent) return;
      queueMicrotask(() => {
        if (fail) {
          this.listeners.get('message')?.({ data: { type: 'error', requestId: 1,
            code: 'FIRST_PARTY_SPHERE_UNION_AREA_INPUT_REJECTED', message: 'Rejected.' } });
          return;
        }
        try {
          this.listeners.get('message')?.({ data: { type: 'result', requestId: 1,
            result: calculateFirstPartySphereUnionArea(message.input) } });
        } catch (error) {
          const code = error instanceof TypeError || error instanceof RangeError
            ? 'FIRST_PARTY_SPHERE_UNION_AREA_INPUT_REJECTED' : 'FIRST_PARTY_SPHERE_UNION_AREA_CALCULATION_FAILED';
          this.listeners.get('message')?.({ data: { type: 'error', requestId: 1, phase: 'calculation', code,
            message: String(error?.message || 'Sphere-union-area calculation failed.').slice(0, 240) } });
        }
      });
    }
  };
  return { workers, postedMessages, restore: () => { globalThis.Worker = prior; } };
}

test('adapter validates and maps numeric core data to one actual sphere geometry result', async () => {
  const harness = installWorker();
  try {
    const result = await runFirstPartySphereUnionArea(input);
    assert.equal(result.sphereGeometry.siteLabels[0], 'A');
    assert.equal(result.sphereGeometry.expandedRadiiAngstrom[0], 1.25);
    assert.equal(result.sphereGeometry.samplesPerSphere, 1024);
    assert.equal(result.sphereGeometry.exposedSampleCounts[0], 1024);
    assert.equal(result.network, null);
    assert.equal(harness.workers.length, 1);
    const workerInput = harness.postedMessages[0].input;
    assert.deepEqual(Object.keys(workerInput).sort(), ['coordinatesAngstrom', 'name', 'probeRadiusAngstrom', 'samplesPerSphere', 'siteLabels', 'sphereRadiiAngstrom']);
    assert.equal(Object.hasOwn(workerInput, 'expandedRadiiAngstrom'), false);
    assert.equal(Object.hasOwn(workerInput, 'neighborChecks'), false);
    assert.equal(harness.workers[0].options.type, 'module');
    assert.equal(harness.workers[0].terminated, true);
  } finally { harness.restore(); }
});

test('invalid input rejects before worker creation', async () => {
  const harness = installWorker();
  try {
    await assert.rejects(runFirstPartySphereUnionArea({ ...input, sphereRadiiAngstrom: [0] }), RangeError);
    assert.equal(harness.workers.length, 0);
  } finally { harness.restore(); }
});

test('abort rejects and terminates its active worker once', async () => {
  const harness = installWorker(), controller = new AbortController();
  try {
    const pending = runFirstPartySphereUnionArea(input, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(harness.workers.length, 1);
    assert.equal(harness.workers[0].terminated, true);
    assert.equal(harness.workers[0].terminateCalls, 1);
  } finally { harness.restore(); }
});

test('worker failure is reduced to the fixed sphere-route error code', async () => {
  const harness = installWorker({ fail: true });
  try {
    await assert.rejects(runFirstPartySphereUnionArea(input), /FIRST_PARTY_SPHERE_UNION_AREA_INPUT_REJECTED/u);
    assert.equal(harness.workers[0].terminated, true);
  } finally { harness.restore(); }
});

test('controlled timeout terminates once and ignores a late result', async () => {
  const harness = installWorker({ silent: true });
  const originalSetTimeout = globalThis.setTimeout, originalClearTimeout = globalThis.clearTimeout;
  const timers = [], cleared = [], deadlineId = 271828;
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 30_000) { timers.push({ callback, args }); return deadlineId; }
    return Reflect.apply(originalSetTimeout, globalThis, [callback, delay, ...args]);
  };
  globalThis.clearTimeout = id => {
    if (id === deadlineId) { cleared.push(id); return; }
    return Reflect.apply(originalClearTimeout, globalThis, [id]);
  };
  try {
    const pending = runFirstPartySphereUnionArea(input), worker = harness.workers[0];
    assert.ok(worker);
    assert.equal(timers.length, 1);
    const rejected = assert.rejects(pending, error => error.name === 'TimeoutError');
    timers[0].callback(...timers[0].args);
    await rejected;
    assert.equal(worker.terminated, true);
    assert.equal(worker.terminateCalls, 1);
    assert.deepEqual(cleared, [deadlineId]);
    worker.listeners.get('message')?.({ data: { type: 'result', requestId: 1, result: calculateFirstPartySphereUnionArea(input) } });
    assert.equal(worker.terminateCalls, 1);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    harness.restore();
  }
});
