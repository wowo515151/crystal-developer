import { createOptimadeClient, optimadeProviders } from '../../../dataviewer/clients/optimade.mjs';
import { parseFormula, sameFormula } from '../../../dataviewer/clients/query.mjs';
import { validateCell } from '../../../dataviewer/crystal/lattice.mjs';
import { inspectExternalStructureRecord, validateExternalStructureSearchResult } from './external-periodic-structure.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

export type NomadPeriodicQuery = { readonly formula: string } | { readonly id: string };
type Options = { readonly signal?: AbortSignal; readonly fetchImpl?: typeof fetch };
const idPattern = /^[A-Za-z0-9_-]{20,40}$/u;
/** Closed set of reasons for a missing periodic cell. Carries no provider content. */
export class NomadPeriodicCellError extends Error {
  readonly code = 'VALIDATION_FAILED';
  readonly reason: 'LATTICE_OMITTED' | 'LATTICE_NULL' | 'LATTICE_UNUSABLE';
  readonly diagnostic: Readonly<Record<string, unknown>>;
  constructor(reason: NomadPeriodicCellError['reason'], diagnostic: Readonly<Record<string, unknown>>) {
    super('The selected NOMAD entry lacks a usable periodic cell.');
    this.reason = reason;
    this.diagnostic = diagnostic;
  }
}
function invalid(): never { throw Object.assign(new Error('Invalid or mismatched NOMAD selection.'), { code: 'VALIDATION_FAILED' }); }
function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('NOMAD request cancelled.'), { code: 'CANCELLED' });
}
function queryValue(query: NomadPeriodicQuery): NomadPeriodicQuery {
  if (!query || typeof query !== 'object' || Array.isArray(query) || Object.keys(query).length !== 1) invalid();
  if ('formula' in query && typeof query.formula === 'string' && parseFormula(query.formula)) return { formula: query.formula };
  if ('id' in query && typeof query.id === 'string' && idPattern.test(query.id)) return { id: query.id };
  return invalid();
}

/** Explicit public NOMAD lookup. Each call owns its client and never falls back to another provider. */
export async function searchNomadPeriodicData(query: NomadPeriodicQuery, options: Options = {}) {
  const q = queryValue(query); checkCancelled(options.signal);
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const rows = 'formula' in q ? await client.searchPublicNomadFormula(q.formula, options)
    : await client.searchPublicNomadEntry(q.id, options);
  checkCancelled(options.signal);
  if (!Array.isArray(rows) || rows.length > 30) invalid();
  const results = rows.map(validateExternalStructureSearchResult);
  const ids = new Set<string>();
  for (const row of results) {
    const meta = row.metadata as Record<string, unknown>;
    if (typeof row.id !== 'string' || ids.has(row.id) || typeof meta.uploadId !== 'string' || !meta.uploadId.length || meta.uploadId.length > 128
      || typeof meta.reducedFormula !== 'string' || !parseFormula(meta.reducedFormula)
      || ('id' in q ? row.id !== q.id : !sameFormula(meta.reducedFormula, q.formula))) invalid();
    ids.add(row.id);
  }
  return { providerId: 'optimade-nomad', query: q, results, selectionRequired: true };
}

/** Reconfirm the requested search membership and entry/upload before inspecting normalized geometry. */
export async function inspectNomadPeriodicData(input: { readonly query: NomadPeriodicQuery; readonly id: string }, options: Options = {}) {
  if (!input || typeof input !== 'object' || Object.keys(input).length !== 2 || typeof input.id !== 'string' || !idPattern.test(input.id)) invalid();
  const id = input.id, query = queryValue(input.query);
  const searched = await searchNomadPeriodicData(query, options);
  const selected = searched.results.find(row => row.id === id);
  if (!selected) invalid();
  const meta = selected.metadata as Record<string, unknown>;
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const record = await client.loadSelectedNomadEntry(id, String(meta.reducedFormula), { ...options, expectedUploadId: String(meta.uploadId) });
  checkCancelled(options.signal);
  // Identity and formula are checked by the exact-entry reader. Keep the
  // original omission distinct from a supplied null or unusable source cell.
  const geometry = record.metadata;
  if (geometry?.providerCellStatus === 'unavailable') {
    const reason = geometry.sourceLatticeVectorsPresence === 'not-supplied' ? 'LATTICE_OMITTED'
      : geometry.sourceLatticeVectors === null ? 'LATTICE_NULL' : 'LATTICE_UNUSABLE';
    const safeHash = async (value: string) => sha256Text(value);
    const diagnostic = Object.freeze({
      selectedEntrySHA256: await safeHash(id),
      selectedUploadSHA256: await safeHash(String(meta.uploadId)),
      entryUploadMatch: true,
      graphSchema: geometry.sourceFormat === 'NOMAD Graph metadata.optimade' ? 'NOMAD Graph metadata.optimade' : 'unexpected',
      schemaFields: Object.freeze({
        chemical_formula_reduced: 'matched-to-Entries',
        nsites: 'matched-to-normalized-sites',
        lattice_vectors: reason === 'LATTICE_OMITTED' ? 'omitted' : reason === 'LATTICE_NULL' ? 'null' : 'malformed-or-unusable',
        dimension_types: Array.isArray(geometry.dimensionTypes) && geometry.dimensionTypes.length === 3
          ? geometry.dimensionTypes.every(value => value === 1) ? 'three-periodic-axes' : 'present-but-not-3d'
          : 'missing-or-invalid',
        cartesian_site_positions: 'accepted-by-normalizer',
        species_at_sites: 'accepted-by-normalizer',
        species: 'accepted-by-normalizer'
      }),
      coordinateUnits: geometry.coordinateUnits === 'angstrom' ? 'angstrom' : 'missing-or-invalid',
      cellUnits: geometry.geometryUnits === 'angstrom' ? 'angstrom' : 'missing-or-invalid',
      latticeVectors: reason === 'LATTICE_OMITTED' ? 'omitted'
        : reason === 'LATTICE_NULL' ? 'null' : 'malformed-or-unusable',
      dimensionTypes: Array.isArray(geometry.dimensionTypes) && geometry.dimensionTypes.length === 3
        && geometry.dimensionTypes.every(value => value === 1) ? 'three-periodic-axes' : 'missing-or-invalid',
      cartesianPositions: typeof geometry.siteCount === 'number' && Number.isSafeInteger(geometry.siteCount) && geometry.siteCount > 0
        ? 'present-and-normalized' : 'missing-or-invalid',
      sourceCellBasis: 'OPTIMADE length convention; NOMAD Graph has no separate unit field'
    });
    throw new NomadPeriodicCellError(reason, diagnostic);
  }
  const inspected = inspectExternalStructureRecord(record);
  if (inspected.id !== id || inspected.providerId !== 'optimade-nomad' || inspected.metadata.nativeUploadId !== meta.uploadId) invalid();
  const dimensions = inspected.metadata.dimensionTypes;
  const reasons: string[] = [];
  if (!Array.isArray(dimensions) || dimensions.length !== 3 || dimensions.some(value => value !== 1)) reasons.push('THREE_PERIODIC_AXES_UNCONFIRMED');
  try {
    const cell = validateCell(inspected.metadata.latticeVectors);
    const scale = cell.lengths.reduce((product: number, length: number) => product * length, 1);
    if (!Number.isFinite(scale) || scale <= 0 || cell.volume <= 1e-10 * scale) reasons.push('CELL_ILL_CONDITIONED');
  } catch { reasons.push('CELL_UNAVAILABLE'); }
  if (!inspected.licenseEligible) reasons.push('SOURCE_DECLARED_RIGHTS_UNCONFIRMED');
  const normalizedXYZSHA256 = await sha256Text(inspected.data);
  checkCancelled(options.signal);
  return { providerId: inspected.providerId, selectedId: id, sourceUrl: inspected.sourceUrl, record,
    normalizedXYZSHA256, hashScope: 'UTF-8 normalized XYZ; original provider body not retained',
    eligibility: { periodic3D: reasons.every(reason => reason === 'SOURCE_DECLARED_RIGHTS_UNCONFIRMED'),
      sourceDeclaredRightsEligible: inspected.licenseEligible, reasons, rightsMessage: inspected.rightsMessage,
      independentRightsVerified: false, executionAuthorized: false, projectRetentionAuthorized: false } };
}
