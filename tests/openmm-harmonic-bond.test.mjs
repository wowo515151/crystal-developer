import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOpenMMLjInput } from '../dataviewer/solvers/adapters/openmm-lj-contract.mjs';
import { validateOpenMMHarmonicBondInput, openmmHarmonicBondPositionsAngstrom,
  openmmHarmonicBondBridgeArrays, openmmHarmonicBondInitializeArguments,
  buildOpenMMHarmonicBondResult, validateOpenMMHarmonicBondReply,
  openmmHarmonicBondMetricShape, openmmHarmonicBondRuntime } from '../dataviewer/solvers/adapters/openmm-harmonic-bond-contract.mjs';
import { createOpenMMHarmonicBondAdapterForTest } from '../dataviewer/solvers/adapters/openmm-harmonic-bond-adapter.mjs';
import { createOpenMMDispatcherForTest } from '../dataviewer/solvers/adapters/openmm-dispatcher.mjs';

// These exposed exact development references were derived by original Fraction
// arithmetic and independently root-audited before this proposal. They are
// injected as MOCK native values: none of these tests runs OpenMM or proves
// nonzero-bond support. The worker/runtime module is never imported here.
// Reference SHA256:7fa47123311b592a28c99b68712d783d0e42092994a8fb292f8b7c56c98ca7b5
const REFERENCES = [
  {
    "id": "bond-equilibrium",
    "input": {
      "mode": "harmonic-bond",
      "separationAngstrom": 2.0,
      "equilibriumDistanceNm": 0.2,
      "forceConstantKjMolNm2": 100.0
    },
    "expectedNumeric": {
      "energyKjMol": 0.0,
      "forcesKjMolNm": [
        [
          0.0,
          0.0,
          0.0
        ],
        [
          0.0,
          0.0,
          0.0
        ]
      ],
      "positionsAngstrom": [
        [
          -1.0,
          0.0,
          0.0
        ],
        [
          1.0,
          0.0,
          0.0
        ]
      ]
    }
  },
  {
    "id": "bond-stretched",
    "input": {
      "mode": "harmonic-bond",
      "separationAngstrom": 3.0,
      "equilibriumDistanceNm": 0.2,
      "forceConstantKjMolNm2": 100.0
    },
    "expectedNumeric": {
      "energyKjMol": 0.5,
      "forcesKjMolNm": [
        [
          10.0,
          0.0,
          0.0
        ],
        [
          -10.0,
          0.0,
          0.0
        ]
      ],
      "positionsAngstrom": [
        [
          -1.5,
          0.0,
          0.0
        ],
        [
          1.5,
          0.0,
          0.0
        ]
      ]
    }
  },
  {
    "id": "bond-compressed",
    "input": {
      "mode": "harmonic-bond",
      "separationAngstrom": 1.0,
      "equilibriumDistanceNm": 0.2,
      "forceConstantKjMolNm2": 100.0
    },
    "expectedNumeric": {
      "energyKjMol": 0.5,
      "forcesKjMolNm": [
        [
          -10.0,
          0.0,
          0.0
        ],
        [
          10.0,
          0.0,
          0.0
        ]
      ],
      "positionsAngstrom": [
        [
          -0.5,
          0.0,
          0.0
        ],
        [
          0.5,
          0.0,
          0.0
        ]
      ]
    }
  },
  {
    "id": "bond-stiffness-doubled",
    "input": {
      "mode": "harmonic-bond",
      "separationAngstrom": 3.0,
      "equilibriumDistanceNm": 0.2,
      "forceConstantKjMolNm2": 200.0
    },
    "expectedNumeric": {
      "energyKjMol": 1.0,
      "forcesKjMolNm": [
        [
          20.0,
          0.0,
          0.0
        ],
        [
          -20.0,
          0.0,
          0.0
        ]
      ],
      "positionsAngstrom": [
        [
          -1.5,
          0.0,
          0.0
        ],
        [
          1.5,
          0.0,
          0.0
        ]
      ]
    }
  }
];
const SHAPE = [
  ['OpenMM harmonic-bond potential energy', 'kJ/mol'],
  ['Force on left site, X', 'kJ/(mol nm)'], ['Force on left site, Y', 'kJ/(mol nm)'], ['Force on left site, Z', 'kJ/(mol nm)'],
  ['Force on right site, X', 'kJ/(mol nm)'], ['Force on right site, Y', 'kJ/(mol nm)'], ['Force on right site, Z', 'kJ/(mol nm)'],
];
const clone = value => structuredClone(value);
const inputFor = index => clone(REFERENCES[index].input);
const nativeFor = index => ({ energyKjMol: REFERENCES[index].expectedNumeric.energyKjMol,
  forcesKjMolNm: REFERENCES[index].expectedNumeric.forcesKjMolNm.flat(),
  positionsAngstrom: REFERENCES[index].expectedNumeric.positionsAngstrom.flat(), openmmVersion: '8.2.0' });
const replyFor = (index = 0) => buildOpenMMHarmonicBondResult(inputFor(index), nativeFor(index));

test('strict four-key harmonic schema snapshots bounded numeric inputs without widening the old LJ schema', () => {
  const input = inputFor(0), request = validateOpenMMHarmonicBondInput(input);
  assert.deepEqual(request, input); assert.ok(Object.isFrozen(request));
  input.separationAngstrom = 7; assert.equal(request.separationAngstrom, 2);
  for (const bounds of [
    { separationAngstrom: 0.5, equilibriumDistanceNm: 0.05, forceConstantKjMolNm2: 0.1 },
    { separationAngstrom: 8, equilibriumDistanceNm: 0.8, forceConstantKjMolNm2: 1000 },
  ]) assert.deepEqual(validateOpenMMHarmonicBondInput({ mode: 'harmonic-bond', ...bounds }), { mode: 'harmonic-bond', ...bounds });
  const old = { separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 };
  assert.deepEqual(validateOpenMMLjInput(old), old);
  assert.throws(() => validateOpenMMLjInput({ ...old, epsilonKjMol: 0 }), /epsilonKjMol/u);
  assert.throws(() => validateOpenMMLjInput({ ...old, separationAngstrom: 2 }), /separationAngstrom/u);
});

test('malformed harmonic fields, descriptors, prototypes and symbols reject without coercion or getter execution', () => {
  const invalid = [null, [], Object.assign(Object.create(null), inputFor(0)), { ...inputFor(0), extra: true },
    { ...inputFor(0), mode: 'lj' }, { ...inputFor(0), mode: new String('harmonic-bond') }];
  for (const [key, values] of [
    ['separationAngstrom', [0, 0.49, 8.01, NaN, Infinity, '2', true, null]],
    ['equilibriumDistanceNm', [0.049, 0.801, NaN, Infinity, '0.2']],
    ['forceConstantKjMolNm2', [0, 0.09, 1001, NaN, Infinity, '100']],
  ]) for (const value of values) invalid.push({ ...inputFor(0), [key]: value });
  const missing = inputFor(0); delete missing.mode; invalid.push(missing);
  const inherited = Object.create({ mode: 'harmonic-bond' }); Object.assign(inherited, inputFor(0)); delete inherited.mode; invalid.push(inherited);
  const symbolic = inputFor(0); symbolic[Symbol('extra')] = 1; invalid.push(symbolic);
  const hidden = inputFor(0); Object.defineProperty(hidden, 'mode', { value: hidden.mode, enumerable: false }); invalid.push(hidden);
  let getterCalls = 0;
  const accessor = inputFor(0); Object.defineProperty(accessor, 'separationAngstrom', { enumerable: true, get() { getterCalls += 1; throw Error('not data'); } }); invalid.push(accessor);
  const coercion = inputFor(0); coercion.forceConstantKjMolNm2 = { valueOf() { getterCalls += 1; throw Error('must not coerce'); } }; invalid.push(coercion);
  for (const value of invalid) assert.throws(() => validateOpenMMHarmonicBondInput(value), error => error instanceof TypeError || error instanceof RangeError);
  assert.equal(getterCalls, 0);
});

test('31 authored typed-array slots isolate one harmonic interaction with exactly136 nonempty input bytes', () => {
  const arrays = openmmHarmonicBondBridgeArrays(inputFor(1));
  const nonempty = [0, 1, 5, 6, 7, 8, 21, 22, 23];
  const integers = [2, 3, 5, 6, 9, 10, 11, 14, 15, 16, 17, 18, 24, 25];
  assert.equal(arrays.length, 31);
  assert.equal(arrays.reduce((sum, array) => sum + array.byteLength, 0), 136);
  arrays.forEach((array, index) => {
    assert.ok(array instanceof (integers.includes(index) ? Int32Array : Float64Array));
    if (!nonempty.includes(index)) assert.equal(array.length, 0);
  });
  assert.deepEqual([...arrays[0]], [1, 1]);
  assert.deepEqual([...arrays[1]], [-1.5, 0, 0, 1.5, 0, 0]);
  assert.deepEqual([...arrays[5]], [0]); assert.deepEqual([...arrays[6]], [1]);
  assert.deepEqual([...arrays[7]], [0.2]); assert.deepEqual([...arrays[8]], [100]);
  assert.deepEqual([...arrays[21]], [0, 0]); assert.deepEqual([...arrays[22]], [0.3, 0.3]); assert.deepEqual([...arrays[23]], [0, 0]);
  assert.deepEqual(openmmHarmonicBondPositionsAngstrom(inputFor(2)), [-0.5, 0, 0, 0.5, 0, 0]);
  assert.equal(openmmHarmonicBondRuntime.wrapperBytes, 10827); assert.equal(openmmHarmonicBondRuntime.wasmBytes, 905839);
  assert.equal(openmmHarmonicBondRuntime.sourceAssetCorrespondence, false);
});

function fakePointers() {
  const nonempty = [0, 1, 5, 6, 7, 8, 21, 22, 23];
  return Array.from({ length: 31 }, (_, index) => nonempty.includes(index) ? (index + 1) * 64 : 0);
}

test('40 initializer arguments preserve reviewed pointer order and set only bondCount to one', () => {
  const p = fakePointers(), args = openmmHarmonicBondInitializeArguments(p);
  assert.equal(args.length, 40);
  assert.deepEqual(args, [2, p[0], p[1], 0, 0, 0, 0, 1, p[5], p[6], p[7], p[8],
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, p[21], p[22], p[23], 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.001, 0]);
  const invalid = [];
  const short = fakePointers(); short.pop(); invalid.push(short);
  const hole = fakePointers(); delete hole[2]; invalid.push(hole);
  const alias = fakePointers(); alias[5] = alias[0]; invalid.push(alias);
  const missing = fakePointers(); missing[5] = 0; invalid.push(missing);
  const nonemptyZeroCount = fakePointers(); nonemptyZeroCount[2] = 4096; invalid.push(nonemptyZeroCount);
  const unaligned = fakePointers(); unaligned[7] += 4; invalid.push(unaligned);
  const coercion = fakePointers(); coercion[0] = '64'; invalid.push(coercion);
  const huge = fakePointers(); huge[0] = 0x80000000; invalid.push(huge);
  let getterCalls = 0;
  const getter = fakePointers(); Object.defineProperty(getter, '0', { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } }); invalid.push(getter);
  for (const pointers of invalid) assert.throws(() => openmmHarmonicBondInitializeArguments(pointers), TypeError);
  assert.equal(getterCalls, 0);
});

test('four frozen reference cases exercise52 mock native-value copy/shape checks, not native harmonic calculations', () => {
  assert.deepEqual(openmmHarmonicBondMetricShape, SHAPE);
  let copied = 0;
  for (let index = 0; index < REFERENCES.length; index += 1) {
    const fixture = REFERENCES[index], result = replyFor(index), expected = fixture.expectedNumeric;
    const values = [expected.energyKjMol, ...expected.forcesKjMolNm.flat()];
    assert.equal(result.metrics.length, 7);
    assert.deepEqual(result.metrics.map(({ label, units }) => [label, units]), SHAPE);
    result.metrics.forEach((metric, metricIndex) => { assert.equal(metric.value, values[metricIndex]); copied += 1; });
    result.network.nodeCoordinatesAngstrom.forEach((point, site) => point.forEach((value, axis) => { assert.equal(value, expected.positionsAngstrom[site][axis]); copied += 1; }));
    assert.deepEqual(result.network.nodeLabels, ['site-1', 'site-2']); assert.deepEqual(result.network.edges, [[0, 1]]);
    assert.equal(result.network.nodeValues, null); assert.equal(result.structure, null);
    assert.equal(result.provenance.sourceAssetCorrespondence, false);
    assert.equal(result.provenance.forceBalanceXKjMolNm, 0);
    assert.match(result.network.edgeMeaning, /not inferred chemistry/u);
    assert.deepEqual(validateOpenMMHarmonicBondReply(result, fixture.input), result);
  }
  assert.equal(copied, 52, '52values were supplied by mocks, not computed by native OpenMM');
});

test('result contract preserves arbitrary finite mock native energy/forces instead of substituting an analytic answer', () => {
  const native = nativeFor(0);
  native.energyKjMol = 987.25; native.forcesKjMolNm = [7, 8, 9, -7, -8, -9];
  const result = buildOpenMMHarmonicBondResult(inputFor(0), native);
  assert.equal(result.metrics[0].value, 987.25);
  assert.deepEqual(result.metrics.slice(1).map(metric => metric.value), native.forcesKjMolNm);
  assert.equal(result.provenance.forceBalanceYKjMolNm, 0);
  assert.equal(result.provenance.forceBalanceZKjMolNm, 0);
  // This deliberately nonphysical mock is transport evidence only. A future
  // native oracle gate must reject these values for the equilibrium input.
});

test('native output validation rejects incomplete/nonfinite vectors, wrong version, changed coordinates and accessors', () => {
  const invalid = [];
  const energy = nativeFor(0); energy.energyKjMol = NaN; invalid.push(energy);
  const force = nativeFor(0); force.forcesKjMolNm[1] = Infinity; invalid.push(force);
  const short = nativeFor(0); short.forcesKjMolNm.pop(); invalid.push(short);
  const sparse = nativeFor(0); delete sparse.positionsAngstrom[0]; invalid.push(sparse);
  const typed = nativeFor(0); typed.forcesKjMolNm = Float64Array.from(typed.forcesKjMolNm); invalid.push(typed);
  const moved = nativeFor(0); moved.positionsAngstrom[0] += 1e-4; invalid.push(moved);
  const wrongVersion = nativeFor(0); wrongVersion.openmmVersion = '8.3'; invalid.push(wrongVersion);
  const noVersion = nativeFor(0); noVersion.openmmVersion = undefined; invalid.push(noVersion);
  let getterCalls = 0;
  const getter = nativeFor(0); Object.defineProperty(getter, 'energyKjMol', { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } }); invalid.push(getter);
  const forceGetter = nativeFor(0); Object.defineProperty(forceGetter.forcesKjMolNm, '0', { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } }); invalid.push(forceGetter);
  for (const native of invalid) assert.throws(() => buildOpenMMHarmonicBondResult(inputFor(0), native), error => error instanceof TypeError || error instanceof RangeError);
  assert.equal(getterCalls, 0);
});

test('dispatcher keeps the old three-key LJ and new four-key harmonic modes disjoint with no fallback', async () => {
  const calls = [], options = { marker: true };
  const dispatcher = createOpenMMDispatcherForTest({
    lj(input, context) { calls.push(['lj', input, context]); return Promise.resolve('old'); },
    harmonic(input, context) { calls.push(['harmonic', input, context]); return Promise.resolve('new'); },
  });
  const old = { separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 }, harmonic = inputFor(0);
  assert.equal(await dispatcher.run(old, options), 'old'); assert.equal(await dispatcher.run(harmonic, options), 'new');
  assert.deepEqual(calls.map(call => call[0]), ['lj', 'harmonic']);
  assert.equal(calls[0][1], old); assert.equal(calls[1][1], harmonic); assert.equal(calls[1][2], options);
  await assert.rejects(dispatcher.run({ ...harmonic, epsilonKjMol: 0 }), /match exactly/u);
  let getterCalls = 0;
  const getter = inputFor(0); Object.defineProperty(getter, 'mode', { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } });
  await assert.rejects(dispatcher.run(getter), /match exactly/u); assert.equal(getterCalls, 0);
  let oldCalls = 0; const failure = new Error('native initializer rejected');
  const rejecting = createOpenMMDispatcherForTest({ lj() { oldCalls += 1; }, harmonic() { return Promise.reject(failure); } });
  await assert.rejects(rejecting.run(harmonic), error => error === failure); assert.equal(oldCalls, 0);
});

function mockAdapter(respond, options = {}) {
  const workers = [];
  class MockWorker {
    constructor(url, configuration) { this.url = url; this.configuration = configuration; this.listeners = new Map(); this.terminationCount = 0; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) { this.request = message; if (respond) queueMicrotask(() => respond(this, message)); }
    emit(type, payload) { this.listeners.get(type)?.(type === 'message' ? { data: payload } : payload); }
    terminate() { this.terminationCount += 1; }
  }
  return { adapter: createOpenMMHarmonicBondAdapterForTest({ WorkerClass: MockWorker, ...options }), workers };
}

test('mock worker success validates the native-value envelope and terminates once without loading the real worker', async () => {
  let getterCalls = 0;
  const { adapter, workers } = mockAdapter(worker => {
    const accessorIdentity = { type: 'result', result: replyFor() };
    Object.defineProperty(accessorIdentity, 'requestId', { enumerable: true, get() { getterCalls += 1; return 1; } });
    worker.emit('message', accessorIdentity);
    worker.emit('message', { type: 'result', requestId: 9, result: replyFor() });
    worker.emit('message', { type: 'result', requestId: 1, result: replyFor() });
    worker.emit('message', { type: 'error', requestId: 1, message: 'late error ignored' });
  });
  const result = await adapter.run(inputFor(0));
  assert.deepEqual(result, replyFor()); assert.equal(getterCalls, 0);
  assert.deepEqual(workers[0].request, { type: 'run', requestId: 1, request: REFERENCES[0].input });
  assert.equal(workers[0].configuration.type, 'module');
  assert.match(workers[0].url.pathname, /openmm-harmonic-bond-worker\.mjs$/u);
  assert.equal(workers[0].terminationCount, 1);
});

test('mock worker errors, constructor/post failures, cancellation and timeout clean up without fallback', async () => {
  for (const [type, payload, expected] of [
    ['message', { type: 'error', requestId: 1, message: 'Primary failure: init; cleanup failed' }, /Primary failure: init/u],
    ['message', { type: 'result', requestId: 1, result: replyFor(), extra: true }, /invalid request envelope/u],
    ['error', { message: 'load failed' }, /worker-load failure/u],
    ['messageerror', {}, /could not be decoded/u],
  ]) {
    const { adapter, workers } = mockAdapter(worker => worker.emit(type, payload));
    await assert.rejects(adapter.run(inputFor(0)), expected); assert.equal(workers[0].terminationCount, 1);
  }
  const alreadyAborted = new AbortController(); alreadyAborted.abort(); const before = mockAdapter();
  await assert.rejects(before.adapter.run(inputFor(0), { signal: alreadyAborted.signal }), error => error.name === 'AbortError');
  assert.equal(before.workers.length, 0);
  const controller = new AbortController(), active = mockAdapter();
  const promise = active.adapter.run(inputFor(0), { signal: controller.signal }); controller.abort();
  await assert.rejects(promise, error => error.name === 'AbortError'); assert.equal(active.workers[0].terminationCount, 1);
  const cleared = [], timed = mockAdapter(undefined, { setTimer(callback) { queueMicrotask(callback); return 71; }, clearTimer(id) { cleared.push(id); } });
  await assert.rejects(timed.adapter.run(inputFor(0)), error => error.name === 'TimeoutError');
  assert.equal(timed.workers[0].terminationCount, 1); assert.deepEqual(cleared, [71]);
  class ConstructorFailure { constructor() { throw new Error('constructor failure'); } }
  await assert.rejects(createOpenMMHarmonicBondAdapterForTest({ WorkerClass: ConstructorFailure }).run(inputFor(0)), /constructor failure/u);
  let postTerminations = 0;
  class PostFailure { addEventListener() {} postMessage() { throw new Error('post failure'); } terminate() { postTerminations += 1; } }
  await assert.rejects(createOpenMMHarmonicBondAdapterForTest({ WorkerClass: PostFailure }).run(inputFor(0)), /post failure/u);
  assert.equal(postTerminations, 1);
});

test('semantic reply validation rejects forged shape, units, coordinates, source correspondence and diagnostics', async () => {
  const mutations = [
    reply => { reply.schema = 2; }, reply => { reply.metrics.pop(); },
    reply => { reply.metrics[1].label = 'Force on right site, X'; }, reply => { reply.metrics[0].units = 'kcal/mol'; },
    reply => { reply.metrics[1].value = NaN; }, reply => { reply.network.nodeCoordinatesAngstrom[0][0] += 0.01; },
    reply => { reply.network.nodeLabels[0] = 'H'; }, reply => { reply.network.edges = []; },
    reply => { reply.network.nodeValues = [1, 1]; }, reply => { reply.structure = { format: 'xyz', data: 'unsupported' }; },
    reply => { reply.provenance.sourceAssetCorrespondence = true; }, reply => { reply.provenance.forceConstantKjMolNm2 = 200; },
    reply => { reply.provenance.forceBalanceXKjMolNm = 1; }, reply => { reply.provenance.wrapperSha256 = '0'.repeat(64); },
  ];
  for (const mutate of mutations) {
    const reply = replyFor(); mutate(reply);
    const { adapter, workers } = mockAdapter(worker => worker.emit('message', { type: 'result', requestId: 1, result: reply }));
    await assert.rejects(adapter.run(inputFor(0)), error => error instanceof TypeError || error instanceof RangeError);
    assert.equal(workers[0].terminationCount, 1);
  }
  let getterCalls = 0;
  for (const target of ['metric', 'coordinate', 'provenance', 'nodeValues']) {
    const reply = replyFor(), descriptor = { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } };
    if (target === 'metric') Object.defineProperty(reply.metrics[0], 'value', descriptor);
    if (target === 'coordinate') Object.defineProperty(reply.network.nodeCoordinatesAngstrom[0], '0', descriptor);
    if (target === 'provenance') Object.defineProperty(reply.provenance, 'sourceAssetCorrespondence', descriptor);
    if (target === 'nodeValues') { reply.network.nodeValues = [0, 0]; Object.defineProperty(reply.network.nodeValues, '0', descriptor); }
    assert.throws(() => validateOpenMMHarmonicBondReply(reply, inputFor(0)), TypeError);
  }
  assert.equal(getterCalls, 0);
});
