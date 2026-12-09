import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateFirstPartyCoulombMatrixSpectrumInput } from './first-party-coulomb-matrix-spectrum-contract.mjs';

const BOHR_TO_ANGSTROM = 0.529177210903;
const ELEMENT_SYMBOLS = Object.freeze([
  '', 'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar',
]);
const INVARIANT_RELATIVE_TOLERANCE = 2e-9;

function finite(value, label) {
  if (!Number.isFinite(value)) throw new RangeError(`${label} is non-finite.`);
  return value;
}

function metric(label, value, units) {
  return { label, value: finite(value, 'Coulomb-matrix descriptor'), units };
}

function makeXyz(input) {
  const count = input.atomicNumbers.length;
  const centerBohr = [0, 1, 2].map(axis => input.coordinatesBohr.reduce((sum, point) => sum + point[axis], 0) / count);
  const lines = [String(count), `${input.name}; coordinates centered for display only; no bonds encoded`];
  for (let atom = 0; atom < count; atom++) {
    const xyzAngstrom = [0, 1, 2].map(axis => finite(
      (input.coordinatesBohr[atom][axis] - centerBohr[axis]) * BOHR_TO_ANGSTROM,
      'Centered display coordinate'));
    if (!xyzAngstrom.every(value => Math.abs(value) <= 106)) {
      throw new RangeError('Centered display coordinates exceed the derived ±106 Å structure bound.');
    }
    lines.push(`${ELEMENT_SYMBOLS[input.atomicNumbers[atom]]} ${xyzAngstrom.map(value => value.toFixed(10)).join(' ')}`);
  }
  return `${lines.join('\n')}\n`;
}

export function calculateFirstPartyCoulombMatrixSpectrum(untrustedInput) {
  const input = validateFirstPartyCoulombMatrixSpectrumInput(untrustedInput);
  const count = input.atomicNumbers.length;
  const matrix = new Array(count * count).fill(0);
  let trace = 0;
  let frobeniusSquared = 0;
  for (let atom = 0; atom < count; atom++) {
    const diagonal = 0.5 * input.atomicNumbers[atom] ** 2.4;
    matrix[atom * count + atom] = diagonal;
    trace += diagonal;
    frobeniusSquared += diagonal * diagonal;
  }
  for (let first = 0; first < count; first++) {
    for (let second = first + 1; second < count; second++) {
      const a = input.coordinatesBohr[first], b = input.coordinatesBohr[second];
      const distanceBohr = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const entry = input.atomicNumbers[first] * input.atomicNumbers[second] / distanceBohr;
      if (!Number.isFinite(entry) || entry <= 0) throw new RangeError('Coulomb-matrix pair entry is non-finite or nonpositive.');
      matrix[first * count + second] = entry;
      matrix[second * count + first] = entry;
      frobeniusSquared += 2 * entry * entry;
    }
  }
  if (!matrix.every(Number.isFinite) || !Number.isFinite(trace) || !Number.isFinite(frobeniusSquared)) {
    throw new RangeError('Coulomb matrix or its invariants exceed the finite numeric range.');
  }

  const { eigenvalues, maxResidual } = symmetricEigenDecomposition(matrix, count);
  if (eigenvalues.length !== count || !eigenvalues.every(Number.isFinite)
    || eigenvalues.some((value, index) => index > 0 && value < eigenvalues[index - 1])) {
    throw new Error('Coulomb-matrix eigenvalues are not finite and sorted ascending.');
  }
  const spectralTrace = eigenvalues.reduce((sum, value) => sum + value, 0);
  const spectralFrobeniusSquared = eigenvalues.reduce((sum, value) => sum + value * value, 0);
  const traceTolerance = INVARIANT_RELATIVE_TOLERANCE * Math.max(1, Math.abs(trace));
  const frobeniusTolerance = INVARIANT_RELATIVE_TOLERANCE * Math.max(1, frobeniusSquared);
  if (Math.abs(spectralTrace - trace) > traceTolerance
    || Math.abs(spectralFrobeniusSquared - frobeniusSquared) > frobeniusTolerance) {
    throw new Error('Coulomb-matrix spectral trace or Frobenius invariant check failed.');
  }

  const metrics = [
    metric('Atom count', count, 'atoms'),
    metric('Coulomb-matrix trace', trace, 'descriptor units'),
    metric('Coulomb-matrix Frobenius norm', Math.sqrt(frobeniusSquared), 'descriptor units'),
    ...eigenvalues.map((value, index) => metric(`Sorted eigenvalue ${index + 1}`, value, 'descriptor units')),
  ];
  if (metrics.length !== count + 3 || metrics.length > 27) throw new Error('Coulomb-spectrum metric count exceeded its bound.');

  return {
    summary: `Sorted Coulomb-matrix spectral descriptor for ${count} explicitly numbered atoms; this spectrum is a representation, not a molecular energy.`,
    metrics,
    structure: {
      format: 'xyz',
      data: makeXyz(input),
      label: `Coulomb-matrix spectrum · ${input.name}`,
      units: 'Å',
    },
    provenance: {
      engine: 'Original first-party JavaScript with pinned symmetric Jacobi eigensolver',
      method: 'symmetric Coulomb-matrix eigenvalue spectrum',
      matrix: 'C_ii = 0.5*Z_i^2.4; C_ij = Z_i*Z_j/r_ij for i != j',
      coordinateUnits: 'bohr',
      diagonalConvention: 'empirical diagonal term; not a physical self-energy',
      inputSource: 'caller-supplied atomic numbers, coordinates, and opaque labels',
      eigenvalueOrder: 'ascending; repeated values are valid; eigenvectors are not emitted',
      invariance: 'spectrum is unchanged by simultaneous atom permutation and rigid coordinate transforms, up to floating-point tolerance',
      display: 'XYZ uses input atomic numbers mapped to H–Ar and coordinates converted to Å then centered for display; no bonds are encoded by this adapter',
      limits: 'Descriptor only for 2–24 caller-supplied atoms with atomic numbers 1–18; not an energy, force, geometry optimizer, unique molecular identifier, chirality detector, or accuracy prediction.',
      eigensolverResidual: maxResidual,
    },
  };
}
