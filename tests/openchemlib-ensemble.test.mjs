import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ENSEMBLE_SEEDS, runOpenChemLibEnsemble, statusCodeMeaning, validateEnsembleCount } from '../dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs';
import { openChemLibXyz } from '../dataviewer/solvers/adapters/openchemlib-single.mjs';
import { runOpenChemLibMMFF94 } from '../dataviewer/solvers/adapters/openchemlib-adapter.mjs';
import { selectOpenChemLibConformerView, validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

function stubOCL({ heavyAtoms = 4, noConformerSeeds = [], nonconvergedSeeds = [],
  initialEnergyBySeed = {}, energyBySeed = { 1: -2, 4: -5 } } = {}) {
  class Molecule {
    constructor(seed = null) { this.seed = seed; }
    getAllAtoms() { return this.seed === null ? heavyAtoms : heavyAtoms + 2; }
    getAtomLabel(index) { return index < heavyAtoms ? 'C' : 'H'; }
    getAtomX(index) { return index + (this.seed ?? 0) * 10; }
    getAtomY(index) { return index / 2 + (this.seed ?? 0); }
    getAtomZ(index) { return -index / 3; }
    static fromSmiles() { return new Molecule(); }
  }
  class ConformerGenerator {
    constructor(seed) { this.seed = seed; }
    getOneConformerAsMolecule(molecule) {
      if (noConformerSeeds.includes(this.seed)) return null;
      molecule.seed = this.seed;
      return molecule;
    }
  }
  class ForceFieldMMFF94 {
    constructor(molecule) { this.seed = molecule.seed; this.afterMinimize = false; }
    getTotalEnergy() {
      return this.afterMinimize ? energyBySeed[this.seed] : (initialEnergyBySeed[this.seed] ?? 10 + this.seed);
    }
    minimise() {
      this.afterMinimize = true;
      return nonconvergedSeeds.includes(this.seed) ? 7 : 0;
    }
  }
  return { Molecule, ConformerGenerator, ForceFieldMMFF94 };
}

function installFakeWorker(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const instances = [];
  class FakeWorker {
    constructor(url, options) { this.url = url; this.options = options; this.listeners = new Map(); this.terminated = false; instances.push(this); }
    addEventListener(type, listener, options = {}) {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push({ listener, once: Boolean(options.once) }); this.listeners.set(type, listeners);
    }
    removeEventListener(type, listener) {
      this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item.listener !== listener));
    }
    postMessage(message) {
      this.message = message;
      assert.ok(this.listeners.get('message')?.length, 'message listener is attached before postMessage');
      assert.ok(this.listeners.get('error')?.length, 'error listener is attached before postMessage');
    }
    terminate() { this.terminated = true; }
    dispatch(type, data) {
      const listeners = [...(this.listeners.get(type) ?? [])];
      for (const item of listeners) {
        if (item.once) this.removeEventListener(type, item.listener);
        item.listener({ data });
      }
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: FakeWorker });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original);
    else delete globalThis.Worker;
  });
  return instances;
}

const ensembleConfig = { smiles: 'CCO', forceFieldTable: 'MMFF94', maxIterations: 800, conformerCount: 4 };

test('ranks only successful finite energy and delta candidates and reports every attempt status', () => {
  const result = runOpenChemLibEnsemble(stubOCL({ noConformerSeeds: [2], nonconvergedSeeds: [3] }), ensembleConfig);
  assert.deepEqual(result.attempts.map(attempt => [attempt.seed, attempt.status]), [
    [1, 'success'], [2, 'conformer-unavailable'], [3, 'minimization-did-not-converge'], [4, 'success'],
  ]);
  assert.equal(result.selected.seed, 4);
  assert.equal(result.selected.minimizedEnergy, -5);
  assert.equal(result.selected.energyChange, -19);
  assert.equal(result.selected.explicitAtomCount, 6);
  assert.equal(result.heavyAtomCount, 4);
});

test('finite extreme energies with overflowing subtraction are visible failures, not ranked candidates', () => {
  const result = runOpenChemLibEnsemble(stubOCL({
    initialEnergyBySeed: { 1: Number.MAX_VALUE },
    energyBySeed: { 1: -Number.MAX_VALUE, 4: -5 },
  }), ensembleConfig);
  assert.equal(Number.isFinite(result.attempts[0].initialEnergy), true);
  assert.equal(Number.isFinite(result.attempts[0].minimizedEnergy), true);
  assert.equal(result.attempts[0].energyChange, null);
  assert.equal(result.attempts[0].status, 'nonfinite-energy-change');
  assert.equal(result.attempts[0].statusCode, 7);
  assert.equal(result.selected.seed, 4);
  assert.match(statusCodeMeaning(), /7=nonfinite dE/);
  assert.ok(statusCodeMeaning().length <= 80, 'all status meanings fit the shared units cap');
});

test('rejects unsupported count, iteration work, and molecule size before ranking', () => {
  assert.equal(validateEnsembleCount(undefined), 1);
  for (const count of [1, 2, 3, 4]) assert.equal(validateEnsembleCount(count), count);
  for (const count of [null, '2', false, 0, 5]) assert.throws(() => validateEnsembleCount(count), /conformerCount/);
  assert.throws(() => runOpenChemLibEnsemble(stubOCL(), { ...ensembleConfig, maxIterations: 1001 }), /maxIterations/);
  assert.throws(() => runOpenChemLibEnsemble(stubOCL({ heavyAtoms: 25 }), ensembleConfig), /24 heavy atoms/);
});

test('preserves the old count-one worker message and validates immutable JSON inputs', async t => {
  const workers = installFakeWorker(t);
  for (const input of [Object.freeze({ smiles: 'CC', maxIterations: 4000 }), Object.freeze({ smiles: 'CC', maxIterations: 4000, conformerCount: 1 })]) {
    const beforeAdmission = workers.length;
    const promise = runOpenChemLibMMFF94(input);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(workers.length, beforeAdmission + 1, 'shared admission created one new worker');
    const worker = workers.at(-1);
    assert.ok(worker.message, 'request was posted before simulating completion');
    assert.deepEqual(worker.message, { smiles: 'CC', maxIterations: 4000, forceFieldTable: 'MMFF94' });
    worker.dispatch('message', { ok: true, result: { marker: 'count-one' } });
    assert.deepEqual(await promise, { marker: 'count-one' });
    assert.deepEqual(input, input.conformerCount === 1 ? { smiles: 'CC', maxIterations: 4000, conformerCount: 1 } : { smiles: 'CC', maxIterations: 4000 });
  }
  for (const count of [2, 3, 4]) {
    const input = Object.freeze({ smiles: 'CC', maxIterations: 1000, conformerCount: count });
    const beforeAdmission = workers.length;
    const promise = runOpenChemLibMMFF94(input);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(workers.length, beforeAdmission + 1, 'shared admission created one new worker');
    const worker = workers.at(-1);
    assert.ok(worker.message, 'request was posted before simulating completion');
    assert.equal(worker.message.conformerCount, count);
    worker.dispatch('message', { ok: true, result: count });
    assert.equal(await promise, count);
    assert.equal(input.conformerCount, count, 'input object remains unchanged');
  }
  const before = workers.length;
  for (const count of [null, '2', false, 0, 5]) {
    await assert.rejects(runOpenChemLibMMFF94({ smiles: 'CC', conformerCount: count }), { name: 'RangeError' });
  }
  await assert.rejects(runOpenChemLibMMFF94({ smiles: 'CC', conformerCount: 2, maxIterations: 1001 }), { name: 'RangeError' });
  assert.equal(workers.length, before, 'invalid requests construct no worker');
});

test('terminates timed-out or aborted ensemble workers and clears the deadline', async t => {
  const workers = installFakeWorker(t);
  const originalSetTimeout = globalThis.setTimeout, originalClearTimeout = globalThis.clearTimeout;
  let deadlineCallback = null, deadlineMs = null, cleared = false;
  const handle = Object.freeze({ ensembleDeadline: true });
  globalThis.setTimeout = (callback, milliseconds, ...args) => {
    if (milliseconds === 45_000) { deadlineCallback = () => callback(...args); deadlineMs = milliseconds; return handle; }
    return originalSetTimeout(callback, milliseconds, ...args);
  };
  globalThis.clearTimeout = value => { if (value === handle) cleared = true; else originalClearTimeout(value); };
  try {
    const beforeAdmission = workers.length;
    const timeoutPromise = runOpenChemLibMMFF94({ smiles: 'CC', conformerCount: 2 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(workers.length, beforeAdmission + 1, 'shared admission created one new worker');
    const worker = workers.at(-1);
    assert.ok(worker.message, 'request was posted before simulating completion');
    assert.equal(deadlineMs, 45_000);
    assert.equal(typeof deadlineCallback, 'function');
    deadlineCallback();
    await assert.rejects(timeoutPromise, { name: 'TimeoutError' });
    assert.equal(worker.terminated, true);
    assert.equal(cleared, true);
    worker.dispatch('message', { ok: true, result: { tooLate: true } });
    assert.equal(worker.terminated, true, 'late success cannot revive a timed-out worker');

    cleared = false; deadlineCallback = null; deadlineMs = null;
    const controller = new AbortController();
    const beforeAbortAdmission = workers.length;
    const abortPromise = runOpenChemLibMMFF94({ smiles: 'CC', conformerCount: 3 }, { signal: controller.signal });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(workers.length, beforeAbortAdmission + 1, 'shared admission created one new worker');
    const abortWorker = workers.at(-1);
    assert.ok(abortWorker.message, 'request was posted before simulating completion');
    assert.equal(deadlineMs, 45_000);
    controller.abort();
    await assert.rejects(abortPromise, { name: 'AbortError' });
    assert.equal(abortWorker.terminated, true);
    assert.equal(cleared, true, 'abort clears the ensemble deadline');
    deadlineCallback();
    assert.equal(abortWorker.terminated, true, 'late timeout after abort is inert');
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

test('actual owned worker metrics satisfy the hosted ensemble checker with fake OCL APIs', async () => {
  const workerSourcePath = new URL('../dataviewer/solvers/adapters/openchemlib-worker.mjs', import.meta.url);
  const checkerPath = new URL('../scripts/check-browser-solvers.mjs', import.meta.url);
  const workerText = readFileSync(existsSync(workerSourcePath) ? workerSourcePath : new URL('../files/openchemlib-worker.mjs', import.meta.url), 'utf8');
  const checkerText = readFileSync(existsSync(checkerPath) ? checkerPath : new URL('../files/check-browser-solvers.mjs', import.meta.url), 'utf8');
  const helperStart = checkerText.indexOf('function assertOpenChemLibEnsembleResult(');
  const helperEnd = checkerText.indexOf('// OPEN_CHEMLIB_ENSEMBLE_ASSERTION_HELPER_END', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'extract the exact hosted checker assertion helper');
  const parseStart = checkerText.indexOf('function parseXyz(text) {');
  const parseEnd = checkerText.indexOf('function assertOpenChemLibVarietyResult(', parseStart);
  assert.ok(parseStart >= 0 && parseEnd > parseStart, 'extract the exact hosted XYZ parser');
  const finite = (value, label) => { assert.equal(Number.isFinite(value), true, `${label} must be finite`); return value; };
  const parseXyz = new Function('assert', 'finite', `${checkerText.slice(parseStart, parseEnd)}; return parseXyz;`)(assert, finite);
  const checkResult = new Function('assert', 'finite', 'parseXyz', `${checkerText.slice(helperStart, helperEnd)}; return assertOpenChemLibEnsembleResult;`)(assert, finite, parseXyz);
  // Browser workers deliver a structured clone in the receiving realm.
  // Passing VM objects directly leaves the worker's prototypes on provenance.
  function receiver() {
    let listener, reply;
    const port = {
      addEventListener(type, handler) { assert.equal(type, 'message'); listener = handler; },
      postMessage(message) { reply = structuredClone(message); },
    };
    return {
      port,
      async run(data) {
        assert.equal(typeof listener, 'function');
        await listener({ data });
        return reply;
      },
    };
  }
  const normal = receiver();
  let transformed = workerText
    .replace(/^import \* as OCL from .*;\r?$/mu, 'const OCL = globalThis.__fakeOCL;')
    .replace(/^import \{ runOpenChemLibSingle, openChemLibXyz as xyzFor \} from .*;\r?$/mu,
      'const { openChemLibXyz: xyzFor } = globalThis.__fakeSingle;')
    .replace(/^import \{ runOpenChemLibEnsemble, statusCodeMeaning, validateEnsembleCount \} from .*;\r?$/mu,
      'const { runOpenChemLibEnsemble, statusCodeMeaning, validateEnsembleCount } = globalThis.__fakeCore;')
    .replace("new URL('../../../assets/solvers/resources.json', import.meta.url).href", "'fake-resource-url'")
    .replace('    await initialize();', '    await Promise.resolve(); // Test seam: skip resource registration for fake OCL.');
  assert.doesNotMatch(transformed, /^import /mu, 'worker imports are replaced only in the owned-text test seam');
  const fakeOCL = stubOCL({ heavyAtoms: 7, energyBySeed: { 1: -1, 2: -2 } });
  runInNewContext(transformed, { self: normal.port, __fakeOCL: fakeOCL,
    __fakeSingle: { openChemLibXyz }, __fakeCore: { runOpenChemLibEnsemble, statusCodeMeaning, validateEnsembleCount } });
  const posted = await normal.run({ smiles: 'CCO', maxIterations: 1000, forceFieldTable: 'MMFF94', conformerCount: 2 });
  assert.equal(posted?.ok, true, posted?.error || 'the owned worker must produce a result');
  const result = posted.result;
  assert.equal(Object.getPrototypeOf(result.provenance), Object.prototype);
  const contract = checkResult(result, 'fake owned-worker output');
  assert.equal(contract.selectedSeed, 2);
  for (const seed of [1, 2]) {
    assert.ok(result.metrics.some(item => item.label === `Candidate seed ${seed} energy change`), `seed ${seed} delta is emitted`);
  }
  assert.equal(result.metrics.length <= 200, true, 'worker metrics fit the shared metric-count cap');
  assert.ok(result.metrics.every(item => item.label.length <= 120 && item.units.length <= 80 && Number.isFinite(item.value)),
    'worker metrics fit shared label, units, and finite-number limits');
  assert.deepEqual(result.conformerViews.map(view => view.key), ['seed-1', 'seed-2'], 'views include successful sampled candidates in fixed seed order');
  assert.equal(result.selectedConformerKey, 'seed-2', 'default remains the lowest successful sampled energy');
  assert.notEqual(result.conformerViews[0].structure.data, result.conformerViews[1].structure.data, 'synthetic per-seed XYZ data are distinct');
  const normalized = validateSolverResult(result);
  const seedOne = selectOpenChemLibConformerView(normalized, 'seed-1');
  assert.equal(seedOne.structure.data, normalized.conformerViews[0].structure.data);
  assert.equal(seedOne.selectedConformerKey, 'seed-1');
  assert.equal(seedOne.provenance.selectedSeed, 1);
  assert.equal(seedOne.metrics.find(item => item.label === 'Selected minimized total energy').value,
    normalized.conformerViews[0].minimizedEnergy);
  const repeatedHigherProjection = selectOpenChemLibConformerView(seedOne, 'seed-1');
  assert.doesNotMatch(repeatedHigherProjection.structure.label, /Lowest minimized-energy/u,
    'reselecting a projected higher-energy candidate cannot relabel it as the default');
  assert.equal((repeatedHigherProjection.summary.match(/Displayed successful sampled candidate:/gu) || []).length, 1,
    'repeated projection replaces its bounded summary suffix instead of growing it');
  const malformedXyzCases = [
    ['non-finite coordinate', candidate => { candidate.structure.data = candidate.structure.data.replace(/^(C\s+)\S+/mu, '$1NaN'); }],
    ['declared count', candidate => { candidate.structure.data = candidate.structure.data.replace(/^[0-9]+(?=\n)/u, '1'); }],
    ['record count', candidate => { candidate.structure.data = candidate.structure.data.split('\n').slice(0, -1).join('\n'); }],
    ['explicit count', candidate => { candidate.explicitAtomCount += 1; }],
    ['units', candidate => { candidate.structure.units = 'nanometre'; }],
    ['invalid element symbol', candidate => { candidate.structure.data = candidate.structure.data.replace(/^C(?=\s)/mu, 'Qq');
      assert.equal(candidate.structure.data.split('\n').find(line => line.startsWith('Qq ')).trim().split(/\s+/u).length, 4, 'invalid symbol fixture keeps three valid coordinates'); }],
  ];
  for (const [label, mutate] of malformedXyzCases) {
    const malformed = structuredClone(result);
    mutate(malformed.conformerViews[0]);
    assert.throws(() => validateSolverResult(malformed), undefined, `${label} conformer XYZ is rejected`);
  }
  const mismatchedDefaultUnits = structuredClone(result);
  mismatchedDefaultUnits.structure.units = 'bohr';
  assert.throws(() => validateSolverResult(mismatchedDefaultUnits), /Default structure/u,
    'top-level default structure units must match its selected view');
  assert.throws(() => selectOpenChemLibConformerView(normalized, 'seed-3'), /not a returned successful candidate/u);
  const failedCandidateOffered = structuredClone(result);
  failedCandidateOffered.provenance.candidateStatuses = '1:success;2:conformer-unavailable';
  assert.throws(() => validateSolverResult(failedCandidateOffered), /malformed or disagree/u,
    'a failed status cannot be relabeled as a selectable successful geometry');
  const withoutAttemptDelta = structuredClone(result);
  withoutAttemptDelta.metrics = withoutAttemptDelta.metrics.filter(item => item.label !== 'Candidate seed 1 energy change');
  assert.throws(() => checkResult(withoutAttemptDelta, 'missing attempt delta'), /Candidate seed 1 energy change must be finite/u);
  const duplicatedSeedStatus = structuredClone(result);
  duplicatedSeedStatus.provenance.candidateStatuses = '1:success;1:success';
  assert.throws(() => checkResult(duplicatedSeedStatus, 'duplicated status seed'), /attempt seeds are unique/u);
  const mismatchedSelection = structuredClone(result);
  mismatchedSelection.metrics.find(item => item.label === 'Selected minimized total energy').value += 1;
  mismatchedSelection.metrics.find(item => item.label === 'Selected energy change').value += 1;
  assert.throws(() => checkResult(mismatchedSelection, 'selected metric mismatch'), /matches its attempt/u);

  const filtered = receiver();
  const filteredOCL = stubOCL({ heavyAtoms: 7, noConformerSeeds: [2], energyBySeed: { 1: -1, 3: -3 } });
  runInNewContext(transformed, { self: filtered.port, __fakeOCL: filteredOCL,
    __fakeSingle: { openChemLibXyz }, __fakeCore: { runOpenChemLibEnsemble, statusCodeMeaning, validateEnsembleCount } });
  const filteredPosted = await filtered.run({ smiles: 'CCO', maxIterations: 1000, forceFieldTable: 'MMFF94', conformerCount: 3 });
  assert.equal(filteredPosted?.ok, true, filteredPosted?.error || 'mock worker with one unavailable candidate returns successful views');
  assert.deepEqual(filteredPosted.result.conformerViews.map(view => view.key), ['seed-1', 'seed-3']);
  assert.equal(filteredPosted.result.provenance.candidateStatuses, '1:success;2:conformer-unavailable;3:success');
  assert.equal(filteredPosted.result.conformerViews.some(view => view.seed === 2), false, 'unavailable candidates are never selectable geometries');
});



