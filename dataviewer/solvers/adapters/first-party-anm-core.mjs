import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateFirstPartyANMInput } from './first-party-anm-contract.mjs';

const RIGID_ZERO_MODE_COUNT = 6;
const ZERO_MODE_RELATIVE_TOLERANCE = 1e-8;
const DEGENERACY_RELATIVE_TOLERANCE = 1e-8;

export function calculateFirstPartyANM(untrustedInput) {
  const input = validateFirstPartyANMInput(untrustedInput);
  const siteCount = input.coordinatesAngstrom.length;
  const dimension = 3 * siteCount;
  const unitSpringHessian = Array(dimension * dimension).fill(0);
  const edges = [];
  for (let left = 0; left < siteCount; left++) {
    const a = input.coordinatesAngstrom[left];
    for (let right = left + 1; right < siteCount; right++) {
      const b = input.coordinatesAngstrom[right];
      const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance < input.cutoffAngstrom) {
        if (distance < 0.001) throw new RangeError('Contact vector is degenerate below 0.001 Å.');
        edges.push([left, right]);
        const unit = [dx / distance, dy / distance, dz / distance];
        for (let rowAxis = 0; rowAxis < 3; rowAxis++) {
          for (let colAxis = 0; colAxis < 3; colAxis++) {
            const block = unit[rowAxis] * unit[colAxis];
            const leftRow = 3 * left + rowAxis, leftCol = 3 * left + colAxis;
            const rightRow = 3 * right + rowAxis, rightCol = 3 * right + colAxis;
            unitSpringHessian[leftRow * dimension + leftCol] += block;
            unitSpringHessian[rightRow * dimension + rightCol] += block;
            unitSpringHessian[leftRow * dimension + rightCol] -= block;
            unitSpringHessian[rightRow * dimension + leftCol] -= block;
          }
        }
      }
    }
  }
  if (edges.length < siteCount - 1) throw new RangeError('ANM contact graph must be connected.');
  const adjacency = Array.from({ length: siteCount }, () => []);
  for (const [left, right] of edges) { adjacency[left].push(right); adjacency[right].push(left); }
  const visited = new Set([0]), queue = [0];
  while (queue.length) {
    const site = queue.shift();
    for (const next of adjacency[site]) if (!visited.has(next)) { visited.add(next); queue.push(next); }
  }
  if (visited.size !== siteCount) throw new RangeError('ANM contact graph must be connected.');

  let hessianInfinityNorm = 0;
  for (let row = 0; row < dimension; row++) {
    let rowSum = 0;
    for (let col = 0; col < dimension; col++) rowSum += Math.abs(unitSpringHessian[row * dimension + col]);
    hessianInfinityNorm = Math.max(hessianInfinityNorm, rowSum);
  }
  const graphScale = Math.max(1, hessianInfinityNorm);
  const zeroTolerance = ZERO_MODE_RELATIVE_TOLERANCE * graphScale;
  const degeneracyTolerance = DEGENERACY_RELATIVE_TOLERANCE * graphScale;
  const eigen = symmetricEigenDecomposition(unitSpringHessian, dimension);
  const zeroIndices = [];
  for (let index = 0; index < eigen.eigenvalues.length; index++) {
    const value = eigen.eigenvalues[index];
    if (value < -zeroTolerance) throw new Error('ANM Hessian has a negative eigenvalue outside scaled zero tolerance.');
    if (Math.abs(value) <= zeroTolerance) zeroIndices.push(index);
  }
  if (zeroIndices.length !== RIGID_ZERO_MODE_COUNT
    || zeroIndices.some((index, ordinal) => index !== ordinal)) {
    throw new RangeError(`Connected rigid ANM model must have exactly ${RIGID_ZERO_MODE_COUNT} rigid zero modes; extra floppy or missing modes are unsupported.`);
  }
  const positiveValues = eigen.eigenvalues.slice(RIGID_ZERO_MODE_COUNT);
  const expectedPositiveCount = dimension - RIGID_ZERO_MODE_COUNT;
  if (positiveValues.length !== expectedPositiveCount
    || positiveValues.some(value => !Number.isFinite(value) || value <= zeroTolerance)) {
    throw new Error('ANM Hessian positive spectrum is incomplete.');
  }
  if (input.modeCount < positiveValues.length) {
    const boundary = positiveValues[input.modeCount - 1];
    const next = positiveValues[input.modeCount];
    if (Math.abs(next - boundary) <= degeneracyTolerance) {
      throw new RangeError('Selected ANM modes would split a degenerate eigenvalue group.');
    }
  }

  const fluctuations = Array(siteCount).fill(0);
  for (let selected = 0; selected < input.modeCount; selected++) {
    const eigenIndex = RIGID_ZERO_MODE_COUNT + selected;
    const scaledEigenvalue = input.springScale * positiveValues[selected];
    const offset = eigenIndex * dimension;
    for (let site = 0; site < siteCount; site++) {
      let componentNormSquared = 0;
      for (let axis = 0; axis < 3; axis++) {
        const component = eigen.eigenvectorsModeMajor[offset + 3 * site + axis];
        componentNormSquared += component * component;
      }
      fluctuations[site] += componentNormSquared / scaledEigenvalue;
    }
  }
  if (!fluctuations.every(value => Number.isFinite(value) && value >= 0)) throw new Error('ANM produced a non-finite relative fluctuation.');
  const selectedEigenvalues = positiveValues.slice(0, input.modeCount).map(value => input.springScale * value);
  const residual = input.springScale * eigen.maxResidual;
  if (!selectedEigenvalues.every(Number.isFinite) || !Number.isFinite(residual)) throw new Error('ANM scaled output is non-finite.');

  const metrics = [
    { label: 'Site count', value: siteCount, units: 'supplied sites' },
    { label: 'Contact count', value: edges.length, units: 'undirected spatial contacts' },
    { label: 'Rigid zero mode count', value: RIGID_ZERO_MODE_COUNT, units: 'three translations and three rotations' },
    { label: 'Selected positive mode count', value: input.modeCount, units: 'modes' },
    ...selectedEigenvalues.map((value, index) => ({
      label: `ANM positive eigenvalue ${index + 1}`, value, units: 'arbitrary model spring-scale units',
    })),
    ...fluctuations.map((value, index) => ({ label: `ANM relative fluctuation site ${index + 1}`, value, units: 'relative uncalibrated model value' })),
    { label: 'Maximum eigenpair residual', value: residual, units: 'scaled Hessian (2-norm)' },
  ];
  return {
    summary: `Original first-party anisotropic network model for ${siteCount} supplied sites, ${edges.length} distance-defined contacts, and ${input.modeCount} positive modes. Per-site values are relative and uncalibrated.`,
    metrics,
    network: {
      label: `First-party ANM · ${input.name}`,
      nodeCoordinatesAngstrom: input.coordinatesAngstrom,
      nodeLabels: input.coordinatesAngstrom.map((_, index) => `S${index + 1}`),
      edges,
      nodeValues: fluctuations,
      coordinatesMeaning: 'Supplied Angstrom coordinates define contact inclusion, central-force unit directions, and display positions; geometry is not optimized.',
      nodeValueMeaning: 'relative uncalibrated trace of selected-mode displacement covariance per site; not a calibrated B-factor',
      edgeMeaning: 'distance-defined central-force contact in the supplied-coordinate model; not a chemical bond',
    },
    provenance: {
      engine: 'Original first-party ANM with first-party double-precision Jacobi eigensolver',
      method: 'anisotropic central-force elastic network Hessian',
      hessian: 'For each contact, unit-vector outer product adds to diagonal 3x3 blocks and subtracts from off-diagonal blocks',
      graph: 'contacts are strict supplied-coordinate distances below cutoffAngstrom',
      coordinatesMeaning: 'supplied Angstrom coordinates define contacts and display positions; geometry is not optimized',
      cutoffAngstrom: input.cutoffAngstrom,
      springScale: input.springScale,
      springScaleMeaning: 'arbitrary positive model multiplier factored out during dimensionless eigenspace classification',
      selectedPositiveModeCount: input.modeCount,
      rigidModeClassification: `exactly six eigenvalues within ${ZERO_MODE_RELATIVE_TOLERANCE} times the maximum of 1 and the unit-spring Hessian infinity norm`,
      degeneracyPolicy: `selected boundary cannot split modes within ${DEGENERACY_RELATIVE_TOLERANCE} times unit-spring Hessian scale`,
      fluctuationDefinition: 'sum of each selected eigenvector site-block squared norm divided by its spring-scaled eigenvalue',
      limits: 'This is a distinct first-party ANM implementation, not an nmaJS fallback or repair. No atomistic energy, molecular dynamics, mass-weighted frequencies, calibrated B-factor, physical spring calibration, or unique individual degenerate-mode prediction.',
    },
  };
}
