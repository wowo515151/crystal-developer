import { inspectJson } from '../../contracts/src/json.ts';
import type { JsonRecord } from '../../contracts/generated/dtos.js';
import { parseXYZ } from '../../../dataviewer/crystal/lattice.mjs';

export const externalStructureLimits = Object.freeze({ textBytes: 2 * 1024 * 1024, metadataBytes: 262144, sites: 25000, history: 100 });
const providerId = 'optimade-nomad';
const idPattern = /^[A-Za-z0-9_-]{20,40}$/u;
const ccBy40 = new Set(['CC BY 4.0', 'CC-BY-4.0']);
const genericRights = new Set(['Review entry metadata', 'OPTIMADE standardizes API access, not provider data rights. Check the provider record and source terms before reuse.']);
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const sha = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const exactKeys = (value: Record<string, unknown>, names: readonly string[]) => Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
const utf8Length = (value: string) => new TextEncoder().encode(value).byteLength;
function canonical(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const row = object(value); if (!row) throw new Error('Reference contains a non-JSON value');
  return '{' + Object.keys(row).sort().map(key => JSON.stringify(key) + ':' + canonical(row[key])).join(',') + '}';
}
function validCell(value: unknown): value is number[][] {
  return Array.isArray(value) && value.length === 3 && value.every(row => Array.isArray(row) && row.length === 3 && row.every(number => typeof number === 'number' && Number.isFinite(number)));
}
function validDimensions(value: unknown): value is [0 | 1, 0 | 1, 0 | 1] {
  return Array.isArray(value) && value.length === 3 && value.every(item => Number.isInteger(item) && (item === 0 || item === 1));
}
const sourceGeometryAbsToleranceAngstrom = 1e-6;
const sourceGeometryRelTolerance = 1e-10;
function validSourceGeometryBinding(value: unknown, data: string, count: number): boolean {
  const binding = object(value);
  if (!binding || !exactKeys(binding, ['schema','kind','parsedNumberPrecision','coordinateUnits','sourcePositionBasis','sourceOrigin','translationHandling','orderedSites','sourceLatticeVectors','sourceLatticePresence','periodicAxes','periodicAxesStatus','cartesianPositions','fractionalPositions','fractionalPositionsStatus','dualRepresentationCheck','displayTransform'])
    || binding.schema !== 1 || binding.kind !== 'crystaldeveloper.optimade-source-geometry-binding'
    || binding.parsedNumberPrecision !== 'finite IEEE-754 numbers parsed from JSON; original decimal tokens and response bytes were not retained'
    || binding.coordinateUnits !== 'angstrom' || !['cartesian','fractional-transformed-by-source-lattice'].includes(String(binding.sourcePositionBasis))
    || canonical(binding.sourceOrigin) !== canonical({ status: 'not-supplied-by-OPTIMADE-attributes' })
    || canonical(binding.translationHandling) !== canonical({ status: 'no-periodic-wrapping-or-translation-equivalence-applied', sourceImagesPreserved: true })
    || !Array.isArray(binding.orderedSites) || binding.orderedSites.length !== count
    || binding.sourceLatticeVectors !== null && !validCell(binding.sourceLatticeVectors)
    || !['supplied-valid','supplied-malformed-or-unknown','not-supplied'].includes(String(binding.sourceLatticePresence))
    || binding.sourceLatticePresence === 'supplied-valid' !== (binding.sourceLatticeVectors !== null)
    || binding.periodicAxes !== null && (!Array.isArray(binding.periodicAxes) || binding.periodicAxes.length !== 3 || binding.periodicAxes.some(axis => typeof axis !== 'boolean'))
    || !['declared','malformed-or-unknown','not-supplied'].includes(String(binding.periodicAxesStatus))) return false;
  if (!binding.orderedSites.every((site, index) => {
    const row = object(site);
    return row && exactKeys(row, ['index','element','speciesName']) && row.index === index
      && typeof row.element === 'string' && /^[A-Z][a-z]?$/u.test(row.element)
      && typeof row.speciesName === 'string' && row.speciesName.length > 0 && row.speciesName.length <= 128;
  })) return false;
  const validPositions = (positions: unknown) => Array.isArray(positions) && positions.length === count
    && positions.every(row => Array.isArray(row) && row.length === 3 && row.every(number => typeof number === 'number' && Number.isFinite(number)));
  const hasCartesian = validPositions(binding.cartesianPositions), hasFractional = validPositions(binding.fractionalPositions);
  if (binding.cartesianPositions !== null && !hasCartesian || binding.fractionalPositions !== null && !hasFractional
    || !hasCartesian && !hasFractional || binding.sourcePositionBasis === 'cartesian' && !hasCartesian
    || binding.sourcePositionBasis === 'fractional-transformed-by-source-lattice' && (!hasFractional || !validCell(binding.sourceLatticeVectors))
    || binding.fractionalPositionsStatus !== (hasFractional ? 'present-parsed-json-numbers' : 'not-supplied')) return false;
  const lattice = binding.sourceLatticeVectors as number[][] | null;
  const transformed = hasFractional && lattice ? (binding.fractionalPositions as number[][]).map(row => [0,1,2].map(axis => row[0] * lattice[0][axis] + row[1] * lattice[1][axis] + row[2] * lattice[2][axis])) : null;
  const direct = hasCartesian ? binding.cartesianPositions as number[][] : transformed;
  if (!direct || direct.some(row => row.some(number => !Number.isFinite(number)))) return false;
  if (hasCartesian && transformed) for (let site = 0; site < count; site++) for (let axis = 0; axis < 3; axis++) {
    const tolerance = sourceGeometryAbsToleranceAngstrom + sourceGeometryRelTolerance * Math.max(Math.abs(direct[site][axis]), Math.abs(transformed[site][axis]));
    if (Math.abs(direct[site][axis] - transformed[site][axis]) > tolerance) return false;
  }
  const lines = data.trimEnd().split(/\r?\n/u);
  if (Number(lines[0]?.trim()) !== count || lines.length < count + 2) return false;
  for (let index = 0; index < count; index++) {
    const fields = lines[index + 2].trim().split(/\s+/u), site = binding.orderedSites[index] as Record<string, unknown>;
    if (fields.length < 4 || fields[0] !== site.element) return false;
    for (let axis = 0; axis < 3; axis++) {
      const shown = Number(fields[axis + 1]), expected = direct[index][axis];
      const tolerance = sourceGeometryAbsToleranceAngstrom + sourceGeometryRelTolerance * Math.max(Math.abs(shown), Math.abs(expected));
      if (!Number.isFinite(shown) || Math.abs(shown - expected) > tolerance) return false;
    }
  }
  const dual = object(binding.dualRepresentationCheck), transform = object(binding.displayTransform);
  return Boolean(dual && transform && exactKeys(dual, ['status','purpose','absoluteToleranceAngstrom','relativeTolerance'])
    && dual.status === (hasCartesian && hasFractional ? 'consistent-within-tolerance' : 'single-representation-or-fractional-derived')
    && dual.purpose === 'intake-consistency-check-only'
    && dual.absoluteToleranceAngstrom === sourceGeometryAbsToleranceAngstrom && dual.relativeTolerance === sourceGeometryRelTolerance
    && exactKeys(transform, ['kind','units','originShift','formatter']) && transform.kind === 'normalized-xyz' && transform.units === 'angstrom'
    && canonical(transform.originShift) === '[0,0,0]'
    && transform.formatter === 'toFixed(6) only when parsing that token returns the same JS number; otherwise String(number)');
}
export function externalStructureCaptureIsCurrent(capture: unknown, projectId: string, expectedRevision: number, current: { readonly id: string; readonly revision: number }): boolean {
  const value = object(capture);
  return Boolean(value && value.projectId === projectId && value.revision === expectedRevision
    && current.id === projectId && current.revision === expectedRevision);
}
export function sameExternalStructureRepresentation(left: unknown, right: unknown): boolean {
  const stable = (value: unknown) => {
    const row = object(value), representation = object(row?.representation), metadata = object(representation?.metadata);
    if (!row || !representation || !metadata) return undefined;
    const copy = JSON.parse(JSON.stringify(row)) as Record<string, unknown>, repr = object(copy.representation)!, meta = object(repr.metadata)!;
    delete copy.capturedAt; delete copy.capturedProjectRevision; delete copy.retrievedAt; delete copy.recordSHA256;
    delete meta.retrievedAt;
    return copy;
  };
  const a = stable(left), b = stable(right);
  return a !== undefined && b !== undefined && canonical(a) === canonical(b);
}
function validateNormalizedGeometry(data: string, lattice: number[][]): void {
  const parsed = object(parseXYZ(data, { latticeVectors: lattice })), sites = parsed?.sites;
  if (!Array.isArray(sites) || !sites.length || sites.length > externalStructureLimits.sites) throw new Error('Normalized geometry did not produce a bounded display-only site set.');
}
function sourceUrlMatches(raw: unknown, recordId: string): raw is string {
  if (typeof raw !== 'string' || raw.length > 2048) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.origin !== 'https://nomad-lab.eu' || url.search || url.hash || url.username || url.password) return false;
    const suffix = encodeURIComponent(recordId);
    return url.pathname === `/prod/v1/optimade/v1/structures/${suffix}`
      || url.pathname === `/prod/v1/optimade/v1/structures/${suffix}/`
      || url.pathname === `/prod/v1/gui/search/entries/entry/id/${suffix}`;
  } catch { return false; }
}
export function validateExternalStructureSearchResult(value: unknown): JsonRecord {
  const row = object(value), meta = object(row?.metadata);
  if (!row || !meta || row.source !== providerId || row.format !== 'xyz' || typeof row.id !== 'string' || !idPattern.test(row.id)
    || typeof row.title !== 'string' || row.title.length > 240 || !sourceUrlMatches(row.sourceUrl, row.id)) throw new Error('NOMAD search returned an invalid structure identity.');
  inspectJson(row, { maxBytes: 32768, maxDepth: 12, maxNodes: 2000, maxArrayLength: 300 });
  return JSON.parse(JSON.stringify(row)) as JsonRecord;
}
function sourceRecord(value: unknown, requireRetentionRights = true): { readonly id: string; readonly data: string; readonly metadata: Record<string, unknown>; readonly sourceUrl: string; readonly retrievedAt: string; readonly declaredLicense?: string; readonly licenseLabel: string; readonly publicEntryGeometry: boolean } {
  const row = object(value), meta = object(row?.metadata);
  if (!row || !meta || row.source !== providerId || row.format !== 'xyz' || typeof row.id !== 'string' || !idPattern.test(row.id)
    || typeof row.data !== 'string' || utf8Length(row.data) > externalStructureLimits.textBytes || !sourceUrlMatches(row.sourceUrl, row.id)) throw new Error('Selected item is not a bounded NOMAD normalized structure record.');
  inspectJson(row, { maxBytes: externalStructureLimits.textBytes + externalStructureLimits.metadataBytes + 16384, maxDepth: 24, maxNodes: 30000, maxArrayLength: externalStructureLimits.sites });
  const lattice = meta.latticeVectors, dimensions = meta.dimensionTypes;
  const count = meta.siteCount;
  if (!validCell(lattice) || meta.coordinateUnits !== 'angstrom' || !Number.isSafeInteger(count) || (count as number) < 1 || (count as number) > externalStructureLimits.sites) throw new Error('Selected NOMAD structure lacks bounded cell, units, or site count.');
  if (Number(row.data.trimStart().split(/\r?\n/u, 1)[0]) !== count) throw new Error('Normalized XYZ atom count differs from the provider-reported site count.');
  validateNormalizedGeometry(row.data, lattice);
  inspectJson(meta, { maxBytes: externalStructureLimits.metadataBytes, maxDepth: 16, maxNodes: 10000, maxArrayLength: externalStructureLimits.sites });
  const declared = typeof meta.sourceLicense === 'string' && meta.sourceLicense.trim() ? meta.sourceLicense.trim() : undefined;
  const publicEntryGeometry = meta.nativeFallback === true && meta.nativeEntryId === row.id && typeof meta.nativeUploadId === 'string' && meta.nativeUploadId.length > 0
    && meta.sourceFormat === 'NOMAD Graph metadata.optimade'
    && meta.retrievalMode === 'NOMAD public Entries API + exact-entry Graph metadata.optimade';
  if (requireRetentionRights && !publicEntryGeometry) throw Object.assign(new Error('NOMAD public-entry ownership was not explicitly source-bound; the structure may be viewed transiently but cannot be retained.'), { code: 'RIGHTS_UNVERIFIED' });
  if (requireRetentionRights && (!ccBy40.has(declared ?? '') || row.license !== declared || meta.sourceLicense !== declared)) throw Object.assign(new Error('Matching adapter and source-declared CC BY 4.0 license fields are required; the structure may be viewed transiently but cannot be retained.'), { code: 'RIGHTS_UNVERIFIED' });
  if (requireRetentionRights && typeof row.license === 'string' && row.license.trim() && !genericRights.has(row.license.trim()) && !ccBy40.has(row.license.trim())) throw Object.assign(new Error('The supplied license fields conflict; retain is disabled.'), { code: 'RIGHTS_CONFLICT' });
  if (typeof meta.retrievedAt !== 'string' || !Number.isFinite(Date.parse(meta.retrievedAt))) throw new Error('Selected NOMAD record has no valid adapter retrieval timestamp.');
  const normalizedMetadata = JSON.parse(JSON.stringify(meta)) as Record<string, unknown>;
  if (Object.hasOwn(normalizedMetadata, 'sourceGeometryBinding')
    && !validSourceGeometryBinding(normalizedMetadata.sourceGeometryBinding, row.data, count as number)) {
    throw new Error('Selected NOMAD source geometry binding is malformed or conflicts with normalized XYZ.');
  }
  if (!Object.hasOwn(normalizedMetadata, 'dimensionTypes')) {
    normalizedMetadata.dimensionTypes = null;
    normalizedMetadata.dimensionTypesSourcePresence = 'not-supplied';
  }
  else if (normalizedMetadata.dimensionTypes !== null && !validDimensions(normalizedMetadata.dimensionTypes)) {
    const raw = JSON.stringify(normalizedMetadata.dimensionTypes);
    if (!Object.hasOwn(normalizedMetadata, 'dimensionTypesRaw')) normalizedMetadata.dimensionTypesRaw = utf8Length(raw) <= 16 * 1024
      ? JSON.parse(raw) as unknown : { status: 'source value exceeds the bounded raw metadata limit', utf8Bytes: utf8Length(raw), limitBytes: 16 * 1024 };
    normalizedMetadata.dimensionTypes = null;
  }
  return { id: row.id, data: row.data, metadata: normalizedMetadata, sourceUrl: row.sourceUrl, retrievedAt: meta.retrievedAt, declaredLicense: declared,
    licenseLabel: typeof row.license === 'string' ? row.license : 'Not supplied', publicEntryGeometry };
}
export function inspectExternalStructureRecord(value: unknown): { readonly id: string; readonly providerId: string; readonly sourceUrl: string; readonly data: string; readonly metadata: Readonly<Record<string, unknown>>; readonly sourceGeometryBindingStatus: string; readonly licenseEligible: boolean; readonly rightsMessage: string } {
  const source = sourceRecord(value, false), row = object(value)!, declared = source.declaredLicense;
  const conflicting = typeof row.license === 'string' && row.license.trim() && !genericRights.has(row.license.trim()) && !ccBy40.has(row.license.trim());
  return Object.freeze({ id: source.id, providerId, sourceUrl: source.sourceUrl, data: source.data, metadata: Object.freeze(JSON.parse(JSON.stringify(source.metadata)) as Record<string, unknown>),
    sourceGeometryBindingStatus: source.metadata.sourceGeometryBinding ? 'parsed-source-values-captured; retained record hash binds this metadata; lexical JSON tokens and raw response not retained' : 'legacy-or-unavailable-normalized-XYZ-only; source basis and parsed precision unqualified',
    licenseEligible: source.publicEntryGeometry && ccBy40.has(declared ?? '') && row.license === declared && source.metadata.sourceLicense === declared && !conflicting,
    rightsMessage: conflicting ? 'The returned license fields conflict; transient view only.' : !source.publicEntryGeometry ? 'A public NOMAD entry identity is not source-bound; transient view only.' : !ccBy40.has(declared ?? '') ? 'No recognized record-level license is present; transient view only.' : row.license !== declared || source.metadata.sourceLicense !== declared ? 'Adapter and source-declared license fields do not match exactly; transient view only.' : 'The public-entry response declares CC BY 4.0; record rights remain unverified.' });
}
export function cloneFrozenExternalStructureRecord(value: unknown): unknown {
  const copy = JSON.parse(JSON.stringify(value)) as unknown;
  const freeze = (item: unknown): unknown => { if (item && typeof item === 'object' && !Object.isFrozen(item)) { Object.values(item).forEach(freeze); Object.freeze(item); } return item; };
  return freeze(copy);
}
function bodyFor(record: Record<string, unknown>): Record<string, unknown> {
  const { recordSHA256: _digest, ...body } = record; return body;
}
export async function createExternalStructureReference(input: {
  readonly projectId: string; readonly expectedRevision: number; readonly capturedAt: string; readonly clientRecord: unknown;
  readonly hashText: (value: string) => Promise<string>;
}): Promise<JsonRecord> {
  if (typeof input.projectId !== 'string' || !input.projectId.length || input.projectId.length > 128 || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1
    || !Number.isFinite(Date.parse(input.capturedAt))) throw new Error('Active project capture is incomplete.');
  const source = sourceRecord(input.clientRecord), dataSHA256 = await input.hashText(source.data);
  if (!sha(dataSHA256)) throw new Error('Hash service returned an invalid digest.');
  const record: Record<string, unknown> = {
    schema: 1, kind: 'external-periodic-structure-reference', projectId: input.projectId,
    id: `nomad-structure:${source.id}`, providerId, providerRecordId: source.id, sourceUrl: source.sourceUrl, capturedProjectRevision: input.expectedRevision,
    retrievedAt: source.retrievedAt, capturedAt: input.capturedAt,
    rights: { declaredLicense: source.declaredLicense, sourceLicenseLabel: source.licenseLabel, status: 'source-declared-rights-not-independently-verified', attribution: 'NOMAD', rawSourceBytesRetained: false },
    representation: { kind: 'normalized-optimaDE-xyz', sourceFormat: source.metadata.sourceFormat ?? null, retrievalMode: source.metadata.retrievalMode ?? null,
      data: source.data, utf8Bytes: utf8Length(source.data), dataSHA256, latticeVectors: source.metadata.latticeVectors,
      coordinateUnits: 'angstrom', dimensionTypes: validDimensions(source.metadata.dimensionTypes) ? [...source.metadata.dimensionTypes] : null,
      siteCount: source.metadata.siteCount, providerFormula: typeof source.metadata.chemicalFormula === 'string' ? source.metadata.chemicalFormula : null,
      metadata: JSON.parse(JSON.stringify(source.metadata)) },
    upstreamRawBodySHA256: null,
  };
  inspectJson(record, { maxBytes: externalStructureLimits.textBytes + externalStructureLimits.metadataBytes + 16384, maxDepth: 32, maxNodes: 30000, maxArrayLength: externalStructureLimits.sites });
  const recordSHA256 = await input.hashText(canonical(record)); if (!sha(recordSHA256)) throw new Error('Hash service returned an invalid reference digest.');
  return JSON.parse(JSON.stringify({ ...record, recordSHA256 })) as JsonRecord;
}
function referenceBytes(value: unknown): string {
  inspectJson(value, { maxBytes: externalStructureLimits.textBytes + externalStructureLimits.metadataBytes + 16384,
    maxDepth: 32, maxNodes: 30000, maxArrayLength: externalStructureLimits.sites });
  return JSON.stringify(value);
}

export async function verifyExternalStructureReference(value: unknown, projectId: string, hashText: (value: string) => Promise<string>): Promise<boolean> {
  const row = object(value), representation = object(row?.representation), rights = object(row?.rights);
  if (!row || !representation || !rights || !exactKeys(row, ['schema','kind','projectId','id','providerId','providerRecordId','sourceUrl','capturedProjectRevision','retrievedAt','capturedAt','rights','representation','upstreamRawBodySHA256','recordSHA256'])
    || !exactKeys(rights, ['declaredLicense','sourceLicenseLabel','status','attribution','rawSourceBytesRetained'])
    || !exactKeys(representation, ['kind','sourceFormat','retrievalMode','data','utf8Bytes','dataSHA256','latticeVectors','coordinateUnits','dimensionTypes','siteCount','providerFormula','metadata'])
    || row.schema !== 1 || row.kind !== 'external-periodic-structure-reference' || row.projectId !== projectId
    || row.providerId !== providerId || typeof row.providerRecordId !== 'string' || !idPattern.test(row.providerRecordId)
    || row.id !== `nomad-structure:${row.providerRecordId}` || !sourceUrlMatches(row.sourceUrl, row.providerRecordId)
    || !Number.isSafeInteger(row.capturedProjectRevision) || (row.capturedProjectRevision as number) < 1
    || typeof row.retrievedAt !== 'string' || !Number.isFinite(Date.parse(row.retrievedAt)) || typeof row.capturedAt !== 'string' || !Number.isFinite(Date.parse(row.capturedAt))
    || rights.status !== 'source-declared-rights-not-independently-verified' || !ccBy40.has(String(rights.declaredLicense ?? '')) || rights.sourceLicenseLabel !== rights.declaredLicense || rights.attribution !== 'NOMAD'
    || representation.kind !== 'normalized-optimaDE-xyz' || typeof representation.data !== 'string' || utf8Length(representation.data) > externalStructureLimits.textBytes
    || representation.utf8Bytes !== utf8Length(representation.data) || representation.coordinateUnits !== 'angstrom' || !validCell(representation.latticeVectors)
    || !Number.isSafeInteger(representation.siteCount) || (representation.siteCount as number) < 1 || (representation.siteCount as number) > externalStructureLimits.sites
    || representation.dimensionTypes !== null && !validDimensions(representation.dimensionTypes) || row.upstreamRawBodySHA256 !== null
    || rights.rawSourceBytesRetained !== false || !sha(representation.dataSHA256) || !sha(row.recordSHA256)) return false;
  const metadata = object(representation.metadata);
  if (!metadata || representation.sourceFormat !== 'NOMAD Graph metadata.optimade' || representation.retrievalMode !== 'NOMAD public Entries API + exact-entry Graph metadata.optimade'
    || metadata.nativeFallback !== true || metadata.nativeEntryId !== row.providerRecordId || typeof metadata.nativeUploadId !== 'string' || !metadata.nativeUploadId.length
    || metadata.siteCount !== representation.siteCount || metadata.coordinateUnits !== 'angstrom' || !validCell(metadata.latticeVectors)
    || !Object.hasOwn(metadata, 'dimensionTypes') || metadata.dimensionTypes !== null && !validDimensions(metadata.dimensionTypes)
    || canonical(metadata.latticeVectors) !== canonical(representation.latticeVectors)
    || canonical(metadata.dimensionTypes ?? null) !== canonical(representation.dimensionTypes)
    || (typeof metadata.chemicalFormula === 'string' ? metadata.chemicalFormula : null) !== representation.providerFormula
    || metadata.sourceLicense !== rights.declaredLicense || rights.sourceLicenseLabel !== rights.declaredLicense
    || Number((representation.data as string).trimStart().split(/\r?\n/u, 1)[0]) !== representation.siteCount) return false;
  if (Object.hasOwn(metadata, 'sourceGeometryBinding')
    && !validSourceGeometryBinding(metadata.sourceGeometryBinding, representation.data as string, representation.siteCount as number)) return false;
  try { validateNormalizedGeometry(representation.data, representation.latticeVectors as number[][]); } catch { return false; }
  // Both hashes refer to the same checked geometry and source declarations.
  // A caller may replace or mutate the record while either digest is pending.
  let before: string;
  try { before = referenceBytes(row); } catch { return false; }
  const body = canonical(bodyFor(row));
  const dataHash = representation.dataSHA256, recordHash = row.recordSHA256;
  if (await hashText(representation.data) !== dataHash || await hashText(body) !== recordHash) return false;
  try { return referenceBytes(row) === before; } catch { return false; }
}
export async function resolveExternalStructureReferences(authoredRecords: readonly JsonRecord[], projectId: string, hashText: (value: string) => Promise<string>) {
  const candidates = authoredRecords.filter(value => value.kind === 'external-periodic-structure-reference');
  const records: JsonRecord[] = [], issues: JsonRecord[] = [], seen = new Set<string>();
  if (candidates.length > externalStructureLimits.history) return { references: Object.freeze(records), issues: Object.freeze([{ kind: 'external-periodic-structure-reference', status: 'invalid', reason: 'Saved reference count exceeds the bounded readback limit; records were preserved without repair.', preservedRecordCount: candidates.length }]) };
  const counts = new Map<string, number>();
  for (const value of candidates) if (typeof value.id === 'string') counts.set(value.id, (counts.get(value.id) ?? 0) + 1);
  for (let index = 0; index < candidates.length; index++) {
    const value = candidates[index], id = typeof value.id === 'string' ? value.id : `record-${index + 1}`;
    try {
      if (counts.get(id)! > 1 || seen.has(id)) throw new Error('duplicate reference');
      const captured = referenceBytes(value);
      const saved = JSON.parse(captured) as JsonRecord;
      if (!await verifyExternalStructureReference(saved, projectId, hashText) || referenceBytes(value) !== captured) {
        throw new Error('failed bounded reference validation');
      }
      seen.add(id); records.push(saved);
    } catch { issues.push({ kind: 'external-periodic-structure-reference', status: 'invalid', id: id.slice(0, 180), position: index, reason: 'Saved structure reference is duplicate, copied from another project, or failed identity/integrity validation; stored bytes were preserved.' }); }
  }
  return { references: Object.freeze(records), issues: Object.freeze(issues) };
}
export function exactExternalStructureReference(existing: readonly JsonRecord[], next: JsonRecord): JsonRecord | undefined {
  return existing.find(value => value.kind === 'external-periodic-structure-reference' && value.id === next.id);
}
