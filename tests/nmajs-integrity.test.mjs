import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const workerSource = readFileSync(new URL('../dataviewer/solvers/adapters/nmajs-worker.js', import.meta.url), 'utf8');

async function runWorker({ coordinates, matrix, eigenvalues, eigenvectors, mutateWorkingMatrix }) {
  const instrumented = workerSource.replaceAll('import(new URL(', 'mockImport(new URL(');
  const handlers = new Map(), messages = [];
  let imported = 0, finishImports;
  const importsReady = new Promise(resolve => { finishImports = resolve; });
  const self = {
    location: { href: 'https://example.test/crystal-developer/dataviewer/solvers/adapters/nmajs-worker.js' },
    addEventListener(type, handler) { handlers.set(type, handler); },
    postMessage(message) { messages.push(message); },
  };
  const context = {
    self, URL, Float32Array, Float64Array, Array, Number, Math, Set,
    setTimeout, clearTimeout,
    importScripts() {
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
  assert.match(workerSource, /await Promise\.all\(\[\s*import\(new URL\(`\$\{BASE\}js\/geometry\.js`/u);
  assert.ok(workerSource.indexOf('diagonalizeWithIntegrity(\n    matrix, nodeCount, input.modeCount') < workerSource.indexOf('const fluctuations = Array(nodeCount).fill(0)'));
});
