import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateFirstPartyDistanceGeometryInput } from './first-party-distance-geometry-contract.mjs';

const CLASSIFICATION_RELATIVE_TOLERANCE = 1e-8;
const MAX_NORMALIZED_DISTANCE_RESIDUAL = 1e-9;
const CENTROID_TOLERANCE_ANGSTROM = 1e-9;

export function calculateFirstPartyDistanceGeometry(untrustedInput) {
  const input = validateFirstPartyDistanceGeometryInput(untrustedInput);
  const count = input.siteLabels.length;
  const distances = input.squaredDistancesAngstrom2;
  const rowMeans = distances.map(row => row.reduce((sum, value) => sum + value, 0) / count);
  const grandMean = rowMeans.reduce((sum, value) => sum + value, 0) / count;
  const gram = Array(count * count);
  let gramInfinityNorm = 0;
  let maximumInputDistanceSquared = 0;
  for (let row = 0; row < count; row++) {
    let rowNorm = 0;
    for (let col = 0; col < count; col++) {
      const value = -0.5 * (distances[row][col] - rowMeans[row] - rowMeans[col] + grandMean);
      if (!Number.isFinite(value)) throw new RangeError('Double-centered Gram matrix exceeds the finite numeric range.');
      gram[row * count + col] = value;
      rowNorm += Math.abs(value);
      maximumInputDistanceSquared = Math.max(maximumInputDistanceSquared, distances[row][col]);
    }
    gramInfinityNorm = Math.max(gramInfinityNorm, rowNorm);
  }
  if (!Number.isFinite(gramInfinityNorm)) throw new RangeError('Gram matrix infinity norm exceeds the finite numeric range.');

  const gramScale = Math.max(1, gramInfinityNorm);
  const normalizedGram = gram.map(value => value / gramScale);
  const eigen = symmetricEigenDecomposition(normalizedGram, count);
  const classificationTolerance = CLASSIFICATION_RELATIVE_TOLERANCE * Math.max(1, gramInfinityNorm);
  const normalizedClassificationTolerance = classificationTolerance / gramScale;
  const positiveModes = [];
  for (let index = 0; index < eigen.eigenvalues.length; index++) {
    const normalizedValue = eigen.eigenvalues[index];
    if (normalizedValue < -normalizedClassificationTolerance) {
      throw new RangeError('Squared distances are not Euclidean: centered Gram matrix has a negative eigenvalue beyond tolerance.');
    }
    if (normalizedValue > normalizedClassificationTolerance) positiveModes.push(index);
  }
  if (positiveModes.length === 0) throw new RangeError('Squared distances must define a nonzero point configuration.');
  if (positiveModes.length > 3) throw new RangeError('Distance matrix requires embedding rank ' + positiveModes.length + ', greater than three.');

  const coordinates = Array.from({ length: count }, () => [0, 0, 0]);
  const positiveEigenvalues = positiveModes.map(index => eigen.eigenvalues[index] * gramScale);
  positiveModes.forEach((modeIndex, axis) => {
    const scale = Math.sqrt(positiveEigenvalues[axis]);
    const vectorOffset = modeIndex * count;
    for (let site = 0; site < count; site++) coordinates[site][axis] = eigen.eigenvectorsModeMajor[vectorOffset + site] * scale;
  });
  const centroid = [0, 1, 2].map(axis => coordinates.reduce((sum, point) => sum + point[axis], 0) / count);
  for (const point of coordinates) for (let axis = 0; axis < 3; axis++) point[axis] -= centroid[axis];
  const finalCentroid = [0, 1, 2].map(axis => coordinates.reduce((sum, point) => sum + point[axis], 0) / count);
  const centroidNorm = Math.hypot(...finalCentroid);
  if (!Number.isFinite(centroidNorm) || centroidNorm > CENTROID_TOLERANCE_ANGSTROM) {
    throw new Error('Reconstructed coordinates failed the centered-centroid check.');
  }
  if (!coordinates.every(point => point.every(value => Number.isFinite(value) && Math.abs(value) <= 1000))) {
    throw new RangeError('Reconstructed coordinates exceed the viewer bound of ±1000 Å.');
  }

  const residualDenominator = Math.max(1, maximumInputDistanceSquared);
  const edges = [];
  const pairResiduals = [];
  let maximumNormalizedResidual = 0;
  for (let left = 0; left < count; left++) {
    for (let right = left + 1; right < count; right++) {
      const a = coordinates[left], b = coordinates[right];
      const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
      const reconstructed = dx * dx + dy * dy + dz * dz;
      const residual = reconstructed - distances[left][right];
      if (!Number.isFinite(residual)) throw new Error('Reconstructed squared-distance residual is non-finite.');
      maximumNormalizedResidual = Math.max(maximumNormalizedResidual, Math.abs(residual) / residualDenominator);
      edges.push([left, right]);
      pairResiduals.push({ left, right, residual });
    }
  }
  if (maximumNormalizedResidual > MAX_NORMALIZED_DISTANCE_RESIDUAL) {
    throw new Error('Reconstructed geometry exceeds the frozen normalized squared-distance residual limit '
      + MAX_NORMALIZED_DISTANCE_RESIDUAL + '.');
  }

  const metrics = [
    { label: 'Site count', value: count, units: 'sites' },
    { label: 'Embedding rank', value: positiveModes.length, units: 'dimensions' },
    { label: 'Maximum normalized squared-distance residual', value: maximumNormalizedResidual, units: 'normalized squared-distance error' },
    { label: 'Coordinate centroid norm', value: centroidNorm, units: 'Å' },
    ...positiveEigenvalues.map((value, index) => ({ label: 'Positive Gram eigenvalue ' + (index + 1), value, units: 'Å²' })),
    ...pairResiduals.map(({ left, right, residual }) => ({
      label: 'Squared-distance residual ' + input.siteLabels[left] + ' / ' + input.siteLabels[right],
      value: residual,
      units: 'Å²',
    })),
  ];
  return {
    summary: 'Reconstructed a centered ' + positiveModes.length + 'D point configuration for ' + count
      + ' sites from a complete squared-distance matrix. Orientation and reflection are arbitrary; pair lines are distance constraints, not chemical bonds.',
    metrics,
    network: {
      label: 'First-party distance geometry · ' + input.name,
      nodeCoordinatesAngstrom: coordinates,
      nodeLabels: [...input.siteLabels],
      edges,
      coordinatesMeaning: 'Centered coordinates reconstructed from the supplied complete distance matrix; caller siteLabels identify the displayed sites, and orientation and reflection are arbitrary.',
      edgeMeaning: 'Supplied complete pairwise distance constraint; not a chemical bond.',
    },
    provenance: {
      method: 'Original classical multidimensional scaling by double-centering squared distances and eigendecomposition',
      inputDistanceUnits: 'Angstrom squared',
      siteLabelsJson: JSON.stringify(input.siteLabels),
      gramInfinityNormAngstrom2: gramInfinityNorm,
      rankAndPsdTolerance: CLASSIFICATION_RELATIVE_TOLERANCE + ' * max(1, Gram infinity norm)',
      normalizedResidualDefinition: 'maximum absolute pairwise squared-distance residual divided by max(1, maximum supplied squared distance)',
      normalizedResidualTolerance: MAX_NORMALIZED_DISTANCE_RESIDUAL,
      limits: 'No atom identity, bond perception, missing-distance completion, energy, optimization, chirality, unique pose, or molecular accuracy is inferred.',
    },
  };
}
