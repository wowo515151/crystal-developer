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

/** User declarations only. Never derive orbital order from a geometric permutation. */
export function reviewDeclaredOrbitalBasis(retained: VerifiedCell, cell: unknown, assignments: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(assignments, { maxBytes: 16384, maxDepth: 5, maxNodes: 1500 });
  if (!Array.isArray(assignments) || assignments.length > 256) fail('VALIDATION_FAILED');
  const compared = compareRetainedCellGeometry(retained, cell, signal);
  const sites = retained.sites.map(site => ({ siteId: site.id, count: 0, indices: [] as number[] }));
  const issues: { row: number | null; reason: string; siteId?: string }[] = [];
  const seen = new Map<number, number[]>();
  const label = (value: unknown, limit: number) => typeof value === 'string' && value.length > 0 &&
    value.length <= limit && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
  if (compared.state !== 'matched') issues.push({ row: null, reason: compared.reason });
  const claims = assignments.map((item, i) => {
    const row = i + 1;
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).sort().join(',') !== 'evidence,externalSite,label,orbitalIndex,siteId' ||
        !Number.isSafeInteger(item.orbitalIndex) || item.orbitalIndex < 1 || item.orbitalIndex > assignments.length ||
        !Number.isSafeInteger(item.externalSite) || !label(item.label, 64) || !label(item.evidence, 256) || !label(item.siteId, 160)) {
      issues.push({ row, reason: 'invalid-index-label-site-or-evidence' });
      return null;
    }
    const rows = seen.get(item.orbitalIndex) ?? [];
    rows.push(row); seen.set(item.orbitalIndex, rows);
    return { row, orbitalIndex: item.orbitalIndex, externalSite: item.externalSite, siteId: item.siteId,
      label: item.label, evidence: item.evidence };
  });
  const ordered = [];
  for (const claim of claims) {
    if (!claim) continue;
    const repeated = seen.get(claim.orbitalIndex)!.length > 1;
    if (repeated) issues.push({ row: claim.row, reason: 'duplicate-orbital-index' });
    if (compared.state !== 'matched') continue;
    const match = compared.sites.find(site => site.externalIndex + 1 === claim.externalSite);
    if (!match || match.retainedSiteId !== claim.siteId) {
      issues.push({ row: claim.row, reason: 'unmatched-site-claim', siteId: claim.siteId });
      continue;
    }
    if (repeated) continue;
    const site = sites[match.retainedIndex];
    site.indices.push(claim.orbitalIndex);
    site.count++;
    ordered.push(claim);
  }
  const missingIndices = Array.from({ length: assignments.length }, (_, i) => i + 1).filter(i => !seen.has(i));
  for (const site of sites) {
    site.indices.sort((a,b) => a-b);
    if (compared.state === 'matched' && !site.count) issues.push({ row: null, siteId: site.siteId, reason: 'missing-site-assignment' });
  }
  if (signal?.aborted) fail('CANCELLED');
  return { schema: 'declared-orbital-basis@1', structureId: retained.id, correspondence: compared.state,
    mappingReason: compared.reason, coveragePolicy: 'full-cell-declaration-only',
    requested: assignments.length, assigned: ordered.length, missingIndices, sites, issues,
    ordered: ordered.sort((a,b) => a.orbitalIndex - b.orbitalIndex),
    decision: !issues.length && !missingIndices.length && ordered.length ? 'complete-unverified' : 'blocked',
    modelAdmissionCount: 0, scope: 'Only this declaration format requires every site. Partial projections remain inspectable. Basis, rights, spin and physics remain unverified.' };
}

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
