import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { openmmLJBridgeArrays, buildOpenMMLjResult } from '../dataviewer/solvers/adapters/openmm-lj-contract.mjs';
import { buildOpenMMHarmonicBondResult, openmmHarmonicBondPositionsAngstrom,
  validateOpenMMHarmonicBondReply } from '../dataviewer/solvers/adapters/openmm-harmonic-bond-contract.mjs';
import { buildOpenMMHarmonicAngleResult, openmmHarmonicAnglePositionsAngstrom,
  validateOpenMMHarmonicAngleReply } from '../dataviewer/solvers/adapters/openmm-harmonic-angle-contract.mjs';
import { cloneForceBearingResult, createOpenMMForceOverlayState, hasOpenMMForceVectors,
  drawOpenMMForceArrows, openMMForceArrowSpecs } from '../dataviewer/solvers/adapters/openmm-force-view.mjs';

const ljInput = { separationAngstrom: 4.2, sigmaNm: 0.34, epsilonKjMol: 0.8 };
const bondInput = { mode: 'harmonic-bond', separationAngstrom: 2.4, equilibriumDistanceNm: 0.23, forceConstantKjMolNm2: 210 };
const angleInput = { mode: 'harmonic-angle', armLengthAngstrom: 1.6, angleDegrees: 70, equilibriumAngleDegrees: 110, forceConstantKjMolRad2: 180 };

function assertVectors(result, count, expected) {
  assert.equal(result.forceVectors.units, 'kJ/(mol nm)');
  assert.equal(result.forceVectors.sites.length, count);
  assert.deepEqual(result.forceVectors.sites.map(site => site.siteIndex), Array.from({ length: count }, (_, index) => index));
  assert.deepEqual(result.forceVectors.sites.map(site => site.siteLabel), result.network.nodeLabels);
  assert.deepEqual(result.forceVectors.sites.map(site => site.vector).flat(), expected);
  assert.equal(result.network.nodeCoordinatesAngstrom.length, count);
  assert.equal(result.structure, null);
}

test('LJ native six-vector result preserves metric prefix and aligned site forces', () => {
  const positionsAngstrom = Array.from(openmmLJBridgeArrays(ljInput)[1]);
  const nativeForces = [1, 2, -3, -1, -2, 3];
  const result = buildOpenMMLjResult(ljInput, { energyKjMol: -0.125, positionsAngstrom,
    forcesKjMolNm: nativeForces, openmmVersion: '8.2' });
  assert.equal(result.metrics.length, 9);
  assert.deepEqual(result.metrics.slice(3, 5).map(metric => metric.value), [1, -1]);
  const normalized = validateSolverResult(result);
  assertVectors(normalized, 2, nativeForces);
  assert.deepEqual(normalized.forceVectors, result.forceVectors);
});

test('harmonic-bond native force payload round-trips and rejects mismatch', () => {
  const nativeForces = [1, -2, 3, -1, 2, -3];
  const result = buildOpenMMHarmonicBondResult(bondInput, { energyKjMol: 0.5, forcesKjMolNm: nativeForces,
    positionsAngstrom: openmmHarmonicBondPositionsAngstrom(bondInput), openmmVersion: '8.2.0' });
  assert.equal(result.metrics.length, 7);
  assertVectors(result, 2, nativeForces);
  assert.deepEqual(validateOpenMMHarmonicBondReply(result, bondInput).forceVectors, result.forceVectors);
  const altered = structuredClone(result); altered.forceVectors.sites[0].vector[1] += 1;
  assert.throws(() => validateOpenMMHarmonicBondReply(altered, bondInput), /preserve the native metric/u);
});

test('harmonic-angle native force payload round-trips and retains zero vectors', () => {
  const nativeForces = [0, 0, 0, 1, -2, 3, -1, 2, -3];
  const result = buildOpenMMHarmonicAngleResult(angleInput, { energyKjMol: 1.25, forcesKjMolNm: nativeForces,
    positionsAngstrom: openmmHarmonicAnglePositionsAngstrom(angleInput), openmmVersion: '8.2' });
  assert.equal(result.metrics.length, 10);
  assertVectors(result, 3, nativeForces);
  assert.deepEqual(validateOpenMMHarmonicAngleReply(result, angleInput).forceVectors, result.forceVectors);
  assert.equal(openMMForceArrowSpecs(result.network, result.forceVectors).length, 2);
  const mockArrowCalls = [];
  assert.equal(drawOpenMMForceArrows({ addArrow: spec => mockArrowCalls.push(spec) }, result.network, result.forceVectors), 2);
  assert.deepEqual(mockArrowCalls, openMMForceArrowSpecs(result.network, result.forceVectors));
  const zero = buildOpenMMHarmonicAngleResult(angleInput, { energyKjMol: 0, forcesKjMolNm: Array(9).fill(0),
    positionsAngstrom: openmmHarmonicAnglePositionsAngstrom(angleInput), openmmVersion: '8.2' });
  assert.deepEqual(openMMForceArrowSpecs(zero.network, zero.forceVectors), []);
  assert.equal(drawOpenMMForceArrows({ addArrow: () => assert.fail('zero force must draw no arrow') }, zero.network, zero.forceVectors), 0);
});

test('force vector field rejects malformed units, count, labels, non-finite and oversized vectors', () => {
  const valid = buildOpenMMHarmonicBondResult(bondInput, { energyKjMol: 0.5, forcesKjMolNm: [1, 2, 3, -1, -2, -3],
    positionsAngstrom: openmmHarmonicBondPositionsAngstrom(bondInput), openmmVersion: '8.2' });
  for (const mutate of [
    value => { value.forceVectors.units = 'kJ/mol'; },
    value => { value.forceVectors.sites.pop(); },
    value => { value.forceVectors.sites[0].siteLabel = 'site-2'; },
    value => { value.forceVectors.sites[0].vector[0] = Infinity; },
    value => { value.forceVectors.sites[0].vector[0] = 1e10; },
  ]) {
    const malformed = structuredClone(valid); mutate(malformed);
    assert.throws(() => validateSolverResult(malformed));
  }
});

test('toggle state is default-off, display-only, copy-isolated, and clears on lifecycle changes', async () => {
  const result = buildOpenMMHarmonicBondResult(bondInput, { energyKjMol: 0.5, forcesKjMolNm: [1, 2, 3, -1, -2, -3],
    positionsAngstrom: openmmHarmonicBondPositionsAngstrom(bondInput), openmmVersion: '8.2' });
  const privateResult = cloneForceBearingResult(result);
  const before = JSON.stringify(privateResult);
  let workersCreated = 0, workerMessages = 0;
  const mockWorkerRun = () => { workersCreated++; workerMessages++; return privateResult; };
  const received = mockWorkerRun();
  const state = createOpenMMForceOverlayState();
  assert.deepEqual(state.getState(), { eligible: false, enabled: false });
  assert.throws(() => state.setEnabled(true), /not available/u);
  state.setResult(received);
  assert.deepEqual(state.getState(), { eligible: true, enabled: false });
  state.setEnabled(true);
  assert.equal(state.getState().enabled, true);
  assert.deepEqual(JSON.parse(JSON.stringify(privateResult)), JSON.parse(before));
  const scriptCopy = cloneForceBearingResult(privateResult);
  scriptCopy.metrics[0].value = 99;
  scriptCopy.forceVectors.sites[0].vector[0] = 99;
  assert.equal(privateResult.metrics[0].value, result.metrics[0].value);
  assert.equal(privateResult.forceVectors.sites[0].vector[0], 1);
  assert.equal(JSON.stringify(privateResult), before); // raw and downloaded JSON share the untouched private result.
  assert.deepEqual(state.clear(), { eligible: false, enabled: false });
  state.setResult(privateResult);
  state.setEnabled(true);
  state.setResult(buildOpenMMHarmonicAngleResult(angleInput, { energyKjMol: 1, forcesKjMolNm: Array(9).fill(0),
    positionsAngstrom: openmmHarmonicAnglePositionsAngstrom(angleInput), openmmVersion: '8.2' }));
  assert.deepEqual(state.getState(), { eligible: true, enabled: false });
  state.clear(); // same cleanup used for clear, cancellation and failed-run paths.
  assert.equal(workersCreated, 1);
  assert.equal(workerMessages, 1);
  assert.equal(hasOpenMMForceVectors(privateResult), true);
  const app = await readFile(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /el\.openMMForceChoice\.addEventListener\('change', \(\) => \{\s*try \{ setOpenMMForceOverlay/u);
  assert.match(app, /setForceOverlay: setOpenMMForceOverlay/u);
  assert.match(app, /forceOverlayEnabled: openMMForceOverlay\.getState\(\)\.enabled/u);
  assert.match(app, /el\.clear\.addEventListener\('click', \(\) => clearOutput\(\)/u);
  assert.match(app, /function showFailure\(error\) \{\s*openMMForceOverlay\.clear\(\)/u);
  assert.match(app, /el\.raw\.textContent = JSON\.stringify\(result, null, 2\)/u);
  assert.match(app, /return cloneSolverResult\(displayedResult\(\)\)/u);
  const toggleStart = app.indexOf('function setOpenMMForceOverlay(');
  const togglePath = app.slice(toggleStart, app.indexOf('\nfunction showFailure(', toggleStart));
  assert.doesNotMatch(togglePath, /entry\.run|new\s+Worker|postMessage/u);
});

test('LJ worker compute hands fake native output through the actual worker path without foreign runtime access', async () => {
  const priorSelf = globalThis.self;
  globalThis.self = { addEventListener() {}, postMessage() {} };
  let compute;
  try {
    ({ compute } = await import('../dataviewer/solvers/adapters/openmm-lj-worker.mjs'));
  } finally {
    if (priorSelf === undefined) delete globalThis.self;
    else globalThis.self = priorSelf;
  }
  const buffer = new ArrayBuffer(1024 * 1024);
  const heap = new Float64Array(buffer);
  let nextPointer = 8;
  const nativeEvents = [];
  let initializeArgs;
  let destroyed = false;
  const module = {
    HEAPF64: heap,
    HEAP32: new Int32Array(buffer),
    _malloc(bytes) { const pointer = nextPointer; nextPointer += Math.ceil(bytes / 8) * 8 + 8; return pointer; },
    _free() {},
    _molarium_initialize_sage(...args) { initializeArgs = args; return 1; },
    _molarium_get_potential_energy() { nativeEvents.push('energy'); return -0.125; },
    _molarium_get_positions(pointer, count) {
      nativeEvents.push('positions'); heap.set([-2.1, 0, 0, 2.1, 0, 0], pointer >> 3); return count === 6 ? 1 : 0;
    },
    _molarium_get_forces(pointer, count) {
      nativeEvents.push('forces'); heap.set([1, 2, -3, -1, -2, 3], pointer >> 3); return count === 6 ? 1 : 0;
    },
    _molarium_openmm_version() { nativeEvents.push('version'); return 'version-token'; },
    UTF8ToString(value) { return value === 'version-token' ? '8.2' : ''; },
    _molarium_destroy() { destroyed = true; },
  };
  const result = await compute(ljInput, module);
  assert.equal(initializeArgs.length, 40);
  assert.deepEqual(nativeEvents, ['energy', 'positions', 'forces', 'version']);
  assert.equal(destroyed, true);
  assert.deepEqual(validateSolverResult(result).forceVectors.sites.map(site => site.vector), [[1, 2, -3], [-1, -2, 3]]);
  assert.equal(result.metrics.length, 9);
});

test('real overlay setter body disables state and restores a clean view after renderer failure', async () => {
  const app = await readFile(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');
  const start = app.indexOf('function setOpenMMForceOverlay(enabled) {');
  const end = app.indexOf('\nfunction showFailure(', start);
  assert.ok(start >= 0 && end > start);
  const setterSource = `${app.slice(start, end)}\nsetOpenMMForceOverlay;`;
  const result = { provenance: { engine: 'OpenMM' }, forceVectors: { units: 'kJ/(mol nm)', sites: [{}, {}] } };
  const state = createOpenMMForceOverlayState(); state.setResult(result);
  let redraws = 0;
  const checkbox = { checked: false };
  const forceControl = { hidden: false };
  const viewer = { addArrow() {}, clear() { this.cleared = true; } };
  const context = {
    displayedResult: () => result,
    hasOpenMMForceVectors: () => true,
    viewer,
    openMMForceOverlay: state,
    el: { openMMForceChoice: checkbox, openMMForceControl: forceControl },
    renderDisplayedResult() {
      redraws++;
      if (redraws === 1) throw new Error('mock addArrow failure');
      assert.equal(state.getState().enabled, false);
    },
    URL, location: { href: 'https://local.invalid/?solver=openmm-lj' },
  };
  const setForce = vm.runInNewContext(setterSource, context);
  assert.throws(() => setForce(true), /mock addArrow failure/u);
  assert.deepEqual(state.getState(), { eligible: true, enabled: false });
  assert.equal(checkbox.checked, false);
  assert.equal(redraws, 2);
  assert.equal(viewer.cleared, undefined);
});
