import { symmetricEigenDecomposition } from './first-party-symmetric-eigen.mjs';
import { validateFirstPartyProperSuperpositionInput } from './first-party-proper-superposition-contract.mjs';

const NON_UNIQUE_GAP_SCALE_TOLERANCE = 1e-8;
const NUMERIC_OUTPUT_TOLERANCE = 1e-9;

function objectiveWeights(input) {
  if (!Object.hasOwn(input, 'relativeWeights')) return null;
  const weights = input.relativeWeights;
  if (weights.every(value => value === weights[0])) return Array(input.siteLabels.length).fill(1);
  const sum = weights.reduce((total, value) => total + value, 0);
  if (!Number.isFinite(sum) || sum <= 0) throw new RangeError('Relative-weight sum exceeds the finite numeric range.');
  const normalized = weights.map(value => input.siteLabels.length * value / sum);
  if (!normalized.every(value => Number.isFinite(value) && value > 0)) {
    throw new RangeError('Normalized relative weights must remain finite and positive.');
  }
  return normalized;
}

function centered(points, weights = null) {
  const count = points.length;
  const centroid = [0, 1, 2].map(axis => {
    if (weights === null) return points.reduce((sum, point) => sum + point[axis], 0) / count;
    return points.reduce((sum, point, index) => sum + weights[index] * point[axis], 0) / count;
  });
  return {
    centroid,
    points: points.map(point => point.map((value, axis) => value - centroid[axis])),
  };
}

function hornMatrix(source, target, weights = null) {
  const h = Array.from({ length: 3 }, () => [0, 0, 0]);
  for (let site = 0; site < source.length; site++) {
    const weight = weights === null ? 1 : weights[site];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) h[row][col] += source[site][row] * target[site][col] * weight;
    }
  }
  const [xx, xy, xz] = h[0];
  const [yx, yy, yz] = h[1];
  const [zx, zy, zz] = h[2];
  const matrix = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  return { h, matrix, flat: matrix.flat() };
}

function quaternionToRotation([w, x, y, z]) {
  const normSquared = w * w + x * x + y * y + z * z;
  if (!Number.isFinite(normSquared) || normSquared <= 0) throw new Error('Horn eigenvector did not define a finite unit quaternion.');
  const inverseNorm = 1 / normSquared;
  return [
    [(w*w + x*x - y*y - z*z) * inverseNorm, 2*(x*y - w*z) * inverseNorm, 2*(x*z + w*y) * inverseNorm],
    [2*(x*y + w*z) * inverseNorm, (w*w - x*x + y*y - z*z) * inverseNorm, 2*(y*z - w*x) * inverseNorm],
    [2*(x*z - w*y) * inverseNorm, 2*(y*z + w*x) * inverseNorm, (w*w - x*x - y*y + z*z) * inverseNorm],
  ];
}

function multiply3(matrix, vector) {
  return matrix.map(row => row[0] * vector[0] + row[1] * vector[1] + row[2] * vector[2]);
}

function determinant3(m) {
  return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
    - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
    + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
}

function rotationCheck(rotation) {
  let maxOrthogonalityError = 0;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      let dot = 0;
      for (let axis = 0; axis < 3; axis++) dot += rotation[axis][row] * rotation[axis][col];
      maxOrthogonalityError = Math.max(maxOrthogonalityError, Math.abs(dot - (row === col ? 1 : 0)));
    }
  }
  return { maxOrthogonalityError, determinant: determinant3(rotation) };
}

function fitMetric(label, value, units) { return { label, value, units }; }

export function fitFirstPartyProperSuperposition(untrustedInput) {
  const input = validateFirstPartyProperSuperpositionInput(untrustedInput);
  const normalizedRelativeWeights = objectiveWeights(input);
  const sourceCentered = centered(input.sourceCoordinatesAngstrom, normalizedRelativeWeights);
  const targetCentered = centered(input.targetCoordinatesAngstrom, normalizedRelativeWeights);
  const horn = hornMatrix(sourceCentered.points, targetCentered.points, normalizedRelativeWeights);
  const normInfinity = Math.max(...horn.matrix.map(row => row.reduce((sum, value) => sum + Math.abs(value), 0)));
  if (!Number.isFinite(normInfinity)) throw new RangeError('Horn matrix exceeds the finite numeric range.');

  const eigen = symmetricEigenDecomposition(horn.flat, 4);
  const eigenvalues = eigen.eigenvalues;
  const lambdaMaximum = eigenvalues[3];
  const topGap = lambdaMaximum - eigenvalues[2];
  const nonUniqueThreshold = NON_UNIQUE_GAP_SCALE_TOLERANCE * Math.max(1, normInfinity);
  if (!Number.isFinite(topGap) || topGap <= nonUniqueThreshold) {
    throw new RangeError('Proper rigid fit has nonunique orientation: the largest Horn eigenvalue is repeated within the frozen gap tolerance.');
  }

  const topVector = eigen.eigenvectorsModeMajor.slice(12, 16);
  const quaternionNorm = Math.hypot(...topVector);
  if (!Number.isFinite(quaternionNorm) || quaternionNorm <= 0) throw new Error('Horn solver returned an invalid maximizing quaternion.');
  const quaternion = topVector.map(value => value / quaternionNorm);
  const rotation = quaternionToRotation(quaternion);
  const rotationValidation = rotationCheck(rotation);
  if (!rotation.flat().every(Number.isFinite)
    || rotationValidation.maxOrthogonalityError > NUMERIC_OUTPUT_TOLERANCE
    || Math.abs(rotationValidation.determinant - 1) > NUMERIC_OUTPUT_TOLERANCE) {
    throw new Error('Quaternion transform failed the proper-rotation orthogonality or determinant check.');
  }

  const rotatedSourceCentroid = multiply3(rotation, sourceCentered.centroid);
  const translation = targetCentered.centroid.map((value, axis) => value - rotatedSourceCentroid[axis]);
  if (!translation.every(Number.isFinite)) throw new Error('Fitted translation is non-finite.');
  const alignedSource = input.sourceCoordinatesAngstrom.map(point => {
    const rotated = multiply3(rotation, point);
    return rotated.map((value, axis) => value + translation[axis]);
  });
  if (!alignedSource.every(point => point.every(value => Number.isFinite(value) && Math.abs(value) <= 1000))) {
    throw new RangeError('Fitted source coordinates exceed the viewer bound of ±1000 Å.');
  }
  const residualDistances = alignedSource.map((point, index) => Math.hypot(
    point[0] - input.targetCoordinatesAngstrom[index][0],
    point[1] - input.targetCoordinatesAngstrom[index][1],
    point[2] - input.targetCoordinatesAngstrom[index][2],
  ));
  if (!residualDistances.every(Number.isFinite)) throw new Error('Fitted residual distances are non-finite.');
  const sse = residualDistances.reduce((sum, distance) => sum + distance * distance, 0);
  const rmsd = Math.sqrt(sse / input.siteLabels.length);
  const objectiveSse = normalizedRelativeWeights === null
    ? sse
    : residualDistances.reduce((sum, distance, index) => sum + normalizedRelativeWeights[index] * distance * distance, 0);
  const objectiveMeanSquaredResiduals = objectiveSse / input.siteLabels.length;
  const objectiveRmsd = Math.sqrt(objectiveMeanSquaredResiduals);
  if (![sse, rmsd, objectiveSse, objectiveMeanSquaredResiduals, objectiveRmsd].every(Number.isFinite)) {
    throw new Error('Proper-superposition score is non-finite.');
  }

  return {
    input,
    crossSum: horn.h,
    hornMatrix: horn.matrix,
    hornMatrixInfinityNorm: normInfinity,
    eigenvalues,
    maximumEigenvalue: lambdaMaximum,
    largestEigenvalueGap: topGap,
    quaternion,
    rotation,
    rotationOrthogonalityError: rotationValidation.maxOrthogonalityError,
    rotationDeterminant: rotationValidation.determinant,
    translation,
    alignedSource,
    residualVectors: input.targetCoordinatesAngstrom.map((target, index) => target.map((value, axis) => value - alignedSource[index][axis])),
    residualDistances,
    sumSquaredResiduals: sse,
    rmsd,
    objectiveNormalizedSumSquaredResiduals: objectiveSse,
    objectiveMeanSquaredResiduals,
    objectiveRmsd,
    maximumEigenpairResidual: eigen.maxResidual,
  };
}

export function calculateFirstPartyProperSuperposition(untrustedInput) {
  const fit = fitFirstPartyProperSuperposition(untrustedInput);
  const { input, residualDistances, alignedSource, objectiveRmsd } = fit;
  const hasRelativeWeights = Object.hasOwn(input, 'relativeWeights');
  const metricLabel = hasRelativeWeights ? 'Weighted RMSD' : 'RMSD';
  const metrics = [
    fitMetric(metricLabel, objectiveRmsd, 'Å'),
    ...residualDistances.map((value, index) => fitMetric(`Fit residual ${input.siteLabels[index]}`, value, 'Å')),
  ];
  if (metrics.length > 65) throw new Error('Proper-superposition metric count exceeded its frozen 65-metric limit.');

  const result = {
    summary: hasRelativeWeights
      ? `Relative-weighted proper rigid superposition of ${input.siteLabels.length} caller-ordered point pairs; Weighted RMSD ${objectiveRmsd} Å at fixed scale 1.`
      : `Proper rigid superposition of ${input.siteLabels.length} caller-ordered point pairs; RMSD ${fit.rmsd} Å at fixed scale 1.`,
    metrics,
    network: {
      label: `First-party proper superposition · ${input.name}`,
      nodeCoordinatesAngstrom: alignedSource,
      nodeLabels: [...input.siteLabels],
      edges: [],
      coordinatesMeaning: 'Source points transformed onto the same-index target set by a proper fixed-scale rigid fit; target points are not overlaid.',
      edgeMeaning: 'No graph edges. Source and target pairs correspond by caller-supplied array index.',
    },
    provenance: {
      engine: 'Original first-party Horn unit-quaternion proper rigid fit',
      method: hasRelativeWeights
        ? 'relative-weighted least-squares rotation and translation at fixed scale 1'
        : 'equal-weight least-squares rotation and translation at fixed scale 1',
      pairedSiteConvention: 'same array index in source and target; no correspondence or atom mapping is inferred',
      quaternionMatrixConvention: hasRelativeWeights
        ? 'H_ab=sum alpha_i*centeredSource_i[a]*centeredTarget_i[b], alpha_i=n*w_i/sum(w); source maps to target by q*r*q-conjugate'
        : 'H_ab=sum centeredSource[a]*centeredTarget[b]; source maps to target by q*r*q-conjugate',
      properRotationConstraint: 'unit quaternion only; determinant +1; mirror/reflection fitting is forbidden',
      nonUniqueOrientationPolicy: `reject top eigenvalue gap <= ${NON_UNIQUE_GAP_SCALE_TOLERANCE} * max(1, Horn matrix infinity norm)`,
      rmsdDefinition: hasRelativeWeights
        ? 'Weighted RMSD is the square root of the relative-weighted mean squared Euclidean residual across caller-ordered pairs, in Angstroms.'
        : 'square root of mean squared Euclidean residual across caller-ordered pairs, in Angstroms',
      limits: 'Coordinate registration only. No scale fitting, molecular energy, atom matching, mirror fit, bond inference, or physical-accuracy claim.',
    },
  };
  if (hasRelativeWeights) {
    result.provenance.relativeWeightDefinition = 'Caller-supplied dimensionless positive relative priorities; no masses or confidence values are inferred.';
    result.provenance.objectiveDefinition = 'Weighted RMSD = sqrt(sum(alpha_i * d_i^2) / n), alpha_i = n*w_i/sum(w), with fixed scale 1.';
    result.provenance.residualMetricDefinition = 'Per-pair Fit residual metrics are unweighted geometric distances in Angstroms.';
    result.provenance.unweightedFitHelperFields = 'The fit helper rmsd and sumSquaredResiduals fields remain unweighted residual summaries.';
  }
  return result;
}
