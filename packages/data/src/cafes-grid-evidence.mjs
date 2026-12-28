const BOHR_ANGSTROM = 0.529177210903;
const fail = code => { throw Object.assign(new Error('CAFES grid evidence unavailable.'), { code }); };
const determinant = a => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1])
  - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
  + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);

/** Compact exact whole-orbital phase fingerprint and finite-grid density sum. */
export async function summarizeCafesGridEvidence({ values, axes, origin, dimensions, coordinateUnits, kind, hashBytes }) {
  if (!values || !Number.isSafeInteger(values.length) || values.length < 1 || values.length > 35000
    || !Array.from(values).every(Number.isFinite) || !Array.isArray(axes) || axes.length !== 3
    || axes.some(row => !Array.isArray(row) || row.length !== 3 || row.some(value => !Number.isFinite(value)))
    || !Array.isArray(origin) || origin.length !== 3 || origin.some(value => !Number.isFinite(value))
    || !Array.isArray(dimensions) || dimensions.length !== 3 || dimensions.some(value => !Number.isSafeInteger(value) || value < 2 || value > 36)
    || dimensions.reduce((product, value) => product * value, 1) !== values.length
    || coordinateUnits !== 'angstrom' || typeof hashBytes !== 'function') fail('DATA_CORRUPT');
  if (!['rhf-mo', 'ccsd-density'].includes(kind)) fail('DATA_CORRUPT');
  let orientation = 1;
  if (kind === 'rhf-mo') {
    const firstNonzero = Array.from(values).find(value => value !== 0);
    if (firstNonzero === undefined) fail('DATA_CORRUPT');
    if (firstNonzero < 0) orientation = -1;
  }
  const buffer = new ArrayBuffer(values.length * 8), view = new DataView(buffer);
  for (let i = 0; i < values.length; i++) {
    const oriented = values[i] * orientation;
    view.setFloat64(i * 8, oriented === 0 ? 0 : oriented, false);
  }
  const gridComparisonSHA256 = await hashBytes(new Uint8Array(buffer));
  if (!/^[a-f0-9]{64}$/.test(gridComparisonSHA256)) fail('DATA_CORRUPT');
  const gridDefinitionSHA256 = await hashBytes(new TextEncoder().encode(JSON.stringify({ dimensions, origin, axes, coordinateUnits })));
  if (!/^[a-f0-9]{64}$/.test(gridDefinitionSHA256)) fail('DATA_CORRUPT');
  const voxelVolumeBohr3 = Math.abs(determinant(axes)) / BOHR_ANGSTROM ** 3;
  if (!Number.isFinite(voxelVolumeBohr3) || voxelVolumeBohr3 <= 0) fail('DATA_CORRUPT');
  const evidence = { gridComparisonSHA256, gridDefinitionSHA256, voxelVolumeBohr3,
    gridComparisonConvention: kind === 'rhf-mo'
      ? 'all signed values oriented by first nonzero sample; global sign removed, relative signs retained; same grid and mapping required'
      : 'all signed density values retained; same grid and mapping required' };
  if (kind === 'ccsd-density') {
    const sum = Array.from(values).reduce((total, value) => total + value, 0);
    const finiteGridIntegralElectronCount = sum * voxelVolumeBohr3;
    if (!Number.isFinite(finiteGridIntegralElectronCount)) fail('DATA_CORRUPT');
    evidence.finiteGridIntegralElectronCount = finiteGridIntegralElectronCount;
    evidence.normalizationStatus = 'finite-grid integral only; no declared quadrature error or normalization qualification';
  }
  return Object.freeze(evidence);
}
