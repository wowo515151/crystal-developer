import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { validateNmaInput } from '../dataviewer/solvers/adapters/nmajs-contract.mjs';
import { runNmaJsGNM } from '../dataviewer/solvers/adapters/nmajs-adapter.mjs';
import {
  analyticLennardJones, openmmLJBridgeArrays, openmmLJInitializeArguments,
  pairPositionsAngstrom, validateOpenMMLjInput, validateOpenMMVersion,
} from '../dataviewer/solvers/adapters/openmm-lj-contract.mjs';
import { h2ReferenceForGeometry, resultXyz, validateWebgpuQH2Input, webgpuQWorkerRequest } from '../dataviewer/solvers/adapters/webgpu-q-contract.mjs';
import { parseRequest } from '../solver-pipeline/webgpu-q-runtime/site/input.mjs';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function createNmaWorkerHarness({ failModuleImport = false } = {}) {
  const source = readFileSync(new URL('../dataviewer/solvers/adapters/nmajs-worker.js', import.meta.url), 'utf8');
  const importMarker = 'import(new URL(';
  assert.equal(source.split(importMarker).length - 1, 2, 'worker keeps the two reviewed dynamic runtime module imports');
  const instrumentedSource = source.replaceAll(importMarker, 'mockImport(new URL(');
  const modeViewCoreSource = readFileSync(new URL('../dataviewer/solvers/adapters/nmajs-mode-view-core.js', import.meta.url), 'utf8');
  const handlers = new Map(), messages = [], imports = [], scripts = [];
  let releaseGeometry;
  const delayedGeometry = new Promise(resolve => { releaseGeometry = resolve; });
  const self = {
    location: { href: 'https://example.test/crystal-developer/dataviewer/solvers/adapters/nmajs-worker.js?v=0123456789abcdef0123456789abcdef01234567' },
    addEventListener(type, handler) { handlers.set(type, handler); },
    postMessage(message) { messages.push(message); },
  };
  const context = {
    self, URL, Float32Array, setTimeout: () => 1, clearTimeout: () => {},
    importScripts(scriptUrl) {
      const url = new URL(String(scriptUrl));
      scripts.push(url.href);
      if (url.pathname.endsWith('/nmajs-mode-view-core.js')) {
        assert.equal(url.searchParams.get('v'), '0123456789abcdef0123456789abcdef01234567', 'the owned mode-view helper retains the validated synthetic release query');
        runInNewContext(modeViewCoreSource, context);
        return;
      }
      if (url.pathname.endsWith('/src/diag.js')) {
        context.Module._diagonalize = () => {};
        context.Module.HEAPF32 = new Float32Array(1);
        context.Module.onRuntimeInitialized();
        return;
      }
      throw new Error(`Unexpected mocked worker script URL: ${url.pathname}`);
    },
    mockImport(url) {
      const path = new URL(String(url)).pathname;
      imports.push(path);
      if (path.endsWith('/geometry.js')) {
        return failModuleImport ? Promise.reject(new Error('mocked geometry module load failure')) : delayedGeometry;
      }
      return Promise.resolve({ diagonalize: () => [Float32Array.of(2), Float32Array.of(0.70710677, -0.70710677)] });
    },
  };
  runInNewContext(instrumentedSource, context);
  return { handlers, messages, imports, scripts, releaseGeometry, delayedGeometry };
}

test('GNM validates bounded coordinate input and shared graph-output contract', () => {
  const request = validateNmaInput({
    name: 'three-node-path', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [7.6, 0, 0]],
    cutoffAngstrom: 4.1, modeCount: 2,
  });
  assert.equal(request.coordinatesAngstrom.length, 3);
  assert.throws(() => validateNmaInput({ ...request, extra: true }), /exactly|optional name/u);
  assert.throws(() => validateNmaInput({ ...request, cutoffAngstrom: Infinity }), /finite/u);
  const result = validateSolverResult({
    summary: 'GNM graph output', metrics: [{ label: 'Contact count', value: 2, units: 'edges' }],
    network: { label: 'three-node-path', nodeCoordinatesAngstrom: request.coordinatesAngstrom,
      nodeLabels: ['1', '2', '3'], edges: [[0, 1], [1, 2]], nodeValues: [1, 0.5, 1],
      edgeMeaning: 'GNM spatial contact, not a chemical bond', nodeValueMeaning: 'relative score',
      coordinatesMeaning: 'Supplied coordinates define contacts and are shown as supplied.' },
  });
  assert.deepEqual(result.network.edges, [[0, 1], [1, 2]]);
  assert.match(result.network.coordinatesMeaning, /define contacts/u);
  assert.throws(() => validateSolverResult({ metrics: [], network: {
    label: 'bad graph', nodeCoordinatesAngstrom: request.coordinatesAngstrom,
    nodeLabels: ['1', '2', '3'], edges: [[0, 1], [0, 1]],
  } }), /duplicate edges/u);
});

test('GNM adapter exposes allowlisted worker initialization phase and code', async () => {
  const originalWorker = globalThis.Worker;
  let worker;
  class MockWorker {
    constructor() { worker = this; this.listeners = new Map(); this.terminated = false; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage() {
      queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'error', requestId: 1, phase: 'module-import', code: 'NMA_MODULE_IMPORT',
        message: 'Pinned module import failed.',
      } }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    await assert.rejects(runNmaJsGNM({ coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0]], cutoffAngstrom: 4.1, modeCount: 1 }),
      /NMA_MODULE_IMPORT \(module-import\): Pinned module import failed\./u);
    assert.equal(worker.terminated, true, 'failed worker is terminated by adapter cleanup');
  } finally {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  }
});

test('GNM worker waits for complete engine initialization and forwards module-import failures', async () => {
  const input = { name: 'two-node-path', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0]], cutoffAngstrom: 4.1, modeCount: 1 };
  const delayed = createNmaWorkerHarness();
  await new Promise(resolve => setImmediate(resolve));
  const delayedRequest = delayed.handlers.get('message')({ data: { type: 'run', requestId: 1, input } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(delayed.scripts[0], 'https://example.test/crystal-developer/dataviewer/solvers/adapters/nmajs-mode-view-core.js?v=0123456789abcdef0123456789abcdef01234567', 'the worker loads its owned mode-view helper with the validated release identity');
  assert.ok(delayed.scripts.some(url => url.endsWith('/src/diag.js')), 'the separate fake runtime initializer is invoked only for diag.js');
  assert.equal(delayed.imports.length, 2, `WASM readiness starts both pinned module imports; posted=${JSON.stringify(delayed.messages)}`);
  assert.equal(delayed.messages.length, 0, 'a request must wait while the engine modules are loading');
  delayed.releaseGeometry({ buildKirchhoff: coordinates => [coordinates.length / 3, Float32Array.of(1, -1, -1, 1)] });
  await delayedRequest;
  assert.equal(delayed.messages[0]?.type, 'result', JSON.stringify(delayed.messages[0]));
  assert.deepEqual(JSON.parse(JSON.stringify(delayed.messages[0].result.network.edges)), [[0, 1]]);

  const failed = createNmaWorkerHarness({ failModuleImport: true });
  await new Promise(resolve => setImmediate(resolve));
  const failedRequest = failed.handlers.get('message')({ data: { type: 'run', requestId: 1, input } });
  await failedRequest;
  assert.equal(failed.messages[0]?.type, 'error');
  assert.equal(failed.messages[0]?.phase, 'module-import');
  assert.equal(failed.messages[0]?.code, 'NMA_MODULE_IMPORT');
  assert.match(failed.messages[0]?.message || '', /mocked geometry module load failure/u);
});

test('OpenMM LJ bridge contract matches independent pair energy and force reference', () => {
  const request = validateOpenMMLjInput({ separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 });
  const expected = analyticLennardJones(request);
  assert.ok(Math.abs(expected.energyKjMol - (-0.3203365942785745)) < 1e-14);
  assert.ok(Math.abs(expected.forceRightXKjMolNm - (-3.860096103487184)) < 1e-12);
  assert.deepEqual(pairPositionsAngstrom(4.5), [-2.25, 0, 0, 2.25, 0, 0]);
  const arrays = openmmLJBridgeArrays(request);
  const bridgeArgs = openmmLJInitializeArguments(arrays.map((_, index) => index + 100));
  assert.equal(arrays.length, 31);
  assert.equal(bridgeArgs.length, 40);
  assert.equal(bridgeArgs[0], 2);
  assert.equal(bridgeArgs[1], 100);
  assert.equal(bridgeArgs[2], 101);
  assert.equal(bridgeArgs.at(-2), 0.001);
  assert.throws(() => validateOpenMMLjInput({ separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1, systemXml: '<x/>' }), /exactly/u);
  assert.equal(validateOpenMMVersion('8.2'), '8.2');
  assert.equal(validateOpenMMVersion('8.2.0'), '8.2.0');
  assert.throws(() => validateOpenMMVersion('8.3.0'), /Expected OpenMM 8\.2/u);
});

test('webgpu-q public contract is restricted to supplied neutral-singlet H2', () => {
  const input = { xyzText: '2\nH2 along X\nH -0.3675 0 0\nH 0.3675 0 0', charge: 0,
    multiplicity: 1, method: 'RHF', basis: 'STO-3G' };
  const request = validateWebgpuQH2Input(input);
  assert.equal(request.distanceAngstrom, 0.735);
  assert.equal(h2ReferenceForGeometry(request.distanceAngstrom)?.totalEnergyEh, -1.116998996754004);
  assert.equal(h2ReferenceForGeometry(0.8), null, 'reference must not be attached to a different input geometry');
  const engineRequest = webgpuQWorkerRequest(request);
  assert.deepEqual(Object.keys(engineRequest).sort(), ['basis', 'charge', 'method', 'multiplicity', 'xyzText']);
  assert.equal('distanceAngstrom' in engineRequest, false, 'derived validator metadata must not leak into the strict worker schema');
  assert.equal(parseRequest(engineRequest).distanceAngstrom, 0.735, 'the final worker transport must satisfy the private CPU engine parser');
  assert.throws(() => validateWebgpuQH2Input({ ...input, charge: 1 }), /neutral singlet/u);
  assert.throws(() => validateWebgpuQH2Input({ ...input, extra: 1 }), /exactly/u);
  const xyz = resultXyz({ coordinatesAngstrom: [
    { symbol: 'H', pos: [-0.3675, 0, 0] }, { symbol: 'H', pos: [0.3675, 0, 0] },
  ] });
  assert.match(xyz, /H -0\.36750000 0\.00000000 0\.00000000/u);
  assert.match(xyz, /H 0\.36750000 0\.00000000 0\.00000000/u);
});

test('webgpu-q Vite module loads only after hosted identity and source-pin checks', () => {
  const source = readFileSync(new URL('../scripts/stage-webgpu-q-public-runtime.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*import\s+\{\s*build\s+as\s+viteBuild\s*\}\s+from\s+['"]vite['"]/mu);
  assert.ok(source.indexOf('const identity = assertDataViewerPublisherIdentity()') < source.indexOf("await import('vite')"));
  assert.ok(source.indexOf("await import('vite')") < source.indexOf('for (const file of pin.files)'));
});
