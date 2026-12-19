import type { ArtifactSummary, JsonRecord, JsonValue, SourceSnapshot } from '../../../packages/contracts/generated/dtos.js';
import { ArtifactStore, canonicalJson } from '../../../packages/artifacts/src/store.ts';
import type { ProjectRun } from '../../../packages/projects/src/store.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { csvPresentation, CsvExportError, type CsvColumn } from '../../../packages/exports/src/csv.ts';
import type { WorkbenchBuildIdentity } from './project-manifest.ts';

export interface ResultExportRequest {
  readonly kind: 'artifact' | 'run'; readonly runId: string;
  readonly artifactId?: string; readonly format: 'json' | 'csv'; readonly columns?: readonly CsvColumn[];
}
export interface ResultExportHooks {
  readonly store: ArtifactStore; readonly run: ProjectRun; readonly identity: WorkbenchBuildIdentity;
  readonly hash: (text: string) => Promise<string>;
  readonly signal?: AbortSignal;
  /** Native retained ring snapshot, with its actual gap/truncation/cursor metadata. */
  readonly events?: JsonRecord;
}
export interface PreparedResultExport {
  readonly source: SourceSnapshot; readonly name: string; readonly value: JsonRecord;
}
export const resultExportLimits = Object.freeze({ bytes: 2097152, rows: 10000, pageRows: 50, chunkCharacters: 16384, artifacts: 64 });
export class ResultExportError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'ARTIFACT_NOT_FOUND' | 'CANCELLED';
  constructor(code: ResultExportError['code'], message: string) { super(message); this.name = 'ResultExportError'; this.code = code; }
}
function fail(code: ResultExportError['code'], message: string): never { throw new ResultExportError(code, message); }
function record(value: unknown): value is JsonRecord { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
function bounded(value: unknown): string {
  inspectJson(value, { maxBytes: resultExportLimits.bytes, maxDepth: 64, maxNodes: 100000, maxArrayLength: resultExportLimits.rows });
  return JSON.stringify(value);
}
function active(hooks: ResultExportHooks): void { if (hooks.signal?.aborted) fail('CANCELLED', 'Result export was cancelled.'); }
function filename(text: string): string { return text.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'retained-result'; }

/** Exact source-authorized values only; all collection pages are required. */
async function artifactValue(summary: ArtifactSummary, hooks: ResultExportHooks): Promise<{ summary: ArtifactSummary; value: JsonValue; rowType: string; format: 'json' | 'table' }> {
  active(hooks);
  const selection = await hooks.store.select(summary.id), metadata = hooks.store.inspect(selection);
  if (summary.runId !== hooks.run.runId || canonicalJson(metadata.summary) !== canonicalJson(summary)
    || canonicalJson(metadata.source) !== canonicalJson(hooks.run.source)) fail('ARTIFACT_NOT_FOUND', 'The artifact does not belong to this immutable run.');
  let value: JsonValue;
  if (metadata.format === 'table') {
    const rows: JsonRecord[] = []; let total: number | undefined;
    for (let offset = 0; ; offset += resultExportLimits.pageRows) {
      active(hooks);
      const page = hooks.store.read(selection, { offset, limit: resultExportLimits.pageRows });
      if (total === undefined) total = page.total;
      if (total > resultExportLimits.rows) fail('RESOURCE_LIMIT', 'Retained table exceeds the export row bound.');
      if (page.offset !== offset || page.total !== total || page.rows.length !== Math.min(resultExportLimits.pageRows, Math.max(0, total - offset))
        || page.truncated !== (offset + page.rows.length < total)) fail('VALIDATION_FAILED', 'An immutable export page is incomplete.');
      rows.push(...page.rows); bounded(rows);
      if (!page.truncated) break;
    }
    value = rows;
  } else {
    let text = '', offset = 0, total: number | undefined;
    for (;;) {
      active(hooks);
      const page = hooks.store.readChunk(selection, { offset, limit: resultExportLimits.chunkCharacters });
      if (total === undefined) total = page.total;
      if (page.offset !== offset || page.total !== total || page.nextOffset !== offset + page.text.length
        || page.truncated !== (page.nextOffset < total)) fail('VALIDATION_FAILED', 'An immutable JSON export chunk is incomplete.');
      text += page.text;
      if (text.length > resultExportLimits.bytes || new TextEncoder().encode(text).length > resultExportLimits.bytes) fail('RESOURCE_LIMIT', 'Retained JSON exceeds the export byte bound.');
      if (!page.truncated) break;
      if (page.nextOffset <= offset) fail('VALIDATION_FAILED', 'An immutable JSON export chunk did not advance.');
      offset = page.nextOffset;
    }
    value = JSON.parse(text) as JsonValue; bounded(value);
  }
  active(hooks); return { summary: metadata.summary, value, rowType: metadata.rowType, format: metadata.format };
}

/** Column kinds follow actual schema paths; strings are never guessed numeric. */
export function resultCsvColumns(rows: readonly JsonRecord[]): CsvColumn[] {
  const fields = [...new Set(rows.flatMap(row => Object.keys(row)))];
  if (!fields.length) return [{ field: 'id', label: 'id', kind: 'text' }];
  if (fields.length > 64) fail('RESOURCE_LIMIT', 'Choose at most 64 explicit CSV columns.');
  return fields.map(field => {
    const values = rows.map(row => row[field]).filter(value => value !== undefined && value !== null);
    const kind = values.length && values.every(value => typeof value === 'number') ? 'number'
      : values.some(value => typeof value === 'object') ? 'json' : 'text';
    return { field, label: field, kind };
  });
}

/** Native adapter; it receives an already validated current-project saved run. */
export async function prepareResultExport(request: ResultExportRequest, hooks: ResultExportHooks): Promise<PreparedResultExport> {
  inspectJson(request, { maxBytes: 65536, maxDepth: 6, maxNodes: 2048, maxArrayLength: 64 });
  if (!record(request) || Object.keys(request).some(key => !['kind', 'runId', 'artifactId', 'format', 'columns'].includes(key))
    || !['run', 'artifact'].includes(request.kind) || !['json', 'csv'].includes(request.format)
    || request.runId !== hooks.run.runId || (request.kind === 'artifact') !== (typeof request.artifactId === 'string')
    || request.kind === 'run' && request.format !== 'json' || request.format !== 'csv' && request.columns !== undefined) fail('VALIDATION_FAILED', 'Invalid result export request.');
  active(hooks);
  // Capture the same bounded JSON payload ProjectStore seals. Verify and use
  // this snapshot throughout the asynchronous export.
  inspectJson(hooks.run, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000 });
  const run = JSON.parse(JSON.stringify(hooks.run)) as ProjectRun;
  hooks = { ...hooks, run };
  const { hash: originalRunHash, ...runContent } = run;
  if (!/^[a-f0-9]{64}$/.test(originalRunHash) || await hooks.hash(JSON.stringify(runContent)) !== originalRunHash)
    fail('VALIDATION_FAILED', 'Saved immutable run content hash differs.');
  if (run.artifacts.length > resultExportLimits.artifacts || new Set(run.artifacts.map(row => row.id)).size !== run.artifacts.length
    || run.manifest.runId !== run.runId || run.manifest.sourceHash !== run.source.hash || run.manifest.inputHash !== run.input.hash
    || await hooks.hash(run.source.source) !== run.source.hash || await hooks.hash(JSON.stringify(run.input.inputs)) !== run.input.hash) fail('VALIDATION_FAILED', 'Saved run snapshot or artifact identities are inconsistent.');
  const summaries = request.kind === 'run' ? run.artifacts : run.artifacts.filter(row => row.id === request.artifactId);
  if (request.kind === 'artifact' && summaries.length !== 1) fail('ARTIFACT_NOT_FOUND', 'The requested artifact is not retained by this run.');
  const artifacts = [];
  for (const summary of summaries) { artifacts.push(await artifactValue(summary, hooks)); bounded(artifacts); }
  const runSnapshot = {
    runId: run.runId, projectRevision: run.projectRevision, state: run.state, source: run.source, input: run.input, packs: run.packs,
    manifest: run.manifest, artifacts: run.artifacts, originalRunHash: run.hash,
    emission: { state: 'hash-only', sha256: run.manifest.emittedHash, bodyIncluded: false },
    events: hooks.events ?? { state: 'unavailable', reason: 'Historical session events were not persisted with this saved run. No complete event-log claim is made.' },
  };
  const replay = { selfContained: false, source: 'included', inputs: 'included', selectedArtifactData: 'included',
    packDependencies: 'Referenced by exact immutable id/version/manifestSHA256; not embedded.', packs: run.packs,
    execution: 'Requires the compatible application, SDK/runtime and exact named packs. Inspection alone does not execute source.' };
  let mediaType = 'application/json', text: string, presentation: JsonValue = null;
  const baseName = request.kind === 'run' ? 'run-' + filename(run.runId) : filename(summaries[0].name.replace(/\.json$/i, ''));
  if (request.format === 'csv') {
    const artifact = artifacts[0];
    const rows = artifact.format === 'table' ? artifact.value : record(artifact.value) && Array.isArray(artifact.value.rows) ? artifact.value.rows : null;
    if (!Array.isArray(rows) || !rows.every(record)) fail('VALIDATION_FAILED', 'CSV requires a complete retained record table.');
    let csv;
    try { csv = csvPresentation(rows, request.columns ?? resultCsvColumns(rows)); }
    catch (error) {
      // The formatter's own messages are fixed first-party validation text and
      // contain no source/value bodies. Unknown exceptions remain sanitized by
      // the shared automation adapter.
      if (error instanceof CsvExportError) fail('VALIDATION_FAILED', error.message);
      throw error;
    }
    text = csv.text; mediaType = 'text/csv';
    presentation = JSON.parse(bounded({ ...csv.manifest, artifact: artifact.summary, run: runSnapshot, replay, identity: hooks.identity })) as JsonValue;
  } else text = bounded({ schema: 1, format: 'crystal-results', kind: request.kind, identity: hooks.identity, run: runSnapshot, replay, artifacts });
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > resultExportLimits.bytes) fail('RESOURCE_LIMIT', 'Complete result export exceeds 2 MiB; export individual retained artifacts.');
  const sha256 = await hooks.hash(text); active(hooks);
  if (!/^[a-f0-9]{64}$/.test(sha256)) fail('VALIDATION_FAILED', 'Export hashing failed.');
  const name = baseName + (request.format === 'csv' ? '.csv' : '.crystal-results.json');
  const value: JsonRecord = { format: 'crystal-result-text', version: 1, encoding: 'utf-8', filename: name, mediaType, text, sha256, bytes,
    presentation, authoritativeData: request.format === 'csv' ? 'Original immutable JSON; CSV is an explicitly escaped presentation.' : 'Exact retained JSON values, source/input snapshot and manifest.' };
  // The staged artifact has the same finite 2 MiB bound, including transport
  // escaping and metadata. Failing here never truncates a scientific result.
  bounded(value);
  return { source: run.source, name: name + '.transport.json', value };
}
