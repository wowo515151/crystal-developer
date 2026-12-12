import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { calculateFirstPartyLinearRigidRotor } from '../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-core.mjs';
import { runFirstPartyLinearRigidRotor } from '../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-adapter.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { getCuratedExample, publicSolverList, solverRegistry } from '../dataviewer/solvers/registry.mjs';
import catalogue from '../dataviewer/solvers/catalogue.json' with { type: 'json' };

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-linear-rigid-rotor-reference.json', import.meta.url));
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const clone = value => structuredClone(value);
const first = fixture.cases[0].input;

function resultWith(input) { return calculateFirstPartyLinearRigidRotor(input); }
function byLabel(result, label) {
  const item = result.metrics.find(metric => metric.label === label);
  assert.ok(item, `metric exists: ${label}`);
  return item;
}

function expectInvalidResult(mutator, pattern) {
  const candidate = clone(resultWith(first));
  mutator(candidate);
  assert.throws(() => validateSolverResult(candidate), pattern);
}

test('rotor registry, catalogue, and three curated examples retain cumulative route order', () => {
  const cumulativeSuffix = [
    'first-party-linear-rigid-rotor',
    'first-party-cell-reciprocal-plane-geometry',
    'first-party-fractional-phase-sum',
  ];
  assert.equal(solverRegistry.length, 23);
  assert.deepEqual(solverRegistry.slice(-3).map(item => item.id), cumulativeSuffix);
  assert.equal(catalogue.candidates.length, 29);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'implemented').length, 23);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'skipped').length, 6);
  assert.equal(catalogue.archivedCandidates.length, 7);
  assert.deepEqual(catalogue.candidates.slice(-3).map(item => item.id), cumulativeSuffix);
  const candidate = catalogue.candidates.find(item => item.id === 'first-party-linear-rigid-rotor');
  const route = solverRegistry.find(item => item.id === 'first-party-linear-rigid-rotor');
  assert.ok(candidate && route);
  assert.equal(candidate.id, route.id);
  const publicList = publicSolverList();
  assert.deepEqual(publicList.slice(-3).map(item => item.id), cumulativeSuffix);
  assert.equal(candidate.implementationStatus, 'implemented');
  assert.match(candidate.proofStatus, /three independent Decimal-derived analytic references.*packaged and published Chrome verification remains required/iu);
  assert.match(candidate.proofStatus, /gaps are mathematical rigid-rotor values, not claims of allowed or observable lines/u);
  assert.equal(route.curatedExamples.length, 3);
  assert.deepEqual(route.inputExample, route.curatedExamples[0].input);
  assert.deepEqual(route.curatedExamples.map(item => item.id), fixture.cases.map(item => item.name));
  for (const [index, item] of route.curatedExamples.entries()) {
    assert.deepEqual(item.input, fixture.cases[index].input);
    assert.deepEqual(Object.keys(item.input), ['name','coordinatesAngstrom','massesDalton','siteLabels','maximumJ']);
    assert.deepEqual(Object.keys(item), ['id','label','input']);
    assert.deepEqual(getCuratedExample(route.id, item.id).input, item.input);
  }
  const listed = publicList.find(item => item.id === 'first-party-linear-rigid-rotor');
  assert.ok(listed);
  assert.equal(listed.examples.length, 3);
  listed.examples[0].input.coordinatesAngstrom[0][0] = 99;
  assert.deepEqual(getCuratedExample(route.id, route.curatedExamples[0].id).input, first,
    'public example and getter values are fresh copies, not validator/registry state');
});

test('shared result validation preserves canonical rotor rows and rejects inconsistent or mutable-schema payloads', () => {
  const computed = resultWith(first);
  const checked = validateSolverResult(computed);
  assert.deepEqual(checked.rotor, computed.rotor);
  assert.notEqual(checked.rotor.levels, computed.rotor.levels);
  assert.notEqual(checked.rotor.levels[0], computed.rotor.levels[0]);
  assert.equal(byLabel(checked, 'Rigid-rotor constant B').value, checked.rotor.rotationalConstantCmInverse);

  expectInvalidResult(result => { result.rotor.unreviewed = true; }, /unknown or missing fields/u);
  expectInvalidResult(result => { result.rotor.rotationalConstantCmInverse *= 2; result.metrics.find(item => item.label === 'Rigid-rotor constant B').value *= 2; }, /does not agree with its supplied perpendicular moment/u);
  expectInvalidResult(result => { result.rotor.linearityResidual = 5e-11; result.metrics.find(item => item.label === 'Relative linearity residual').value = 5e-11; }, /does not agree with its normalized moments/u);
  expectInvalidResult(result => { result.rotor.levels.reverse(); }, /ordered and agree/u);
  expectInvalidResult(result => { result.rotor.levels[1].extra = 0; }, /unknown or missing fields/u);
  expectInvalidResult(result => { result.rotor.adjacentLevelGaps.pop(); }, /wrong array length/u);
  expectInvalidResult(result => { result.rotor.normalizedPrincipalMoments = [0, 0.9, 0.8]; }, /sorted/u);
  expectInvalidResult(result => { result.rotor.normalizedEigenResidual = 1e-8; }, /residual is outside/u);
  expectInvalidResult(result => { result.rotor.maximumJ = 21; }, /maximumJ/u);
  expectInvalidResult(result => { result.network.edges = [[0,1]]; }, /no-edge/u);
  expectInvalidResult(result => { result.metrics.find(item => item.label === 'Perpendicular moment mean').value *= 1.1; }, /summary metrics/u);
  const sparse = clone(computed); delete sparse.rotor.levels[1];
  assert.throws(() => validateSolverResult(sparse), /dense array/u);
  const accessor = clone(computed);
  Object.defineProperty(accessor.rotor, 'maximumJ', { enumerable: true, get() { throw new Error('must not invoke result getter'); } });
  assert.throws(() => validateSolverResult(accessor), /data fields/u);
});

test('relative-only cross-checks reject material errors when B is tiny and residual is near its threshold', () => {
  const largeInput = {
    name: 'large-moment-small-B', coordinatesAngstrom: [[-200,0,0],[200,0,0]],
    massesDalton: [10_000,10_000], siteLabels: ['A','B'], maximumJ: 2,
  };
  const smallB = resultWith(largeInput);
  assert.ok(smallB.rotor.rotationalConstantCmInverse > 0 && smallB.rotor.rotationalConstantCmInverse < 1e-7);
  const wrongB = clone(smallB);
  wrongB.rotor.rotationalConstantCmInverse += 1e-13;
  wrongB.metrics.find(item => item.label === 'Rigid-rotor constant B').value = wrongB.rotor.rotationalConstantCmInverse;
  assert.throws(() => validateSolverResult(wrongB), /does not agree with its supplied perpendicular moment/u,
    'an absolute max-one floor would incorrectly allow this tiny-B error');

  const tolerance = 1e-10;
  const target = 0.5 * tolerance;
  const delta = Math.sqrt(3 * target / (1 - target / 2));
  const nearLinearInput = { name:'small-residual', coordinatesAngstrom:[[-1,0,0],[0,delta,0],[1,0,0]],
    massesDalton:[1,1,1],siteLabels:['A','B','C'],maximumJ:2 };
  const nearLinear = resultWith(nearLinearInput);
  assert.ok(nearLinear.rotor.linearityResidual > 0 && nearLinear.rotor.linearityResidual < tolerance);
  const wrongResidual = clone(nearLinear);
  wrongResidual.rotor.linearityResidual += 1e-13;
  wrongResidual.metrics.find(item => item.label === 'Relative linearity residual').value = wrongResidual.rotor.linearityResidual;
  assert.throws(() => validateSolverResult(wrongResidual), /does not agree with its normalized moments/u,
    'relative residual comparison rejects a material relative difference despite its tiny absolute size');
});

test('maximum-bound 64-site rotor keeps small B comparisons relative and rejects a coordinated B-only drift', () => {
  const input = {
    name: 'maximum-bound-small-B-control',
    coordinatesAngstrom: [...Array.from({ length: 32 }, () => [-200, 0, 0]), ...Array.from({ length: 32 }, () => [200, 0, 0])],
    massesDalton: Array(64).fill(10_000),
    siteLabels: Array.from({ length: 64 }, (_, index) => `R${String(index + 1).padStart(2, '0')}`),
    maximumJ: 2,
  };
  const result = resultWith(input);
  assert.equal(result.metrics.find(item => item.label === 'Site count').value, 64);
  assert.equal(result.metrics.find(item => item.label === 'Total supplied mass').value, 640_000);
  assert.equal(result.rotor.perpendicularMomentDaltonAngstrom2, 25_600_000_000);
  assert.ok(Math.abs(result.rotor.rotationalConstantCmInverse - 6.585011393784282e-10) <= 2e-13 * 6.585011393784282e-10,
    'independent high-precision reference is compared with relative tolerance and no absolute floor');
  const tampered = clone(result);
  const changedB = tampered.rotor.rotationalConstantCmInverse * 1.00001;
  tampered.rotor.rotationalConstantCmInverse = changedB;
  byLabel(tampered, 'Rigid-rotor constant B').value = changedB;
  tampered.rotor.levels = tampered.rotor.levels.map(({ J }) => ({ J, energyCmInverse: changedB * J * (J + 1) }));
  tampered.rotor.adjacentLevelGaps = tampered.rotor.adjacentLevelGaps.map(({ lowerJ, upperJ }) =>
    ({ lowerJ, upperJ, gapCmInverse: changedB * 2 * (lowerJ + 1) }));
  assert.throws(() => validateSolverResult(tampered), /Rotor constant B does not agree with its supplied perpendicular moment/u,
    'coordinated table edits do not bypass the B-to-moment consistency check');
});

test('owned module worker accepts one request only and returns one canonical result', () => {
  const source = readFileSync(new URL('../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-worker.mjs', import.meta.url), 'utf8')
    .replace(/^import .*;\s*/mu, '');
  const posted = [];
  let listener;
  const self = { addEventListener(type, callback) { assert.equal(type, 'message'); listener = callback; }, postMessage(message) { posted.push(message); } };
  runInNewContext(source, { self, calculateFirstPartyLinearRigidRotor: resultWith }, { timeout: 500 });
  listener({ data: { type:'ignore', requestId:1, input:first } });
  listener({ data: { type:'run', requestId:2, input:first } });
  listener({ data: { type:'run', requestId:1, input:first } });
  listener({ data: { type:'run', requestId:1, input:first } });
  assert.equal(posted.length, 1);
  assert.equal(posted[0].type, 'result');
  assert.equal(posted[0].requestId, 1);
  assert.deepEqual(posted[0].result.rotor, resultWith(first).rotor);
});

test('adapter prevalidates and terminates exactly once for success, bad result, worker errors, abort, and timeout', async () => {
  const previousWorker = globalThis.Worker;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  const workers = [];
  let mode = 'success';
  class MockWorker {
    constructor(url, options) { this.url = url; this.options = options; this.listeners = new Map(); this.sent = []; this.terminateCount = 0; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) {
      this.sent.push(message);
      if (mode === 'success') queueMicrotask(() => this.listeners.get('message')?.({ data: { type:'result', requestId:1, result:resultWith(message.input) } }));
      if (mode === 'mismatch') queueMicrotask(() => {
        const result = clone(resultWith(message.input)); result.rotor.perpendicularMomentDaltonAngstrom2 *= 3;
        this.listeners.get('message')?.({ data:{ type:'result', requestId:1, result } });
      });
      if (mode === 'calculation-error') queueMicrotask(() => this.listeners.get('message')?.({ data:{ type:'error', requestId:1,
        code:'FIRST_PARTY_LINEAR_RIGID_ROTOR_INPUT_OR_MODEL_REJECTED', message:'bounded fake error' } }));
      if (mode === 'post-throws') throw new Error('post failure');
    }
    terminate() { this.terminateCount++; }
  }
  globalThis.Worker = MockWorker;
  try {
    const beforeInvalid = workers.length;
    await assert.rejects(runFirstPartyLinearRigidRotor({ ...first, maximumJ:0 }), /maximumJ/u);
    assert.equal(workers.length, beforeInvalid, 'invalid requests reject before worker creation');

    const success = await runFirstPartyLinearRigidRotor(first);
    assert.deepEqual(success.rotor, resultWith(first).rotor);
    assert.equal(workers[0].options.type, 'module');
    assert.match(String(workers[0].url), /first-party-linear-rigid-rotor-worker\.mjs/u);
    assert.deepEqual(workers[0].sent, [{ type:'run', requestId:1, input:first }]);
    assert.equal(workers[0].terminateCount, 1);

    mode = 'mismatch';
    await assert.rejects(runFirstPartyLinearRigidRotor(first), /supplied perpendicular moment/u);
    assert.equal(workers[1].terminateCount, 1);

    mode = 'calculation-error';
    await assert.rejects(runFirstPartyLinearRigidRotor(first), /FIRST_PARTY_LINEAR_RIGID_ROTOR_INPUT_OR_MODEL_REJECTED/u);
    assert.equal(workers[2].terminateCount, 1);

    mode = 'never';
    const controller = new AbortController();
    const pending = runFirstPartyLinearRigidRotor(first, { signal:controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[3].terminateCount, 1);

    globalThis.setTimeout = (callback, milliseconds) => { assert.equal(milliseconds, 30_000); queueMicrotask(callback); return 407; };
    globalThis.clearTimeout = () => {};
    await assert.rejects(runFirstPartyLinearRigidRotor(first), error => error.name === 'TimeoutError');
    assert.equal(workers[4].terminateCount, 1);
  } finally {
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
    if (previousWorker === undefined) delete globalThis.Worker; else globalThis.Worker = previousWorker;
  }
});

test('adapter rejects generic results without the requested rotor or input-bound point cloud', async () => {
  const previousWorker = globalThis.Worker;
  const workers = [];
  let mode = '';
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminateCount = 0; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) {
      let result;
      if (mode === 'missing-rotor' || mode === 'null-rotor') {
        result = clone(resultWith(message.input));
        if (mode === 'missing-rotor') delete result.rotor;
        else result.rotor = null;
      } else if (mode === 'maximumJ-mismatch') {
        result = resultWith({ ...message.input, maximumJ: message.input.maximumJ - 1 });
      } else if (mode === 'coordinates-mismatch') {
        const changed = { ...message.input, coordinatesAngstrom: message.input.coordinatesAngstrom.map(([x, y, z]) => [y, x, z]) };
        result = resultWith(changed);
      } else if (mode === 'labels-mismatch') {
        result = clone(resultWith(message.input)); result.network.nodeLabels[0] = 'other-site';
      } else if (mode === 'relative-mass-mismatch') {
        result = clone(resultWith(message.input)); result.network.nodeValues[0] = 0.75;
      } else if (mode === 'uniform-half-mass') {
        result = resultWith({ ...message.input, massesDalton: message.input.massesDalton.map(mass => mass / 2) });
      } else if (mode === 'wrong-moment-true-mass') {
        result = clone(resultWith(message.input));
        result.rotor.perpendicularMomentDaltonAngstrom2 *= 2;
        result.rotor.rotationalConstantCmInverse /= 2;
        const changedB = result.rotor.rotationalConstantCmInverse;
        result.rotor.levels = result.rotor.levels.map(({ J }) => ({ J, energyCmInverse: changedB * J * (J + 1) }));
        result.rotor.adjacentLevelGaps = result.rotor.adjacentLevelGaps.map(({ lowerJ, upperJ }) =>
          ({ lowerJ, upperJ, gapCmInverse: 2 * changedB * (lowerJ + 1) }));
        result.metrics.find(item => item.label === 'Perpendicular moment mean').value = result.rotor.perpendicularMomentDaltonAngstrom2;
        result.metrics.find(item => item.label === 'Rigid-rotor constant B').value = changedB;
      } else if (mode === 'zero-eigenresidual-drift') {
        result = clone(resultWith(message.input));
        result.rotor.normalizedEigenResidual = 1e-20;
      }
      queueMicrotask(() => this.listeners.get('message')?.({ data: { type: 'result', requestId: 1, result } }));
    }
    terminate() { this.terminateCount++; }
  }
  globalThis.Worker = MockWorker;
  try {
    const before = workers.length;
    let maximumJGetterCalls = 0;
    const accessorInput = { ...first };
    Object.defineProperty(accessorInput, 'maximumJ', { enumerable: true, get() { maximumJGetterCalls++; return maximumJGetterCalls === 1 ? first.maximumJ : 21; } });
    await assert.rejects(runFirstPartyLinearRigidRotor(accessorInput), /only enumerable data fields/u);
    assert.equal(maximumJGetterCalls, 0);
    assert.equal(workers.length, before, 'accessor input rejects before worker creation');

    let changingMassCalls = 0;
    const masses = [...first.massesDalton];
    Object.defineProperty(masses, '0', { enumerable: true, configurable: true, get() { changingMassCalls++; return changingMassCalls === 1 ? 1 : 10_001; } });
    await assert.rejects(runFirstPartyLinearRigidRotor({ ...first, massesDalton: masses }), /data values/u);
    assert.equal(changingMassCalls, 0);
    assert.equal(workers.length, before, 'nested mass accessor rejects before worker creation');

    let changingCoordinateCalls = 0;
    const coordinates = first.coordinatesAngstrom.map(point => [...point]);
    Object.defineProperty(coordinates[0], '0', { enumerable: true, configurable: true, get() { changingCoordinateCalls++; return changingCoordinateCalls === 1 ? -0.5 : 200; } });
    await assert.rejects(runFirstPartyLinearRigidRotor({ ...first, coordinatesAngstrom: coordinates }), /data values/u);
    assert.equal(changingCoordinateCalls, 0);
    assert.equal(workers.length, before, 'nested coordinate accessor rejects before worker creation');

    const modes = ['missing-rotor', 'null-rotor', 'maximumJ-mismatch', 'coordinates-mismatch', 'labels-mismatch', 'relative-mass-mismatch',
      'uniform-half-mass', 'wrong-moment-true-mass', 'zero-eigenresidual-drift'];
    for (const [index, nextMode] of modes.entries()) {
      mode = nextMode;
      const message = nextMode === 'maximumJ-mismatch'
        ? /maximumJ must match/u
        : nextMode === 'missing-rotor'
          ? /must include the canonical rotor and point network/u
          : nextMode === 'null-rotor'
            ? /must include a non-null rotor table/u
          : nextMode === 'uniform-half-mass'
            ? /total supplied mass must match the validated request/u
            : nextMode === 'wrong-moment-true-mass'
              ? /inertia and eigensystem must match the validated request/u
            : nextMode === 'zero-eigenresidual-drift'
              ? /inertia and eigensystem must match the validated request/u
          : /must preserve supplied labels, COM-centered coordinates, and relative masses/u;
      await assert.rejects(runFirstPartyLinearRigidRotor(first), message, nextMode);
      assert.equal(workers[index].terminateCount, 1, `${nextMode} terminates exactly once`);
    }
    assert.equal(resultWith(first).rotor.normalizedEigenResidual, 0, 'the symmetric request has an exact zero residual reference');
  } finally {
    if (previousWorker === undefined) delete globalThis.Worker; else globalThis.Worker = previousWorker;
  }
});
