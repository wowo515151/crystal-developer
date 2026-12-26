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

/** Inspect declared diagonal shares only. No operator, eigenvectors or inferred weights. */
export function inspectDeclaredBandRows(retained: VerifiedCell, pin: {
  structureSHA256: string; pack: { id: string; version: string; manifestSHA256: string }
}, externalCell: unknown, assignments: unknown, projection?: unknown, signal?: AbortSignal) {
  const basis = reviewDeclaredOrbitalBasis(retained, externalCell, assignments, signal);
  const pack = pin.pack;
  // Exact serialized source and assignment order. The user must retain this independent
  // snapshot with the supplied rows. Never regenerate it when a draft changes.
  const binding = basis.decision === 'complete-unverified' ? JSON.stringify([
    'orbital-order-binding@1', retained.id, pin.structureSHA256, pack.id, pack.version, pack.manifestSHA256,
    externalCell, assignments
  ]) : null;
  const envelope = { schema: 'declared-projected-bands@1', structureId: retained.id,
    structureSHA256: pin.structureSHA256, pack, binding, basis, modelAdmissionCount: 0,
    scope: 'Authored diagonal shares only. No solver, spin inference, interpolation, redistribution or physical qualification.' };
  const entries: { k: number[]; spin: string; band: number; energy: number; weights: number[];
    total: number; remainder: number }[] = [];
  if (projection === undefined) return { ...envelope, status: binding ? 'binding-only' : 'basis-blocked', entries };
  if (!binding) fail('VALIDATION_FAILED');
  inspectJson(projection, { maxBytes: 65536, maxDepth: 6, maxNodes: 5500 });
  const exact = (value: any, fields: string) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === fields;
  const draft = projection as Record<string, any>;
  if (!exact(draft, 'binding,convention,energyUnit,energyZero,evidence,rows') ||
      draft.convention !== 'exclusive-diagonal-fractions@1' || draft.energyUnit !== 'eV' ||
      ![draft.energyZero,draft.evidence].every(v => typeof v === 'string' && v.trim() === v &&
        v.length > 0 && v.length <= 256 && !/[\x00-\x1f\x7f]/.test(v)) ||
      !Array.isArray(draft.rows) || !draft.rows.length || draft.rows.length > 128) fail('VALIDATION_FAILED');
  if (draft.binding !== binding) fail('STALE_SELECTION');
  const unique = new Set<string>();
  for (const row of draft.rows) {
    if (signal?.aborted) fail('CANCELLED');
    if (!exact(row,'band,energy,k,spin,weights') || !tuple(row.k) || row.k.some((x:number) => x < -0.5 || x >= 0.5) ||
        !['up','down','unspecified'].includes(row.spin) || !Number.isSafeInteger(row.band) || row.band < 1 ||
        !Number.isFinite(row.energy) || !Array.isArray(row.weights) || row.weights.length !== basis.ordered.length ||
        !row.weights.every((w:unknown) => typeof w === 'number' && Number.isFinite(w) && w >= 0 && w <= 1))
      fail('VALIDATION_FAILED');
    const key = JSON.stringify([row.k,row.spin,row.band]);
    if (unique.has(key)) fail('VALIDATION_FAILED');
    unique.add(key);
    const total = row.weights.reduce((sum:number,w:number) => sum+w, 0);
    if (total > 1) fail('VALIDATION_FAILED');
    entries.push({ k: [...row.k], spin: row.spin, band: row.band, energy: row.energy,
      weights: [...row.weights], total, remainder: 1-total });
  }
  return { ...envelope, status: 'supplied-unverified', energyUnit: 'eV', energyZero: draft.energyZero,
    evidence: draft.evidence, convention: draft.convention, entries };
}

/** Inspect caller-supplied total-spinor projections. This opt-in v2 contract never
 * decomposes spin and never claims a gauge-invariant value for an individual band. */
export function inspectDeclaredSpinorProjection(retained: VerifiedCell, pin: {
  structureSHA256: string; pack: { id: string; version: string; manifestSHA256: string }
}, externalCell: unknown, assignments: unknown, projection: unknown, signal?: AbortSignal) {
  const basis = reviewDeclaredOrbitalBasis(retained, externalCell, assignments, signal);
  const pack = pin.pack;
  const binding = basis.decision === 'complete-unverified' ? JSON.stringify([
    'orbital-order-binding@1', retained.id, pin.structureSHA256, pack.id, pack.version, pack.manifestSHA256,
    externalCell, assignments
  ]) : null;
  if (!binding) fail('VALIDATION_FAILED');
  inspectJson(projection, { maxBytes: 65536, maxDepth: 7, maxNodes: 7000 });
  const exact = (value: any, fields: string) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === fields;
  const draft = projection as Record<string, any>;
  const unsupported = (reason: string) => ({ schema: 'declared-projected-bands@2', structureId: retained.id,
    status: 'unsupported' as const, reason, entries: [], groups: [], modelAdmissionCount: 0 });
  if (!draft || typeof draft !== 'object' || Array.isArray(draft) || draft.convention !== 'spinor-total-fractions@2')
    return unsupported('unknown-projection-convention');
  if (draft.projectionSemantics !== 'exclusive-total-spinor-fractions')
    return unsupported(typeof draft.projectionSemantics === 'string' && /overlap|nonexclusive/i.test(draft.projectionSemantics)
      ? 'nonexclusive-projections-unsupported' : 'unknown-projection-semantics');
  if (draft.spinRepresentation !== 'total-spinor-no-axis') return unsupported('unsupported-spin-representation');
  if (!exact(draft, 'binding,convention,energyUnit,energyZero,projectionSemantics,rows,sourceEvidence,spinRepresentation,wavevectorConvention') ||
      draft.energyUnit !== 'eV' || draft.wavevectorConvention !== 'fractional-reciprocal-3d' ||
      ![draft.energyZero].every(v => typeof v === 'string' && v.length > 0 && v.length <= 256 && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v)) ||
      !exact(draft.sourceEvidence, 'calculationId,fileSHA256,note') ||
      ![draft.sourceEvidence.calculationId,draft.sourceEvidence.note].every(v => typeof v === 'string' && v.length > 0 && v.length <= 256 && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v)) ||
      typeof draft.sourceEvidence.fileSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(draft.sourceEvidence.fileSHA256) ||
      !Array.isArray(draft.rows) || !draft.rows.length || draft.rows.length > 128) fail('VALIDATION_FAILED');
  if (draft.binding !== binding) fail('STALE_SELECTION');
  const entries: { k: number[]; band: number; energy: number; fractions: number[]; total: number; omittedWeight: number;
    degeneracyGroup?: { id: string; multiplicity: number; memberIndex: number } }[] = [];
  const keys = new Set<string>(), groupRows = new Map<string, any[]>();
  for (const row of draft.rows) {
    if (signal?.aborted) fail('CANCELLED');
    const hasGroup = row && Object.hasOwn(row, 'degeneracyGroup');
    if (!exact(row, hasGroup ? 'band,degeneracyGroup,energy,fractions,k' : 'band,energy,fractions,k') || !tuple(row.k) ||
        row.k.some((x:number) => x < -0.5 || x >= 0.5) || !Number.isSafeInteger(row.band) || row.band < 1 ||
        !Number.isFinite(row.energy) || !Array.isArray(row.fractions) || row.fractions.length !== basis.ordered.length ||
        !row.fractions.every((w:unknown) => typeof w === 'number' && Number.isFinite(w) && w >= 0 && w <= 1)) fail('VALIDATION_FAILED');
    const key = JSON.stringify([row.k,row.band]);
    if (keys.has(key)) fail('VALIDATION_FAILED');
    keys.add(key);
    let degeneracyGroup;
    if (hasGroup) {
      const group = row.degeneracyGroup;
      if (!exact(group, 'complete,id,memberIndex,multiplicity') || group.complete !== true ||
          typeof group.id !== 'string' || !group.id.trim() || group.id.length > 128 ||
          !Number.isSafeInteger(group.multiplicity) || group.multiplicity < 2 || group.multiplicity > 128 ||
          !Number.isSafeInteger(group.memberIndex) || group.memberIndex < 1 || group.memberIndex > group.multiplicity)
        fail('VALIDATION_FAILED');
      degeneracyGroup = { id: group.id, multiplicity: group.multiplicity, memberIndex: group.memberIndex };
      const rows = groupRows.get(group.id) ?? []; rows.push({ row, group }); groupRows.set(group.id, rows);
    }
    const total = row.fractions.reduce((sum:number,w:number) => sum+w, 0);
    if (total > 1) fail('VALIDATION_FAILED');
    entries.push({ k: [...row.k], band: row.band, energy: row.energy, fractions: [...row.fractions], total,
      omittedWeight: Math.max(0,1-total), ...(degeneracyGroup ? { degeneracyGroup } : {}) });
  }
  if (groupRows.size > 1) fail('VALIDATION_FAILED');
  const groups = [];
  for (const [id, members] of groupRows) {
    const first = members[0].group;
    if (members.length !== first.multiplicity || new Set(members.map(x => x.group.memberIndex)).size !== first.multiplicity ||
        members.some(x => x.group.multiplicity !== first.multiplicity || JSON.stringify(x.row.k) !== JSON.stringify(members[0].row.k) ||
          Math.abs(x.row.energy - members[0].row.energy) > 1e-6)) fail('VALIDATION_FAILED');
    const fractions = basis.ordered.map((_:unknown, i:number) => members.reduce((sum:number,x:any) => sum + x.row.fractions[i], 0));
    const total = fractions.reduce((sum:number,w:number) => sum+w, 0);
    if (total > first.multiplicity) fail('VALIDATION_FAILED');
    groups.push({ id, k: [...members[0].row.k], multiplicity: first.multiplicity, memberBands: members.map(x => x.row.band).sort((a:number,b:number) => a-b),
      fractions, total, omittedWeight: Math.max(0, first.multiplicity-total), perBandGaugeInvariant: false });
  }
  return { schema: 'declared-projected-bands@2', structureId: retained.id, structureSHA256: pin.structureSHA256, pack,
    basis, binding, status: 'supplied-unverified', convention: draft.convention, spinRepresentation: draft.spinRepresentation,
    energyUnit: 'eV', energyZero: draft.energyZero, wavevectorConvention: draft.wavevectorConvention,
    sourceEvidence: { ...draft.sourceEvidence }, entries, groups, modelAdmissionCount: 0,
    scope: 'User-declared total spinor fractions only. No spin-axis decomposition, solver, interpolation, rescaling, rights verification or physical qualification; individual-band fractions are not asserted gauge invariant.' };
}

/** Resolve one exact identity from a freshly checked table. No nearest-point fallback. */
export function selectDeclaredBandShare(report: ReturnType<typeof inspectDeclaredBandRows>, selection: unknown) {
  inspectJson(selection, { maxBytes: 2048, maxDepth: 4, maxNodes: 32 });
  if (!selection || typeof selection !== 'object' || Array.isArray(selection) ||
      Object.keys(selection).sort().join(',') !== 'band,k,orbitalIndex,siteId,spin') fail('VALIDATION_FAILED');
  const query = selection as Record<string, unknown>;
  if (!tuple(query.k)) fail('VALIDATION_FAILED');
  const sample = report.entries.find(entry => entry.band === query.band && entry.spin === query.spin &&
    JSON.stringify(entry.k) === JSON.stringify(query.k));
  const item = report.basis.ordered.find(row => row.orbitalIndex === query.orbitalIndex && row.siteId === query.siteId);
  if (!sample || !item) return fail('VALIDATION_FAILED');
  const siteTotal = report.basis.ordered.filter(row => row.siteId === item.siteId)
    .reduce((sum,row) => sum + sample.weights[row.orbitalIndex - 1], 0);
  return { k: sample.k, spin: sample.spin, band: sample.band, energy: sample.energy, energyUnit: 'eV',
    claim: item, weight: sample.weights[item.orbitalIndex - 1], siteTotal, total: sample.total,
    remainder: sample.remainder, modelAdmissionCount: 0 };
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
