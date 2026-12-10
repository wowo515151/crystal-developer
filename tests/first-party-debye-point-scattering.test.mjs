import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { firstPartyDebyeDecompositionRows, runFirstPartyDebyePointScattering } from '../dataviewer/solvers/adapters/first-party-debye-point-scattering-adapter.mjs';
import { calculateFirstPartyDebyePointScattering } from '../dataviewer/solvers/adapters/first-party-debye-point-scattering-core.mjs';
import { validateFirstPartyDebyePointScatteringInput } from '../dataviewer/solvers/adapters/first-party-debye-point-scattering-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-debye-point-scattering-reference.json', import.meta.url));
const reference = JSON.parse(fixtureBytes.toString('utf8'));
const qFixtureBytes = readFileSync(new URL('./fixtures/first-party-debye-q-response-reference.json', import.meta.url));
const qReference = JSON.parse(qFixtureBytes.toString('utf8'));
const originalSelfDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'self');
let workerMessageHandler;
let activeStubWorker;
const strayWorkerMessages = [];
const selfShim = {
  addEventListener(type, listener) {
    if (type === 'message') workerMessageHandler = listener;
  },
  postMessage(message) {
    if (!activeStubWorker) { strayWorkerMessages.push(message); return; }
    let delivered = message;
    if (StubModuleWorker.mode === 'missing-self' && message?.type === 'result') {
      delivered = structuredClone(message);
      const qCount = activeStubWorker.lastInput.qValuesReduced.length;
      delivered.result.metrics.splice(2 + qCount, 1);
    } else if (StubModuleWorker.mode === 'wrong-q-contribution-label' && message?.type === 'result') {
      delivered = structuredClone(message);
      const qCount = activeStubWorker.lastInput.qValuesReduced.length;
      delivered.result.metrics[3 + qCount].label = 'Pair interference at q=999';
    } else if (StubModuleWorker.mode === 'wrong-point-scene' && message?.type === 'result') {
      delivered = structuredClone(message);
      delivered.result.network.nodeCoordinatesAngstrom[0][0] += 0.25;
    } else if (StubModuleWorker.mode === 'coherent-wrong-weights' && message?.type === 'result') {
      const wrongInput = structuredClone(activeStubWorker.lastInput);
      wrongInput.weightsReduced = wrongInput.weightsReduced.map(value => value * 0.5);
      delivered = { ...message, result: calculateFirstPartyDebyePointScattering(wrongInput) };
    } else if (StubModuleWorker.mode === 'coherent-wrong-q-grid' && message?.type === 'result') {
      const wrongInput = structuredClone(activeStubWorker.lastInput);
      wrongInput.qValuesReduced[1] = 0.25;
      delivered = { ...message, result: calculateFirstPartyDebyePointScattering(wrongInput) };
    } else if (StubModuleWorker.mode === 'coherent-wrong-geometry' && message?.type === 'result') {
      const wrongInput = structuredClone(activeStubWorker.lastInput);
      wrongInput.coordinatesReduced[1][0] += 0.5;
      delivered = { ...message, result: calculateFirstPartyDebyePointScattering(wrongInput) };
    }
    activeStubWorker.emit('message', delivered);
  },
};
Object.defineProperty(globalThis, 'self', {
  configurable: true, enumerable: true, writable: true, value: selfShim,
});
await import('../dataviewer/solvers/adapters/first-party-debye-point-scattering-worker.mjs?node-unit=1');
after(() => {
  if (originalSelfDescriptor) Object.defineProperty(globalThis, 'self', originalSelfDescriptor);
  else delete globalThis.self;
});

class StubModuleWorker {
  static mode = 'respond';
  static last = null;
  static creations = 0;

  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.listeners = new Map();
    this.terminated = false;
    this.terminationCount = 0;
    StubModuleWorker.creations++;
    StubModuleWorker.last = this;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type, data) {
    for (const listener of this.listeners.get(type) || []) listener({ type, data, message: data?.message });
  }

  postMessage(message) {
    this.lastInput = structuredClone(message.input);
    if (StubModuleWorker.mode === 'silent') return;
    queueMicrotask(() => {
      if (StubModuleWorker.mode === 'error') {
        this.emit('message', {
          type: 'error', requestId: 1, code: 'UNEXPECTED_TEST_CODE', message: 'stubbed worker failure',
        });
        return;
      }
      if (StubModuleWorker.mode === 'malformed-result') {
        this.emit('message', { type: 'result', requestId: 1, result: { metrics: [{ label: 'bad', value: NaN, units: '' }] } });
        return;
      }
      activeStubWorker = this;
      try { workerMessageHandler({ data: message }); }
      finally { activeStubWorker = null; }
    });
  }

  terminate() { this.terminated = true; this.terminationCount++; }
}

function inputFrom(referenceCase) { return structuredClone(referenceCase.input); }

function assertWithinTolerance(actual, expected, tolerance) {
  const allowance = tolerance.absolute + tolerance.relative * Math.abs(expected);
  assert.ok(Number.isFinite(actual), `expected finite actual number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= allowance,
    `actual ${actual} differs from expected ${expected} by more than ${allowance}`);
}

function directPairContribution(input, q) {
  let sum = 0;
  for (let first = 0; first < input.weightsReduced.length; first++) {
    for (let second = first + 1; second < input.weightsReduced.length; second++) {
      const dx = input.coordinatesReduced[first][0] - input.coordinatesReduced[second][0];
      const dy = input.coordinatesReduced[first][1] - input.coordinatesReduced[second][1];
      const dz = input.coordinatesReduced[first][2] - input.coordinatesReduced[second][2];
      const argument = q * Math.hypot(dx, dy, dz);
      sum += 2 * input.weightsReduced[first] * input.weightsReduced[second]
        * (argument === 0 ? 1 : Math.sin(argument) / argument);
    }
  }
  return sum;
}

function assertComponentIdentity(intensity, self, cross) {
  const allowance = 1e-12 + 1e-10 * (Math.abs(self) + Math.abs(cross));
  assert.ok(Math.abs(intensity - self - cross) <= allowance,
    `I=${intensity} differs from S+C with component-scaled allowance ${allowance}`);
}

function resultFor(input) {
  return validateSolverResult(calculateFirstPartyDebyePointScattering(input));
}

function validSmallInput() {
  return inputFrom(reference.cases[0]);
}

test('frozen reference and shared adapter-contract snapshots retain exact approved pins', () => {
  assert.equal(fixtureBytes.length, 48_707);
  assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'),
    'f4ed5a6cde02a644cc48c4da0be6263d8707a6e8cb40c8b6b45cb24dd32f9581');
  assert.equal(fixtureBytes.includes(0x0d), false, 'reference must be LF-only');
  assert.equal(reference.cases.length, 4);
  assert.equal(reference.orderedMetricCount, 28);
  assert.equal(reference.centeredCoordinateComponentCount, 30);
  assert.equal(qFixtureBytes.length, 7681);
  assert.equal(createHash('sha256').update(qFixtureBytes).digest('hex'),
    '40fc70ecab6a4b1d97e27cdc82c47d085553ca759842049dd7fc41c1525978bb');
  assert.equal(qReference.cases.length, 2);
  const contractBytes = readFileSync(new URL('../dataviewer/solvers/adapter-contract.mjs', import.meta.url));
  assert.equal(contractBytes.length, 24_775);
  assert.equal(createHash('sha256').update(contractBytes).digest('hex'),
    '5f13c2a972c0cb7fab8379b0af03712617795ece66d50428601285a77af6f963');
});

for (const referenceCase of reference.cases) {
  test(`matches every frozen metric and centered coordinate: ${referenceCase.name}`, () => {
    const result = resultFor(inputFrom(referenceCase));
    const expectedMetrics = referenceCase.expectedOutput.metrics;
    assert.equal(result.metrics.length, 3 + 2 * referenceCase.input.qValuesReduced.length);
    for (let index = 0; index < expectedMetrics.length; index++) {
      const expected = expectedMetrics[index];
      const actual = result.metrics[index];
      assert.equal(actual.label, expected.label);
      assert.equal(actual.units, expected.units);
      const tolerance = index === 0 ? reference.tolerances.siteCount
        : index === 1 ? reference.tolerances.totalWeight : reference.tolerances.intensity;
      assertWithinTolerance(actual.value, expected.value, tolerance);
    }
    const expectedSelf = referenceCase.input.weightsReduced.reduce((sum, weight) => sum + weight * weight, 0);
    const selfIndex = 2 + referenceCase.input.qValuesReduced.length;
    assert.equal(result.metrics[selfIndex].label, 'Self contribution');
    assert.equal(result.metrics[selfIndex].units, 'reduced amplitude squared');
    assert.equal(result.metrics[selfIndex].value, expectedSelf);
    for (let index = 0; index < referenceCase.input.qValuesReduced.length; index++) {
      const q = referenceCase.input.qValuesReduced[index];
      const cross = result.metrics[selfIndex + 1 + index];
      assert.equal(cross.label, `Pair interference at q=${String(q)}`);
      assert.equal(cross.units, 'reduced amplitude squared');
      assertWithinTolerance(cross.value, directPairContribution(referenceCase.input, q), reference.tolerances.intensity);
      assertComponentIdentity(result.metrics[2 + index].value, result.metrics[selfIndex].value, cross.value);
    }
    const expectedNodes = referenceCase.expectedOutput.nodes;
    assert.equal(result.network.nodeCoordinatesAngstrom.length, expectedNodes.length);
    assert.deepEqual(result.network.nodeLabels, expectedNodes.map(node => node.label));
    for (let site = 0; site < expectedNodes.length; site++) {
      for (let axis = 0; axis < 3; axis++) {
        assertWithinTolerance(result.network.nodeCoordinatesAngstrom[site][axis],
          expectedNodes[site].coordinatesReduced[axis], reference.tolerances.centeredCoordinate);
      }
    }
    assert.deepEqual(result.network.edges, []);
    assert.equal(result.network.nodeValues, null);
    assert.match(result.network.coordinatesMeaning, /display uses one Angstrom per reduced length only/u);
    assert.match(result.provenance.limits, /no physical calibration/u);
    assert.equal(result.metrics.length, 3 + 2 * referenceCase.input.qValuesReduced.length);
  });
}

test('q=0 is the squared total weight; signed zero-forward case remains raw', () => {
  const result = resultFor({
    name: 'zero-forward', coordinatesReduced: [[0, 0, 0], [3, 4, 0]],
    weightsReduced: [1, -1], qValuesReduced: [0, 0.5], siteLabels: ['A', 'B'],
  });
  assert.equal(result.metrics[0].label, 'Site count');
  assert.equal(result.metrics[1].value, 0);
  assert.equal(result.metrics[2].label, 'Intensity at q=0');
  assert.equal(result.metrics[2].value, 0);
  assert.equal(result.metrics[3].label, 'Intensity at q=0.5');
  assert.ok(result.metrics[3].value > 0);
  assert.equal(result.metrics.length, 7);
  assert.equal(result.metrics[4].label, 'Self contribution');
  assert.equal(result.metrics[4].value, 2);
  assert.deepEqual(result.metrics.slice(5).map(item => item.value), [-2, -2 * Math.sin(2.5) / 2.5]);
  assertComponentIdentity(result.metrics[2].value, result.metrics[4].value, result.metrics[5].value);
});

test('equal and signed line-triplet q responses preserve fixed intensity references and expose analytic pair terms', () => {
  const inputById = new Map(qReference.cases.map(item => [item.input.name, item]));
  for (const [caseName, sign] of [['equal-line-triplet-q-response', 1], ['signed-line-triplet-q-response', -1]]) {
    const referenceCase = inputById.get(caseName);
    assert.ok(referenceCase);
    const result = resultFor(referenceCase.input);
    assert.equal(result.metrics.length, 3 + 2 * referenceCase.input.qValuesReduced.length);
    const legacyCount = referenceCase.expectedOutput.metrics.length;
    for (let index = 0; index < legacyCount; index++) {
      assert.equal(result.metrics[index].label, referenceCase.expectedOutput.metrics[index].label);
      assert.equal(result.metrics[index].units, referenceCase.expectedOutput.metrics[index].units);
      assertWithinTolerance(result.metrics[index].value, referenceCase.expectedOutput.metrics[index].value,
        index === 1 ? qReference.tolerances.totalWeight : qReference.tolerances.intensity);
    }
    const q = referenceCase.input.qValuesReduced;
    const crosses = result.metrics.slice(3 + q.length).map(item => item.value);
    assert.equal(result.metrics[2 + q.length].value, 3);
    for (let index = 0; index < q.length; index++) {
      const firstSinc = q[index] === 0 ? 1 : Math.sin(q[index]) / q[index];
      const secondArgument = 2 * q[index];
      const secondSinc = secondArgument === 0 ? 1 : Math.sin(secondArgument) / secondArgument;
      assertWithinTolerance(crosses[index], sign * 4 * firstSinc + 2 * secondSinc, qReference.tolerances.intensity);
      assertComponentIdentity(result.metrics[2 + index].value, 3, crosses[index]);
    }
  }
});

test('coincident points are retained as separate supplied scatterers with sinc(0)=1', () => {
  const result = resultFor({
    name: 'coincident', coordinatesReduced: [[1, 2, 3], [1, 2, 3]],
    weightsReduced: [1, 2], qValuesReduced: [0, 1], siteLabels: ['left', 'right'],
  });
  assert.deepEqual(result.network.nodeLabels, ['left', 'right']);
  assert.deepEqual(result.network.nodeCoordinatesAngstrom, [[0, 0, 0], [0, 0, 0]]);
  assert.equal(result.metrics[2].value, 9);
  assert.equal(result.metrics[3].value, 9);
  assert.equal(result.metrics[4].value, 5);
  assert.deepEqual(result.metrics.slice(5).map(item => item.value), [4, 4]);
});

test('all-zero weights are valid and return exact zero raw intensities', () => {
  const result = resultFor({
    name: 'zero-weights', coordinatesReduced: [[0, 0, 0], [0, 0, 0], [1, 2, 3]],
    weightsReduced: [0, 0, 0], qValuesReduced: [0, 0.25, 2], siteLabels: ['A', 'B', 'C'],
  });
  assert.deepEqual(result.metrics.slice(2, 5).map(item => item.value), [0, 0, 0]);
  assert.equal(result.metrics[5].value, 0);
  assert.deepEqual(result.metrics.slice(6).map(item => item.value), [0, 0, 0]);
});

test('frozen tetrahedron input matches analytic self, signed pair, and intensity references', () => {
  const input = {
    name: 'debye-equal-tetrahedron-decomposition',
    coordinatesReduced: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
    weightsReduced: [1, 1, 1, 1],
    qValuesReduced: [0, 1.1107207345395915, 1.666081101809387],
    siteLabels: ['A', 'B', 'C', 'D'],
  };
  const result = resultFor(input);
  const expectedCross = [12, 0, -8 / Math.PI];
  const expectedIntensity = [16, 4, 4 - 8 / Math.PI];
  assert.equal(result.metrics.length, 9);
  assert.equal(result.metrics[2 + input.qValuesReduced.length].value, 4);
  const rows = firstPartyDebyeDecompositionRows(result.metrics);
  assert.deepEqual(rows.map(row => row.qText), input.qValuesReduced.map(String));
  for (let index = 0; index < input.qValuesReduced.length; index++) {
    assertWithinTolerance(rows[index].pairInterference, expectedCross[index], reference.tolerances.intensity);
    assertWithinTolerance(rows[index].intensity, expectedIntensity[index], reference.tolerances.intensity);
    assertComponentIdentity(rows[index].intensity, rows[index].self, rows[index].pairInterference);
  }
  assert.deepEqual(result.network.nodeCoordinatesAngstrom, input.coordinatesReduced);
  assert.deepEqual(result.network.nodeLabels, input.siteLabels);
  assert.deepEqual(result.network.edges, []);
});

test('decomposition table helper rejects malformed suffixes and preserves q string labels', () => {
  const result = resultFor({
    name: 'table', coordinatesReduced: [[0, 0, 0], [1, 0, 0]],
    weightsReduced: [1, -1], qValuesReduced: [0, 0.5], siteLabels: ['A', 'B'],
  });
  assert.deepEqual(firstPartyDebyeDecompositionRows(result.metrics).map(row => row.qText), ['0', '0.5']);
  assert.throws(() => firstPartyDebyeDecompositionRows(result.metrics.slice(0, -1)), /canonical/);
  const bad = structuredClone(result.metrics);
  bad[bad.length - 1].units = 'arbitrary';
  assert.throws(() => firstPartyDebyeDecompositionRows(bad), /labels and units/);
});

test('accessible Debye table renders normalized result text and clears on lifecycle reset', () => {
  const app = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../dataviewer/solvers/index.html', import.meta.url), 'utf8');
  assert.match(app, /firstPartyDebyeDecompositionRows\(result\.metrics\)/u);
  assert.match(app, /function clearDebyeTable\(\)[\s\S]*?el\.debyeOutput\.hidden = true[\s\S]*?el\.debyeBody\.replaceChildren\(\)/u);
  assert.match(app, /for \(const value of \[item\.qText, String\(item\.self\), String\(item\.pairInterference\), String\(item\.intensity\)\]\)[\s\S]*?cell\.textContent = value/u);
  assert.match(app, /clearRotorTables\(\); clearDebyeTable\(\)/u);
  assert.doesNotMatch(app, /debyeBody\.innerHTML/u);
  assert.match(html, /id="debye-decomposition-output"[^>]*hidden[^>]*aria-labelledby="debye-decomposition-title"/u);
  assert.match(html, /id="debye-decomposition-note"[^>]*role="note"/u);
  assert.match(html, /scope="col">C\(q\) \(reduced amplitude squared\)/u);
  assert.match(html, /scope="col">I\(q\) \(reduced amplitude squared\)/u);
});

test('32 sites and 64 q values fit exactly 131 metrics and shared result limits', () => {
  const input = {
    name: 'maximum-grid',
    coordinatesReduced: Array.from({ length: 32 }, () => [0, 0, 0]),
    weightsReduced: Array(32).fill(0),
    qValuesReduced: Array.from({ length: 64 }, (_, index) => index * 20 / 63),
    siteLabels: Array.from({ length: 32 }, (_, index) => `S${String(index).padStart(2, '0')}`),
  };
  const result = resultFor(input);
  assert.equal(result.metrics.length, 131);
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 32);
  assert.ok(result.metrics.every(item => Number.isFinite(item.value)));
  assert.equal(result.metrics[66].label, 'Self contribution');
  assert.equal(result.metrics.at(-1).label, `Pair interference at q=${String(input.qValuesReduced.at(-1))}`);
});

test('inclusive scalar bounds and normalized negative zero are accepted', () => {
  const validated = validateFirstPartyDebyePointScatteringInput({
    name: 'inclusive-bounds',
    coordinatesReduced: [[-200, 0, 0], [200, 0, 0]],
    weightsReduced: [-8, 8], qValuesReduced: [-0, 20], siteLabels: ['L', 'R'],
  });
  assert.deepEqual(validated.coordinatesReduced, [[-200, 0, 0], [200, 0, 0]]);
  assert.deepEqual(validated.weightsReduced, [-8, 8]);
  assert.deepEqual(validated.qValuesReduced, [0, 20]);
  assert.equal(resultFor({
    name: 'negative-zero-q', coordinatesReduced: [[0, 0, 0], [1, 0, 0]],
    weightsReduced: [1, 1], qValuesReduced: [-0, 1], siteLabels: ['A', 'B'],
  }).metrics[2].label, 'Intensity at q=0');
});

test('input rejects invalid keys, prototypes, sparse shapes, and scalar domains', () => {
  const base = validSmallInput();
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, extra: true }), TypeError);
  const missing = { ...base }; delete missing.siteLabels;
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(missing), TypeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(Object.assign(Object.create({ inherited: true }), base)), TypeError);
  const customPrototype = Object.assign(Object.create(null), base);
  Object.setPrototypeOf(customPrototype, { unsupported: true });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(customPrototype), TypeError);
  const nullPrototype = Object.assign(Object.create(null), base);
  assert.equal(validateFirstPartyDebyePointScatteringInput(nullPrototype).siteLabels.length, 2);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, [Symbol('extra')]: true }), TypeError);

  const sparseCoordinates = [[0, 0, 0], new Array(3)];
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: sparseCoordinates }), TypeError);
  const sparseWeights = [1, ,];
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, weightsReduced: sparseWeights }), TypeError);
  const extraQProperty = [0, 1]; extraQProperty.note = true;
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, qValuesReduced: extraQProperty }), TypeError);
  const unsupportedArrayPrototype = [[0, 0, 0], [3, 4, 0]];
  Object.setPrototypeOf(unsupportedArrayPrototype, Object.create(Array.prototype));
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: unsupportedArrayPrototype }), TypeError);

  for (const badCoordinates of [
    [[true, 0, 0], [3, 4, 0]], [[NaN, 0, 0], [3, 4, 0]],
    [[Infinity, 0, 0], [3, 4, 0]], [[200.001, 0, 0], [3, 4, 0]],
    [[0, 0], [3, 4, 0]],
  ]) assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: badCoordinates }));
  for (const badWeights of [[true, 1], [NaN, 1], [Infinity, 1], [8.001, 1], [1]]) {
    assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, weightsReduced: badWeights }));
  }
  for (const badQ of [[-0.001], [20.001], [0, 0], [1, 0], [NaN], [Infinity], [], Array(65).fill(0)]) {
    assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, qValuesReduced: badQ }));
  }
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, name: '1'.repeat(49) }), TypeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, siteLabels: ['same', 'same'] }), RangeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, siteLabels: ['not allowed', 'R'] }), TypeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base, coordinatesReduced: [[0, 0, 0]] }), RangeError);
  assert.throws(() => validateFirstPartyDebyePointScatteringInput({ ...base,
    coordinatesReduced: Array.from({ length: 33 }, (_, index) => [index, 0, 0]),
    weightsReduced: Array(33).fill(0), siteLabels: Array.from({ length: 33 }, (_, index) => `S${index}`),
  }), RangeError);
});

test('top-level and nested index getters are rejected without invocation', () => {
  const base = validSmallInput();
  let calls = 0;
  const top = { ...base };
  Object.defineProperty(top, 'name', { enumerable: true, get() { calls++; return 'bad'; } });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(top), TypeError);
  assert.equal(calls, 0);

  const coordinateGetter = structuredClone(base);
  Object.defineProperty(coordinateGetter.coordinatesReduced[0], '0', {
    enumerable: true, configurable: true, get() { calls++; return 0; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(coordinateGetter), TypeError);
  const weightGetter = structuredClone(base);
  Object.defineProperty(weightGetter.weightsReduced, '0', {
    enumerable: true, configurable: true, get() { calls++; return 1; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(weightGetter), TypeError);
  const qGetter = structuredClone(base);
  Object.defineProperty(qGetter.qValuesReduced, '0', {
    enumerable: true, configurable: true, get() { calls++; return 0; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(qGetter), TypeError);
  const labelGetter = structuredClone(base);
  Object.defineProperty(labelGetter.siteLabels, '0', {
    enumerable: true, configurable: true, get() { calls++; return 'A'; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(labelGetter), TypeError);
  assert.equal(calls, 0);
});

test('array toJSON hooks and over-limit arrays are rejected before hook invocation', () => {
  const base = validSmallInput();
  let calls = 0;
  for (const key of ['coordinatesReduced', 'weightsReduced', 'qValuesReduced', 'siteLabels']) {
    const input = structuredClone(base);
    Object.defineProperty(input[key], 'toJSON', { configurable: true, get() { calls++; return () => input[key]; } });
    assert.throws(() => validateFirstPartyDebyePointScatteringInput(input), TypeError);
  }
  const rowHook = structuredClone(base);
  Object.defineProperty(rowHook.coordinatesReduced[0], 'toJSON', {
    configurable: true, get() { calls++; return () => rowHook.coordinatesReduced[0]; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(rowHook), TypeError);

  const tooManySites = {
    name: 'too-many-sites',
    coordinatesReduced: Array.from({ length: 33 }, (_, index) => [index, 0, 0]),
    weightsReduced: Array(33).fill(0), qValuesReduced: [0],
    siteLabels: Array.from({ length: 33 }, (_, index) => `S${index}`),
  };
  Object.defineProperty(tooManySites.coordinatesReduced, 'toJSON', {
    configurable: true, get() { calls++; return () => tooManySites.coordinatesReduced; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(tooManySites), RangeError);

  const tooManyQ = { ...base, qValuesReduced: Array.from({ length: 65 }, (_, index) => index / 4) };
  Object.defineProperty(tooManyQ.qValuesReduced, 'toJSON', {
    configurable: true, get() { calls++; return () => tooManyQ.qValuesReduced; },
  });
  assert.throws(() => validateFirstPartyDebyePointScatteringInput(tooManyQ), RangeError);
  assert.equal(calls, 0);
});

test('worker handler ignores unrelated requests and returns scoped errors for invalid input', () => {
  const before = strayWorkerMessages.length;
  workerMessageHandler({ data: { type: 'skip', requestId: 1, input: {} } });
  workerMessageHandler({ data: { type: 'run', requestId: 2, input: {} } });
  assert.equal(strayWorkerMessages.length, before);
  workerMessageHandler({ data: { type: 'run', requestId: 1, input: {} } });
  assert.equal(strayWorkerMessages.length, before + 1);
  assert.equal(strayWorkerMessages.at(-1).type, 'error');
  assert.equal(strayWorkerMessages.at(-1).code,
    'FIRST_PARTY_DEBYE_POINT_SCATTERING_INPUT_OR_MODEL_REJECTED');
});

test('module adapter validates successful worker result and terminates disposable worker', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  StubModuleWorker.mode = 'respond';
  globalThis.Worker = StubModuleWorker;
  try {
    const result = await runFirstPartyDebyePointScattering(inputFrom(reference.cases[0]));
    assert.equal(result.metrics[2].value, 4);
    assert.equal(result.metrics.length, 13);
    assert.equal(firstPartyDebyeDecompositionRows(result.metrics).length, 5);
    assert.equal(StubModuleWorker.last.options.type, 'module');
    assert.equal(StubModuleWorker.last.options.name, 'first-party-debye-point-scattering-v1');
    assert.equal(StubModuleWorker.last.terminated, true);
    assert.equal(StubModuleWorker.last.terminationCount, 1);
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
  }
});

test('adapter snapshots input before caller mutation and rejects accessors before Worker construction', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  globalThis.Worker = StubModuleWorker;
  StubModuleWorker.mode = 'respond';
  try {
    const input = inputFrom(reference.cases[0]);
    const pending = runFirstPartyDebyePointScattering(input);
    input.weightsReduced[0] = 7;
    input.coordinatesReduced[1][0] = 99;
    const result = await pending;
    assert.equal(result.metrics[1].value, 2);
    assert.equal(result.network.nodeCoordinatesAngstrom[1][0], 1.5);
    assert.equal(StubModuleWorker.last.terminationCount, 1);

    let getterCalls = 0;
    const invalid = inputFrom(reference.cases[0]);
    Object.defineProperty(invalid.coordinatesReduced[0], '0', {
      enumerable: true, configurable: true, get() { getterCalls++; return 0; },
    });
    const creations = StubModuleWorker.creations;
    await assert.rejects(runFirstPartyDebyePointScattering(invalid), TypeError);
    assert.equal(getterCalls, 0);
    assert.equal(StubModuleWorker.creations, creations);
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
  }
});

test('adapter rejects counterfeit decomposition and wrong geometry with exactly-once termination', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  globalThis.Worker = StubModuleWorker;
  const input = { ...inputFrom(reference.cases[0]), qValuesReduced: [0, 0.5] };
  try {
    for (const mode of ['missing-self', 'wrong-q-contribution-label', 'wrong-point-scene',
      'coherent-wrong-weights', 'coherent-wrong-q-grid', 'coherent-wrong-geometry']) {
      StubModuleWorker.mode = mode;
      await assert.rejects(runFirstPartyDebyePointScattering(input), /Debye result|Debye metric|Debye point scene/u, mode);
      assert.equal(StubModuleWorker.last.terminated, true, `${mode}: worker terminated`);
      assert.equal(StubModuleWorker.last.terminationCount, 1, `${mode}: exactly one termination`);
    }
  } finally {
    StubModuleWorker.mode = 'respond';
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
  }
});

test('adapter maps worker errors and cancels pending work with cleanup', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  globalThis.Worker = StubModuleWorker;
  try {
    StubModuleWorker.mode = 'error';
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0])),
      /FIRST_PARTY_DEBYE_POINT_SCATTERING_CALCULATION_FAILED/);
    assert.equal(StubModuleWorker.last.terminated, true);
    assert.equal(StubModuleWorker.last.terminationCount, 1);

    StubModuleWorker.mode = 'malformed-result';
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0])), TypeError);
    assert.equal(StubModuleWorker.last.terminated, true);
    assert.equal(StubModuleWorker.last.terminationCount, 1);

    StubModuleWorker.mode = 'silent';
    const controller = new AbortController();
    const pending = runFirstPartyDebyePointScattering(inputFrom(reference.cases[0]), { signal: controller.signal });
    const worker = StubModuleWorker.last;
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(worker.terminated, true);
    assert.equal(worker.terminationCount, 1);

    const preAborted = new AbortController();
    preAborted.abort();
    const previous = StubModuleWorker.last;
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0]), { signal: preAborted.signal }),
      error => error.name === 'AbortError');
    assert.equal(StubModuleWorker.last, previous);
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
    StubModuleWorker.mode = 'respond';
  }
});

test('adapter timeout terminates its worker and rejects with TimeoutError', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  StubModuleWorker.mode = 'silent';
  globalThis.Worker = StubModuleWorker;
  globalThis.setTimeout = (callback, delay, ...args) => {
    if (delay === 30_000) {
      queueMicrotask(() => callback(...args));
      return 987654;
    }
    return Reflect.apply(originalSetTimeout, globalThis, [callback, delay, ...args]);
  };
  globalThis.clearTimeout = id => {
    if (id !== 987654) Reflect.apply(originalClearTimeout, globalThis, [id]);
  };
  try {
    await assert.rejects(runFirstPartyDebyePointScattering(inputFrom(reference.cases[0])),
      error => error.name === 'TimeoutError');
    assert.equal(StubModuleWorker.last.terminated, true);
    assert.equal(StubModuleWorker.last.terminationCount, 1);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
    else delete globalThis.Worker;
    StubModuleWorker.mode = 'respond';
  }
});
