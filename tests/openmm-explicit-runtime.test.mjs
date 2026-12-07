import test from 'node:test';
import assert from 'node:assert/strict';
import { openmmHarmonicBondBridgeArrays, openmmHarmonicBondInitializeArguments,
  buildOpenMMHarmonicBondResult } from '../dataviewer/solvers/adapters/openmm-harmonic-bond-contract.mjs';
import { openmmHarmonicAngleBridgeArrays, openmmHarmonicAngleInitializeArguments,
  buildOpenMMHarmonicAngleResult } from '../dataviewer/solvers/adapters/openmm-harmonic-angle-contract.mjs';

// PURE ORIGINAL MOCKS. No real Worker, browser, native module, foreign package,
// loader invocation, network, WebAssembly compilation or numerical oracle runs.
// Import the original helper under explicit side-effect guards. The fixed real
// loader remains exported for its workers but is deliberately never invoked.
let guardedCalls = 0;
const previous = Object.fromEntries(['fetch', 'Worker', 'self'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
const compile = Object.getOwnPropertyDescriptor(WebAssembly, 'compile');
const forbidden = () => { guardedCalls++; throw Error('forbidden runtime side effect in pure mock test'); };
let runtime;
try {
  for (const name of ['fetch', 'Worker']) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: forbidden });
  Object.defineProperty(globalThis, 'self', { configurable: true, get: forbidden });
  Object.defineProperty(WebAssembly, 'compile', { ...compile, value: forbidden });
  runtime = await import('../dataviewer/solvers/adapters/openmm-explicit-runtime.mjs');
} finally {
  for (const name of ['fetch', 'Worker', 'self']) {
    if (previous[name]) Object.defineProperty(globalThis, name, previous[name]); else delete globalThis[name];
  }
  Object.defineProperty(WebAssembly, 'compile', compile);
}
const { evaluateOpenMMExplicit: evaluate, readExactOpenMMResponse: readExact } = runtime;
const bond = { mode: 'harmonic-bond', separationAngstrom: 2, equilibriumDistanceNm: 0.2, forceConstantKjMolNm2: 100 };
const angle = { mode: 'harmonic-angle', armLengthAngstrom: 1, angleDegrees: 60, equilibriumAngleDegrees: 30, forceConstantKjMolRad2: 100 };
const systems = [
  { kind: 'harmonic-bond', count: 6, request: bond, arrays: openmmHarmonicBondBridgeArrays,
    arguments: openmmHarmonicBondInitializeArguments, build: buildOpenMMHarmonicBondResult,
    positions: [-1, 0, 0, 1, 0, 0], forces: [1, 2, 3, 4, 5, 6] },
  { kind: 'harmonic-angle', count: 9, request: angle, arrays: openmmHarmonicAngleBridgeArrays,
    arguments: openmmHarmonicAngleInitializeArguments, build: buildOpenMMHarmonicAngleResult,
    positions: [1, 0, 0, 0, 0, 0, 0.5, 0.8660254037844386, 0], forces: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
];

function fake(system, options = {}) {
  const buffer = new ArrayBuffer(65536), heap32 = new Int32Array(buffer), heap64 = new Float64Array(buffer);
  const live = new Set(), log = [], allocated = [], capacities = [], initialArrays = system.arrays(system.request);
  const activeArrays = initialArrays.filter(a => a.byteLength), inputCount = activeArrays.length;
  let next = 1024, allocation = 0, initialized = false;
  new Uint8Array(buffer).set(new TextEncoder().encode(`${options.version ?? '8.2.0'}\0`), 16);
  const module = {
    HEAP32: heap32, HEAPF64: heap64,
    _malloc(bytes) {
      allocation++; log.push(['malloc', bytes]);
      if (options.mallocThrow === allocation) throw Error('malloc failure');
      if (options.alias === allocation) return allocated[0];
      if (options.pointerAt === allocation) {
        const pointer = options.pointer;
        if (Number.isSafeInteger(pointer) && pointer > 0 && pointer <= 0x7fffffff) live.add(pointer);
        return pointer;
      }
      const pointer = next; next += Math.ceil(bytes / 8) * 8 + 8;
      live.add(pointer); allocated.push(pointer); return pointer;
    },
    _free(pointer) {
      assert.ok(live.has(pointer), `free must own a live pointer ${pointer}`);
      log.push(['free', pointer]); live.delete(pointer);
      if (options.freeThrow && !options.freeThrown) { options.freeThrown = true; throw Error('free failure'); }
    },
    _molarium_initialize_sage(...actual) {
      initialized = true; log.push(['initialize', ...actual]);
      const p = initialArrays.map(a => a.length ? allocated[initialArrays.slice(0, initialArrays.indexOf(a)).filter(b => b.length).length] : 0);
      // Reconstruct every owned native-shaped buffer and all 40 ABI arguments.
      assert.deepEqual(actual, system.arguments(p));
      initialArrays.forEach((a, index) => {
        if (a.length) {
          const width = a instanceof Int32Array ? 4 : 8, heap = width === 4 ? heap32 : heap64;
          assert.deepEqual(Array.from(heap.slice(p[index] / width, p[index] / width + a.length)), Array.from(a));
        }
      });
      if (options.initializeThrow) throw Error('initializer failure');
      return options.initializeZero ? 0 : 1;
    },
    _molarium_get_potential_energy() { log.push(['energy']); return options.nonfiniteEnergy ? NaN : 321.25; },
    _molarium_get_positions(pointer, capacity) { return getter('positions', pointer, capacity, system.positions); },
    _molarium_get_forces(pointer, capacity) { return getter('forces', pointer, capacity, system.forces); },
    _molarium_openmm_version() { log.push(['version']); return 16; },
    _molarium_destroy() {
      log.push(['destroy']);
      assert.ok(initialized);
      for (const pointer of allocated.slice(0, inputCount)) assert.ok(live.has(pointer), 'retain inputs until destroy');
      for (const pointer of allocated.slice(inputCount)) assert.ok(!live.has(pointer), 'free scratch output before destroy');
      if (options.destroyThrow) throw Error('destroy failure');
    },
  };
  function getter(name, pointer, capacity, values) {
    log.push([name, pointer, capacity]); capacities.push(capacity);
    assert.equal(capacity, system.count, 'native capacity is scalar count, never site count');
    assert.ok(live.has(pointer));
    assert.ok(!allocated.slice(0, inputCount).includes(pointer), 'output cannot alias inputs');
    assert.ok(Array.from(heap64.slice(pointer / 8, pointer / 8 + capacity)).every(Number.isNaN), 'scratch poisoned before actual getter');
    const written = options.partial === name ? values.slice(0, -1) : [...values];
    if (options.nonfinite === name) written[0] = Infinity;
    heap64.set(written, pointer / 8);
    if (options.getterThrow === name) throw Error(`${name} failure`);
    return options.getterZero === name ? 0 : 1;
  }
  return { module, live, log, allocated, capacities, inputCount, initialArrays };
}

function run(system, fixture, overrides = {}) {
  return evaluate(fixture.module, { kind: system.kind, scalarCount: system.count, arrays: system.arrays(system.request),
    initializeArguments: system.arguments, acceptNative: native => native, ...overrides });
}
const eventCount = (fixture, name) => fixture.log.filter(event => event[0] === name).length;

test('shared helper import is inert and exposes no automatic loader side effects', () => {
  assert.equal(guardedCalls, 0); assert.equal(typeof runtime.loadPinnedOpenMMExplicitRuntime, 'function');
  assert.equal(typeof evaluate, 'function');
});

test('both 6/9 layouts map every ABI buffer, capacity and actual getter value with ordered cleanup', () => {
  for (const system of systems) {
    const fixture = fake(system), output = run(system, fixture);
    assert.equal(output.energyKjMol, 321.25); assert.deepEqual(output.positionsAngstrom, system.positions);
    assert.deepEqual(output.forcesKjMolNm, system.forces); assert.equal(output.openmmVersion, '8.2.0');
    assert.deepEqual(fixture.capacities, [system.count, system.count]);
    assert.equal(eventCount(fixture, 'initialize'), 1); assert.equal(eventCount(fixture, 'destroy'), 1);
    assert.equal(fixture.live.size, 0);
    const destroyIndex = fixture.log.findIndex(e => e[0] === 'destroy');
    const freesBefore = fixture.log.slice(0, destroyIndex).filter(e => e[0] === 'free');
    assert.equal(freesBefore.length, 2); assert.equal(eventCount(fixture, 'free'), fixture.inputCount + 2);
    const init = fixture.log.find(e => e[0] === 'initialize').slice(1);
    if (system.count === 9) { assert.equal(init[12], 1); assert.ok(init.slice(13, 18).every(p => p > 0)); }
    else { assert.equal(init[7], 1); assert.equal(init[12], 0); }
  }
});

test('contracts accept only actual fake native getter values; no physics replacement', () => {
  for (const system of systems) {
    const fixture = fake(system);
    const output = run(system, fixture, { acceptNative: native => system.build(system.request, native) });
    assert.deepEqual(output.metrics.map(m => m.value), [321.25, ...system.forces]);
    assert.deepEqual(output.network.nodeCoordinatesAngstrom.flat(), system.positions);
    assert.equal(fixture.live.size, 0);
  }
});

test('unsupported counts/kinds and wrong typed layouts reject before allocation', () => {
  for (const system of systems) {
    for (const override of [{ scalarCount: 3 }, { scalarCount: system.count === 6 ? 9 : 6 }, { kind: 'arbitrary' },
      { arrays: [] }, { initializeArguments: null }, { acceptNative: 'formula' }]) {
      const f = fake(system); assert.throws(() => run(system, f, override)); assert.equal(f.log.length, 0);
    }
    const wrong = system.arrays(system.request); wrong[0] = new Float32Array(wrong[0]);
    const f = fake(system); assert.throws(() => run(system, f, { arrays: wrong })); assert.equal(f.log.length, 0);
    const wrongLength = system.arrays(system.request); wrongLength[1] = new Float64Array(system.count - 1);
    assert.throws(() => run(system, f, { arrays: wrongLength })); assert.equal(f.log.length, 0);
    const accessor = system.arrays(system.request); let calls = 0;
    Object.defineProperty(accessor, '0', { enumerable: true, get() { calls++; return new Float64Array(3); } });
    assert.throws(() => run(system, f, { arrays: accessor })); assert.equal(calls, 0);
  }
});

test('missing exports/invalid heap views and initializer argument shape reject safely', () => {
  for (const system of systems) {
    for (const damage of [m => { delete m._free; }, m => { m.HEAPF64 = new Float64Array(64); },
      m => { m.HEAP32 = new Int32Array(m.HEAP32.buffer, 4); }]) {
      const f = fake(system); damage(f.module); assert.throws(() => run(system, f)); assert.equal(f.log.length, 0);
    }
    for (const initializeArguments of [() => [], () => Array(40).fill(0)]) {
      const f = fake(system); assert.throws(() => run(system, f, { initializeArguments }));
      assert.equal(eventCount(f, 'initialize'), 0); assert.equal(eventCount(f, 'destroy'), 0); assert.equal(f.live.size, 0);
    }
  }
});

test('initializer return0/throw retain all inputs through destroy then free all', () => {
  for (const system of systems) for (const options of [{ initializeZero: true }, { initializeThrow: true }]) {
    const f = fake(system, options); assert.throws(() => run(system, f), /initializ/);
    assert.equal(eventCount(f, 'destroy'), 1); assert.equal(eventCount(f, 'energy'), 0); assert.equal(f.live.size, 0);
    assert.equal(eventCount(f, 'free'), f.inputCount);
  }
});

test('partial, nonfinite, failed and throwing native getters never return stale output', () => {
  for (const system of systems) for (const name of ['positions', 'forces']) {
    for (const options of [{ partial: name }, { nonfinite: name }, { getterZero: name }, { getterThrow: name }]) {
      const f = fake(system, options); assert.throws(() => run(system, f));
      assert.equal(eventCount(f, 'destroy'), 1); assert.equal(f.live.size, 0);
    }
  }
  for (const system of systems) {
    const f = fake(system, { nonfiniteEnergy: true }); assert.throws(() => run(system, f), /non-finite/);
    assert.deepEqual(f.capacities, []); assert.equal(eventCount(f, 'destroy'), 1); assert.equal(f.live.size, 0);
  }
});

test('native version/scaffold contract failure and semantic callback failure still clean up', () => {
  for (const system of systems) {
    const f = fake(system, { version: '8.3.0' });
    assert.throws(() => run(system, f, { acceptNative: native => system.build(system.request, native) })); assert.equal(f.live.size, 0);
    const g = fake(system); assert.throws(() => run(system, g, { acceptNative() { throw Error('semantic failure'); } }), /semantic failure/);
    assert.equal(eventCount(g, 'destroy'), 1); assert.equal(g.live.size, 0);
    const h = fake(system); assert.throws(() => run(system, h, { acceptNative(native) {
      native.positionsAngstrom[0] += 1; return system.build(system.request, native);
    } })); assert.equal(h.live.size, 0);
  }
});

test('input/output pointer alias and invalid allocation fail with no double frees', () => {
  for (const system of systems) {
    for (const allocation of [2, fake(system).inputCount + 1]) {
      const f = fake(system, { alias: allocation }); assert.throws(() => run(system, f), /owned input/);
      assert.equal(f.live.size, 0);
      assert.equal(eventCount(f, 'destroy'), allocation === 2 ? 0 : 1);
      const freed = f.log.filter(e => e[0] === 'free').map(e => e[1]); assert.equal(new Set(freed).size, freed.length);
    }
    for (const pointer of [0, 1025, 65536, -1, NaN, 2 ** 32]) {
      for (const allocation of [1, fake(system).inputCount + 1]) {
        const f = fake(system, { pointerAt: allocation, pointer }); assert.throws(() => run(system, f), /invalid pointer/);
        assert.equal(f.live.size, 0);
      }
    }
    const f = fake(system, { mallocThrow: 3 }); assert.throws(() => run(system, f), /malloc failure/);
    assert.equal(eventCount(f, 'destroy'), 0); assert.equal(f.live.size, 0);
  }
});

test('output/context/input cleanup failures are fatal and preserve a primary failure', () => {
  for (const system of systems) {
    for (const options of [{ destroyThrow: true }, { freeThrow: true }, { initializeZero: true, destroyThrow: true },
      { getterZero: 'positions', freeThrow: true }]) {
      const f = fake(system, options); assert.throws(() => run(system, f), error => {
        assert.match(error.message, /cleanup failed/);
        if (options.initializeZero || options.getterZero) assert.match(error.message, /Primary failure/);
        return true;
      });
      assert.equal(eventCount(f, 'destroy'), 1); assert.equal(f.live.size, 0);
    }
    const f = fake(system, { initializeThrow: true, destroyThrow: true });
    assert.throws(() => run(system, f), /Primary failure: initializer failure; cleanup failed/); assert.equal(f.live.size, 0);
  }
});

function response(chunks, { status = 200, declared = null, noBody = false } = {}) {
  const state = { cancelled: 0, released: 0, reads: 0 };
  return { state, status, headers: { get() { return declared; } }, body: noBody ? null : { getReader() {
    return { async read() { state.reads++; return chunks.length ? { value: chunks.shift(), done: false } : { done: true }; },
      async cancel() { state.cancelled++; }, releaseLock() { state.released++; } };
  } } };
}

test('bounded stream reader retains exact bytes and releases lock without network', async () => {
  const r = response([new Uint8Array([1, 2]), new Uint8Array([3])], { declared: '3' });
  assert.deepEqual(await readExact(r, 3, 'mock'), new Uint8Array([1, 2, 3]));
  assert.deepEqual(r.state, { cancelled: 0, released: 1, reads: 3 });
  for (const r of [response([new Uint8Array(2)]), response([], { noBody: true }), response([], { status: 302 }),
    response([], { declared: '4' }), response([], { declared: '-1' }), response([], { declared: '3x' })]) {
    await assert.rejects(readExact(r, 3, 'mock'));
  }
  for (const chunk of [new Uint8Array(4), 'not a byte chunk']) {
    const r = response([chunk]); await assert.rejects(readExact(r, 3, 'mock'), /exceeds/);
    assert.equal(r.state.cancelled, 1); assert.equal(r.state.released, 1);
  }
  for (const bound of [0, -1, NaN, Infinity, 905840]) await assert.rejects(readExact(response([]), bound, 'mock'), /bound/);
});
