const BOHR_ANGSTROM = 0.529177210903;
const fail = code => { throw Object.assign(new Error('CAFES grid evidence unavailable.'), { code }); };
const determinant = a => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1])
  - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
  + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);

function trapezoidAxis(indices) {
  const weights = new Map(indices.map(index => [index, 0]));
  for (let i = 1; i < indices.length; i++) {
    const halfInterval = (indices[i] - indices[i - 1]) / 2;
    weights.set(indices[i - 1], weights.get(indices[i - 1]) + halfInterval);
    weights.set(indices[i], weights.get(indices[i]) + halfInterval);
  }
  return indices.map(index => [index, weights.get(index)]);
}

function tensorWeightedSum(values, dimensions, axisWeights) {
  const [nx, ny, nz] = dimensions;
  let sum = 0;
  for (const [i, wi] of axisWeights[0]) for (const [j, wj] of axisWeights[1])
    for (const [k, wk] of axisWeights[2]) sum += values[(i * ny + j) * nz + k] * wi * wj * wk;
  return sum;
}

/** Compact exact whole-orbital phase fingerprint and nested finite-grid density quadrature. */
export async function summarizeCafesGridEvidence({ values, axes, origin, dimensions, coordinateUnits, kind, hashBytes }) {
  if (!values || !Number.isSafeInteger(values.length) || values.length < 1 || values.length > 35000
    || !Array.isArray(axes) || axes.length !== 3 || !Array.isArray(origin) || origin.length !== 3
    || !Array.isArray(dimensions) || dimensions.length !== 3 || coordinateUnits !== 'angstrom'
    || typeof hashBytes !== 'function') fail('DATA_CORRUPT');
  // Capture one bounded synchronous snapshot before the first await. Hashing and
  // integration must consume the same caller input even if hashing yields.
  const sampleSnapshot = Array.from(values);
  const axisSnapshot = axes.map(row => Array.isArray(row) ? Array.from(row) : row);
  const originSnapshot = Array.from(origin);
  const dimensionSnapshot = Array.from(dimensions);
  if (sampleSnapshot.length !== values.length || !sampleSnapshot.every(Number.isFinite)
    || axisSnapshot.some(row => !Array.isArray(row) || row.length !== 3 || row.some(value => !Number.isFinite(value)))
    || originSnapshot.some(value => !Number.isFinite(value))
    || dimensionSnapshot.some(value => !Number.isSafeInteger(value) || value < 2 || value > 36)
    || dimensionSnapshot.reduce((product, value) => product * value, 1) !== sampleSnapshot.length) fail('DATA_CORRUPT');
  const gridValues = sampleSnapshot, gridAxes = axisSnapshot, gridOrigin = originSnapshot, gridDimensions = dimensionSnapshot;
  if (!['rhf-mo', 'ccsd-density'].includes(kind)) fail('DATA_CORRUPT');
  let orientation = 1;
  if (kind === 'rhf-mo') {
    const firstNonzero = gridValues.find(value => value !== 0);
    if (firstNonzero === undefined) fail('DATA_CORRUPT');
    if (firstNonzero < 0) orientation = -1;
  }
  const buffer = new ArrayBuffer(gridValues.length * 8), view = new DataView(buffer);
  for (let i = 0; i < gridValues.length; i++) {
    const oriented = gridValues[i] * orientation;
    view.setFloat64(i * 8, oriented === 0 ? 0 : oriented, false);
  }
  const gridComparisonSHA256 = await hashBytes(new Uint8Array(buffer));
  if (!/^[a-f0-9]{64}$/.test(gridComparisonSHA256)) fail('DATA_CORRUPT');
  const gridDefinitionSHA256 = await hashBytes(new TextEncoder().encode(JSON.stringify({ dimensions: gridDimensions,
    origin: gridOrigin, axes: gridAxes, coordinateUnits })));
  if (!/^[a-f0-9]{64}$/.test(gridDefinitionSHA256)) fail('DATA_CORRUPT');
  const voxelVolumeBohr3 = Math.abs(determinant(gridAxes)) / BOHR_ANGSTROM ** 3;
  if (!Number.isFinite(voxelVolumeBohr3) || voxelVolumeBohr3 <= 0) fail('DATA_CORRUPT');
  const evidence = { gridComparisonSHA256, gridDefinitionSHA256, voxelVolumeBohr3,
    gridComparisonConvention: kind === 'rhf-mo'
      ? 'all signed values oriented by first nonzero sample; global sign removed, relative signs retained; same grid and mapping required'
      : 'all signed density values retained; same grid and mapping required' };
  if (kind === 'ccsd-density') {
    const rawSampleSum = gridValues.reduce((total, value) => total + value, 0);
    const fineAxisWeights = gridDimensions.map(count => trapezoidAxis(Array.from({ length: count }, (_, index) => index)));
    const coarseAxisWeights = gridDimensions.map(count => {
      const indices = Array.from({ length: Math.ceil(count / 2) }, (_, index) => index * 2);
      if (indices.at(-1) !== count - 1) indices.push(count - 1);
      return trapezoidAxis(indices);
    });
    const coarseWeightedDensitySum = tensorWeightedSum(gridValues, gridDimensions, coarseAxisWeights);
    const fineWeightedDensitySum = tensorWeightedSum(gridValues, gridDimensions, fineAxisWeights);
    const coarseIntegral = coarseWeightedDensitySum * voxelVolumeBohr3;
    const fineIntegral = fineWeightedDensitySum * voxelVolumeBohr3;
    if (![rawSampleSum, coarseWeightedDensitySum, fineWeightedDensitySum, coarseIntegral, fineIntegral].every(Number.isFinite)) fail('DATA_CORRUPT');
    const absoluteDifferenceElectrons = Math.abs(fineIntegral - coarseIntegral);
    evidence.rawSampleSum = rawSampleSum;
    evidence.finiteGridIntegralElectronCount = fineIntegral;
    evidence.nestedQuadrature = Object.freeze({ method: 'nested tensor-product trapezoid; coarse nodes at stride 2 plus each terminal index, fine nodes at stride 1',
      coarse: Object.freeze({ weightedDensitySum: coarseWeightedDensitySum, finiteGridIntegralElectronCount: coarseIntegral }),
      fine: Object.freeze({ weightedDensitySum: fineWeightedDensitySum, finiteGridIntegralElectronCount: fineIntegral }),
      absoluteCoarseFineDifferenceElectronCount: absoluteDifferenceElectrons,
      relativeCoarseFineDifference: fineIntegral === 0 ? null : absoluteDifferenceElectrons / Math.abs(fineIntegral),
      evenDimensionTerminalInterval: 'when a dimension count is even, the last coarse interval is one grid step; earlier intervals are two',
      interpretation: 'coarse/fine difference is a convergence indicator, not a physical error bound' });
    evidence.normalizationStatus = 'finite-domain signed density integral reported with nested quadrature indicator; physical error, source rights, and convergence remain unverified';
  }
  return Object.freeze(evidence);
}
