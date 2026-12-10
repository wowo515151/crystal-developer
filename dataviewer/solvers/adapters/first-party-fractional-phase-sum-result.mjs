import { validateFirstPartyFractionalPhaseSumInput } from './first-party-fractional-phase-sum-contract.mjs';

const METRIC_LABELS = Object.freeze([
  'Real part of S(h)',
  'Imaginary part of S(h)',
  'Squared amplitude |S(h)|^2',
]);
const METRIC_UNITS = 'dimensionless';

function exactCoreShape(coreResult, input) {
  if (!coreResult || typeof coreResult !== 'object' || Array.isArray(coreResult)
    || !Object.hasOwn(coreResult, 'summary') || !Object.hasOwn(coreResult, 'metrics')
    || !Object.hasOwn(coreResult, 'geometry') || !Array.isArray(coreResult.metrics)
    || coreResult.metrics.length !== 3) {
    throw new TypeError('Fractional phase-sum core returned an unsupported result shape.');
  }
  for (let index = 0; index < 3; index++) {
    const metric = coreResult.metrics[index];
    if (!metric || metric.label !== METRIC_LABELS[index] || metric.units !== METRIC_UNITS
      || typeof metric.value !== 'number' || !Number.isFinite(metric.value)) {
      throw new TypeError('Fractional phase-sum core metrics do not match their fixed dimensionless contract.');
    }
  }
  const geometry = coreResult.geometry;
  if (!geometry || !Array.isArray(geometry.cellCornersAngstrom) || geometry.cellCornersAngstrom.length !== 8
    || !Array.isArray(geometry.cellBoundarySegments) || geometry.cellBoundarySegments.length !== 12
    || !Array.isArray(geometry.siteNodes) || geometry.siteNodes.length !== input.fractionalSites.length
    || !Array.isArray(geometry.siteEdges) || geometry.siteEdges.length !== 0) {
    throw new TypeError('Fractional phase-sum core geometry does not match the bounded point-scene contract.');
  }
  return geometry;
}

function orderedProvenance(input) {
  const labels = input.fractionalSites.map(site => site.label);
  const weights = input.fractionalSites.map(site => site.weightReduced);
  return {
    basisConvention: 'Column basis A=[a b c] in Angstrom; generic fractional coordinates u map to A*u.',
    phaseConvention: 'S(h)=sum_j w_j exp(+2*pi*i*h dot u_j); phase turns use signed JavaScript remainder % 1.',
    millerH: input.millerIndices[0],
    millerK: input.millerIndices[1],
    millerL: input.millerIndices[2],
    millerTupleJson: JSON.stringify(input.millerIndices),
    fractionalSiteCount: labels.length,
    fractionalSiteLabelsJson: JSON.stringify(labels),
    fractionalSiteWeightsReducedJson: JSON.stringify(weights),
    pointIndexConvention: 'P0..P(n-1) follow the caller site order; paired label and weight JSON arrays use that same order.',
  };
}

export function buildFirstPartyFractionalPhaseSumResult(untrustedInput, coreResult) {
  const input = validateFirstPartyFractionalPhaseSumInput(untrustedInput);
  const geometry = exactCoreShape(coreResult, input);
  const nodeCoordinatesAngstrom = geometry.cellCornersAngstrom.map(point => [...point]);
  const nodeLabels = geometry.cellCornersAngstrom.map((_, index) => `C${index}`);
  for (let index = 0; index < geometry.siteNodes.length; index++) {
    const site = geometry.siteNodes[index];
    const requested = input.fractionalSites[index];
    if (!site || site.label !== requested.label || site.weightReduced !== requested.weightReduced
      || !Array.isArray(site.cartesianCoordinatesAngstrom) || site.cartesianCoordinatesAngstrom.length !== 3
      || !site.cartesianCoordinatesAngstrom.every(Number.isFinite)) {
      throw new TypeError('Fractional phase-sum geometry does not preserve caller point order and values.');
    }
    nodeCoordinatesAngstrom.push([...site.cartesianCoordinatesAngstrom]);
    nodeLabels.push(`P${index}`);
  }
  const edges = geometry.cellBoundarySegments.map(edge => [...edge]);
  if (edges.some((edge, index) => !Array.isArray(edge) || edge.length !== 2
    || !Number.isSafeInteger(edge[0]) || !Number.isSafeInteger(edge[1]) || edge[0] < 0
    || edge[1] >= 8 || edge[0] >= edge[1])) {
    throw new TypeError('Fractional phase-sum scene may contain only ascending cell-corner boundary edges.');
  }
  const expectedEdges = [];
  for (let corner = 0; corner < 8; corner++) {
    for (const bit of [1, 2, 4]) if ((corner & bit) === 0) expectedEdges.push([corner, corner | bit]);
  }
  if (JSON.stringify(edges) !== JSON.stringify(expectedEdges)) {
    throw new TypeError('Fractional phase-sum scene cell-edge order is not canonical.');
  }
  return {
    summary: coreResult.summary,
    metrics: coreResult.metrics.map(metric => ({ label: metric.label, value: metric.value, units: metric.units })),
    network: {
      label: 'Supplied mathematical cell and generic fractional points',
      nodeCoordinatesAngstrom,
      nodeLabels,
      edges,
      nodeValues: null,
      nodeValueMeaning: '',
      edgeMeaning: 'Twelve supplied-cell boundary segments only; they are not chemical bonds.',
      coordinatesMeaning: 'Eight supplied-cell corners and caller-defined generic fractional points shown in Angstroms; no atoms or plane are inferred.',
    },
    provenance: orderedProvenance(input),
  };
}

