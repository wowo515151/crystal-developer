import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionDataViewerAssets } from '../scripts/version-dataviewer-assets.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { buildHarmonicValenceResult, composeHarmonicValenceScript, captureHarmonicEngineErrorTail, validateHarmonicValenceFloat32Snapshot, validateHarmonicValenceInput } from '../dataviewer/solvers/adapters/lammps-harmonic-valence-contract.mjs';
import { createLammpsHarmonicValenceAdapterForTest } from '../dataviewer/solvers/adapters/lammps-harmonic-valence-adapter.mjs';
import { createLammpsDispatcherForTest } from '../dataviewer/solvers/adapters/lammps-dispatcher.mjs';

const reference = JSON.parse(readFileSync(new URL('./fixtures/lammps-harmonic-valence-reference.json', import.meta.url), 'utf8'));
const makeInput = (overrides = {}) => {
  const coordinatesReduced = overrides.coordinatesReduced ?? [[0, 0, 0], [2, 0, 0]];
  return {
    name: 'test-case', coordinatesReduced,
    siteLabels: overrides.siteLabels ?? coordinatesReduced.map((_, index) => String.fromCharCode(65 + index)),
    bonds: [{ i: 0, j: 1, forceConstant: 2, equilibriumDistance: 1.5 }],
    angles: [], ...overrides,
  };
};
const err = (fn, pattern) => assert.throws(fn, pattern);

function maxBoundInput() {
  const coordinatesReduced = [[0,0,0],[4,0,0],[4,4,0],[0,4,0],[1,1,0],[3,1,0],[3,3,0],[1,3,0]];
  const pairs = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  return makeInput({
    name: 'max-bound',
    coordinatesReduced,
    siteLabels: ['A','B','C','D','E','F','G','H'],
    bonds: pairs.map(([i,j]) => ({ i, j, forceConstant: 0, equilibriumDistance: 1 })),
    angles: [[0,1,2],[0,2,3],[4,5,6],[5,6,7]].map(([i,center,j]) => ({ i, center, j, forceConstant: 0, equilibriumDegrees: 90 })),
  });
}

function maxAngleInput() {
  const coordinatesReduced = [[0,0,0],[4,0,0],[4,4,0],[0,4,0],[1,1,0],[3,1,0],[3,3,0],[1,3,0]];
  const triples = [[1,0,3],[0,1,2],[1,2,3],[2,3,0],[5,4,7],[4,5,6],[5,6,7],[6,7,4],[0,1,5],[1,2,6],[1,5,4],[2,6,7]];
  return makeInput({
    name: 'max-angle-bound', coordinatesReduced, siteLabels: ['A','B','C','D','E','F','G','H'],
    bonds: [[0,1],[1,2],[2,3],[3,0]].map(([i,j]) => ({ i,j,forceConstant:0,equilibriumDistance:1 })),
    angles: triples.map(([i,center,j]) => ({ i,center,j,forceConstant:0,equilibriumDegrees:90 })),
  });
}

function hookedArray(values, index, counter) {
  const copy = values.slice();
  Object.defineProperty(copy, String(index), { configurable: true, enumerable: true, get() { counter.calls += 1; return values[index]; } });
  return copy;
}

class StubWorker {
  static instances = [];
  constructor(url, options) {
    this.url = String(url);
    this.options = options;
    this.listeners = new Map();
    this.terminated = 0;
    this.messages = [];
    StubWorker.instances.push(this);
  }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) || [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  dispatch(type, data = {}) {
    for (const listener of this.listeners.get(type) || []) listener({ data, message: data.message || '' });
  }
  postMessage(message) { this.messages.push(message); this.onPost?.(message); }
  terminate() { this.terminated += 1; }
}

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

test('the frozen 4-case reference drives only the pure result builder (simulated energies; not an engine run)', async t => {
  let metricCount = 0, coordinateCount = 0;
  const frozenInputs = [
    { id: 'bond-baseline', input: { name: 'bond-baseline', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [] } },
    { id: 'bond-force-constant-scale', input: { name: 'bond-force-constant-scale', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:4,equilibriumDistance:1.5 }], angles: [] } },
    { id: 'angle-right-angle', input: { name: 'angle-right-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
    { id: 'combined-bond-and-angle', input: { name: 'combined-bond-and-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
  ];
  for (const plannedCase of frozenInputs) {
    const frozenCase = reference.cases.find(item => item.id === plannedCase.id);
    await t.test(frozenCase.id, () => {
      const simulatedEnergies = {
        total: frozenCase.metrics[0].value,
        bond: frozenCase.metrics[1].value,
        angle: frozenCase.metrics[2].value,
      };
      const result = buildHarmonicValenceResult(plannedCase.input, simulatedEnergies);
      assert.deepEqual(result.metrics.map(({ label, units }) => ({ label, units })),
        frozenCase.metrics.map(({ label, units }) => ({ label, units })));
      result.metrics.forEach((metric, index) => {
        assert.equal(metric.value, frozenCase.metrics[index].value);
        metricCount += 1;
      });
      assert.equal(result.network.nodeLabels.length, frozenCase.centeredSuppliedCoordinates.length);
      result.network.nodeCoordinatesAngstrom.forEach((point, siteIndex) => point.forEach((value, axis) => {
        const expected = frozenCase.centeredSuppliedCoordinates[siteIndex].value[axis];
        assert.ok(Math.abs(value - expected) <= 1e-10, `centered coordinate ${siteIndex}/${axis}`);
        coordinateCount += 1;
      }));
      assert.deepEqual(result.network.edges, []);
      assert.equal(result.network.nodeValues, null);
      assert.equal(result.network.nodeLabels.join(','), plannedCase.input.siteLabels.join(','));
      assert.deepEqual(validateSolverResult(result).metrics, result.metrics);
    });
  }
  assert.equal(metricCount, 12);
  assert.equal(coordinateCount, 30);
});

test('input contract accepts frozen values and exact finite bounds', () => {
  const frozenInputs = [
    { name: 'bond-baseline', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [] },
    { name: 'bond-force-constant-scale', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:4,equilibriumDistance:1.5 }], angles: [] },
    { name: 'angle-right-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] },
    { name: 'combined-bond-and-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] },
  ];
  for (const frozenCase of frozenInputs) assert.doesNotThrow(() => validateHarmonicValenceInput(frozenCase));
  const max = validateHarmonicValenceInput(maxBoundInput());
  assert.equal(max.coordinatesReduced.length, 8);
  assert.equal(max.bonds.length, 12);
  assert.equal(max.angles.length, 4);
  const maxAngles = validateHarmonicValenceInput(maxAngleInput());
  assert.equal(maxAngles.bonds.length, 4);
  assert.equal(maxAngles.angles.length, 12);
  const exactUpperCoefficients = makeInput({
    name: 'N'.repeat(48), siteLabels: ['A'.repeat(16), 'B'.repeat(16)],
    coordinatesReduced: [[-20,0,0],[0,0,0]],
    bonds: [{ i:0,j:1,forceConstant:100,equilibriumDistance:20 }],
  });
  assert.doesNotThrow(() => validateHarmonicValenceInput(exactUpperCoefficients));
  for (const equilibriumDegrees of [0, 180]) {
    const angleEdge = makeInput({
      coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], bonds: [],
      angles: [{ i:0,center:1,j:2,forceConstant:100,equilibriumDegrees }],
    });
    assert.doesNotThrow(() => validateHarmonicValenceInput(angleEdge));
  }
  const minBond = makeInput({ coordinatesReduced: [[0,0,0],[0.001,0,0]], bonds: [{ i:0,j:1,forceConstant:0,equilibriumDistance:0.1 }] });
  assert.doesNotThrow(() => validateHarmonicValenceInput(minBond));
  const minAngle = makeInput({
    coordinatesReduced: [[0.001,0,0],[0,0,0],[0,0.001,0]], bonds: [],
    angles: [{ i:0,center:1,j:2,forceConstant:0,equilibriumDegrees:180 }],
  });
  assert.doesNotThrow(() => validateHarmonicValenceInput(minAngle));
  const zeroK = makeInput({ bonds: [{ i:0,j:1,forceConstant:0,equilibriumDistance:20 }] });
  assert.doesNotThrow(() => validateHarmonicValenceInput(zeroK));
});

test('input contract rejects top-level shape, inherited keys, holes, and numeric bounds', () => {
  err(() => validateHarmonicValenceInput(null), /ordinary object/);
  err(() => validateHarmonicValenceInput({ ...makeInput(), extra: 1 }), /exactly/);
  const inherited = Object.assign(Object.create({ inherited: true }), makeInput());
  err(() => validateHarmonicValenceInput(inherited), /ordinary object/);
  const hole = makeInput({ coordinatesReduced: [[0,0,0], [,0,0]] });
  err(() => validateHarmonicValenceInput(hole), /dense/);
  err(() => validateHarmonicValenceInput(makeInput({ name: 'bad name' })), /name/);
  err(() => validateHarmonicValenceInput(makeInput({ siteLabels: ['A','A'] })), /unique/);
  err(() => validateHarmonicValenceInput(makeInput({ siteLabels: ['A','é'] })), /ASCII/);
  err(() => validateHarmonicValenceInput(makeInput({ coordinatesReduced: [[0,0,0],[20.001,0,0]] })), /finite and within/);
  err(() => validateHarmonicValenceInput(makeInput({ coordinatesReduced: [[0,0,0],[NaN,0,0]] })), /finite and within/);
  err(() => validateHarmonicValenceInput(makeInput({ coordinatesReduced: [[0,0,0]] })), /2 through 8/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [] })), /1 through 16/);
});

test('nested records enforce exact keys, indices, coefficient domains, distances, and angle geometry', () => {
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:1,forceConstant:1,equilibriumDistance:1,extra:0 }] })), /exactly/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:1,forceConstant:-0.1,equilibriumDistance:1 }] })), /forceConstant/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:1,forceConstant:100.1,equilibriumDistance:1 }] })), /forceConstant/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:1,forceConstant:1,equilibriumDistance:0.099 }] })), /equilibriumDistance/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:1,forceConstant:1,equilibriumDistance:20.1 }] })), /equilibriumDistance/);
  err(() => validateHarmonicValenceInput(makeInput({ coordinatesReduced: [[0,0,0],[0,0,0]] })), /distance/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:0,forceConstant:1,equilibriumDistance:1 }] })), /distinct/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:2,forceConstant:1,equilibriumDistance:1 }] })), /site index/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:true,j:1,forceConstant:1,equilibriumDistance:1 }] })), /site index/);
  err(() => validateHarmonicValenceInput(makeInput({ bonds: [{ i:0,j:1,forceConstant:true,equilibriumDistance:1 }] })), /forceConstant/);
  const duplicateBonds = [{ i:0,j:1,forceConstant:1,equilibriumDistance:1 },{ i:1,j:0,forceConstant:1,equilibriumDistance:1 }];
  err(() => validateHarmonicValenceInput(makeInput({ bonds: duplicateBonds })), /Duplicate or reversed/);
  const angleInput = { coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:1,equilibriumDegrees:90 }] };
  assert.doesNotThrow(() => validateHarmonicValenceInput(makeInput(angleInput)));
  err(() => validateHarmonicValenceInput(makeInput({ ...angleInput, angles: [{ i:0,center:1,j:2,forceConstant:1,equilibriumDegrees:-1 }] })), /equilibriumDegrees/);
  err(() => validateHarmonicValenceInput(makeInput({ ...angleInput, angles: [{ i:0,center:1,j:2,forceConstant:1,equilibriumDegrees:181 }] })), /equilibriumDegrees/);
  err(() => validateHarmonicValenceInput(makeInput({ ...angleInput, angles: [{ i:0,center:1,j:0,forceConstant:1,equilibriumDegrees:90 }] })), /distinct/);
  const reversedAngles = [{ i:0,center:1,j:2,forceConstant:1,equilibriumDegrees:90 },{ i:2,center:1,j:0,forceConstant:1,equilibriumDegrees:90 }];
  err(() => validateHarmonicValenceInput(makeInput({ ...angleInput, angles: reversedAngles })) , /Duplicate or end-reversed/);
  const zeroArm = { coordinatesReduced: [[0,0,0],[0,0,0],[1,0,0]], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:1,equilibriumDegrees:90 }] };
  err(() => validateHarmonicValenceInput(makeInput(zeroArm)), /arms/);
  const degenerate = { coordinatesReduced: [[-1,0,0],[0,0,0],[1,0,0]], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:1,equilibriumDegrees:90 }] };
  err(() => validateHarmonicValenceInput(makeInput(degenerate)), /strictly between/);
});


test('post-run Float32 coordinate transport matches supplied point order exactly', () => {
  const input = makeInput({ coordinatesReduced: [[0, 0, 0], [0.1, -2.25, 3.5]] });
  const snapshot = { count: 2, positions: new Float32Array([0, 0, 0, Math.fround(0.1), -2.25, 3.5]) };
  assert.equal(validateHarmonicValenceFloat32Snapshot(input, snapshot), true);
  const negativeZeroInput = makeInput({ coordinatesReduced: [[-0, 0, 0], [2, 0, 0]] });
  assert.equal(validateHarmonicValenceFloat32Snapshot(negativeZeroInput, { count: 2, positions: new Float32Array([0, 0, 0, 2, 0, 0]) }), true, 'numeric equality accepts script normalization of -0 to 0');
  err(() => validateHarmonicValenceFloat32Snapshot(input, { count: 1, positions: snapshot.positions }), /site count/);
  err(() => validateHarmonicValenceFloat32Snapshot(input, { count: 2, positions: [0, 0, 0, Math.fround(0.1), -2.25, 3.5] }), /Float32Array/);
  err(() => validateHarmonicValenceFloat32Snapshot(input, { count: 2, positions: new Float32Array([0, 0, 0, Math.fround(0.1), -2.25]) }), /wrong shape/);
  err(() => validateHarmonicValenceFloat32Snapshot(input, { count: 2, positions: new Float32Array([0, 0, 0, Math.fround(0.1), -2.25, NaN]) }), /differs from supplied/);
  err(() => validateHarmonicValenceFloat32Snapshot(input, { count: 2, positions: new Float32Array([0, 0, 0, Math.fround(0.1), -2.25, 3.25]) }), /differs from supplied/);
});


test('engine diagnostic capture is bounded, ANSI/control sanitized, and warning-safe', () => {
  const coloredError = captureHarmonicEngineErrorTail('\u001b[31mERROR:\u001b[0m bad\tvalue\u0000');
  assert.equal(coloredError, 'ERROR: bad value');
  assert.equal(captureHarmonicEngineErrorTail('WARNING: neighbor list notice'), '');
  assert.equal(captureHarmonicEngineErrorTail('ordinary progress line'), '');
  assert.equal(captureHarmonicEngineErrorTail(null), '');
  const longError = captureHarmonicEngineErrorTail(`ERROR: ${'x'.repeat(4000)}`);
  assert.equal(longError.length, 120);
  assert.ok(!/[\u0000-\u001f\u007f-\u009f\u001b]/u.test(longError));
});

test('native energy interface guard preserves values and enforces the frozen decomposition roundoff bound', () => {
  const exact = buildHarmonicValenceResult(makeInput(), { total: 0.75, bond: 0.5, angle: 0.25 });
  assert.deepEqual(exact.metrics.map(metric => metric.value), [0.75, 0.5, 0.25]);
  const tolerance = 64 * Number.EPSILON;
  const atBoundary = buildHarmonicValenceResult(makeInput(), { total: 1 + tolerance, bond: 1, angle: 0 });
  assert.equal(atBoundary.metrics[0].value, 1 + tolerance);
  const proportionalRounding = buildHarmonicValenceResult(makeInput(), { total: 1e16, bond: 1e16, angle: 1 });
  assert.deepEqual(proportionalRounding.metrics.map(metric => metric.value), [1e16, 1e16, 1]);
  err(() => buildHarmonicValenceResult(makeInput(), { total: 0.75, bond: 0.5, angle: 0 }), /agree with the bond plus angle/);
  err(() => buildHarmonicValenceResult(makeInput(), { total: 1 + 2 * tolerance, bond: 1, angle: 0 }), /agree with the bond plus angle/);
  err(() => buildHarmonicValenceResult(makeInput(), { total: Number.MAX_VALUE, bond: Number.MAX_VALUE, angle: Number.MAX_VALUE }), /energy must remain finite/);
  err(() => buildHarmonicValenceResult(makeInput(), { total: Infinity, bond: 0, angle: 0 }), /finite nonnegative/);
});

test('descriptor validation rejects nested getters and toJSON hooks without invoking them', () => {
  const counter = { calls: 0 };
  const top = makeInput();
  Object.defineProperty(top, 'name', { enumerable: true, configurable: true, get() { counter.calls += 1; return 'unsafe'; } });
  err(() => validateHarmonicValenceInput(top), /data property/);
  assert.equal(counter.calls, 0);
  const coords = makeInput();
  coords.coordinatesReduced[0] = hookedArray([0,0,0], 0, counter);
  err(() => validateHarmonicValenceInput(coords), /data property/);
  assert.equal(counter.calls, 0);
  const labels = makeInput();
  labels.siteLabels = hookedArray(['A','B'], 0, counter);
  err(() => validateHarmonicValenceInput(labels), /data property/);
  assert.equal(counter.calls, 0);
  const bond = makeInput();
  Object.defineProperty(bond.bonds[0], 'forceConstant', { enumerable: true, configurable: true, get() { counter.calls += 1; return 2; } });
  err(() => validateHarmonicValenceInput(bond), /data property/);
  assert.equal(counter.calls, 0);
  const angle = makeInput({ coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] });
  Object.defineProperty(angle.angles[0], 'equilibriumDegrees', { enumerable: true, configurable: true, get() { counter.calls += 1; return 60; } });
  err(() => validateHarmonicValenceInput(angle), /data property/);
  assert.equal(counter.calls, 0);
  for (const target of [makeInput(), makeInput().coordinatesReduced, makeInput().siteLabels, makeInput().bonds, makeInput().bonds[0]]) {
    Object.defineProperty(target, 'toJSON', { enumerable: true, configurable: true, value() { counter.calls += 1; return {}; } });
    err(() => validateHarmonicValenceInput(target), /ordinary object|exactly|extra properties/);
    assert.equal(counter.calls, 0);
  }
  const oversized = makeInput({ coordinatesReduced: new Array(9), siteLabels: new Array(9) });
  Object.defineProperty(oversized.coordinatesReduced, '0', { enumerable: true, configurable: true, get() { counter.calls += 1; return [0,0,0]; } });
  err(() => validateHarmonicValenceInput(oversized), /2 through 8/);
  assert.equal(counter.calls, 0);
  const oversizedBonds = makeInput({ bonds: new Array(13) });
  Object.defineProperty(oversizedBonds.bonds, '0', { enumerable: true, configurable: true, get() { counter.calls += 1; return {}; } });
  err(() => validateHarmonicValenceInput(oversizedBonds), /0 through 12/);
  assert.equal(counter.calls, 0);
  const oversizedAngles = makeInput({ coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], angles: new Array(13) });
  Object.defineProperty(oversizedAngles.angles, '0', { enumerable: true, configurable: true, get() { counter.calls += 1; return {}; } });
  err(() => validateHarmonicValenceInput(oversizedAngles), /0 through 12/);
  assert.equal(counter.calls, 0);
  const valid = validateHarmonicValenceInput(makeInput());
  assert.equal(valid.name, 'test-case');
  assert.equal(counter.calls, 0);
});

test('fixed command composer uses only validated numbers and static commands', () => {
  const input = makeInput({ name: 'private-name-not-script', siteLabels: ['privateA','privateB'] });
  const script = composeHarmonicValenceScript(input);
  for (const line of ['units lj','atom_style angle','boundary f f f','region box block -64 64 -64 64 -64 64 units box',
    'neighbor 2.0 nsq','comm_modify cutoff 128.0','pair_style none','bond_style harmonic','angle_style harmonic',
    'compute cvalence all pe bond angle','compute cbond all pe bond','compute cangle all pe angle',
    'thermo_modify norm no','run 1','bond_coeff 1 2 1.5','create_atoms 1 single 0 0 0 units box','create_atoms 1 single 2 0 0 units box',
    'create_bonds single/bond 1 1 2']) assert.ok(script.includes(line), line);
  assert.ok(script.indexOf('thermo_style custom') < script.indexOf('thermo_modify norm no'));
  assert.ok(!script.includes('private-name-not-script'));
  assert.ok(!script.includes('privateA'));
  assert.ok(!script.includes('pair_coeff'));
  assert.ok(!script.includes('pair_style zero'));
  assert.ok(!script.includes('minimize'));
  assert.ok(!script.includes('run 4'));
  err(() => composeHarmonicValenceScript(makeInput({ name: 'x\nquit' })), /name/);
  const noBond = composeHarmonicValenceScript(makeInput({ bonds: [], coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], angles: [{i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60}], siteLabels:['A','B','C'] }));
  assert.ok(noBond.includes('bond_coeff 1 0.0 1.0'));
  assert.ok(noBond.includes('angle_coeff 1 2 60'));
  assert.ok(noBond.includes('create_bonds single/angle 1 1 2 3 special yes'));
  assert.ok(noBond.lastIndexOf('create_bonds') < noBond.indexOf('compute cvalence'));
  const multipleAngles = composeHarmonicValenceScript(makeInput({
    bonds: [], coordinatesReduced: [[0,0,0],[1,0,0],[1,1,0],[2,1,0]], siteLabels: ['A','B','C','D'],
    angles: [{i:0,center:1,j:2,forceConstant:1,equilibriumDegrees:90},{i:1,center:2,j:3,forceConstant:1,equilibriumDegrees:90}],
  }));
  const topologyLines = multipleAngles.split('\n').filter(line => line.startsWith('create_bonds'));
  assert.deepEqual(topologyLines, [
    'create_bonds single/angle 1 1 2 3 special no',
    'create_bonds single/angle 2 2 3 4 special yes',
  ]);
  assert.equal(multipleAngles.lastIndexOf('create_bonds'), multipleAngles.lastIndexOf(topologyLines[1]));
  assert.ok(multipleAngles.lastIndexOf('create_bonds') < multipleAngles.indexOf('compute cvalence'));
  assert.ok(script.endsWith('run 1'));
  assert.ok(!script.split('\n').some(line => /^\s*fix\s+/u.test(line)), 'one static step has no time-integration fix');
  assert.ok(!script.includes('special no'));
  const baselineTopology = script.split('\n').filter(line => line.startsWith('create_bonds'));
  assert.deepEqual(baselineTopology, ['create_bonds single/bond 1 1 2']);
  assert.ok(script.lastIndexOf('create_bonds') < script.indexOf('compute cvalence'));
});

test('adapter stub returns shared-contract-valid simulated result and terminates worker', async () => {
  StubWorker.instances = [];
  const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: class extends StubWorker {
    postMessage(message) {
      this.messages.push(message);
      if (message.type === 'run') queueMicrotask(() => this.dispatch('message', {
        type: 'result', requestId: 1,
        result: buildHarmonicValenceResult(message.request, { total: 0.5, bond: 0.5, angle: 0 }),
      }));
    }
  }, runLimitMs: 1000 });
  const result = await adapter.run(makeInput());
  assert.equal(result.metrics[0].value, 0.5);
  assert.equal(StubWorker.instances.length, 1);
  assert.equal(StubWorker.instances[0].terminated, 1);
  assert.equal(StubWorker.instances[0].messages[0].type, 'run');
  assert.equal(StubWorker.instances[0].options.type, 'module');
  assert.doesNotThrow(() => validateSolverResult(result));
});

test('adapter stub handles worker result errors and worker load errors', async t => {
  await t.test('worker error message', async () => {
    StubWorker.instances = [];
    const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: class extends StubWorker {
      postMessage() { queueMicrotask(() => this.dispatch('message', { type: 'error', requestId: 1, message: 'stub failure' })); }
    } });
    await assert.rejects(adapter.run(makeInput()), /stub failure/);
    assert.equal(StubWorker.instances[0].terminated, 1);
  });
  await t.test('native worker error event', async () => {
    StubWorker.instances = [];
    const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: class extends StubWorker {
      postMessage() { queueMicrotask(() => this.dispatch('error', { message: 'load failure' })); }
    } });
    await assert.rejects(adapter.run(makeInput()), /load failure/);
    assert.equal(StubWorker.instances[0].terminated, 1);
  });
  await t.test('invalid worker result', async () => {
    StubWorker.instances = [];
    const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: class extends StubWorker {
      postMessage() { queueMicrotask(() => this.dispatch('message', { type: 'result', requestId: 1, result: { metrics: [{ label: 'x', value: NaN }] } })); }
    } });
    await assert.rejects(adapter.run(makeInput()), /finite numeric value/i);
    assert.equal(StubWorker.instances[0].terminated, 1);
  });
});

test('adapter immediately cleans up after a synchronous run postMessage failure', async () => {
  StubWorker.instances = [];
  const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: class extends StubWorker {
    postMessage(message) { this.messages.push(message); throw new Error('synchronous post failure'); }
  }, runLimitMs: 15 });
  await assert.rejects(adapter.run(makeInput()), /synchronous post failure/);
  const worker = StubWorker.instances[0];
  assert.equal(worker.terminated, 1);
  assert.deepEqual(worker.messages.map(message => message.type), ['run']);
  await wait(40);
  assert.equal(worker.terminated, 1);
  assert.deepEqual(worker.messages.map(message => message.type), ['run']);
});

test('adapter abort and timeout send cancel then terminate the stub worker', async t => {
  await t.test('abort', async () => {
    StubWorker.instances = [];
    const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: StubWorker, runLimitMs: 1000 });
    const controller = new AbortController();
    const pending = adapter.run(makeInput(), { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    await wait(270);
    assert.equal(StubWorker.instances[0].messages.at(-1).type, 'cancel');
    assert.equal(StubWorker.instances[0].terminated, 1);
  });
  await t.test('timeout', async () => {
    StubWorker.instances = [];
    const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: StubWorker, runLimitMs: 10 });
    await assert.rejects(adapter.run(makeInput()), error => error.name === 'TimeoutError');
    await wait(270);
    assert.equal(StubWorker.instances[0].messages.at(-1).type, 'cancel');
    assert.equal(StubWorker.instances[0].terminated, 1);
  });
  await t.test('already aborted before worker creation', async () => {
    StubWorker.instances = [];
    const adapter = createLammpsHarmonicValenceAdapterForTest({ WorkerClass: StubWorker });
    const controller = new AbortController(); controller.abort();
    await assert.rejects(adapter.run(makeInput(), { signal: controller.signal }), error => error.name === 'AbortError');
    assert.equal(StubWorker.instances.length, 0);
  });
});

test('worker source is reviewed as text only and retains pinned local-client boundary', () => {
  const workerText = readFileSync(new URL('../dataviewer/solvers/adapters/lammps-harmonic-valence-worker.mjs', import.meta.url), 'utf8');
  const contractText = readFileSync(new URL('../dataviewer/solvers/adapters/lammps-harmonic-valence-contract.mjs', import.meta.url), 'utf8');
  assert.ok(workerText.includes("../../../assets/solvers/lammps-js-1.6.2-c6e5499/engine/client.js"));
  assert.ok(workerText.includes("../../../assets/solvers/lammps-js-1.6.2-c6e5499/engine/worker.js"));
  assert.ok(workerText.includes("computeScalars: ['cvalence', 'cbond', 'cangle']"));
  assert.ok(workerText.includes('validateHarmonicValenceFloat32Snapshot(request, coordinateSnapshot)'));
  assert.ok(workerText.includes('captureHarmonicEngineErrorTail(line)'));
  assert.ok(workerText.indexOf('if (!energies)') < workerText.indexOf('client.syncParticles({ copy: true })'), 'missing callback diagnostics precede coordinate synchronization');
  assert.ok(workerText.includes('callbacks=${callbackCount}'));
  assert.ok(workerText.includes('finiteKeysSeen='));
  assert.ok(workerText.includes("engineError=${engineErrorTail || 'none'}"));
  assert.ok(workerText.includes('client.syncParticles({ copy: true })'));
  assert.ok(!workerText.includes('run 0 did not return'));
  assert.ok(workerText.includes('10_000'));
  assert.ok(contractText.includes('return normalized.slice(-120)'));
  assert.ok(!workerText.includes("'minimize"));
  assert.ok(!workerText.includes("'run 4"));
  assert.ok(!workerText.includes('reference.json'));
  assert.ok(!workerText.includes('analytic'));
  // This test reads worker text only; it never imports or evaluates the worker or native client.
});

test('dispatcher preserves exact LJ delegation and routes the distinct harmonic schema without a mode field', async () => {
  const calls = [];
  const dispatcher = createLammpsDispatcherForTest({ lj: { run(input, options) { calls.push(['lj', input, options]); return Promise.resolve('lj'); } }, harmonic: { run(input, options) { calls.push(['harmonic', input, options]); return Promise.resolve('harmonic'); } } });
  const lj = { initialDistance: 1.5, epsilon: 1, sigma: 1, cutoff: 2.5, maxIterations: 1000 };
  const harmonic = makeInput();
  assert.equal(await dispatcher.run(lj, { signal: null }), 'lj');
  assert.equal(await dispatcher.run(harmonic, { signal: null }), 'harmonic');
  assert.deepEqual(calls.map(item => item[0]), ['lj', 'harmonic']);
  assert.equal(calls[0][1], lj);
  assert.equal(calls[1][1], harmonic);
  assert.equal(await dispatcher.run({ ...harmonic, mode: 'harmonic' }).catch(error => error.name), 'TypeError');
  let getterCalls = 0;
  const unsafe = { ...harmonic };
  Object.defineProperty(unsafe, 'name', { enumerable: true, get() { getterCalls += 1; return 'unsafe'; } });
  const getter = Object.getOwnPropertyDescriptor(unsafe, 'name').get;
  assert.equal(getter.call(unsafe), 'unsafe');
  const getterPositiveControlCalls = getterCalls; getterCalls = 0;
  assert.equal(await dispatcher.run(unsafe).catch(error => error.name), 'TypeError');
  assert.equal(getterCalls, 0);
  assert.equal(getterPositiveControlCalls, 1);
});


test('release asset versioner versions the literal harmonic worker URL in a scratch copy', () => {
  const stageRoot = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
  const scratch = mkdtempSync(path.join(stageRoot, 'versioner-test-'));
  assert.ok(scratch.startsWith(stageRoot + path.sep), 'scratch directory remains under the V4 staging root');
  try {
    const adapterBytes = readFileSync(new URL('../dataviewer/solvers/adapters/lammps-harmonic-valence-adapter.mjs', import.meta.url));
    writeFileSync(path.join(scratch, 'lammps-harmonic-valence-adapter.mjs'), adapterBytes, { flag: 'wx' });
    const commit = 'a'.repeat(40);
    versionDataViewerAssets(scratch, commit);
    const versioned = readFileSync(path.join(scratch, 'lammps-harmonic-valence-adapter.mjs'), 'utf8');
    assert.ok(versioned.includes(`new URL('./lammps-harmonic-valence-worker.mjs?v=${commit}', import.meta.url)`));
    assert.ok(!versioned.includes('WORKER_URL'));
  } finally {
    const resolved = path.resolve(scratch);
    assert.ok(resolved.startsWith(stageRoot + path.sep), 'cleanup target remains inside the V4 staging root');
    rmSync(resolved, { recursive: true, force: true });
  }
});
