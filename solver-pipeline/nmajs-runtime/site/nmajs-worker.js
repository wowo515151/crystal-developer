let resolveReady;
let rejectReady;
let engine;

const ready = new Promise((resolve, reject) => {
  resolveReady = resolve;
  rejectReady = reject;
});

globalThis.Module = {
  locateFile(file) {
    if (file !== 'diag.wasm') throw new Error('Unexpected nmaJS runtime asset');
    return new URL('./runtime/src/diag.wasm', self.location.href).href;
  },
  onRuntimeInitialized() { resolveReady(); },
  onAbort() { rejectReady(new Error('nmaJS WASM initialization aborted')); },
};

async function initialize() {
  try {
    importScripts('./runtime/src/diag.js');
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('WASM initialization timed out')), 10_000));
    await Promise.race([ready, timeout]);
    if (typeof Module?._diagonalize !== 'function' || !(Module.HEAPF32 instanceof Float32Array)) {
      throw new Error('nmaJS diagonalization API did not initialize');
    }
    const geometry = await import('./runtime/js/geometry.js');
    const nma = await import('./runtime/js/nma.js');
    const { bindNmaModules } = await import('./engine-contract.mjs');
    engine = bindNmaModules(geometry, nma);
    self.postMessage({ type: 'ready' });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Engine initialization failed' });
  }
}
void initialize();

self.addEventListener('message', event => {
  if (event.data?.type !== 'run') return;
  try {
    if (!engine) throw new Error('nmaJS is not ready');
    const { input, requestId } = event.data;
    const coords = Float32Array.from(input.coordinatesAngstrom.flat());
    const [nodeCount, matrix] = engine.buildKirchhoff(coords, input.cutoffAngstrom);
    const [eigenvalues, eigenvectors] = engine.diagonalize(matrix, nodeCount, input.modeCount);
    const fluctuations = Array(nodeCount).fill(0);
    for (let mode = 0; mode < eigenvalues.length; mode++) {
      for (let node = 0; node < nodeCount; node++) {
        const component = eigenvectors[mode * nodeCount + node];
        fluctuations[node] += component * component / eigenvalues[mode];
      }
    }
    const contacts = [];
    for (let i = 0; i < nodeCount; i++) {
      for (let j = i + 1; j < nodeCount; j++) {
        if (matrix[i * nodeCount + j] < 0) contacts.push([i, j]);
      }
    }
    const result = {
      name: input.name,
      method: 'Gaussian Network Model (GNM)',
      coordinateMeaning: 'synthetic C-alpha-like sites in angstrom',
      cutoffAngstrom: input.cutoffAngstrom,
      nodeCount,
      contacts,
      kirchhoffMatrix: Array.from({ length: nodeCount }, (_, row) => Array.from(matrix.slice(row * nodeCount, (row + 1) * nodeCount))),
      eigenvalues: Array.from(eigenvalues),
      eigenvectors: Array.from(eigenvectors),
      relativeMeanSquareFluctuations: fluctuations,
      fluctuationUnits: 'relative, uncalibrated (sum of selected eigenvector component squared / eigenvalue)',
      limitations: ['Coarse-grained scalar GNM; no atomic energy or molecular dynamics.', 'GNM scalar modes do not specify unique 3D displacement directions.'],
    };
    self.postMessage({ type: 'result', requestId, result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'GNM calculation failed' });
  }
});
