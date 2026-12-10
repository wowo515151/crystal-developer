import { validateFirstPartyPairDistanceHistogramInput } from './first-party-pair-distance-histogram-contract.mjs';
import { PAIR_MEASUREMENT_KIND, PAIR_MEASUREMENT_MEANING } from '../adapter-contract.mjs';

// Primary-method context checked by root on 2026-12-08; these sources do not qualify this raw-count route as g(r).
// https://docs.lammps.org/compute_rdf.html
// https://journals.iucr.org/j/issues/2023/04/00/jl5064/
const METRIC_UNITS = Object.freeze({
  points: 'points',
  pairs: 'unordered pairs',
  bins: 'bins',
});

function finite(value, label) {
  if (!Number.isFinite(value)) throw new RangeError(`${label} is non-finite.`);
  return value;
}

function metric(label, value, units) {
  return { label, value: finite(value, 'Pair-distance histogram metric'), units };
}

function distanceBin(distance, edges) {
  const lastEdgeIndex = edges.length - 1;
  if (distance < edges[0]) return -1;
  if (distance > edges[lastEdgeIndex]) return edges.length - 1;

  // upper-bound search assigns an exact interior edge to the bin beginning there.
  let lower = 0;
  let upper = lastEdgeIndex;
  while (lower + 1 < upper) {
    const middle = lower + Math.floor((upper - lower) / 2);
    if (distance < edges[middle]) upper = middle;
    else lower = middle;
  }
  return lower;
}

export function calculateFirstPartyPairDistanceHistogram(untrustedInput) {
  const input = validateFirstPartyPairDistanceHistogramInput(untrustedInput);
  const pointCount = input.coordinatesAngstrom.length;
  const binCount = input.binEdgesAngstrom.length - 1;
  const binCounts = new Array(binCount).fill(0);
  let underflowPairCount = 0;
  let overflowPairCount = 0;
  let totalUnorderedPairCount = 0;
  let minimumPairDistance = Infinity;
  let maximumPairDistance = -Infinity;
  let sumPairDistances = 0;
  let rmsScale = 0;
  let scaledSquaredPairDistanceSum = 0;
  let maximumPairFirstIndex = -1;
  let maximumPairSecondIndex = -1;

  for (let first = 0; first < pointCount; first++) {
    for (let second = first + 1; second < pointCount; second++) {
      const firstPoint = input.coordinatesAngstrom[first];
      const secondPoint = input.coordinatesAngstrom[second];
      const dx = firstPoint[0] - secondPoint[0];
      const dy = firstPoint[1] - secondPoint[1];
      const dz = firstPoint[2] - secondPoint[2];
      const distance = Math.hypot(dx, dy, dz);
      if (!Number.isFinite(distance)) throw new RangeError('Point separation is non-finite.');
      totalUnorderedPairCount++;
      minimumPairDistance = Math.min(minimumPairDistance, distance);
      sumPairDistances += distance;
      // Scaled sum-of-squares keeps tiny positive distances from underflowing when squared.
      if (distance > 0) {
        if (distance > rmsScale) {
          const ratio = rmsScale / distance;
          scaledSquaredPairDistanceSum = 1 + scaledSquaredPairDistanceSum * ratio * ratio;
          rmsScale = distance;
        } else {
          const ratio = distance / rmsScale;
          scaledSquaredPairDistanceSum += ratio * ratio;
        }
      }
      // Strict comparison preserves the first lexicographic i<j pair on exact ties.
      if (distance > maximumPairDistance) {
        maximumPairDistance = distance;
        maximumPairFirstIndex = first;
        maximumPairSecondIndex = second;
      }
      const bin = distanceBin(distance, input.binEdgesAngstrom);
      if (bin < 0) underflowPairCount++;
      else if (bin >= binCount) overflowPairCount++;
      else binCounts[bin]++;
    }
  }

  const expectedPairCount = pointCount * (pointCount - 1) / 2;
  const binnedPairCount = binCounts.reduce((sum, count) => sum + count, 0);
  if (totalUnorderedPairCount !== expectedPairCount
    || binnedPairCount + underflowPairCount + overflowPairCount !== totalUnorderedPairCount) {
    throw new Error('Unordered pair accounting invariant failed.');
  }
  if (totalUnorderedPairCount < 1 || maximumPairFirstIndex < 0 || maximumPairSecondIndex <= maximumPairFirstIndex) {
    throw new Error('Pair-distance summary accounting invariant failed.');
  }

  const meanPairDistance = finite(sumPairDistances / totalUnorderedPairCount, 'Mean pair distance');
  const rmsPairDistance = finite(rmsScale === 0 ? 0
    : rmsScale * Math.sqrt(scaledSquaredPairDistanceSum / totalUnorderedPairCount), 'RMS pair distance');
  const minimum = finite(minimumPairDistance, 'Minimum pair distance');
  const maximum = finite(maximumPairDistance, 'Maximum pair distance');
  if (minimum < 0 || minimum > meanPairDistance || meanPairDistance > rmsPairDistance || rmsPairDistance > maximum) {
    // Allow only a few ulps of order-rounding in mathematically monotone summary values.
    const scale = Math.max(Math.abs(minimum), Math.abs(meanPairDistance), Math.abs(rmsPairDistance), Math.abs(maximum));
    const tolerance = 16 * Number.EPSILON * scale;
    if (minimum > meanPairDistance + tolerance || meanPairDistance > rmsPairDistance + tolerance
      || rmsPairDistance > maximum + tolerance) {
      throw new Error('Pair-distance summary ordering invariant failed.');
    }
  }

  const metrics = [
    metric('Point count', pointCount, METRIC_UNITS.points),
    metric('Total unordered pair count', totalUnorderedPairCount, METRIC_UNITS.pairs),
    metric('Binned pair count', binnedPairCount, METRIC_UNITS.pairs),
    metric('Underflow pair count', underflowPairCount, METRIC_UNITS.pairs),
    metric('Overflow pair count', overflowPairCount, METRIC_UNITS.pairs),
    metric('Nonempty bin count', binCounts.filter(count => count > 0).length, METRIC_UNITS.bins),
  ];
  for (let bin = 0; bin < binCount; bin++) {
    const lower = input.binEdgesAngstrom[bin];
    const upper = input.binEdgesAngstrom[bin + 1];
    const closing = bin === binCount - 1 ? ']' : ')';
    metrics.push(metric(`Bin ${bin + 1} pair count [${String(lower)}, ${String(upper)}${closing} Å`,
      binCounts[bin], METRIC_UNITS.pairs));
  }
  metrics.push(metric('Minimum pair separation', minimum, 'Å'));
  metrics.push(metric('Mean pair separation', meanPairDistance, 'Å'));
  metrics.push(metric('RMS pair separation', rmsPairDistance, 'Å'));
  metrics.push(metric('Maximum pair separation', maximum, 'Å'));
  if (metrics.length !== 10 + binCount || metrics.length > 42) {
    throw new Error('Pair-distance histogram exceeded its bounded metric contract.');
  }

  const coordinateSums = [0, 0, 0];
  for (const point of input.coordinatesAngstrom) {
    for (let axis = 0; axis < 3; axis++) coordinateSums[axis] += point[axis];
  }
  const center = coordinateSums.map(sum => finite(sum / pointCount, 'Display centroid'));
  const displayCoordinates = input.coordinatesAngstrom.map(point => point.map((coordinate, axis) => {
    const centered = finite(coordinate - center[axis], 'Centered display coordinate');
    if (Math.abs(centered) > 400) throw new RangeError('Centered display coordinate exceeds the derived ±400 Å bound.');
    return centered;
  }));

  return {
    summary: `Raw unweighted pair-distance histogram and all-pair distance summaries for ${pointCount} caller-supplied points across ${binCount} bins.`,
    metrics,
    network: {
      label: `First-party pair-distance histogram · ${input.name}`,
      nodeCoordinatesAngstrom: displayCoordinates,
      nodeLabels: [...input.siteLabels],
      edges: [],
      nodeValues: null,
      coordinatesMeaning: 'Caller-supplied Angstrom points recentered by their arithmetic centroid for display only; histogram uses the original coordinates.',
      nodeValueMeaning: '',
      edgeMeaning: 'No graph edges; no pair links or bonds are implied.',
    },
    pairMeasurement: {
      kind: PAIR_MEASUREMENT_KIND,
      firstIndex: maximumPairFirstIndex,
      secondIndex: maximumPairSecondIndex,
      firstLabel: input.siteLabels[maximumPairFirstIndex],
      secondLabel: input.siteLabels[maximumPairSecondIndex],
      distanceAngstrom: maximum,
      meaning: PAIR_MEASUREMENT_MEANING,
    },
    provenance: {
      engine: 'Original first-party JavaScript pair-count calculation',
      method: 'One binary64 Math.hypot distance for each unordered caller-point pair i<j; raw integer counts in caller-supplied bins',
      coordinateUnits: 'caller-supplied Angstroms',
      histogramConvention: 'Lower-inclusive, upper-exclusive bins; the final bin includes its upper edge; no tolerance',
      numericalPrecision: 'Distances are computed in binary64; values near bin edges can change bins through floating-point rounding.',
      inputProvenance: 'Caller-supplied point coordinates, opaque labels, and explicit bin edges',
      pairSummaryConvention: 'Minimum, arithmetic mean, RMS, and maximum are computed over every unordered i<j pair, including underflow, overflow, and coincident pairs. The maximum pair is the first lexicographic i<j pair among exact binary64 ties.',
      maximumPairFirstIndex,
      maximumPairSecondIndex,
      maximumPairFirstLabel: input.siteLabels[maximumPairFirstIndex],
      maximumPairSecondLabel: input.siteLabels[maximumPairSecondIndex],
      limits: 'Point-set geometry only; no chemistry, inferred elements or bonds, periodic boundaries, masses, weights, ensemble, RDF/g(r), physical PDF, density or shell-volume normalization, energy, or experimental claim.',
    },
  };
}
