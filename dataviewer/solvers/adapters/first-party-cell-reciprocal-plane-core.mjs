import { fractionalToCartesian, validateCell } from '../../crystal/lattice.mjs';
import { FirstPartyCellReciprocalPlaneInputLimits, validateFirstPartyCellReciprocalPlaneInput } from './first-party-cell-reciprocal-plane-contract.mjs';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vectorLength = vector => Math.hypot(...vector);
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (vector, factor) => vector.map(value => value * factor);

function planeEquation(indices) {
  const symbols = ['u', 'v', 'w'];
  let equation = '';
  indices.forEach((coefficient, index) => {
    if (coefficient === 0) return;
    const magnitude = Math.abs(coefficient);
    const term = `${magnitude === 1 ? '' : magnitude}${symbols[index]}`;
    if (equation === '') equation = coefficient < 0 ? `-${term}` : term;
    else equation += coefficient < 0 ? `-${term}` : `+${term}`;
  });
  return `${equation}=n, n integer`;
}

function finiteVector(vector) {
  return Array.isArray(vector) && vector.length === 3 && vector.every(Number.isFinite);
}

function assertBoundedOutputVector(vector, label) {
  if (!finiteVector(vector) || vector.some(value => Math.abs(value) > FirstPartyCellReciprocalPlaneInputLimits.maximumOutputCoordinateAngstrom)) {
    throw new RangeError(`${label} exceeds the finite Cartesian output bound.`);
  }
}

function reciprocalBasis(vectors, determinant) {
  return [
    cross(vectors[1], vectors[2]).map(value => value / determinant),
    cross(vectors[2], vectors[0]).map(value => value / determinant),
    cross(vectors[0], vectors[1]).map(value => value / determinant),
  ];
}

function cellGeometry(cell, vectors, reciprocalVector, maximumEdgeLength, sites) {
  const cellCornersAngstrom = [];
  for (let index = 0; index < 8; index++) {
    const fractional = [index & 1 ? 1 : 0, index & 2 ? 1 : 0, index & 4 ? 1 : 0];
    const point = fractionalToCartesian(cell, fractional);
    assertBoundedOutputVector(point, 'Cell corner');
    cellCornersAngstrom.push(point);
  }

  const cellEdges = [];
  for (let index = 0; index < 8; index++) {
    for (const bit of [1, 2, 4]) if ((index & bit) === 0) cellEdges.push([index, index | bit]);
  }

  const reciprocalMagnitude = vectorLength(reciprocalVector);
  if (!Number.isFinite(reciprocalMagnitude) || reciprocalMagnitude < FirstPartyCellReciprocalPlaneInputLimits.minimumReciprocalMagnitudeAngstromInv
    || reciprocalMagnitude > FirstPartyCellReciprocalPlaneInputLimits.maximumReciprocalMagnitudeAngstromInv) {
    throw new RangeError('The requested reciprocal-vector magnitude is outside the supported finite range.');
  }
  const unitNormal = scale(reciprocalVector, 1 / reciprocalMagnitude);
  const center = scale(add(add(vectors[0], vectors[1]), vectors[2]), 0.5);
  const displayLengthAngstrom = 0.5 * maximumEdgeLength;
  const halfOffset = 0.5 * displayLengthAngstrom;
  const normalIndicatorEndpointsAngstrom = [
    add(center, scale(unitNormal, -halfOffset)),
    add(center, scale(unitNormal, halfOffset)),
  ];
  normalIndicatorEndpointsAngstrom.forEach((point, index) => assertBoundedOutputVector(point, `Normal indicator endpoint ${index + 1}`));

  const fractionalSites = sites.map(site => {
    const cartesianCoordinatesAngstrom = fractionalToCartesian(cell, site.fractionalCoordinates);
    assertBoundedOutputVector(cartesianCoordinatesAngstrom, 'Fractional-site Cartesian coordinate');
    return {
      label: site.label,
      fractionalCoordinates: [...site.fractionalCoordinates],
      cartesianCoordinatesAngstrom,
    };
  });

  return {
    cellCornersAngstrom,
    cellEdges,
    cellEdgesMeaning: 'Parallelepiped unit-cell boundary segments; not chemical bonds.',
    fractionalSites,
    fractionalSitesMeaning: 'Caller-defined generic points; not atoms or symmetry-expanded sites.',
    normalIndicator: {
      endpointsAngstrom: normalIndicatorEndpointsAngstrom,
      displayLengthAngstrom,
      meaning: 'Direction-only reciprocal plane normal; displayed length is visual scaling, not a measured distance or plane surface.',
    },
  };
}

export function calculateFirstPartyCellReciprocalPlane(untrustedInput) {
  const input = validateFirstPartyCellReciprocalPlaneInput(untrustedInput);
  const vectors = [
    input.latticeVectorsAngstrom.a,
    input.latticeVectorsAngstrom.b,
    input.latticeVectorsAngstrom.c,
  ];
  const cell = validateCell(vectors);
  const validatedVectors = cell.vectors;
  const scaleLength = Math.max(...cell.lengths);
  const scaledVectors = validatedVectors.map(vector => vector.map(component => component / scaleLength));
  const scaledDeterminant = dot(scaledVectors[0], cross(scaledVectors[1], scaledVectors[2]));
  const cellVolumeAngstrom3 = scaledDeterminant * scaleLength * scaleLength * scaleLength;
  const reciprocalScaled = reciprocalBasis(scaledVectors, scaledDeterminant);
  const reciprocalBasisVectorsAngstromInv = reciprocalScaled.map(vector => vector.map(component => component / scaleLength));
  const [aStar, bStar, cStar] = reciprocalBasisVectorsAngstromInv;
  const [h, k, l] = input.millerIndices;
  const reciprocalVectorAngstromInv = [
    h * aStar[0] + k * bStar[0] + l * cStar[0],
    h * aStar[1] + k * bStar[1] + l * cStar[1],
    h * aStar[2] + k * bStar[2] + l * cStar[2],
  ];
  const reciprocalMagnitudeAngstromInv = vectorLength(reciprocalVectorAngstromInv);
  if (!Number.isFinite(cellVolumeAngstrom3) || !Number.isFinite(reciprocalMagnitudeAngstromInv)
    || reciprocalMagnitudeAngstromInv < FirstPartyCellReciprocalPlaneInputLimits.minimumReciprocalMagnitudeAngstromInv
    || reciprocalMagnitudeAngstromInv > FirstPartyCellReciprocalPlaneInputLimits.maximumReciprocalMagnitudeAngstromInv) {
    throw new RangeError('Derived cell geometry is outside the supported finite output range.');
  }
  const dSpacingAngstrom = 1 / reciprocalMagnitudeAngstromInv;
  if (!Number.isFinite(dSpacingAngstrom) || dSpacingAngstrom <= 0) throw new RangeError('Derived plane spacing is not finite and positive.');

  const geometry = cellGeometry(cell, validatedVectors, reciprocalVectorAngstromInv, Math.max(...cell.lengths), input.fractionalSites);
  return {
    convention: 'Column basis A=[a b c]; reciprocal basis A^(-T); no 2π factor.',
    millerIndices: [...input.millerIndices],
    planeFamilyEquationFractional: planeEquation(input.millerIndices),
    cellVolumeAngstrom3,
    cellConditionInfinity: rowSumMaximumFromCell(validatedVectors),
    reciprocalBasisVectorsAngstromInv: { aStar: [...aStar], bStar: [...bStar], cStar: [...cStar] },
    reciprocalVectorAngstromInv,
    reciprocalMagnitudeAngstromInv,
    dSpacingAngstrom,
    geometry,
  };
}

function rowSumMaximumFromCell(vectors) {
  const scaleLength = Math.max(...vectors.map(vectorLength));
  const scaled = vectors.map(vector => vector.map(component => component / scaleLength));
  const determinant = dot(scaled[0], cross(scaled[1], scaled[2]));
  const inverseRows = reciprocalBasis(scaled, determinant);
  const matrixRows = [0, 1, 2].map(axis => scaled.map(vector => vector[axis]));
  const infinityNorm = rows => Math.max(...rows.map(row => row.reduce((sum, value) => sum + Math.abs(value), 0)));
  return infinityNorm(matrixRows) * infinityNorm(inverseRows);
}
