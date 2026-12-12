import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import '../dataviewer/solvers/adapters/nmajs-mode-view-core.js';

const workerSource = readFileSync(new URL('../dataviewer/solvers/adapters/nmajs-worker.js', import.meta.url), 'utf8');
const modeViewCore = globalThis.CrystalDeveloperNmaJsModeViewCore;

async function runWorker({ coordinates, matrix, eigenvalues, eigenvectors, mutateWorkingMatrix, selectedPositiveModeIndex }) {
  const instrumented = workerSource.replaceAll('import(new URL(', 'mockImport(new URL(');
  const handlers = new Map(), messages = [];
  let imported = 0, finishImports;
  const importsReady = new Promise(resolve => { finishImports = resolve; });
  const self = {
    location: { href: 'https://example.test/crystal-developer/dataviewer/solvers/adapters/nmajs-worker.js?v=0123456789abcdef0123456789abcdef01234567' },
    addEventListener(type, handler) { handlers.set(type, handler); },
    postMessage(message) { messages.push(message); },
  };
  const context = {
    self, URL, Float32Array, Float64Array, Array, Number, Math, Set,
    CrystalDeveloperNmaJsModeViewCore: modeViewCore,
    setTimeout, clearTimeout,
    importScripts(url) {
      const importedUrl = new URL(String(url));
      assert.equal(importedUrl.origin, 'https://example.test');
      if (importedUrl.pathname.endsWith('/nmajs-mode-view-core.js')) {
        assert.equal(importedUrl.search, '?v=0123456789abcdef0123456789abcdef01234567');
        return;
      }
      assert.equal(importedUrl.pathname.endsWith('/src/diag.js'), true);
      context.Module._diagonalize = () => {};
      context.Module.HEAPF32 = new Float32Array(1);
      context.Module.onRuntimeInitialized();
    },
    mockImport(url) {
      const path = new URL(String(url)).pathname;
      let result;
      if (path.endsWith('/geometry.js')) {
        result = { buildKirchhoff: () => [coordinates.length, Float32Array.from(matrix)] };
      } else if (path.endsWith('/nma.js')) {
        result = { diagonalize: working => {
          if (mutateWorkingMatrix) mutateWorkingMatrix(working);
          return [Float32Array.from(eigenvalues), Float32Array.from(eigenvectors)];
        } };
      } else {
        throw new Error(`Unexpected first-party module import ${path}`);
      }
      imported++;
      if (imported === 2) finishImports();
      return Promise.resolve(result);
    },
  };
  runInNewContext(instrumented, context);
  await importsReady;
  await new Promise(resolve => setTimeout(resolve, 0));
  const input = { name: 'integrity-fixture', coordinatesAngstrom: coordinates, cutoffAngstrom: 4.1, modeCount: eigenvalues.length };
  if (selectedPositiveModeIndex !== undefined) input.selectedPositiveModeIndex = selectedPositiveModeIndex;
  await handlers.get('message')({ data: { type: 'run', requestId: 1, input } });
  return messages.at(-1);
}

const pathCoordinates = [[0, 0, 0], [3.8, 0, 0], [7.6, 0, 0]];
const pathMatrix = [1, -1, 0, -1, 2, -1, 0, -1, 1];
const pathValues = [1, 3];
const pathVectors = [1 / Math.sqrt(2), 0, -1 / Math.sqrt(2), 1 / Math.sqrt(6), -2 / Math.sqrt(6), 1 / Math.sqrt(6)];

test('public NMA worker accepts valid path and triangle fixture eigenpairs', async () => {
  const path = await runWorker({ coordinates: pathCoordinates, matrix: pathMatrix, eigenvalues: pathValues, eigenvectors: pathVectors });
  assert.equal(path.type, 'result', JSON.stringify(path));
  assert.deepEqual(Array.from(path.result.metrics).slice(0, 2).map(metric => metric.value), [3, 2]);

  const triangle = await runWorker({
    coordinates: [[0, 0, 0], [3.8, 0, 0], [1.9, 3.2908965343808667, 0]],
    matrix: [2, -1, -1, -1, 2, -1, -1, -1, 2], eigenvalues: [3, 3],
    eigenvectors: [1 / Math.sqrt(2), -1 / Math.sqrt(2), 0, 1 / Math.sqrt(6), 1 / Math.sqrt(6), -2 / Math.sqrt(6)],
  });
  assert.equal(triangle.type, 'result', JSON.stringify(triangle));
});

test('public NMA worker returns selected absolute mode components without changing geometry', async () => {
  const coordinates = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]];
  const matrix = [1,-1,0,0,-1,2,-1,0,0,-1,2,-1,0,0,-1,1];
  const eigenvalues = [2-Math.sqrt(2), 2, 2+Math.sqrt(2)];
  const first = [0.6532814824381883, 0.27059805007309856, -0.2705980500730985, -0.6532814824381883];
  const second = [0.5, -0.5, -0.5, 0.5];
  const third = [0.27059805007309856, -0.6532814824381884, 0.6532814824381882, -0.2705980500730986];
  const output = await runWorker({ coordinates, matrix, eigenvalues, eigenvectors: [...first, ...second, ...third], selectedPositiveModeIndex: 1 });
  assert.equal(output.type, 'result', JSON.stringify(output));
  assert.deepEqual(output.result.network.nodeCoordinatesAngstrom, coordinates);
  assert.deepEqual(Array.from(output.result.network.edges, edge => Array.from(edge)), [[0,1],[1,2],[2,3]]);
  assert.ok(output.result.network.nodeValues.every((value, index) => Math.abs(value - Math.abs(first[index])) <= 1e-6));
  assert.ok(output.result.metrics.every(metric => !metric.label.includes('absolute component') || metric.units === 'dimensionless normalized eigenvector component'));
  assert.match(output.result.summary, /absolute components of returned positive mode 1/u);
  assert.match(output.result.summary, /bases in repeated or near spectra can vary/u);
  assert.equal(output.result.network.nodeValueMeaning, 'absolute component of returned positive mode 1; dimensionless normalized eigenvector component');
});

test('public NMA worker rejects swapped normalized orthogonal vectors for correct path eigenvalues', async () => {
  const lowMode = [1 / Math.sqrt(2), 0, -1 / Math.sqrt(2)];
  const highMode = [1 / Math.sqrt(6), -2 / Math.sqrt(6), 1 / Math.sqrt(6)];
  const output = await runWorker({ coordinates: pathCoordinates, matrix: pathMatrix,
    eigenvalues: pathValues, eigenvectors: [...highMode, ...lowMode] });
  assert.equal(output.type, 'error');
  assert.equal(output.code, 'NMA_CALCULATION');
  assert.match(output.message, /eigenvector residual/u);
});

test('public NMA worker validates eigenpairs against the original matrix if diagonalize mutates its input', async () => {
  const output = await runWorker({ coordinates: pathCoordinates, matrix: pathMatrix, eigenvalues: pathValues,
    eigenvectors: [1, 0, 0, 0, 1, 0],
    mutateWorkingMatrix(working) { working.fill(0); working[0] = 1; working[4] = 3; },
  });
  assert.equal(output.type, 'error');
  assert.equal(output.code, 'NMA_CALCULATION');
  assert.match(output.message, /eigenvector residual/u);
});

test('public NMA worker rejects non-finite Kirchhoff matrices before producing fluctuations', async () => {
  const matrix = pathMatrix.slice();
  matrix[0] = Number.NaN;
  const output = await runWorker({ coordinates: pathCoordinates, matrix, eigenvalues: pathValues, eigenvectors: pathVectors });
  assert.equal(output.type, 'error');
  assert.equal(output.code, 'NMA_CALCULATION');
  assert.match(output.message, /matrix contains non-finite/u);
});

test('public NMA worker preserves its reviewed two-module initialization sequence', () => {
  assert.equal(workerSource.split('import(new URL(').length - 1, 2);
  assert.match(workerSource, /new URL\('\.\/nmajs-mode-view-core\.js', workerUrl\)/u);
  assert.match(workerSource, /modeViewScriptUrl\.searchParams\.set\('v', workerVersions\[0\]\)/u);
  assert.match(workerSource, /await Promise\.all\(\[\s*import\(new URL\(`\$\{BASE\}js\/geometry\.js`/u);
  assert.ok(workerSource.indexOf('diagonalizeWithIntegrity(\n    matrix, nodeCount, input.modeCount') < workerSource.indexOf('const fluctuations = Array(nodeCount).fill(0)'));
});
