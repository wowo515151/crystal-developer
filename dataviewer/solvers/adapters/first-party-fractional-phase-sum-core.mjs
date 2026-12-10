import { fractionalToCartesian } from '../../crystal/lattice.mjs';
import { validateFirstPartyFractionalPhaseSumInput } from './first-party-fractional-phase-sum-contract.mjs';

function makeAccumulator() {
  let sum = 0;
  let correction = 0;
  return {
    add(value) {
      if (!Number.isFinite(value)) throw new RangeError('Fractional phase-sum term is not finite.');
      const next = sum + value;
      if (Math.abs(sum) >= Math.abs(value)) correction += (sum - next) + value;
      else correction += (value - next) + sum;
      sum = next;
      if (!Number.isFinite(sum) || !Number.isFinite(correction)) {
        throw new RangeError('Fractional phase-sum accumulation is not finite.');
      }
    },
    value() {
      const result = sum + correction;
      if (!Number.isFinite(result)) throw new RangeError('Fractional phase-sum result is not finite.');
      return result;
    },
  };
}

function finiteMetric(label, value) {
  if (!Number.isFinite(value)) throw new RangeError('Fractional phase-sum metric is not finite.');
  return { label, value, units: 'dimensionless' };
}

function cellBoundarySegments() {
  const segments = [];
  for (let corner = 0; corner < 8; corner++) {
    for (const axisBit of [1, 2, 4]) {
      if ((corner & axisBit) === 0) segments.push([corner, corner | axisBit]);
    }
  }
  return segments;
}

function geometryFor(input, cellVolumeAngstrom3) {
  const cell = [
    input.latticeVectorsAngstrom.a,
    input.latticeVectorsAngstrom.b,
    input.latticeVectorsAngstrom.c,
  ];
  const cellCornersAngstrom = [];
  for (let corner = 0; corner < 8; corner++) {
    const fractional = [corner & 1 ? 1 : 0, corner & 2 ? 1 : 0, corner & 4 ? 1 : 0];
    const cartesian = fractionalToCartesian(cell, fractional);
    if (cartesian.some(value => !Number.isFinite(value) || Math.abs(value) > 1000)) {
      throw new RangeError('Cell corner is outside the finite scene-coordinate range.');
    }
    cellCornersAngstrom.push(cartesian);
  }
  const siteNodes = input.fractionalSites.map(site => {
    const cartesianCoordinatesAngstrom = fractionalToCartesian(cell, site.fractionalCoordinates);
    if (cartesianCoordinatesAngstrom.some(value => !Number.isFinite(value) || Math.abs(value) > 1000)) {
      throw new RangeError('Generic point is outside the finite scene-coordinate range.');
    }
    return {
      label: site.label,
      fractionalCoordinates: [...site.fractionalCoordinates],
      weightReduced: site.weightReduced,
      cartesianCoordinatesAngstrom,
    };
  });
  return {
    cellVolumeAngstrom3,
    cellCornersAngstrom,
    cellBoundarySegments: cellBoundarySegments(),
    cellBoundaryMeaning: 'Twelve parallelepiped cell-boundary segments; not chemical bonds.',
    siteNodes,
    siteEdges: [],
    siteMeaning: 'Caller-defined generic fractional points and annotations; not atoms or symmetry-expanded sites.',
  };
}

export function calculateFirstPartyFractionalPhaseSum(untrustedInput) {
  const input = validateFirstPartyFractionalPhaseSumInput(untrustedInput);
  const { millerIndices: h, fractionalSites } = input;
  const real = makeAccumulator();
  const imaginary = makeAccumulator();

  for (const site of fractionalSites) {
    const u = site.fractionalCoordinates;
    const turns = ((h[0] * u[0]) + (h[1] * u[1])) + (h[2] * u[2]);
    const reducedTurns = turns % 1;
    const angle = 2 * Math.PI * reducedTurns;
    real.add(site.weightReduced * Math.cos(angle));
    imaginary.add(site.weightReduced * Math.sin(angle));
  }

  const realPart = real.value();
  const imaginaryPart = imaginary.value();
  const squaredAmplitude = realPart * realPart + imaginaryPart * imaginaryPart;
  if (!Number.isFinite(squaredAmplitude)) throw new RangeError('Squared phase-sum amplitude is not finite.');

  const cell = [
    input.latticeVectorsAngstrom.a,
    input.latticeVectorsAngstrom.b,
    input.latticeVectorsAngstrom.c,
  ];
  const a = cell[0], b = cell[1], c = cell[2];
  const cross = [
    b[1] * c[2] - b[2] * c[1],
    b[2] * c[0] - b[0] * c[2],
    b[0] * c[1] - b[1] * c[0],
  ];
  const cellVolumeAngstrom3 = a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2];

  return {
    summary: `Finite dimensionless complex phase sum for ${fractionalSites.length} caller-defined generic points at integer index (${h.join(', ')}).`,
    metrics: [
      finiteMetric('Real part of S(h)', realPart),
      finiteMetric('Imaginary part of S(h)', imaginaryPart),
      finiteMetric('Squared amplitude |S(h)|^2', squaredAmplitude),
    ],
    geometry: geometryFor(input, cellVolumeAngstrom3),
  };
}
