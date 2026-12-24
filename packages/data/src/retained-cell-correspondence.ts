import { inspectJson } from '../../contracts/src/json.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained cell comparison unavailable'), { code }); };
const tuple = (value: unknown): value is number[] => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6;
type ExternalCell = { structureId: string; sourceRecord: string; periodic: boolean[];
  lattice: { unit: 'angstrom'; convention: 'row_vectors'; vectors: number[][] };
  sites: { id?: string; element: string; fractional: number[] }[] };
type VerifiedCell = { id: string; periodic: boolean[]; lattice: { vectors: number[][] };
  sites: { id: string; fractional: number[]; species: { element: string; occupancy: number }[] }[];
  provenance: { sources: { originalRecord?: string }[] } };

/** Compare a supplied same-basis cell with a verified retained selection. Geometry only. */
export function compareRetainedCellGeometry(retained: VerifiedCell, external: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(external, { maxBytes: 12288, maxDepth: 8, maxNodes: 1200 });
  if (!external || typeof external !== 'object' || Array.isArray(external)) fail('VALIDATION_FAILED');
  const input = external as Record<string, unknown>;
  const lattice = input.lattice as Record<string, unknown> | undefined;
  const sites = input.sites as unknown[] | undefined;
  if (Object.keys(input).sort().join(',') !== 'lattice,periodic,sites,sourceRecord,structureId' ||
      typeof input.structureId !== 'string' || !input.structureId || typeof input.sourceRecord !== 'string' || !input.sourceRecord ||
      !Array.isArray(input.periodic) || input.periodic.length !== 3 ||
      !input.periodic.every((value: unknown) => typeof value === 'boolean') ||
      !lattice || typeof lattice !== 'object' || Array.isArray(lattice) ||
      Object.keys(lattice).sort().join(',') !== 'convention,unit,vectors' ||
      lattice.unit !== 'angstrom' || lattice.convention !== 'row_vectors' ||
      !Array.isArray(lattice.vectors) || lattice.vectors.length !== 3 ||
      !lattice.vectors.every(tuple) || !Array.isArray(sites) || sites.length < 1 || sites.length > 512 ||
      !sites.every(site => {
        if (!site || typeof site !== 'object' || Array.isArray(site)) return false;
        const row = site as Record<string, unknown>;
        return ['element,fractional', 'element,fractional,id'].includes(Object.keys(row).sort().join(',')) &&
          (row.id === undefined || typeof row.id === 'string') && typeof row.element === 'string' &&
          /^[A-Z][a-z]?$/.test(row.element) && tuple(row.fractional) && row.fractional.every(x => Math.abs(x) <= 1000);
      }))
    fail('VALIDATION_FAILED');
  const cell = input as unknown as ExternalCell;
  if (cell.structureId !== retained.id || cell.sourceRecord !== retained.provenance.sources[0]?.originalRecord)
    return Object.freeze({ state: 'unsupported', reason: 'source-identity-mismatch', cell: 'unverified', species: 'unverified', sites: [] });
  if (cell.periodic.some((value: boolean, i: number) => value !== retained.periodic[i]))
    return Object.freeze({ state: 'unsupported', reason: 'periodicity-mismatch', cell: 'unverified', species: 'unverified', sites: [] });
  const differences = cell.lattice.vectors.flatMap((vector: number[], i: number) =>
    vector.flatMap((value, j) => close(value, retained.lattice.vectors[i][j]) ? [] : [{ row: i, column: j }]));
  if (differences.length) return Object.freeze({ state: 'unsupported', reason: 'cell-basis-mismatch',
    cell: 'mismatch', differences, species: 'unverified', sites: [] });
  if (cell.sites.length !== retained.sites.length)
    return Object.freeze({ state: 'mismatch', reason: 'site-count-mismatch', cell: 'matched', species: 'unverified', sites: [] });
  const used = new Set<number>(), mapping: { externalIndex: number; retainedIndex: number; retainedSiteId: string; cellShift: number[] }[] = [];
  for (const [externalIndex, site] of cell.sites.entries()) {
    const positional = retained.sites.flatMap((target, retainedIndex) => {
      const shift = site.fractional.map((value: number, axis: number) => {
        const delta = value - target.fractional[axis];
        return retained.periodic[axis] ? Math.round(delta) : 0;
      });
      const match = site.fractional.every((value: number, axis: number) =>
        close(value - target.fractional[axis], shift[axis]));
      return match ? [{ target, retainedIndex, shift }] : [];
    });
    if (positional.length > 1) return Object.freeze({ state: 'ambiguous', reason: 'non-unique-site-correspondence',
      cell: 'matched', species: 'ambiguous', sites: [], mappedSitesBeforeFailure: mapping.length });
    if (positional.length !== 1) return Object.freeze({ state: 'mismatch', reason: 'site-position-mismatch',
      cell: 'matched', species: 'unverified', sites: [], mappedSitesBeforeFailure: mapping.length });
    const match = positional[0];
    const species = match.target.species.length === 1 && match.target.species[0].occupancy === 1 &&
      match.target.species[0].element === site.element;
    if (!species) return Object.freeze({ state: 'mismatch', reason: 'site-species-mismatch',
      cell: 'matched', species: 'mismatch', sites: [], mappedSitesBeforeFailure: mapping.length });
    if (used.has(match.retainedIndex)) return Object.freeze({ state: 'ambiguous',
      reason: 'site-reused-in-correspondence', cell: 'matched', species: 'matched', sites: [],
      mappedSitesBeforeFailure: mapping.length });
    used.add(match.retainedIndex);
    mapping.push({ externalIndex, retainedIndex: match.retainedIndex, retainedSiteId: match.target.id, cellShift: match.shift });
  }
  if (signal?.aborted) fail('CANCELLED');
  return Object.freeze({ state: 'matched', reason: 'same-cell-species-and-unique-site-map', cell: 'matched',
    species: 'matched', sites: mapping, identityBasis: 'same row vectors and origin; per-site whole-cell translations only',
    orbitalModel: 'none', physicalQualification: 'none' });
}
