import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateFirstPartyGNMInput } from './first-party-gnm-contract.mjs';

const ZERO_MODE_SCALE_TOLERANCE = 1e-8;
const DEGENERACY_SCALE_TOLERANCE = 1e-8;

/** Construct the same validated strict-cutoff contact graph used by GNM. */
export function buildFirstPartyGNMContacts(untrustedInput) {
  const input = validateFirstPartyGNMInput(untrustedInput);
  const siteCount = input.coordinatesAngstrom.length;
  const laplacian = Array(siteCount * siteCount).fill(0);
  const edges = [];
  const degree = Array(siteCount).fill(0);
  for (let left = 0; left < siteCount; left++) {
    const a = input.coordinatesAngstrom[left];
    for (let right = left + 1; right < siteCount; right++) {
      const b = input.coordinatesAngstrom[right];
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (distance < input.cutoffAngstrom) {
        edges.push([left, right]);
        degree[left]++; degree[right]++;
        laplacian[left * siteCount + right] = -1;
        laplacian[right * siteCount + left] = -1;
      }
    }
  }
  if (edges.length < siteCount - 1) throw new RangeError('GNM contact graph must be connected.');
  const adjacency = Array.from({ length: siteCount }, () => []);
  for (const [left, right] of edges) { adjacency[left].push(right); adjacency[right].push(left); }
  const visited = new Set([0]), queue = [0];
  while (queue.length) {
    const node = queue.shift();
    for (const next of adjacency[node]) if (!visited.has(next)) { visited.add(next); queue.push(next); }
  }
  if (visited.size !== siteCount) throw new RangeError('GNM contact graph must be connected.');
  for (let site = 0; site < siteCount; site++) laplacian[site * siteCount + site] = degree[site];
  return { input, siteCount, edges, degree, laplacian };
}

export function calculateFirstPartyGNM(untrustedInput) {
  const { input, siteCount, edges, degree, laplacian } = buildFirstPartyGNMContacts(untrustedInput);

  const graphScale = Math.max(1, ...degree.map(value => 2 * value));
  const zeroModeTolerance = ZERO_MODE_SCALE_TOLERANCE * graphScale;
  const degeneracyTolerance = DEGENERACY_SCALE_TOLERANCE * graphScale;
  const eigen = symmetricEigenDecomposition(laplacian, siteCount);
  const zeroIndices = [];
  for (let index = 0; index < eigen.eigenvalues.length; index++) {
    const value = eigen.eigenvalues[index];
    if (value < -zeroModeTolerance) throw new Error('GNM Laplacian has a negative eigenvalue outside zero-mode tolerance.');
    if (Math.abs(value) <= zeroModeTolerance) zeroIndices.push(index);
  }
  if (zeroIndices.length !== 1 || zeroIndices[0] !== 0) throw new Error('Connected GNM graph must have exactly one scaled zero translation mode.');
  const positiveValues = eigen.eigenvalues.slice(1);
  if (positiveValues.length !== siteCount - 1 || positiveValues.some(value => !Number.isFinite(value) || value <= zeroModeTolerance)) {
    throw new Error('GNM Laplacian positive spectrum is incomplete.');
  }
  if (input.modeCount < positiveValues.length) {
    const selectedBoundary = positiveValues[input.modeCount - 1];
    const next = positiveValues[input.modeCount];
    if (Math.abs(next - selectedBoundary) <= degeneracyTolerance) {
      throw Object.assign(new RangeError('Selected GNM modes would split a degenerate eigenvalue group.'), { code: 'GNM_DEGENERATE_MODE_BOUNDARY' });
    }
  }

  const fluctuations = Array(siteCount).fill(0);
  for (let selected = 0; selected < input.modeCount; selected++) {
    const eigenIndex = selected + 1;
    const eigenvalue = positiveValues[selected];
    const offset = eigenIndex * siteCount;
    for (let site = 0; site < siteCount; site++) {
      const coefficient = eigen.eigenvectorsModeMajor[offset + site];
      fluctuations[site] += coefficient * coefficient / eigenvalue;
    }
  }
  if (!fluctuations.every(value => Number.isFinite(value) && value >= 0)) throw new Error('GNM produced a non-finite relative fluctuation.');

  const metrics = [
    { label: 'Site count', value: siteCount, units: 'supplied sites' },
    { label: 'Contact count', value: edges.length, units: 'undirected spatial contacts' },
    { label: 'Zero translation mode count', value: zeroIndices.length, units: 'modes' },
    { label: 'Selected positive mode count', value: input.modeCount, units: 'modes' },
    ...Array.from({ length: input.modeCount }, (_, index) => ({
      label: `GNM positive eigenvalue ${index + 1}`, value: positiveValues[index], units: 'dimensionless Kirchhoff eigenvalue',
    })),
    ...fluctuations.map((value, index) => ({ label: `GNM relative fluctuation site ${index + 1}`, value, units: 'relative uncalibrated model value' })),
    { label: 'Maximum eigenpair residual', value: eigen.maxResidual, units: 'dimensionless Laplacian (2-norm)' },
  ];
  let provenance = null;
  if (Object.hasOwn(input, 'correlationReferenceSite')) {
    const referenceIndex = input.correlationReferenceSite - 1;
    const maxDiagonal = Math.max(...fluctuations);
    const zeroVarianceThreshold = 1e-12 * Math.max(1, maxDiagonal);
    if (fluctuations.some(value => value <= zeroVarianceThreshold)) {
      throw new RangeError('Normalized GNM correlation requires positive selected-mode variance at every site; increase the selected mode count or choose no correlation row.');
    }
    const covarianceRow = Array(siteCount).fill(0);
    for (let selected = 0; selected < input.modeCount; selected++) {
      const eigenIndex = selected + 1;
      const eigenvalue = positiveValues[selected];
      const offset = eigenIndex * siteCount;
      const referenceComponent = eigen.eigenvectorsModeMajor[offset + referenceIndex];
      for (let site = 0; site < siteCount; site++) {
        covarianceRow[site] += referenceComponent * eigen.eigenvectorsModeMajor[offset + site] / eigenvalue;
      }
    }
    const correlationRow = covarianceRow.map((value, site) => value / Math.sqrt(fluctuations[referenceIndex] * fluctuations[site]));
    if (!covarianceRow.every(Number.isFinite) || !correlationRow.every(value => Number.isFinite(value)
      && Math.abs(value) <= 1 + 1e-9)) {
      throw new Error('Selected-mode GNM correlation row was non-finite or outside normalized-correlation bounds.');
    }
    metrics.push({ label: 'GNM correlation reference site', value: input.correlationReferenceSite, units: 'one-based site index' });
    correlationRow.forEach((value, index) => metrics.push({
      label: `GNM normalized correlation site ${input.correlationReferenceSite} to site ${index + 1}`,
      value,
      units: 'dimensionless selected-mode correlation',
    }));
    provenance = {
      correlationReferenceSite: input.correlationReferenceSite,
      correlationInterpretation: 'normalized scalar selected-mode covariance row; it does not specify displacement directions or trajectories',
    };
  }
  const result = {
    summary: `First-party Gaussian Network Model for ${siteCount} supplied sites with ${edges.length} distance-defined contacts and ${input.modeCount} positive modes. Values are relative and uncalibrated.`,
    metrics,
    network: {
      label: `First-party GNM · ${input.name}`,
      nodeCoordinatesAngstrom: input.coordinatesAngstrom,
      nodeLabels: input.coordinatesAngstrom.map((_, index) => `S${index + 1}`),
      edges,
      nodeValues: fluctuations,
      coordinatesMeaning: 'Supplied Angstrom coordinates define the spatial contacts and are shown as supplied; they are not optimized.',
      nodeValueMeaning: 'relative uncalibrated diagonal of the selected positive-mode Kirchhoff pseudoinverse; not a calibrated B-factor',
      edgeMeaning: 'distance-defined spatial contact in the supplied-coordinate graph; not a chemical bond',
    },
    provenance: {
      engine: 'First-party double-precision symmetric Jacobi eigensolver',
      method: 'unweighted Gaussian Network Model (GNM)',
      graph: 'Kirchhoff matrix with degree diagonal and -1 for each undirected distance-defined contact',
      coordinatesMeaning: 'supplied Angstrom coordinates define contacts; not optimized',
      cutoffAngstrom: input.cutoffAngstrom,
      selectedPositiveModeCount: input.modeCount,
      zeroModeClassification: `one eigenvalue within ${ZERO_MODE_SCALE_TOLERANCE} times the maximum of 1 and the Laplacian infinity norm`,
      degeneracyPolicy: `selected boundary cannot split eigenvalues within ${DEGENERACY_SCALE_TOLERANCE} times graph scale`,
      fluctuationDefinition: 'sum of selected positive-mode eigenvector component squared divided by its eigenvalue',
      limits: 'No atomistic energy, molecular dynamics, calibrated B-factor prediction, or unique three-dimensional displacement direction.',
    },
  };
  if (provenance) Object.assign(result.provenance, provenance);
  return result;
}
