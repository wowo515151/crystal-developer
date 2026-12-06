const MAX_DIMENSION = 64;
const MAX_SWEEPS = 96;

/**
 * First-party cyclic Jacobi diagonalization for real symmetric matrices.
 * Values are sorted ascending; vectors are mode-major and paired by index.
 * The original matrix is retained for independent norm/orthogonality/residual
 * checks before any eigenpair is returned.
 */
export function symmetricEigenDecomposition(input, dimension) {
  if (!Number.isSafeInteger(dimension) || dimension < 1 || dimension > MAX_DIMENSION
    || (!Array.isArray(input) && !ArrayBuffer.isView(input)) || input.length !== dimension * dimension) {
    throw new TypeError(`Symmetric eigensolver requires a flat ${MAX_DIMENSION}-dimension-bounded square matrix.`);
  }
  if (!Array.from(input).every(value => typeof value === 'number' && Number.isFinite(value))) {
    throw new TypeError('Symmetric matrix must contain only finite numeric entries.');
  }
  const original = Float64Array.from(input);
  let matrixScale = 1;
  let matrixNormInfinity = 0;
  for (let row = 0; row < dimension; row++) {
    let rowSum = 0;
    for (let col = 0; col < dimension; col++) {
      const value = original[row * dimension + col];
      matrixScale = Math.max(matrixScale, Math.abs(value));
      rowSum += Math.abs(value);
      const transpose = original[col * dimension + row];
      if (Math.abs(value - transpose) > 1e-13 * matrixScale) throw new TypeError('Matrix must be symmetric within scaled tolerance.');
    }
    if (!Number.isFinite(rowSum)) throw new RangeError('Symmetric matrix row norm exceeds the finite numeric range.');
    matrixNormInfinity = Math.max(matrixNormInfinity, rowSum);
  }

  const a = Float64Array.from(original);
  const vectorsByColumn = new Float64Array(dimension * dimension);
  for (let i = 0; i < dimension; i++) vectorsByColumn[i * dimension + i] = 1;
  const convergenceTolerance = 1e-13 * matrixScale;
  let converged = dimension === 1;
  let sweeps = 0;
  for (; sweeps < MAX_SWEEPS && !converged; sweeps++) {
    let largestOffDiagonal = 0;
    for (let p = 0; p < dimension; p++) {
      for (let q = p + 1; q < dimension; q++) largestOffDiagonal = Math.max(largestOffDiagonal, Math.abs(a[p * dimension + q]));
    }
    if (largestOffDiagonal <= convergenceTolerance) { converged = true; break; }

    for (let p = 0; p < dimension; p++) {
      for (let q = p + 1; q < dimension; q++) {
        const pq = p * dimension + q;
        const apq = a[pq];
        if (Math.abs(apq) <= convergenceTolerance / dimension) continue;
        const app = a[p * dimension + p];
        const aqq = a[q * dimension + q];
        const tau = (aqq - app) / (2 * apq);
        const sign = tau < 0 ? -1 : 1;
        const t = sign / (Math.abs(tau) + Math.hypot(1, tau));
        const cosine = 1 / Math.hypot(1, t);
        const sine = t * cosine;

        a[p * dimension + p] = app - t * apq;
        a[q * dimension + q] = aqq + t * apq;
        a[pq] = 0;
        a[q * dimension + p] = 0;
        for (let k = 0; k < dimension; k++) {
          if (k === p || k === q) continue;
          const kp = k * dimension + p;
          const kq = k * dimension + q;
          const akp = a[kp];
          const akq = a[kq];
          const nextP = cosine * akp - sine * akq;
          const nextQ = sine * akp + cosine * akq;
          a[kp] = nextP; a[p * dimension + k] = nextP;
          a[kq] = nextQ; a[q * dimension + k] = nextQ;
        }
        for (let row = 0; row < dimension; row++) {
          const vp = row * dimension + p;
          const vq = row * dimension + q;
          const oldP = vectorsByColumn[vp];
          const oldQ = vectorsByColumn[vq];
          vectorsByColumn[vp] = cosine * oldP - sine * oldQ;
          vectorsByColumn[vq] = sine * oldP + cosine * oldQ;
        }
      }
    }
  }
  if (!converged) {
    let largest = 0;
    for (let p = 0; p < dimension; p++) for (let q = p + 1; q < dimension; q++) largest = Math.max(largest, Math.abs(a[p * dimension + q]));
    converged = largest <= convergenceTolerance;
  }
  if (!converged) throw new Error('Symmetric Jacobi iteration did not converge within its fixed sweep limit.');

  const order = Array.from({ length: dimension }, (_, index) => index)
    .sort((left, right) => a[left * dimension + left] - a[right * dimension + right] || left - right);
  const values = order.map(index => a[index * dimension + index]);
  const vectors = Array(dimension * dimension);
  for (let mode = 0; mode < dimension; mode++) {
    for (let site = 0; site < dimension; site++) vectors[mode * dimension + site] = vectorsByColumn[site * dimension + order[mode]];
  }
  if (!values.every(Number.isFinite) || !vectors.every(Number.isFinite)) throw new Error('Symmetric Jacobi solver produced a non-finite eigenpair.');

  let maxResidual = 0;
  for (let mode = 0; mode < dimension; mode++) {
    const offset = mode * dimension;
    let normSquared = 0;
    for (let i = 0; i < dimension; i++) normSquared += vectors[offset + i] ** 2;
    if (!Number.isFinite(normSquared) || Math.abs(normSquared - 1) > 1e-9) throw new Error('Jacobi eigenvector norm check failed.');
    for (let previous = 0; previous < mode; previous++) {
      let dot = 0;
      for (let i = 0; i < dimension; i++) dot += vectors[offset + i] * vectors[previous * dimension + i];
      if (!Number.isFinite(dot) || Math.abs(dot) > 1e-9) throw new Error('Jacobi eigenvector orthogonality check failed.');
    }
    let residualSquared = 0;
    for (let row = 0; row < dimension; row++) {
      let product = 0;
      for (let col = 0; col < dimension; col++) product += original[row * dimension + col] * vectors[offset + col];
      const residual = product - values[mode] * vectors[offset + row];
      if (!Number.isFinite(product) || !Number.isFinite(residual)) throw new Error('Jacobi eigenpair residual is non-finite.');
      residualSquared += residual * residual;
    }
    const residualNorm = Math.sqrt(residualSquared);
    maxResidual = Math.max(maxResidual, residualNorm);
    const scaledLimit = 1e-10 * Math.max(1, matrixNormInfinity, Math.abs(values[mode]));
    if (!Number.isFinite(residualNorm) || residualNorm > scaledLimit) throw new Error('Jacobi eigenpair residual check failed.');
  }
  return { eigenvalues: values, eigenvectorsModeMajor: vectors, maxResidual };
}
