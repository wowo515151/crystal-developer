import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateFirstPartyPairDistanceHistogram } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';
import { runFirstPartyPairDistanceHistogram } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-adapter.mjs';

const input = {
  name: 'request bind',
  coordinatesAngstrom: [[0, 0, 0], [3, 0, 0], [0, 4, 0]],
  siteLabels: ['A', 'B', 'C'],
  binEdgesAngstrom: [0, 2, 3.5, 5],
};

function installWorker(makeResult, { mutateRequest = false } = {}) {
  const previous = globalThis.Worker;
  const workers = [];
  globalThis.Worker = class {
    listeners = new Map();
    terminated = false;
    terminateCalls = 0;
    constructor(url, options) { this.url = url; this.options = options; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener() {}
    terminate() { this.terminated = true; this.terminateCalls++; }
    postMessage(message) {
      this.request = message;
      if (mutateRequest) {
        try { message.input.coordinatesAngstrom[0][0] = 199; } catch (error) { this.mutationError = error; }
      }
      queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'result', requestId: 1, result: makeResult(message.input),
      } }));
    }
  };
  return { workers, restore: () => { globalThis.Worker = previous; } };
}

function expectOneTermination(harness) {
  assert.equal(harness.workers.length, 1);
  assert.equal(harness.workers[0].terminateCalls, 1);
  assert.equal(harness.workers[0].terminated, true);
}

test('valid worker reply binds summaries, first maximum identity, labels, centered geometry, and frozen request snapshot', async () => {
  const harness = installWorker(request => calculateFirstPartyPairDistanceHistogram(request), { mutateRequest: true });
  const callerInput = structuredClone(input);
  try {
    const pending = runFirstPartyPairDistanceHistogram(callerInput);
    callerInput.coordinatesAngstrom[0][0] = 100;
    const result = await pending;
    const worker = harness.workers[0];
    assert.equal(result.pairMeasurement.firstLabel, 'B');
    assert.equal(result.pairMeasurement.secondLabel, 'C');
    assert.equal(result.pairMeasurement.firstIndex, 1);
    assert.equal(result.pairMeasurement.secondIndex, 2);
    assert.deepEqual(result.network.edges, []);
    assert.deepEqual(result.network.nodeLabels, ['A', 'B', 'C']);
    assert.equal(worker.request.input.coordinatesAngstrom[0][0], 0);
    assert.ok(Object.isFrozen(worker.request.input));
    assert.ok(Object.isFrozen(worker.request.input.coordinatesAngstrom[0]));
    assert.ok(worker.mutationError instanceof TypeError);
    expectOneTermination(harness);
  } finally { harness.restore(); }
});

test('worker replies missing or null pairMeasurement are rejected and terminate once', async () => {
  for (const nullField of [false, true]) {
    const harness = installWorker(request => {
      const result = calculateFirstPartyPairDistanceHistogram(request);
      if (nullField) result.pairMeasurement = null;
      else delete result.pairMeasurement;
      return result;
    });
    try {
      await assert.rejects(runFirstPartyPairDistanceHistogram(input), /canonical result with a pair measurement|non-null pair measurement/u);
      expectOneTermination(harness);
    } finally { harness.restore(); }
  }
});

test('coherent reflected-geometry counterfeit is rejected against the request-derived centered scene', async () => {
  const harness = installWorker(request => calculateFirstPartyPairDistanceHistogram({
    ...request,
    coordinatesAngstrom: request.coordinatesAngstrom.map(([x, y, z]) => [-x, y, z]),
  }));
  try {
    await assert.rejects(runFirstPartyPairDistanceHistogram(input), /centroid-centered coordinates must match the request/u);
    expectOneTermination(harness);
  } finally { harness.restore(); }
});

test('alternate exact maximum tie is rejected in favor of first lexicographic i<j', async () => {
  const square = { ...input, coordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
    siteLabels: ['A', 'B', 'C', 'D'], binEdgesAngstrom: [0, 1, 2] };
  const harness = installWorker(request => {
    const result = calculateFirstPartyPairDistanceHistogram(request);
    result.pairMeasurement.firstIndex = 1;
    result.pairMeasurement.secondIndex = 3;
    result.pairMeasurement.firstLabel = 'B';
    result.pairMeasurement.secondLabel = 'D';
    result.provenance.maximumPairFirstIndex = 1;
    result.provenance.maximumPairSecondIndex = 3;
    result.provenance.maximumPairFirstLabel = 'B';
    result.provenance.maximumPairSecondLabel = 'D';
    return result;
  });
  try {
    await assert.rejects(runFirstPartyPairDistanceHistogram(square), /first request-derived maximum pair/u);
    expectOneTermination(harness);
  } finally { harness.restore(); }
});

test('worker summary/provenance counterfeit is rejected even when generic geometry is valid', async () => {
  for (const counterfeit of ['summary', 'provenance']) {
    const harness = installWorker(request => {
      const result = calculateFirstPartyPairDistanceHistogram(request);
      if (counterfeit === 'summary') result.metrics.at(-2).value += 0.25;
      else {
        result.provenance.maximumPairFirstIndex = 0;
        result.provenance.maximumPairFirstLabel = 'A';
      }
      return result;
    });
    try {
      const expectedError = counterfeit === 'summary' ? /rms pair separation must match the validated request/u
        : /agree with maximum-pair provenance|maximum-pair provenance must match/iu;
      await assert.rejects(runFirstPartyPairDistanceHistogram(input), expectedError);
      expectOneTermination(harness);
    } finally { harness.restore(); }
  }
});

test('input accessors reject before worker construction or getter execution', async () => {
  const harness = installWorker(request => calculateFirstPartyPairDistanceHistogram(request));
  let calls = 0;
  const accessorInput = { ...input };
  Object.defineProperty(accessorInput, 'coordinatesAngstrom', { enumerable: true,
    get() { calls++; return input.coordinatesAngstrom; } });
  try {
    await assert.rejects(runFirstPartyPairDistanceHistogram(accessorInput), /data properties/u);
    assert.equal(calls, 0);
    assert.equal(harness.workers.length, 0);
  } finally { harness.restore(); }
});

test('accessor in worker measurement is rejected without invocation and worker terminates once', async () => {
  let calls = 0;
  const harness = installWorker(request => {
    const result = calculateFirstPartyPairDistanceHistogram(request);
    Object.defineProperty(result.pairMeasurement, 'distanceAngstrom', {
      enumerable: true, configurable: true, get() { calls++; return 5; },
    });
    return result;
  });
  try {
    await assert.rejects(runFirstPartyPairDistanceHistogram(input), /data properties only/u);
    assert.equal(calls, 0);
    expectOneTermination(harness);
  } finally { harness.restore(); }
});
