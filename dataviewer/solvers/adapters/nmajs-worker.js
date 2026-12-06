const SOURCE_COMMIT = 'cb63218e4b611aec61b421d31e6eb1828567b382';
const BASE = `../../../assets/solvers/nmajs-${SOURCE_COMMIT}/runtime/`;
let resolveWasmReady, rejectWasmReady;
let initializationPhase = 'runtime-script';
let initializationFailurePhase = null;
const wasmReady = new Promise((resolve, reject) => { resolveWasmReady = resolve; rejectWasmReady = reject; });

globalThis.Module = {
  locateFile(file) {
    if (file !== 'diag.wasm') throw new Error('Unexpected nmaJS runtime asset.');
    return new URL(`${BASE}src/diag.wasm`, self.location.href).href;
  },
  onRuntimeInitialized() { resolveWasmReady(); },
  onAbort() { initializationFailurePhase = 'wasm-initialize'; rejectWasmReady(new Error('nmaJS WebAssembly initialization failed.')); },
};

async function initialize() {
  try {
    initializationPhase = 'runtime-script';
    importScripts(new URL(`${BASE}src/diag.js`, self.location.href).href);
    initializationPhase = 'wasm-initialize';
    let timeoutId;
    const timeout = new Promise((_, reject) => { timeoutId = setTimeout(() => reject(new Error('nmaJS WebAssembly initialization exceeded 10 seconds.')), 10_000); });
    try { await Promise.race([wasmReady, timeout]); }
    finally { clearTimeout(timeoutId); }
    initializationPhase = 'runtime-api-check';
    if (typeof Module?._diagonalize !== 'function' || !(Module.HEAPF32 instanceof Float32Array)) throw new Error('Pinned nmaJS diagonalizer did not initialize.');
    initializationPhase = 'module-import';
    const [geometry, nma] = await Promise.all([
      import(new URL(`${BASE}js/geometry.js`, self.location.href).href),
      import(new URL(`${BASE}js/nma.js`, self.location.href).href),
    ]);
    initializationPhase = 'module-api-check';
    if (typeof geometry.buildKirchhoff !== 'function' || typeof nma.diagonalize !== 'function') throw new Error('Pinned nmaJS module exports do not match the reviewed adapter contract.');
    return { buildKirchhoff: geometry.buildKirchhoff, diagonalize: nma.diagonalize };
  } catch (error) { initializationFailurePhase = initializationPhase; throw error; }
}
const engineReady = initialize();
// A load failure is reported by the request handler below. Mark it handled
// immediately so a delayed first request does not produce an unhandled-reject
// event before it can observe the same failure.
void engineReady.catch(() => {});

function validateInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('GNM input must be an object.');
  const keys = ['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'name'];
  if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw new TypeError('GNM worker input schema is invalid.');
  if (!Array.isArray(value.coordinatesAngstrom) || value.coordinatesAngstrom.length < 2 || value.coordinatesAngstrom.length > 64
    || !value.coordinatesAngstrom.every(point => Array.isArray(point) && point.length === 3 && point.every(number => Number.isFinite(number) && Math.abs(number) <= 1000))) {
    throw new RangeError('GNM worker requires 2–64 finite coordinate triples within ±1000 angstrom.');
  }
  if (!Number.isFinite(value.cutoffAngstrom) || value.cutoffAngstrom <= 0 || value.cutoffAngstrom > 100
    || !Number.isSafeInteger(value.modeCount) || value.modeCount < 1 || value.modeCount >= value.coordinatesAngstrom.length
    || typeof value.name !== 'string' || !/^[A-Za-z0-9-]{1,48}$/u.test(value.name)) throw new RangeError('GNM worker input values are outside the validated scope.');
  return value;
}

function calculate(input, engine) {
  const coordinates = Float32Array.from(input.coordinatesAngstrom.flat());
  const [nodeCount, matrix] = engine.buildKirchhoff(coordinates, input.cutoffAngstrom);
  if (nodeCount !== input.coordinatesAngstrom.length || matrix.length !== nodeCount * nodeCount) throw new Error('GNM geometry module returned an unexpected matrix size.');
  const contacts = [];
  const adjacency = Array.from({ length: nodeCount }, () => []);
  for (let i = 0; i < nodeCount; i++) {
    for (let j = i + 1; j < nodeCount; j++) {
      if (matrix[i * nodeCount + j] < 0) { contacts.push([i, j]); adjacency[i].push(j); adjacency[j].push(i); }
    }
  }
  const visited = new Set([0]), queue = [0];
  while (queue.length) for (const next of adjacency[queue.shift()]) if (!visited.has(next)) { visited.add(next); queue.push(next); }
  if (visited.size !== nodeCount) throw new Error('GNM contact graph must be connected (one zero translation mode).');
  const [eigenvalues, eigenvectors] = engine.diagonalize(matrix, nodeCount, input.modeCount);
  if (eigenvalues.length !== input.modeCount || eigenvectors.length !== input.modeCount * nodeCount
    || !Array.from(eigenvalues).every(value => Number.isFinite(value) && value > 0)
    || !Array.from(eigenvectors).every(Number.isFinite)) throw new Error('nmaJS returned incomplete or invalid positive-mode eigenpairs.');
  const fluctuations = Array(nodeCount).fill(0);
  for (let mode = 0; mode < eigenvalues.length; mode++) {
    for (let node = 0; node < nodeCount; node++) {
      const component = eigenvectors[mode * nodeCount + node];
      fluctuations[node] += component * component / eigenvalues[mode];
    }
  }
  if (!fluctuations.every(Number.isFinite)) throw new Error('GNM returned a non-finite relative fluctuation.');
  const metrics = [
    { label: 'GNM node count', value: nodeCount, units: 'nodes' },
    { label: 'GNM contact count', value: contacts.length, units: 'undirected graph edges' },
    ...Array.from(eigenvalues, (value, index) => ({ label: `GNM nonzero eigenvalue ${index + 1}`, value, units: 'dimensionless Kirchhoff graph value' })),
    ...fluctuations.map((value, index) => ({ label: `GNM relative fluctuation node ${index + 1}`, value, units: 'relative, uncalibrated' })),
  ];
  return {
    summary: `Pinned nmaJS computes a coarse-grained Gaussian Network Model for ${nodeCount} supplied C-alpha-like sites, using ${contacts.length} contacts and ${eigenvalues.length} positive modes. Fluctuation scores are relative and uncalibrated; scalar GNM values do not define unique three-dimensional displacement directions.`,
    metrics,
    network: {
      label: `GNM contact network · ${input.name}`,
      nodeCoordinatesAngstrom: input.coordinatesAngstrom,
      nodeLabels: input.coordinatesAngstrom.map((_, index) => String(index + 1)),
      edges: contacts, nodeValues: fluctuations,
      nodeValueMeaning: 'relative, uncalibrated mean-square fluctuation; marker size and color show the score',
      edgeMeaning: 'spatial contact in the GNM graph, not a chemical bond',
    },
    provenance: {
      engine: 'nmaJS', version: 'pinned source commit', sourceCommit: SOURCE_COMMIT,
      method: 'Gaussian Network Model (GNM) Kirchhoff matrix and positive-mode diagonalization',
      inputCoordinateMeaning: 'synthetic C-alpha-like sites in angstrom', cutoffAngstrom: input.cutoffAngstrom, modeCount: input.modeCount,
      fluctuationDefinition: 'sum of selected positive-mode eigenvector component squared divided by its eigenvalue',
      licenseScope: 'nmaJS MIT with retained GCC Runtime Library Exception 3.1 and Reference-LAPACK/LAPACKE/ReferenceBLAS notices',
      limits: 'No atomic energy, molecular dynamics, calibrated fluctuation units, or unique 3D displacement directions.',
    },
  };
}

self.addEventListener('message', async event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  let phase = 'input-validation';
  try {
    const input = validateInput(message.input);
    phase = 'engine-initialization';
    const engine = await engineReady;
    if (!engine) throw new Error('nmaJS worker did not become ready.');
    phase = 'calculation';
    self.postMessage({ type: 'result', requestId: 1, result: calculate(input, engine) });
  } catch (error) {
    const failurePhase = initializationFailurePhase || phase;
    const codes = {
      'input-validation': 'NMA_INPUT_INVALID',
      'runtime-script': 'NMA_RUNTIME_SCRIPT',
      'wasm-initialize': 'NMA_WASM_INITIALIZATION',
      'runtime-api-check': 'NMA_RUNTIME_API',
      'module-import': 'NMA_MODULE_IMPORT',
      'module-api-check': 'NMA_MODULE_API',
      'engine-initialization': 'NMA_ENGINE_INITIALIZATION',
      calculation: 'NMA_CALCULATION',
    };
    self.postMessage({ type: 'error', requestId: 1, phase: failurePhase, code: codes[failurePhase] || 'NMA_WORKER_ERROR',
      message: String(error?.message || error).slice(0, 320) });
  }
});
