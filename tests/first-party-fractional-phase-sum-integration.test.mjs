import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateFirstPartyFractionalPhaseSum } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-core.mjs';
import { validateFirstPartyFractionalPhaseSumInput } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-contract.mjs';
import { buildFirstPartyFractionalPhaseSumResult } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-result.mjs';
import { runFirstPartyFractionalPhaseSum } from '../dataviewer/solvers/adapters/first-party-fractional-phase-sum-adapter.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { getSolver, publicSolverList } from '../dataviewer/solvers/registry.mjs';
import catalogue from '../dataviewer/solvers/catalogue.json' with { type: 'json' };

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-fractional-phase-sum-reference.json', import.meta.url));
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const workerModule = new URL('../dataviewer/solvers/adapters/first-party-fractional-phase-sum-worker.mjs', import.meta.url);
assert.equal(process.version, 'v24.22.3', 'the owned integration suite runs on the pinned installed Node runtime');
console.log(`Observed retained prototype integration test runtime: ${process.version}`);

function expected(input) {
  const request = validateFirstPartyFractionalPhaseSumInput(input);
  return validateSolverResult(buildFirstPartyFractionalPhaseSumResult(request, calculateFirstPartyFractionalPhaseSum(request)));
}

function makeMaximumInput() {
  const fractionalSites = Array.from({ length: 32 }, (_, index) => ({
    label: `SITE${String(index).padStart(16, '0')}`,
    fractionalCoordinates: [((index % 9) + 1) / 10, ((index % 7) + 1) / 8, ((index % 5) + 1) / 6],
    weightReduced: [0.000000000000000001, -1.25, 0, 7.999, -0.0625][index % 5],
  }));
  return {
    latticeVectorsAngstrom: { a: [2, 0, 0], b: [1, 2, 0], c: [0, 0, 3] },
    millerIndices: [-20, 20, 0], fractionalSites,
  };
}

test('phase-sum prototype stays skipped and absent from the active public registry', () => {
  const id = 'first-party-fractional-phase-sum';
  const candidate = catalogue.candidates.find(item => item.id === id);
  assert.equal(candidate.implementationStatus, 'skipped');
  assert.equal(candidate.execution, 'local-browser-javascript');
  assert.match(candidate.reason, /human-reviewed Spec.*FOSS solvers and not custom solvers.*inactive prototype/u);
  assert.match(candidate.proofStatus, /prototype.*inactive.*not integrated or browser-qualified/u);
  assert.equal(getSolver(id), null);
  assert.equal(publicSolverList().some(item => item.id === id), false);
});

test('same worker entry maps all five frozen requests and binds the 32-site provenance budget', async () => {
  const previousWorker = globalThis.Worker;
  const hadSelf = Object.hasOwn(globalThis, 'self');
  const previousSelf = globalThis.self;
  const workerListeners = [];
  let activeWorker = null;
  const host = {
    addEventListener(type, listener) { if (type === 'message') workerListeners.push(listener); },
    postMessage(data) {
      const output = activeWorker?.resultMutator ? activeWorker.resultMutator(data) : data;
      activeWorker?.dispatch('message', { data: output });
    },
  };
  const workers = [];
  class FakeWorker {
    constructor(url, options) {
      if (FakeWorker.constructorError) throw FakeWorker.constructorError;
      this.url = url;
      this.options = options;
      this.listeners = new Map();
      this.terminationCount = 0;
      this.mode = FakeWorker.nextMode || 'run';
      this.resultMutator = FakeWorker.nextMutator || null;
      FakeWorker.nextMode = null;
      FakeWorker.nextMutator = null;
      workers.push(this);
    }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) {
      this.posted = message;
      activeWorker = this;
      if (this.mode === 'held') return;
      if (this.mode === 'post-failure') throw new Error('synthetic post failure');
      if (this.mode === 'error') { this.listeners.get('error')?.({ message: 'synthetic worker error' }); return; }
      if (this.mode === 'messageerror') { this.listeners.get('messageerror')?.({}); return; }
      for (const listener of workerListeners) listener({ data: message });
    }
    dispatch(type, event) { this.listeners.get(type)?.(event); }
    terminate() { this.terminationCount++; }
  }

  try {
    globalThis.self = host;
    globalThis.Worker = FakeWorker;
    await import(`${workerModule.href}?phase2-integration-owned-worker`);

    for (const item of fixture.cases) {
      const result = await runFirstPartyFractionalPhaseSum(item.input);
      assert.deepEqual(result, expected(item.input), `${item.id}: worker and request-bound mapper agree`);
      assert.equal(workers.at(-1).options.type, 'module');
      assert.equal(new URL(workers.at(-1).url).href, workerModule.href);
      assert.equal(workers.at(-1).terminationCount, 1);
    }

    const maximumInput = makeMaximumInput();
    const result = await runFirstPartyFractionalPhaseSum(maximumInput);
    assert.deepEqual(result, expected(maximumInput));
    const parsedLabels = JSON.parse(result.provenance.fractionalSiteLabelsJson);
    const parsedWeights = JSON.parse(result.provenance.fractionalSiteWeightsReducedJson);
    assert.equal(parsedLabels.length, 32);
    assert.equal(parsedWeights.length, 32);
    assert.ok(parsedLabels.every(label => label.length === 20));
    assert.ok(result.provenance.fractionalSiteLabelsJson.length <= 1000);
    assert.ok(result.provenance.fractionalSiteWeightsReducedJson.length <= 1000);
    assert.ok(Object.keys(result.provenance).length <= 32);
    assert.deepEqual(parsedLabels, maximumInput.fractionalSites.map(site => site.label));
    assert.deepEqual(parsedWeights, maximumInput.fractionalSites.map(site => site.weightReduced));
    assert.equal(result.provenance.fractionalSiteLabelsJson, JSON.stringify(maximumInput.fractionalSites.map(site => site.label)));
    assert.equal(result.provenance.fractionalSiteWeightsReducedJson, JSON.stringify(maximumInput.fractionalSites.map(site => site.weightReduced)));
    assert.deepEqual(result.network.nodeLabels, [
      'C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', ...Array.from({ length: 32 }, (_, index) => `P${index}`),
    ]);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, 40);
    assert.equal(result.network.edges.length, 12);
    assert.ok(result.network.edges.every(([first, second]) => first < 8 && second < 8));
    assert.equal(result.network.nodeValues, null);
    assert.equal(workers.at(-1).terminationCount, 1);
  } finally {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
    if (hadSelf) globalThis.self = previousSelf;
    else delete globalThis.self;
  }
});

test('invalid accessor input rejects before worker creation and each counterfeit worker result terminates once', async () => {
  const previousWorker = globalThis.Worker;
  const hadSelf = Object.hasOwn(globalThis, 'self');
  const previousSelf = globalThis.self;
  const listeners = [];
  const workers = [];
  let activeWorker = null;
  const host = {
    addEventListener(type, listener) { if (type === 'message') listeners.push(listener); },
    postMessage(data) { activeWorker?.dispatch('message', { data: activeWorker.mutate ? activeWorker.mutate(data) : data }); },
  };
  class FakeWorker {
    constructor(url, options) { this.url = url; this.options = options; this.listeners = new Map(); this.terminationCount = 0; this.mutate = FakeWorker.mutate; FakeWorker.mutate = null; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) { this.posted = message; activeWorker = this; for (const listener of listeners) listener({ data: message }); }
    dispatch(type, event) { this.listeners.get(type)?.(event); }
    terminate() { this.terminationCount++; }
  }
  try {
    globalThis.self = host;
    globalThis.Worker = FakeWorker;
    await import(`${workerModule.href}?phase2-counterfeit-owned-worker`);
    let getterCalls = 0;
    const input = { ...fixture.cases[0].input };
    Object.defineProperty(input, 'millerIndices', { enumerable: true, get() { getterCalls++; return [1, 0, 0]; } });
    const before = workers.length;
    await assert.rejects(runFirstPartyFractionalPhaseSum(input), TypeError);
    assert.equal(getterCalls, 0);
    assert.equal(workers.length, before, 'accessor input is rejected before a worker is constructed');

    const mutations = [
      data => ({ ...data, result: { ...data.result, summary: 'unrelated result' } }),
      data => ({ ...data, result: { ...data.result, metrics: data.result.metrics.map((metric, index) => index === 0 ? { ...metric, value: metric.value + 1 } : metric) } }),
      data => ({ ...data, result: { ...data.result, network: { ...data.result.network, nodeLabels: ['BAD', ...data.result.network.nodeLabels.slice(1)] } } }),
      data => ({ ...data, result: { ...data.result, network: { ...data.result.network, edges: [...data.result.network.edges, [8, 9]] } } }),
      data => ({ ...data, result: { ...data.result, provenance: { ...data.result.provenance, fractionalSiteWeightsReducedJson: '[999]' } } }),
    ];
    for (const mutate of mutations) {
      FakeWorker.mutate = mutate;
      await assert.rejects(runFirstPartyFractionalPhaseSum(fixture.cases[0].input));
      assert.equal(workers.at(-1).terminationCount, 1, 'invalid worker result terminates once');
    }
  } finally {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
    if (hadSelf) globalThis.self = previousSelf;
    else delete globalThis.self;
  }
});

test('abort, worker errors and post failures settle once and retain same-origin module URL', async () => {
  const previousWorker = globalThis.Worker;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  const hadSelf = Object.hasOwn(globalThis, 'self');
  const previousSelf = globalThis.self;
  const listeners = [];
  const workers = [];
  const host = { addEventListener(type, listener) { if (type === 'message') listeners.push(listener); }, postMessage(data) { active?.dispatch('message', { data }); } };
  let active;
  class FakeWorker {
    constructor(url, options) { this.url = url; this.options = options; this.listeners = new Map(); this.terminationCount = 0; this.mode = FakeWorker.nextMode; FakeWorker.nextMode = 'held'; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) { this.posted = message; active = this; if (this.mode === 'post-failure') throw new Error('synthetic post failure'); if (this.mode === 'error') { this.listeners.get('error')?.({ message: 'synthetic error' }); return; } if (this.mode === 'messageerror') { this.listeners.get('messageerror')?.({}); return; } if (this.mode === 'run') for (const listener of listeners) listener({ data: message }); }
    dispatch(type, event) { this.listeners.get(type)?.(event); }
    terminate() { this.terminationCount++; }
  }
  try {
    globalThis.self = host;
    globalThis.Worker = FakeWorker;
    await import(`${workerModule.href}?phase2-lifecycle-owned-worker`);
    let timeoutCallback;
    let clearTimeoutCount = 0;
    globalThis.setTimeout = callback => { timeoutCallback = callback; return 'phase-sum-owned-timeout'; };
    globalThis.clearTimeout = handle => { assert.equal(handle, 'phase-sum-owned-timeout'); clearTimeoutCount++; };
    const timedOut = runFirstPartyFractionalPhaseSum(fixture.cases[0].input);
    assert.equal(typeof timeoutCallback, 'function');
    timeoutCallback();
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
    await assert.rejects(timedOut, { name: 'TimeoutError' });
    assert.equal(workers.at(-1).terminationCount, 1);
    assert.equal(clearTimeoutCount, 1);

    const controller = new AbortController();
    const aborted = runFirstPartyFractionalPhaseSum(fixture.cases[0].input, { signal: controller.signal });
    controller.abort();
    await assert.rejects(aborted, { name: 'AbortError' });
    assert.equal(workers.at(-1).terminationCount, 1);
    assert.ok(new URL(workers.at(-1).url).pathname.endsWith('/first-party-fractional-phase-sum-worker.mjs'));
    assert.equal(workers.at(-1).options.type, 'module');

    for (const mode of ['error', 'messageerror', 'post-failure']) {
      FakeWorker.nextMode = mode;
      await assert.rejects(runFirstPartyFractionalPhaseSum(fixture.cases[0].input));
      assert.equal(workers.at(-1).terminationCount, 1, `${mode} terminates exactly once`);
    }
  } finally {
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
    if (hadSelf) globalThis.self = previousSelf;
    else delete globalThis.self;
  }
});

