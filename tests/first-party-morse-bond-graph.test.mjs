import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { createFirstPartyMorseBondGraphAdapterForTest } from '../dataviewer/solvers/adapters/first-party-morse-bond-graph-adapter.mjs';
import { calculateFirstPartyMorseBondGraph } from '../dataviewer/solvers/adapters/first-party-morse-bond-graph-core.mjs';
import { validateFirstPartyMorseBondGraphInput } from '../dataviewer/solvers/adapters/first-party-morse-bond-graph-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-morse-bond-graph-reference.json', import.meta.url));
const fixtureSha256 = createHash('sha256').update(fixtureBytes).digest('hex');
const reference = JSON.parse(fixtureBytes.toString('utf8'));
const originalSelfDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'self');
let workerMessageHandler;
let activeStubWorker;
const strayWorkerMessages = [];
const selfShim = {
  addEventListener(type, listener) {
    if (type === 'message') workerMessageHandler = listener;
  },
  postMessage(message) {
    if (activeStubWorker) activeStubWorker.emit('message', message);
    else strayWorkerMessages.push(message);
  },
};
Object.defineProperty(globalThis, 'self', {
  configurable: true, enumerable: true, writable: true, value: selfShim,
});
await import('../dataviewer/solvers/adapters/first-party-morse-bond-graph-worker.mjs?node-unit=1');
after(() => {
  if (originalSelfDescriptor) Object.defineProperty(globalThis, 'self', originalSelfDescriptor);
  else delete globalThis.self;
});

class StubModuleWorker {
  static mode = 'respond';
  static last = null;
  static onConstruct = null;

  constructor(url, options) {
    if (StubModuleWorker.mode === 'construct-failure') throw new Error('mock construction failure');
    this.url = url;
    this.options = options;
    this.listeners = new Map();
    this.terminated = false;
    StubModuleWorker.last = this;
    if (StubModuleWorker.mode === 'construct-abort') StubModuleWorker.onConstruct?.(this);
  }

  addEventListener(type, listener) {
    if (StubModuleWorker.mode === 'setup-failure') throw new Error('mock listener setup failure');
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type, payload) {
    const event = type === 'message'
      ? { type, data: payload }
      : { type, message: payload?.message || '', data: payload };
    for (const listener of this.listeners.get(type) || []) listener(event);
  }

  postMessage(message) {
    const mode = StubModuleWorker.mode;
    if (mode === 'post-failure') throw new Error('mock postMessage failure '.repeat(80));
    if (mode === 'silent') return;
    queueMicrotask(() => {
      if (mode === 'worker-error') { this.emit('error', { message: 'mock load error' }); return; }
      if (mode === 'message-error') { this.emit('messageerror', {}); return; }
      if (mode === 'worker-code-error') {
        this.emit('message', { type: 'error', requestId: 1, code: 'UNEXPECTED', message: 'mock worker code error' });
        return;
      }
      if (mode === 'worker-input-error') {
        this.emit('message', { type: 'error', requestId: 1,
          code: 'FIRST_PARTY_MORSE_BOND_GRAPH_INPUT_OR_MODEL_REJECTED', message: 'invalid graph input' });
        return;
      }
      if (mode === 'invalid-result') {
        this.emit('message', { type: 'result', requestId: 1, result: { metrics: [{ label: '', value: 1 }] } });
        return;
      }
      activeStubWorker = this;
      try { workerMessageHandler({ data: message }); }
      finally { activeStubWorker = null; }
    });
  }

  terminate() { this.terminated = true; }
}

function inputFrom(referenceCase) { return structuredClone(referenceCase.input); }

function resultFor(input) {
  return validateSolverResult(calculateFirstPartyMorseBondGraph(input));
}

function assertWithinTolerance(actual, expected, tolerance) {
  const allowance = tolerance.absolute + tolerance.relative * Math.abs(expected);
  assert.ok(Number.isFinite(actual), `expected finite actual number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= allowance,
    `actual ${actual} differs from expected ${expected} by more than ${allowance}`);
}

function metricValue(result, label) {
  const metric = result.metrics.find(item => item.label === label);
  assert.ok(metric, `missing metric ${label}`);
  return metric.value;
}

function cloneInput(input) { return structuredClone(input); }

function translate(points, offset) {
  return points.map(point => point.map((value, axis) => value + offset[axis]));
}

function rotateZ90(points) {
  return points.map(([x, y, z]) => [-y, x, z]);
}

test('frozen reference, copied fixture bytes and unchanged shared result contract retain exact pins', () => {
  assert.equal(fixtureBytes.length, 60_236);
  assert.equal(fixtureSha256, '54b79e005231f84fe0c23318bedf4a9d75123f3decde31e34d87ec56ffbbbc4c');
  assert.equal(fixtureBytes.includes(0x0d), false, 'fixture must retain LF-only bytes');
  assert.equal(reference.cases.length, 4);
  assert.deepEqual(reference.countSummary.metricsPerCase, [21, 21, 21, 31]);
  assert.equal(reference.countSummary.metricValuesPerActorPhase, 94);
  assert.equal(reference.countSummary.coordinateComponentsPerActorPhase, 27);
  assert.equal(reference.countSummary.combinedScalarReferencesPerActorPhase, 121);
  assert.equal(reference.countSummary.conditionalComparisonsBothActorsBothPhases, 484);
  const sharedBytes = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url));
  assert.equal(sharedBytes.length, 11_381);
  assert.equal(createHash('sha256').update(sharedBytes).digest('hex'),
    '917293a43fc03c7a274efc9cebfe5cabcda2eca5d3266e7f4b8c63edfcad7153');
});

for (const referenceCase of reference.cases) {
  test(`all frozen metric labels, units, values and centered points match: ${referenceCase.id}`, () => {
    const result = resultFor(inputFrom(referenceCase));
    const expectedMetrics = referenceCase.metricsInContractOrder;
    assert.equal(result.metrics.length, expectedMetrics.length);
    for (let index = 0; index < expectedMetrics.length; index += 1) {
      const expected = expectedMetrics[index];
      const actual = result.metrics[index];
      assert.equal(actual.label, expected.label);
      assert.equal(actual.units, expected.unit);
      assertWithinTolerance(actual.value, expected.expected, expected.tolerance);
    }
    const centered = referenceCase.centeredCoordinates;
    assert.equal(result.structure, null);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, centered.length);
    assert.deepEqual(result.network.nodeLabels, centered.map(site => site.siteLabel));
    assert.deepEqual(result.network.edges, referenceCase.edgesInInputOrder.map(edge => edge.inputEndpointsZeroBased));
    assert.equal(result.network.nodeValues, null);
    assert.equal(result.network.nodeValueMeaning, '');
    for (let site = 0; site < centered.length; site += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        assertWithinTolerance(result.network.nodeCoordinatesAngstrom[site][axis],
          centered[site].components[axis].expected, centered[site].tolerance);
      }
    }
    assert.match(result.network.coordinatesMeaning, /arithmetic mean of all supplied sites for display only/u);
    assert.match(result.network.edgeMeaning, /no inferred chemical connectivity/u);
    assert.match(result.provenance.energyConvention, /equilibrium energy is 0/u);
    assert.match(result.provenance.scope, /Static supplied-graph energy and analytical forces/u);
    assert.equal(result.metrics.length, 10 + 4 * referenceCase.input.siteLabels.length + 3 * referenceCase.input.bonds.length);
  });
}

test('equilibrium, stretched attraction, compressed repulsion and separate central finite difference', () => {
  const equilibrium = resultFor(inputFrom(reference.cases[0]));
  assert.equal(metricValue(equilibrium, 'Total Morse bond energy'), 0);
  assert.deepEqual(equilibrium.metrics.slice(6, 9).map(item => item.value), [0, 0, 0]);
  assert.equal(metricValue(equilibrium, 'Force at A, X'), 0);

  const stretched = resultFor(inputFrom(reference.cases[1]));
  const stretchedForce = metricValue(stretched, 'Force at A, X');
  assert.ok(stretchedForce > 0, 'stretched left site is attracted toward the right site');
  assert.ok(metricValue(stretched, 'Bond 1 radial derivative') > 0);

  const compressedInput = inputFrom(reference.cases[2]);
  const compressed = resultFor(compressedInput);
  const compressedForce = metricValue(compressed, 'Force at A, X');
  assert.ok(compressedForce < 0, 'compressed left site is repelled away from the right site');
  assert.ok(metricValue(compressed, 'Bond 1 radial derivative') < 0);

  const checkFiniteDifference = (sourceInput, siteIndex, axisIndex) => {
    const source = resultFor(sourceInput);
    const label = sourceInput.siteLabels[siteIndex];
    const axisName = ['X', 'Y', 'Z'][axisIndex];
    const force = metricValue(source, `Force at ${label}, ${axisName}`);
    const h = 1e-5;
    const plus = cloneInput(sourceInput);
    const minus = cloneInput(sourceInput);
    plus.coordinatesAngstrom[siteIndex][axisIndex] += h;
    minus.coordinatesAngstrom[siteIndex][axisIndex] -= h;
    const derivative = (metricValue(resultFor(plus), 'Total Morse bond energy')
      - metricValue(resultFor(minus), 'Total Morse bond energy')) / (2 * h);
    const gradientForceError = Math.abs(force + derivative);
    assert.ok(gradientForceError <= 1e-7 + 1e-6 * Math.abs(force),
      `force for ${label}, ${axisName} must match the negative energy gradient within the separate finite-difference control bound; error=${gradientForceError}`);
  };
  checkFiniteDifference(compressedInput, 0, 0);
  checkFiniteDifference(inputFrom(reference.cases[1]), 0, 0);
  const triangleInput = inputFrom(reference.cases[3]);
  for (let siteIndex = 0; siteIndex < triangleInput.siteLabels.length; siteIndex += 1) {
    for (let axisIndex = 0; axisIndex < 3; axisIndex += 1) {
      checkFiniteDifference(triangleInput, siteIndex, axisIndex);
    }
  }
});

test('translation, proper rotation, site permutation, edge ordering and D scaling retain their mathematical relations', () => {
  const baseInput = inputFrom(reference.cases[3]);
  const base = resultFor(baseInput);
  const translatedInput = cloneInput(baseInput);
  translatedInput.coordinatesAngstrom = translate(translatedInput.coordinatesAngstrom, [7, -3, 5]);
  const translated = resultFor(translatedInput);
  assert.equal(metricValue(translated, 'Total Morse bond energy'), metricValue(base, 'Total Morse bond energy'));
  assert.deepEqual(translated.metrics.slice(10, 22).map(item => item.value), base.metrics.slice(10, 22).map(item => item.value));
  assert.deepEqual(translated.network.nodeCoordinatesAngstrom, base.network.nodeCoordinatesAngstrom);

  const rotatedInput = cloneInput(baseInput);
  rotatedInput.coordinatesAngstrom = rotateZ90(rotatedInput.coordinatesAngstrom);
  const rotated = resultFor(rotatedInput);
  assert.equal(metricValue(rotated, 'Total Morse bond energy'), metricValue(base, 'Total Morse bond energy'));
  for (let site = 0; site < baseInput.siteLabels.length; site += 1) {
    const label = baseInput.siteLabels[site];
    const force = ['X', 'Y', 'Z'].map(axis => metricValue(base, `Force at ${label}, ${axis}`));
    const rotatedForce = ['X', 'Y', 'Z'].map(axis => metricValue(rotated, `Force at ${label}, ${axis}`));
    assert.deepEqual(rotatedForce, [-force[1], force[0], force[2]]);
  }

  const order = [2, 0, 1];
  const oldToNew = new Map(order.map((oldIndex, newIndex) => [oldIndex, newIndex]));
  const permutedInput = cloneInput(baseInput);
  permutedInput.coordinatesAngstrom = order.map(index => baseInput.coordinatesAngstrom[index]);
  permutedInput.siteLabels = order.map(index => baseInput.siteLabels[index]);
  permutedInput.bonds = baseInput.bonds.map(([a, b]) => [oldToNew.get(a), oldToNew.get(b)]);
  const permuted = resultFor(permutedInput);
  assert.equal(metricValue(permuted, 'Total Morse bond energy'), metricValue(base, 'Total Morse bond energy'));
  for (const label of baseInput.siteLabels) {
    for (const axis of ['X', 'Y', 'Z']) {
      assert.equal(metricValue(permuted, `Force at ${label}, ${axis}`), metricValue(base, `Force at ${label}, ${axis}`));
    }
  }

  const reorderedInput = cloneInput(baseInput);
  reorderedInput.bonds.reverse();
  const reordered = resultFor(reorderedInput);
  assertWithinTolerance(metricValue(reordered, 'Total Morse bond energy'),
    metricValue(base, 'Total Morse bond energy'), { absolute: 1e-13, relative: 1e-13 });
  assert.deepEqual(reordered.network.edges, reorderedInput.bonds.map(([a, b]) => [Math.min(a, b), Math.max(a, b)]));

  const doubledInput = cloneInput(baseInput);
  doubledInput.dissociationEnergyKjMol *= 2;
  const doubled = resultFor(doubledInput);
  assert.equal(metricValue(doubled, 'Total Morse bond energy'), 2 * metricValue(base, 'Total Morse bond energy'));
  for (const label of baseInput.siteLabels) {
    for (const axis of ['X', 'Y', 'Z']) {
      assert.equal(metricValue(doubled, `Force at ${label}, ${axis}`), 2 * metricValue(base, `Force at ${label}, ${axis}`));
    }
  }
});

test('canonical copied edge order, disconnected sites and unbonded coincident sites have no implicit interactions', () => {
  const reversed = inputFrom(reference.cases[1]);
  reversed.bonds = [[1, 0]];
  const validated = validateFirstPartyMorseBondGraphInput(reversed);
  assert.deepEqual(validated.bonds, [[0, 1]]);
  assert.notEqual(validated, reversed);
  assert.equal(validateFirstPartyMorseBondGraphInput(validated).bonds[0][0], 0);

  const input = {
    name: 'disconnected-sites',
    coordinatesAngstrom: [[0, 0, 0], [3, 0, 0], [5, 0, 0], [5, 0, 0]],
    siteLabels: ['A', 'B', 'C', 'D'], bonds: [[0, 1]],
    dissociationEnergyKjMol: 2, rangeInverseAngstrom: 1, equilibriumDistanceAngstrom: 2,
  };
  const result = resultFor(input);
  assert.equal(result.metrics.length, 29);
  assert.deepEqual(['C', 'D'].flatMap(label => ['X', 'Y', 'Z'].map(axis => metricValue(result, `Force at ${label}, ${axis}`))),
    [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(result.network.edges, [[0, 1]]);
  assert.equal(result.network.nodeValues, null);
});

test('inclusive numeric endpoints, exact exponent limits, minimum bond length and maximum result shape are bounded', () => {
  const inclusive = inputFrom(reference.cases[0]);
  inclusive.dissociationEnergyKjMol = 0.1;
  inclusive.rangeInverseAngstrom = 0.1;
  inclusive.equilibriumDistanceAngstrom = 0.1;
  inclusive.coordinatesAngstrom = [[-0.05, 0, 0], [0.05, 0, 0]];
  assert.equal(validateFirstPartyMorseBondGraphInput(inclusive).dissociationEnergyKjMol, 0.1);

  const lowerExponent = {
    name: 'x-min', coordinatesAngstrom: [[-0.25, 0, 0], [0.25, 0, 0]], siteLabels: ['A', 'B'],
    bonds: [[0, 1]], dissociationEnergyKjMol: 2, rangeInverseAngstrom: 4, equilibriumDistanceAngstrom: 2.5,
  };
  const upperExponent = {
    ...lowerExponent, name: 'x-max', coordinatesAngstrom: [[-6, 0, 0], [6, 0, 0]],
    rangeInverseAngstrom: 4, equilibriumDistanceAngstrom: 2,
  };
  assert.equal(validateFirstPartyMorseBondGraphInput(lowerExponent).bonds.length, 1);
  assert.equal(validateFirstPartyMorseBondGraphInput(upperExponent).bonds.length, 1);

  const minimumBond = { ...inclusive, name: 'min-bond', coordinatesAngstrom: [[0, 0, 0], [0.1, 0, 0]] };
  assert.equal(validateFirstPartyMorseBondGraphInput(minimumBond).bonds.length, 1);
  const maximumCoordinate = { ...inclusive, name: 'max-coordinate', coordinatesAngstrom: [[-20, 0, 0], [20, 0, 0]] };
  assert.equal(validateFirstPartyMorseBondGraphInput(maximumCoordinate).coordinatesAngstrom[1][0], 20);
  const maximumParameters = { ...inclusive, name: 'max-parameters', coordinatesAngstrom: [[-1.5, 0, 0], [1.5, 0, 0]],
    dissociationEnergyKjMol: 100, rangeInverseAngstrom: 4, equilibriumDistanceAngstrom: 5 };
  assert.equal(validateFirstPartyMorseBondGraphInput(maximumParameters).dissociationEnergyKjMol, 100);
  const longestLabels = { ...inclusive, name: 'long-labels', siteLabels: ['A'.repeat(20), 'B'.repeat(20)] };
  assert.equal(validateFirstPartyMorseBondGraphInput(longestLabels).siteLabels[0].length, 20);

  const maxCoordinates = Array.from({ length: 16 }, (_, index) => [index, 0, 0]);
  const maxBonds = [];
  for (let index = 0; index < 15; index += 1) maxBonds.push([index, index + 1]);
  for (let first = 0; first < 16 && maxBonds.length < 24; first += 1) {
    for (let second = first + 2; second < 16 && maxBonds.length < 24; second += 1) maxBonds.push([first, second]);
  }
  const maximum = resultFor({ name: 'maximum-shape', coordinatesAngstrom: maxCoordinates,
    siteLabels: Array.from({ length: 16 }, (_, index) => `S${index}`), bonds: maxBonds,
    dissociationEnergyKjMol: 2, rangeInverseAngstrom: 0.1, equilibriumDistanceAngstrom: 0.1 });
  assert.equal(maxBonds.length, 24);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({
    name: 'too-many-edges', coordinatesAngstrom: maxCoordinates,
    siteLabels: Array.from({ length: 16 }, (_, index) => `S${index}`),
    bonds: [...maxBonds, [0, 15]], dissociationEnergyKjMol: 2,
    rangeInverseAngstrom: 0.1, equilibriumDistanceAngstrom: 0.1,
  }), /1-24 explicit edges/u);
  assert.equal(maximum.metrics.length, 146);
  assert.equal(maximum.network.nodeCoordinatesAngstrom.length, 16);
  assert.equal(maximum.network.edges.length, 24);
  assert.ok(maximum.metrics.every(item => Number.isFinite(item.value)));
});

test('contract rejects malformed fields, bounds, duplicates, labels and malformed array structure', () => {
  const base = inputFrom(reference.cases[0]);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, extra: true }), /must contain exactly/u);
  const missing = { ...base }; delete missing.siteLabels;
  assert.throws(() => validateFirstPartyMorseBondGraphInput(missing), TypeError);
  const inherited = Object.assign(Object.create({ inherited: true }), base);
  assert.throws(() => validateFirstPartyMorseBondGraphInput(inherited), /plain JSON object/u);
  const nullPrototype = Object.assign(Object.create(null), base);
  assert.equal(validateFirstPartyMorseBondGraphInput(nullPrototype).siteLabels.length, 2);
  const symbolKey = { ...base, [Symbol('extra')]: true };
  assert.throws(() => validateFirstPartyMorseBondGraphInput(symbolKey), /must contain exactly/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, name: 'name\n' }), /name must/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, siteLabels: ['A\n', 'B'] }), /compact/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, name: 'a'.repeat(49) }), /name must/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: [[0, 0, 0]] }), /2-16 sites/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: Array.from({ length: 17 }, (_, i) => [i, 0, 0]) }), /2-16 sites/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: [[true, 0, 0], [1, 0, 0]] }), /finite triples/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: [[NaN, 0, 0], [1, 0, 0]] }), /finite triples/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: [[20.001, 0, 0], [1, 0, 0]] }), /within \+\/-20/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, siteLabels: ['A', 'A'] }), /labels must be unique/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, bonds: [] }), /1-24 explicit edges/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, bonds: [[0, 0]] }), /indices must be distinct/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, bonds: [[0, 2]] }), /within the supplied site list/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, bonds: [[0, 1], [1, 0]] }), /unique regardless/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: [[0, 0, 0], [0.099, 0, 0]] }), /at least 0.1 Angstrom/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, dissociationEnergyKjMol: 100.001 }), /dissociationEnergyKjMol/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, rangeInverseAngstrom: 4.001 }), /rangeInverseAngstrom/u);
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, equilibriumDistanceAngstrom: 5.001 }), /equilibriumDistanceAngstrom/u);
  const belowMinX = { ...base, coordinatesAngstrom: [[-0.249999, 0, 0], [0.249999, 0, 0]], rangeInverseAngstrom: 4, equilibriumDistanceAngstrom: 2.5 };
  assert.throws(() => validateFirstPartyMorseBondGraphInput(belowMinX), /exponent x must be within/u);
  const aboveMaxX = { ...base, coordinatesAngstrom: [[-6.000001, 0, 0], [6.000001, 0, 0]], rangeInverseAngstrom: 4, equilibriumDistanceAngstrom: 2 };
  assert.throws(() => validateFirstPartyMorseBondGraphInput(aboveMaxX), /exponent x must be within/u);
  const sparse = [[0, 0, 0], new Array(3)];
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: sparse }), /dense/u);
  const extraArrayKey = [[0, 0, 0], [2, 0, 0]];
  extraArrayKey.extra = true;
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: extraArrayKey }), /dense/u);
  const customArrayPrototype = [[0, 0, 0], [2, 0, 0]];
  Object.setPrototypeOf(customArrayPrototype, Object.create(Array.prototype));
  assert.throws(() => validateFirstPartyMorseBondGraphInput({ ...base, coordinatesAngstrom: customArrayPrototype }), /dense/u);
});

test('input snapshot avoids getters, coercion, iterators and caller toJSON hooks', () => {
  const base = inputFrom(reference.cases[0]);
  let calls = 0;
  const accessor = { ...base };
  Object.defineProperty(accessor, 'name', { enumerable: true, get() { calls += 1; return 'getter'; } });
  assert.throws(() => validateFirstPartyMorseBondGraphInput(accessor), /data properties/u);
  assert.equal(calls, 0);
  const topToJSON = { ...base, toJSON() { calls += 1; return this; } };
  assert.throws(() => validateFirstPartyMorseBondGraphInput(topToJSON), /must contain exactly/u);
  assert.equal(calls, 0);

  const nestedAccessor = cloneInput(base);
  Object.defineProperty(nestedAccessor.coordinatesAngstrom[0], '0', {
    enumerable: true, configurable: true, get() { calls += 1; return 0; },
  });
  assert.throws(() => validateFirstPartyMorseBondGraphInput(nestedAccessor), /dense triples/u);
  assert.equal(calls, 0);

  for (const key of ['coordinatesAngstrom', 'siteLabels', 'bonds']) {
    const hooked = cloneInput(base);
    Object.defineProperty(hooked[key], 'toJSON', { configurable: true, value() { calls += 1; return this; } });
    assert.throws(() => validateFirstPartyMorseBondGraphInput(hooked));
  }
  const rowHooked = cloneInput(base);
  Object.defineProperty(rowHooked.coordinatesAngstrom[0], 'toJSON', { configurable: true,
    value() { calls += 1; return this; } });
  assert.throws(() => validateFirstPartyMorseBondGraphInput(rowHooked));
  const iteratorHooked = cloneInput(base);
  Object.defineProperty(iteratorHooked.siteLabels, Symbol.iterator, { configurable: true,
    value() { calls += 1; return [][Symbol.iterator](); } });
  assert.throws(() => validateFirstPartyMorseBondGraphInput(iteratorHooked));
  const coercion = cloneInput(base);
  coercion.dissociationEnergyKjMol = { valueOf() { calls += 1; return 2; } };
  assert.throws(() => validateFirstPartyMorseBondGraphInput(coercion), /dissociationEnergyKjMol/u);
  assert.equal(calls, 0);

  const sanitized = validateFirstPartyMorseBondGraphInput(base);
  assert.notEqual(sanitized, base);
  assert.notEqual(sanitized.coordinatesAngstrom, base.coordinatesAngstrom);
  assert.deepEqual(validateFirstPartyMorseBondGraphInput(sanitized), sanitized);
  assert.equal(resultFor(sanitized).metrics.length, 21);
});

test('mocked worker ignores unrelated requests and classifies malformed input without executing external code', () => {
  const before = strayWorkerMessages.length;
  workerMessageHandler({ data: { type: 'skip', requestId: 1, input: {} } });
  workerMessageHandler({ data: { type: 'run', requestId: 2, input: {} } });
  assert.equal(strayWorkerMessages.length, before);
  workerMessageHandler({ data: { type: 'run', requestId: 1, input: {} } });
  assert.equal(strayWorkerMessages.length, before + 1);
  assert.equal(strayWorkerMessages.at(-1).type, 'error');
  assert.equal(strayWorkerMessages.at(-1).code, 'FIRST_PARTY_MORSE_BOND_GRAPH_INPUT_OR_MODEL_REJECTED');
  assert.ok(strayWorkerMessages.at(-1).message.length <= 240);
});

test('module adapter validates the worker result and terminates its disposable worker', async () => {
  StubModuleWorker.mode = 'respond';
  const adapter = createFirstPartyMorseBondGraphAdapterForTest({ WorkerClass: StubModuleWorker });
  const result = await adapter.run(inputFrom(reference.cases[0]));
  assert.equal(result.metrics[5].value, 0);
  assert.equal(StubModuleWorker.last.options.type, 'module');
  assert.equal(StubModuleWorker.last.options.name, 'first-party-morse-bond-graph-v1');
  assert.equal(StubModuleWorker.last.terminated, true);
});

test('adapter abort, pre-abort and timer timeout each settle and terminate the worker', async () => {
  const adapter = createFirstPartyMorseBondGraphAdapterForTest({ WorkerClass: StubModuleWorker, runLimitMs: 10 });
  StubModuleWorker.mode = 'silent';
  const controller = new AbortController();
  const pending = adapter.run(inputFrom(reference.cases[0]), { signal: controller.signal });
  const worker = StubModuleWorker.last;
  controller.abort();
  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.equal(worker.terminated, true);

  const preAborted = new AbortController(); preAborted.abort();
  const before = StubModuleWorker.last;
  await assert.rejects(adapter.run(inputFrom(reference.cases[0]), { signal: preAborted.signal }),
    error => error.name === 'AbortError');
  assert.equal(StubModuleWorker.last, before);

  const constructorAbort = new AbortController();
  StubModuleWorker.mode = 'construct-abort';
  StubModuleWorker.onConstruct = () => constructorAbort.abort();
  const constructorPending = adapter.run(inputFrom(reference.cases[0]), { signal: constructorAbort.signal });
  const constructorWorker = StubModuleWorker.last;
  StubModuleWorker.onConstruct = null;
  await assert.rejects(constructorPending, error => error.name === 'AbortError');
  assert.equal(constructorWorker.terminated, true);

  StubModuleWorker.mode = 'silent';
  const timeoutAdapter = createFirstPartyMorseBondGraphAdapterForTest({ WorkerClass: StubModuleWorker, runLimitMs: 10 });
  const timeoutPending = timeoutAdapter.run(inputFrom(reference.cases[0]));
  const timeoutWorker = StubModuleWorker.last;
  await assert.rejects(timeoutPending, error => error.name === 'TimeoutError'
    && /30 second limit/u.test(error.message));
  assert.equal(timeoutWorker.terminated, true);
});

test('adapter classifies worker load, worker message, worker code and invalid result failures', async () => {
  const adapter = createFirstPartyMorseBondGraphAdapterForTest({ WorkerClass: StubModuleWorker, runLimitMs: 100 });
  const lastBeforeConstruction = StubModuleWorker.last;
  StubModuleWorker.mode = 'construct-failure';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), error => {
    assert.match(error.message, /FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED \(worker-load\)/u);
    assert.ok(error.message.length <= 240);
    return true;
  });
  assert.equal(StubModuleWorker.last, lastBeforeConstruction);

  StubModuleWorker.mode = 'setup-failure';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), error => {
    assert.match(error.message, /FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED \(worker-setup\)/u);
    assert.ok(error.message.length <= 240);
    return true;
  });
  assert.equal(StubModuleWorker.last.terminated, true);

  StubModuleWorker.mode = 'post-failure';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), error => {
    assert.match(error.message, /FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED \(worker-post\)/u);
    assert.ok(error.message.length <= 240);
    return true;
  });
  assert.equal(StubModuleWorker.last.terminated, true);

  StubModuleWorker.mode = 'worker-error';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), /FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED \(worker-load\)/u);
  assert.equal(StubModuleWorker.last.terminated, true);

  StubModuleWorker.mode = 'message-error';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), /FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED \(worker-message\)/u);
  assert.equal(StubModuleWorker.last.terminated, true);

  StubModuleWorker.mode = 'worker-code-error';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), error => {
    assert.match(error.message, /FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED \(calculation\)/u);
    assert.ok(error.message.length <= 240);
    return true;
  });
  assert.equal(StubModuleWorker.last.terminated, true);

  StubModuleWorker.mode = 'worker-input-error';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), error => {
    const code = 'FIRST_PARTY_MORSE_BOND_GRAPH_INPUT_OR_MODEL_REJECTED';
    assert.match(error.message, new RegExp(`${code} \\(calculation\\)`));
    assert.equal(error.message.split(code).length - 1, 1);
    assert.ok(error.message.length <= 240);
    return true;
  });
  assert.equal(StubModuleWorker.last.terminated, true);

  StubModuleWorker.mode = 'invalid-result';
  await assert.rejects(adapter.run(inputFrom(reference.cases[0])), /Metric 1 label must be non-empty text/u);
  assert.equal(StubModuleWorker.last.terminated, true);
  StubModuleWorker.mode = 'respond';
});
