import { parseXYZ } from './lattice.mjs';

// OPTIMADE flags describe lattice-vector directions, not Cartesian x/y/z.
// A supplied cell alone does not establish periodicity.
export function inspectOptimadeGeometry(record) {
  const meta = record?.metadata;
  if (String(record?.format || '').toLowerCase() !== 'xyz'
    || !['OPTIMADE JSON', 'NOMAD Graph metadata.optimade'].includes(meta?.sourceFormat)) return null;
  const dimensions = meta.dimensionTypes;
  const unavailable = error => ({ error, warnings: [], kind: 'OPTIMADE XYZ', count: Number(meta.siteCount ?? meta.atomCount) || 0 });
  if (!Array.isArray(meta.dimensionTypes) || dimensions.length !== 3 || ![0, 1, 2].every(axis => dimensions[axis] === 0 || dimensions[axis] === 1)) {
    return unavailable('OPTIMADE periodicity is unknown or malformed; the original Cartesian XYZ is retained without periodic expansion.');
  }
  if (!dimensions.some(Boolean)) {
    return unavailable('The source declares no periodic lattice axes; the original Cartesian XYZ is retained without periodic expansion.');
  }
  if (!Array.isArray(meta.latticeVectors) || !/angstrom/i.test(String(meta.coordinateUnits || meta.geometryUnits || ''))) {
    return unavailable('A source lattice in angstroms is required for declared periodic axes; the original Cartesian XYZ is retained.');
  }
  try {
    const structure = parseXYZ(record.data, { latticeVectors: meta.latticeVectors, dimensionTypes: dimensions });
    const warnings = dimensions.every(Boolean) ? [] : ['Only the declared periodic lattice axes may be repeated. Nonperiodic coordinates are retained.'];
    return { structure, count: structure.sites.length, warnings, kind: 'OPTIMADE XYZ' };
  } catch (error) {
    return unavailable(`Periodic geometry is unavailable; the original Cartesian XYZ is retained. ${error.message}`);
  }
}
