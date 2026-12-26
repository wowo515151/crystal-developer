import { listNativeCafesOrbitalLevels } from '../../../apps/headless/src/native-cafes-catalogue.mjs';
import { canonical } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { sealResearchPackage, validateResearchPackageJSON } from './research-package.ts';
import { decodeResearchPackageZip, encodeResearchPackageZip } from '../../../apps/web/src/research-package-zip.ts';

const HASH = /^[a-f0-9]{64}$/;
const SAMPLE = /^[A-Za-z0-9:_.-]{1,160}$/;
const fail = (code: string): never => { throw Object.assign(new Error(code), { code }); };
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail('VALIDATION_FAILED');
}
function record(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }

export interface CafesOrbitalExcerptRequest {
  sampleId: string;
  sourceRecordSHA256: string;
  columns: number[];
}
export interface CafesOrbitalExcerptExportOptions {
  signal?: AbortSignal;
  /** Return false when the owning UI selection changed while async work was pending. */
  isSelectionCurrent?: (selection: Readonly<CafesOrbitalExcerptRequest>) => boolean;
}
function checkExport(options: CafesOrbitalExcerptExportOptions, selected: Readonly<CafesOrbitalExcerptRequest>): void {
  if (options.signal?.aborted) fail('CANCELLED');
  const current = options.isSelectionCurrent?.(selected);
  if (options.signal?.aborted) fail('CANCELLED');
  if (current === false) fail('STALE_SELECTION');
}

/** Opt-in, bounded excerpt from the retained local CAFES RHF table. No evaluator or solver is loaded. */
export async function createCafesOrbitalExcerpt(request: CafesOrbitalExcerptRequest, createdAt = '2026-12-26T00:00:00.000Z', options: CafesOrbitalExcerptExportOptions = {}) {
  exact(request, ['sampleId', 'sourceRecordSHA256', 'columns']);
  if (typeof request.sampleId !== 'string' || !SAMPLE.test(request.sampleId) ||
      typeof request.sourceRecordSHA256 !== 'string' || !HASH.test(request.sourceRecordSHA256) ||
      !Array.isArray(request.columns) || request.columns.length < 1 || request.columns.length > 32 ||
      request.columns.some((value, index) => !Number.isSafeInteger(value) || value < 1 || value > 4096 || (index > 0 && value <= request.columns[index - 1]!))) fail('VALIDATION_FAILED');
  const selected = { sampleId: request.sampleId, sourceRecordSHA256: request.sourceRecordSHA256, columns: [...request.columns] };
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) fail('VALIDATION_FAILED');
  checkExport(options, selected);
  const source = await listNativeCafesOrbitalLevels(selected.sampleId, options.signal);
  checkExport(options, selected);
  if (source.sampleId !== selected.sampleId || source.method !== 'source RHF' || source.sourceRecordSHA256 !== selected.sourceRecordSHA256) fail('SOURCE_IDENTITY_MISMATCH');
  if (selected.columns.some(index => index > source.rows.length)) fail('COLUMN_OUT_OF_RANGE');
  const sourceNotice = {
    sourceRecordSHA256: source.sourceRecordSHA256,
    catalogueSHA256: source.catalogueSHA256,
    shardSHA256: source.shardSHA256,
    compressedSHA256: source.compressedSHA256,
    matrixSHA256: source.matrixSHA256,
    method: source.method,
    basis: source.basis,
    rights: source.rights,
    missingSourceFields: ['spin', 'energyReference', 'frontier'] as const,
    scope: 'Stored RHF columns in source order. No spin assignment, frontier inference or grid evaluation.'
  };
  const excerpt = {
    schema: 'cafes-rhf-orbital-excerpt@1',
    sampleId: source.sampleId,
    sourceRecordSHA256: source.sourceRecordSHA256,
    columns: [...selected.columns],
    rows: selected.columns.map(index => {
      const row = source.rows[index - 1]!;
      return { index: row.index, energyHartree: row.energyHartree, occupation: row.occupation };
    }),
    notice: {
      attribution: `${source.rights.authors}; ${source.rights.record}; ${source.rights.paper}; DOI ${source.rights.doi}`,
      license: source.rights.license,
      licenseUrl: source.rights.licenseUrl,
      changes: source.rights.changes,
      scientificScope: sourceNotice.scope,
      releaseAuthorization: 'not-assessed'
    }
  };
  const draft = {
    packageId: `cafes-orbital-excerpt-${source.sourceRecordSHA256.slice(0, 16)}`,
    createdAt,
    producer: { id: 'crystaldeveloper-cafes-orbital-excerpt', version: '1' },
    completeness: { requestedState: 'incomplete' as const, dependencyInventory: 'incomplete' as const, reasons: ['SOURCE_DEPENDENCIES_NOT_RETAINED', 'RIGHTS_NOT_REVIEWED_FOR_RELEASE'] },
    replayCompatibility: { state: 'not-assessed' as const },
    entries: [
      { id: 'source-notice', kind: 'source' as const, path: 'source.json', required: true, availability: 'included' as const, data: sourceNotice },
      { id: 'selection', kind: 'inputs' as const, path: 'selection.json', required: true, availability: 'included' as const, data: { sampleId: source.sampleId, sourceRecordSHA256: source.sourceRecordSHA256, columns: [...selected.columns] } },
      { id: 'history', kind: 'events' as const, path: 'events.json', required: true, availability: 'included' as const, data: { schema: 'cafes-orbital-excerpt-events@1', completed: [] } },
      { id: 'selected-orbitals', kind: 'artifact-data' as const, path: 'orbital-excerpt.json', required: true, availability: 'included' as const, data: excerpt }
    ],
    dependencies: [
      { kind: 'license' as const, id: source.rights.doi, version: 'source-rights-unreviewed', availability: 'unavailable' as const, unavailableReason: 'rights-unresolved' as const, rightsStatus: 'unresolved' as const },
      { kind: 'data' as const, id: source.catalogueSHA256, version: 'retained-cafes-catalogue', availability: 'unavailable' as const, unavailableReason: 'not-retained' as const }
    ]
  };
  const sealed = await sealResearchPackage(draft, sha256Text);
  checkExport(options, selected);
  await inspectCafesOrbitalExcerpt(sealed.text, options.signal);
  checkExport(options, selected);
  return sealed;
}

/** Strictly inspect the generic research package as this excerpt profile; unknown/private fields are rejected. */
export async function inspectCafesOrbitalExcerpt(text: string, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  const { manifest } = await validateResearchPackageJSON(text, sha256Text);
  if (signal?.aborted) fail('CANCELLED');
  if (manifest.entries.length !== 4 || manifest.dependencies.length !== 2 || manifest.completeness.state !== 'incomplete' ||
      manifest.completeness.dependencyInventory !== 'incomplete' ||
      manifest.replayCompatibility.state !== 'not-assessed' || manifest.replayCompatibility.runtime !== null) fail('EXCERPT_PROFILE_REJECTED');
  const byId = new Map(manifest.entries.map(entry => [entry.id, entry]));
  if (['source-notice', 'selection', 'history', 'selected-orbitals'].some(id => !byId.has(id))) fail('EXCERPT_PROFILE_REJECTED');
  const source = byId.get('source-notice')!, inputs = byId.get('selection')!, history = byId.get('history')!, artifact = byId.get('selected-orbitals')!;
  if ([source, inputs, history, artifact].some(entry => entry.availability !== 'included')) fail('EXCERPT_PROFILE_REJECTED');
  if (manifest.producer.id !== 'crystaldeveloper-cafes-orbital-excerpt' || manifest.producer.version !== '1' ||
      source.kind !== 'source' || source.path !== 'source.json' || !source.required ||
      inputs.kind !== 'inputs' || inputs.path !== 'selection.json' || !inputs.required ||
      history.kind !== 'events' || history.path !== 'events.json' || !history.required ||
      artifact.kind !== 'artifact-data' || artifact.path !== 'orbital-excerpt.json' || !artifact.required ||
      manifest.dependencies.some(dep => dep.availability !== 'unavailable' || dep.unavailableReason !== (dep.kind === 'license' ? 'rights-unresolved' : 'not-retained') ||
        (dep.kind === 'license' && dep.rightsStatus !== 'unresolved')) ||
      manifest.dependencies.filter(dep => dep.kind === 'license').length !== 1 || manifest.dependencies.filter(dep => dep.kind === 'data').length !== 1) fail('EXCERPT_PROFILE_REJECTED');
  exact(source.data, ['sourceRecordSHA256', 'catalogueSHA256', 'shardSHA256', 'compressedSHA256', 'matrixSHA256', 'method', 'basis', 'rights', 'missingSourceFields', 'scope']);
  exact(inputs.data, ['sampleId', 'sourceRecordSHA256', 'columns']);
  exact(history.data, ['schema', 'completed']);
  exact(artifact.data, ['schema', 'sampleId', 'sourceRecordSHA256', 'columns', 'rows', 'notice']);
  const selection = inputs.data as Record<string, unknown>, payload = artifact.data as Record<string, unknown>, provenance = source.data as Record<string, unknown>;
  exact(provenance.rights, ['license', 'licenseUrl', 'authors', 'doi', 'record', 'paper', 'changes']);
  if (typeof selection.sampleId !== 'string' || !SAMPLE.test(selection.sampleId) || typeof selection.sourceRecordSHA256 !== 'string' || !HASH.test(selection.sourceRecordSHA256) ||
      selection.sampleId !== payload.sampleId || manifest.packageId !== `cafes-orbital-excerpt-${selection.sourceRecordSHA256.slice(0, 16)}` ||
      selection.sourceRecordSHA256 !== payload.sourceRecordSHA256 || selection.sourceRecordSHA256 !== provenance.sourceRecordSHA256 ||
      !Array.isArray(selection.columns) || !Array.isArray(payload.columns) || canonical(selection.columns) !== canonical(payload.columns) ||
      selection.columns.length < 1 || selection.columns.length > 32 || selection.columns.some((n, i) => !Number.isSafeInteger(n) || n < 1 || n > 4096 || (i > 0 && n <= selection.columns[i - 1]!)) ||
      !Array.isArray(payload.rows) || payload.rows.length !== selection.columns.length || provenance.method !== 'source RHF' ||
      payload.rows.some((raw, index) => { if (!record(raw)) return true; try { exact(raw, ['index', 'energyHartree', 'occupation']); } catch { return true; }
        return raw.index !== selection.columns[index] || !(raw.energyHartree === null || typeof raw.energyHartree === 'number' && Number.isFinite(raw.energyHartree)) || !(raw.occupation === null || typeof raw.occupation === 'number' && Number.isFinite(raw.occupation)); }) ||
      payload.schema !== 'cafes-rhf-orbital-excerpt@1') fail('EXCERPT_PROFILE_REJECTED');
  exact(payload.notice, ['attribution', 'license', 'licenseUrl', 'changes', 'scientificScope', 'releaseAuthorization']);
  if (payload.notice.releaseAuthorization !== 'not-assessed' || payload.notice.scientificScope !== 'Stored RHF columns in source order. No spin assignment, frontier inference or grid evaluation.' ||
      !Array.isArray(provenance.missingSourceFields) || canonical(provenance.missingSourceFields) !== canonical(['spin', 'energyReference', 'frontier']) ||
      !record(history.data) || history.data.schema !== 'cafes-orbital-excerpt-events@1' || canonical(history.data.completed) !== '[]') fail('EXCERPT_PROFILE_REJECTED');
  const retained = await listNativeCafesOrbitalLevels(selection.sampleId as string, signal);
  if (signal?.aborted) fail('CANCELLED');
  const expectedSource = {
    sourceRecordSHA256: retained.sourceRecordSHA256, catalogueSHA256: retained.catalogueSHA256,
    shardSHA256: retained.shardSHA256, compressedSHA256: retained.compressedSHA256,
    matrixSHA256: retained.matrixSHA256, method: retained.method, basis: retained.basis,
    rights: retained.rights, missingSourceFields: ['spin', 'energyReference', 'frontier'],
    scope: 'Stored RHF columns in source order. No spin assignment, frontier inference or grid evaluation.'
  };
  const expectedRows = (selection.columns as number[]).map(index => retained.rows[index - 1]);
  if (retained.sourceRecordSHA256 !== selection.sourceRecordSHA256 || canonical(provenance) !== canonical(expectedSource) ||
      canonical(payload.rows) !== canonical(expectedRows) || payload.notice.attribution !== `${retained.rights.authors}; ${retained.rights.record}; ${retained.rights.paper}; DOI ${retained.rights.doi}` ||
      payload.notice.license !== retained.rights.license || payload.notice.licenseUrl !== retained.rights.licenseUrl || payload.notice.changes !== retained.rights.changes) fail('SOURCE_IDENTITY_MISMATCH');
  const license = manifest.dependencies.find(dep => dep.kind === 'license')!, data = manifest.dependencies.find(dep => dep.kind === 'data')!;
  if (license.id !== retained.rights.doi || license.version !== 'source-rights-unreviewed' ||
      data.id !== retained.catalogueSHA256 || data.version !== 'retained-cafes-catalogue') fail('EXCERPT_PROFILE_REJECTED');
  return { manifest, selection: selection as unknown as CafesOrbitalExcerptRequest, excerpt: payload };
}

export async function encodeCafesOrbitalExcerptZip(text: string, options: CafesOrbitalExcerptExportOptions = {}): Promise<Uint8Array> {
  const { manifest, selection: selected } = await inspectCafesOrbitalExcerpt(text, options.signal);
  checkExport(options, selected);
  const bytes = await encodeResearchPackageZip(manifest, sha256Text);
  checkExport(options, selected);
  return bytes;
}

export async function inspectCafesOrbitalExcerptZip(bytes: Uint8Array, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  const decoded = await decodeResearchPackageZip(bytes, sha256Text);
  if (signal?.aborted) fail('CANCELLED');
  const checked = await inspectCafesOrbitalExcerpt(decoded.text, signal);
  return { ...checked, archiveBytes: decoded.archiveBytes, archiveSHA256: decoded.archiveSHA256 };
}
