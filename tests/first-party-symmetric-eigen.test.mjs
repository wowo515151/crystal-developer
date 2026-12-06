import test from 'node:test';
import assert from 'node:assert/strict';
import { symmetricEigenDecomposition } from '../dataviewer/solvers/adapters/first-party-symmetric-eigen.mjs';

function matrixFromEdges(size, edges, diagonal = 0, offDiagonal = 1) {
  const matrix = Array(size * size).fill(0);
  for (let i = 0; i < size; i++) matrix[i * size + i] = diagonal;
  for (const [i, j] of edges) matrix[i * size + j] = matrix[j * size + i] = offDiagonal;
  return matrix;
}

function assertEigenpairs(matrix, dimension, result, tolerance = 1e-10) {
  const { eigenvalues, eigenvectorsModeMajor } = result;
  assert.equal(eigenvalues.length, dimension);
  assert.equal(eigenvectorsModeMajor.length, dimension * dimension);
  for (let mode = 0; mode < dimension; mode++) {
    const vector = eigenvectorsModeMajor.slice(mode * dimension, (mode + 1) * dimension);
    const norm = Math.hypot(...vector);
    assert.ok(Math.abs(norm - 1) < tolerance, `mode ${mode} norm ${norm}`);
    for (let other = 0; other < mode; other++) {
      const otherVector = eigenvectorsModeMajor.slice(other * dimension, (other + 1) * dimension);
      const dot = vector.reduce((sum, value, index) => sum + value * otherVector[index], 0);
      assert.ok(Math.abs(dot) < tolerance, `modes ${mode}/${other} dot ${dot}`);
    }
    for (let row = 0; row < dimension; row++) {
      const product = matrix.slice(row * dimension, (row + 1) * dimension)
        .reduce((sum, value, col) => sum + value * vector[col], 0);
      assert.ok(Math.abs(product - eigenvalues[mode] * vector[row]) < tolerance, `mode ${mode} residual row ${row}`);
    }
  }
}

test('2x2 symmetric matrix returns sorted values paired with mode-major vectors', () => {
  const matrix = [2, 1, 1, 2];
  const result = symmetricEigenDecomposition(matrix, 2);
  assert.deepEqual(result.eigenvalues, [1, 3]);
  assertEigenpairs(matrix, 2, result);
  assert.ok(result.eigenvectorsModeMajor[0] * result.eigenvectorsModeMajor[1] < 0, 'lowest mode is anti-symmetric');
});

test('three-node path adjacency has analytic spectrum and checked eigenpairs', () => {
  const matrix = matrixFromEdges(3, [[0, 1], [1, 2]]);
  const result = symmetricEigenDecomposition(matrix, 3);
  const expected = [-Math.SQRT2, 0, Math.SQRT2];
  result.eigenvalues.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-12));
  assertEigenpairs(matrix, 3, result);
});

test('six-cycle spectrum retains repeated eigenvalues with their vectors', () => {
  const matrix = matrixFromEdges(6, [[0, 1], [0, 5], [1, 2], [2, 3], [3, 4], [4, 5]]);
  const result = symmetricEigenDecomposition(matrix, 6);
  const expected = [-2, -1, -1, 1, 1, 2];
  result.eigenvalues.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-12));
  assertEigenpairs(matrix, 6, result);
});

test('bounded 64-site path returns finite sorted eigenpairs', () => {
  const size = 64;
  const edges = Array.from({ length: size - 1 }, (_, index) => [index, index + 1]);
  const matrix = matrixFromEdges(size, edges);
  const result = symmetricEigenDecomposition(matrix, size);
  assert.ok(result.eigenvalues.every(Number.isFinite));
  assert.ok(result.eigenvalues.every((value, index) => index === 0 || result.eigenvalues[index - 1] <= value));
  assertEigenpairs(matrix, size, result, 1e-9);
});

test('rejects nonsymmetric, non-finite, wrong-sized, and over-limit matrices', () => {
  assert.throws(() => symmetricEigenDecomposition([1, 2, 0, 1], 2), /symmetric/u);
  assert.throws(() => symmetricEigenDecomposition([1, Number.NaN, Number.NaN, 1], 2), /finite/u);
  assert.throws(() => symmetricEigenDecomposition(['1', 0, 0, 1], 2), /numeric entries/u);
  assert.throws(() => symmetricEigenDecomposition([1, 0, 0], 2), /square matrix/u);
  assert.throws(() => symmetricEigenDecomposition(new Array(65 * 65).fill(0), 65), /square matrix/u);
  assert.throws(() => symmetricEigenDecomposition([1e308, 1e308, 1e308, 1e308], 2), /row norm/u);
});
