import { fractionalToCartesian, parseXYZ } from '../../../dataviewer/crystal/lattice.mjs';
import type { CrystalDisplay } from './crystal-display.ts';

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const finiteVector = (value: unknown): value is number[] => Array.isArray(value) && value.length === 3 && value.every(item => typeof item === 'number' && Number.isFinite(item));

/** Describes source dimension metadata without treating app-side retention diagnostics as provider data. */
export function describeExternalDimensionTypes(metadataValue: unknown): string {
  const metadata = record(metadataValue), dimensions = metadata.dimensionTypes;
  if (Array.isArray(dimensions) && dimensions.length === 3 && dimensions.every(item => Number.isInteger(item) && (item === 0 || item === 1))) {
    return `OPTIMADE dimension_types ${JSON.stringify(dimensions)} (0 = nonperiodic, 1 = periodic along corresponding lattice vector)`;
  }
  if (Object.hasOwn(metadata, 'dimensionTypesRaw')) return `unknown; source supplied raw JSON dimension_types value: ${JSON.stringify(metadata.dimensionTypesRaw)}`;
  const capture = record(metadata.dimensionTypesRawCaptureStatus);
  if (capture.kind === 'crystaldeveloper.dimension-types-raw-omission' && capture.status === 'omitted-over-limit'
    && Number.isSafeInteger(capture.utf8Bytes) && Number.isSafeInteger(capture.limitBytes)) {
    return `unknown; application capture note: the source dimension_types value was not retained because its JSON size (${capture.utf8Bytes} bytes) exceeded the ${capture.limitBytes}-byte raw metadata limit.`;
  }
  if (capture.kind === 'crystaldeveloper.dimension-types-raw-omission' && capture.status === 'not-json-serializable') {
    return 'unknown; application capture note: the supplied value could not be retained as bounded JSON.';
  }
  if (metadata.dimensionTypesSourcePresence === 'not-supplied') return 'unknown; source dimension_types was not supplied.';
  if (Object.hasOwn(metadata, 'dimensionTypes')) return dimensions === null ? 'unknown; source dimension_types is null.' : 'unknown; source dimension_types is invalid.';
  return 'unknown; source dimension_types was not supplied.';
}

/** Display projection for source-normalized XYZ; deliberately does not create or validate a canonical Structure. */
export function prepareExternalPeriodicDisplay(value: unknown): CrystalDisplay {
  const source = record(value), saved = source.kind === 'external-periodic-structure-reference', representation = saved ? record(source.representation) : source;
  const providerId = saved ? source.providerId : source.source;
  const id = saved ? source.providerRecordId : source.id;
  const text = saved ? representation.data : source.data;
  const metadata = saved ? record(representation.metadata) : record(source.metadata);
  const lattice = saved ? representation.latticeVectors : metadata.latticeVectors;
  if (providerId !== 'optimade-nomad' || typeof id !== 'string' || typeof text !== 'string' || !Array.isArray(lattice) || lattice.length !== 3 || !lattice.every(finiteVector)) {
    throw new Error('NOMAD normalized source lacks bounded XYZ or source cell vectors.');
  }
  const parsed = parseXYZ(text, { latticeVectors: lattice });
  const geometry = record(parsed), cell = record(geometry.cell), vectors = cell.vectors, sites = geometry.sites;
  if (!Array.isArray(sites) || !sites.length || sites.length > 25000 || !Array.isArray(vectors) || vectors.length !== 3 || !vectors.every(finiteVector)) throw new Error('NOMAD normalized structure exceeds display bounds.');
  const normalizedSites = sites.map(site => { const item = record(site); if (typeof item.element !== 'string') throw new Error('NOMAD source contains a missing site element.'); return { element: item.element, fractional: item.fractional }; });
  const cartesian = normalizedSites.map(site => fractionalToCartesian(cell, site.fractional));
  if (cartesian.some(point => !finiteVector(point))) throw new Error('NOMAD normalized coordinates could not be displayed.');
  const corners = Array.from({ length: 8 }, (_, index) => [0, 1, 2].map(axis =>
    (index & 1 ? vectors[0][axis] : 0) + (index & 2 ? vectors[1][axis] : 0) + (index & 4 ? vectors[2][axis] : 0)) as [number, number, number]);
  const repeat = Object.freeze([1, 1, 1]) as Readonly<[number, number, number]>;
  return Object.freeze({ originalId: id, displayId: `external:${providerId}:${id}`, repeat, derived: false,
    points: Object.freeze(normalizedSites.map((site, index) => Object.freeze({ id: `${id}:site:${index + 1}`, parentSiteId: `${id}:site:${index + 1}`, element: site.element, cartesian: Object.freeze([...(cartesian[index] as number[])]) as Readonly<[number, number, number]> }))),
    corners: Object.freeze(corners.map(point => Object.freeze(point))), history: Object.freeze([]) });
}
