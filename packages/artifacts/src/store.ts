import type { ArtifactSummary, CollectionRef, JsonRecord, JsonValue, Provenance, ResultPage, SourceSnapshot } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';

export type Validators = Record<string, ((value: unknown) => boolean) | undefined>;
export interface ArtifactBackend {
  readonly durability: 'memory' | 'indexeddb';
  get(key: string): Promise<string | undefined>;
  /** All replacements are atomic; rejection must leave the previous records intact. */
  put(records: readonly { key: string; text: string }[]): Promise<void>;
}
export class ArtifactError extends Error {
  readonly code: 'HANDLE_INVALID' | 'RESOURCE_LIMIT' | 'VALIDATION_FAILED' | 'ARTIFACT_NOT_FOUND' | 'CANCELLED' | 'INTERNAL_ERROR';
  constructor(code: ArtifactError['code'], message: string) { super(message); this.code = code; this.name = 'ArtifactError'; }
}
export interface HandleAdapter { register(value: JsonValue): void; validateReference(value: JsonValue): void }
export interface ArtifactLimits { maxArtifactBytes: number; maxRunBytes: number; maxCollectionBytes: number; maxCollections: number; maxArtifacts: number; maxRows: number; maxPageBytes: number }
const defaults: ArtifactLimits = { maxArtifactBytes: 2_097_152, maxRunBytes: 8_388_608, maxCollectionBytes: 2_097_152, maxCollections: 64, maxArtifacts: 64, maxRows: 10_000, maxPageBytes: 524_288 };
const wire = { maxDepth: 64, maxNodes: 100_000, maxArrayLength: 10_000, maxProperties: 1024 };
type Payload = { format: 'json' | 'table'; kind: ArtifactSummary['kind']; value: JsonValue; rowType: CollectionRef['rowType']; source: SourceSnapshot; provenance: Provenance };
type RecordData = { schema: 1; projectId: string; summary: ArtifactSummary; payload: Payload };
export interface ArtifactMetadata { summary: ArtifactSummary; source: SourceSnapshot; format: 'json' | 'table'; rowType: CollectionRef['rowType']; durability: ArtifactBackend['durability'] }
/** Native capability identity; a matching object or stable string ID is insufficient. */
export interface ArtifactSelection { readonly kind: 'authorized-artifact-selection' }
export interface StoreOptions {
  projectId: string; backend: ArtifactBackend; validators: Validators;
  authorizeSelection: (metadata: Readonly<ArtifactMetadata>) => boolean | Promise<boolean>;
  digest?: (bytes: Uint8Array) => Promise<string>; id?: () => string;
}
export interface RunArtifactOptions { runId: string; source: SourceSnapshot; provenance: Provenance; limits?: Partial<ArtifactLimits>; handles?: HandleAdapter; signal?: AbortSignal }
const encoder = new TextEncoder();
function fail(code: ArtifactError['code'], message: string): never { throw new ArtifactError(code, message); }
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
/** Wire validation precedes sorting/copying, so accessors and oversized values never reach this encoder. */
export function canonicalJson(value: unknown, maxBytes = defaults.maxArtifactBytes): string {
  inspectJson(value, { ...wire, maxBytes });
  const encode = (item: unknown): string => {
    if (Array.isArray(item)) return '[' + item.map(encode).join(',') + ']';
    if (item && typeof item === 'object') return '{' + Object.keys(item).sort().map(key => JSON.stringify(key) + ':' + encode((item as Record<string, unknown>)[key])).join(',') + '}';
    return JSON.stringify(item) as string;
  };
  return encode(value);
}
function copy<T>(value: T, maxBytes = defaults.maxArtifactBytes): T { return freeze(JSON.parse(canonicalJson(value, maxBytes)) as T); }
function validate(validators: Validators, name: string, value: unknown): void {
  const fn = validators['validate' + name];
  if (!fn || !fn(value)) fail('VALIDATION_FAILED', name + ' schema rejected');
}
function boundedLimits(input: Partial<ArtifactLimits> = {}): ArtifactLimits {
  const result = { ...defaults };
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(defaults, key) || !Number.isSafeInteger(value) || value < 1 || value > defaults[key as keyof ArtifactLimits]) fail('VALIDATION_FAILED', 'Invalid artifact budget');
    result[key as keyof ArtifactLimits] = value;
  }
  return result;
}
export class MemoryArtifactBackend implements ArtifactBackend {
  readonly durability = 'memory' as const;
  #records = new Map<string, string>();
  async get(key: string): Promise<string | undefined> { return this.#records.get(key); }
  async put(records: readonly { key: string; text: string }[]): Promise<void> { const next = new Map(this.#records); for (const row of records) next.set(row.key, row.text); this.#records = next; }
}

export class ArtifactStore {
  readonly durability: ArtifactBackend['durability'];
  #options: StoreOptions; #selections = new WeakMap<object, RecordData>(); #runIds = new Set<string>();
  #chunkText?: { record: RecordData; text: string };
  constructor(options: StoreOptions) { validate(options.validators, 'Identifier', options.projectId); this.#options = options; this.durability = options.backend.durability; }
  id(): string { const value = this.#options.id?.() ?? crypto.randomUUID(); validate(this.#options.validators, 'Identifier', value); return value; }
  check(name: string, value: unknown): void { inspectJson(value); validate(this.#options.validators, name, value); }
  async hash(payload: Payload): Promise<string> {
    const bytes = encoder.encode(canonicalJson(payload, defaults.maxArtifactBytes + 524_288));
    const hash = this.#options.digest ? await this.#options.digest(bytes) : Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(n => n.toString(16).padStart(2, '0')).join('');
    validate(this.#options.validators, 'Hash', hash); return hash;
  }
  openRun(options: RunArtifactOptions): RunArtifacts {
    this.check('Identifier', options.runId); this.check('SourceSnapshot', options.source); this.check('Provenance', options.provenance);
    if (this.#runIds.has(options.runId)) fail('HANDLE_INVALID', 'Run artifact session already created');
    this.#runIds.add(options.runId); return new RunArtifacts(this, options);
  }
  metadata(record: RecordData): ArtifactMetadata { return copy({ summary: record.summary, source: record.payload.source, format: record.payload.format, rowType: record.payload.rowType, durability: this.durability }); }
  async select(artifactId: string): Promise<ArtifactSelection> {
    this.check('Identifier', artifactId);
    const text = await this.#options.backend.get(this.key(artifactId));
    if (!text) fail('ARTIFACT_NOT_FOUND', 'Artifact not found');
    if (encoder.encode(text).length > defaults.maxArtifactBytes + 1_048_576) fail('RESOURCE_LIMIT', 'Stored record too large');
    let candidate: unknown; try { candidate = JSON.parse(text); } catch { fail('VALIDATION_FAILED', 'Stored record is not JSON'); }
    inspectJson(candidate, { ...wire, maxBytes: defaults.maxArtifactBytes + 1_048_576 });
    const row = candidate as RecordData;
    if (!row || row.schema !== 1 || row.projectId !== this.#options.projectId || Object.keys(row).sort().join(',') !== 'payload,projectId,schema,summary') fail('VALIDATION_FAILED', 'Stored record identity rejected');
    this.check('ArtifactSummary', row.summary);
    if (row.summary.id !== artifactId || !row.payload || !['json', 'table'].includes(row.payload.format) || Object.keys(row.payload).sort().join(',') !== 'format,kind,provenance,rowType,source,value') fail('VALIDATION_FAILED', 'Stored artifact identity rejected');
    this.check('SourceSnapshot', row.payload.source); this.check('Provenance', row.payload.provenance);
    this.check('CollectionRef', { id: artifactId, runId: row.summary.runId, rowType: row.payload.rowType, count: 0 });
    if (row.payload.format === 'table') { if (!Array.isArray(row.payload.value) || row.payload.value.length > defaults.maxRows) fail('VALIDATION_FAILED', 'Stored table rejected'); for (const item of row.payload.value) this.check('JsonRecord', item); }
    else this.check('JsonValue', row.payload.value);
    if (canonicalJson(row.summary.provenance) !== canonicalJson(row.payload.provenance) || row.summary.kind !== row.payload.kind || row.summary.mediaType !== 'application/json' || row.summary.bytes !== encoder.encode(canonicalJson(row.payload.value)).length || row.summary.hash !== await this.hash(row.payload)) fail('VALIDATION_FAILED', 'Stored artifact integrity rejected');
    const record = copy(row, defaults.maxArtifactBytes + 1_048_576);
    if (!await this.#options.authorizeSelection(this.metadata(record))) fail('HANDLE_INVALID', 'Artifact selection not authorized');
    const selection = Object.freeze({ kind: 'authorized-artifact-selection' as const }); this.#selections.set(selection, record); return selection;
  }
  selected(selection: ArtifactSelection): RecordData { const record = selection && this.#selections.get(selection); if (!record) fail('HANDLE_INVALID', 'Native artifact selection required'); return record; }
  inspect(selection: ArtifactSelection): ArtifactMetadata { return this.metadata(this.selected(selection)); }
  read(selection: ArtifactSelection, options: { offset: number; limit: number }): ResultPage {
    const record = this.selected(selection), rows = record.payload.format === 'table' ? record.payload.value as JsonRecord[] : [{ value: record.payload.value }];
    return pageRows(this, rows, options, defaults.maxPageBytes);
  }
  /** Bounded UTF-16 text chunks of the canonical value for JSON/descriptor exports larger than one page. */
  readChunk(selection: ArtifactSelection, options: { offset: number; limit: number }): { text: string; offset: number; nextOffset: number; total: number; truncated: boolean } {
    const record = this.selected(selection);
    if (!Number.isSafeInteger(options.offset) || options.offset < 0 || !Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 65_536) fail('VALIDATION_FAILED', 'Invalid chunk bounds');
    // Selected records are deeply frozen. Keep only the most recently read identity.
    if (this.#chunkText?.record !== record) this.#chunkText = { record, text: canonicalJson(record.payload.value) };
    const text = this.#chunkText.text, offset = Math.min(options.offset, text.length);
    let end = Math.min(text.length, offset + options.limit);
    if (end < text.length && end > offset && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    if (end === offset && end < text.length) fail('VALIDATION_FAILED', 'Chunk must fit a Unicode code point');
    if (offset > 0 && /[\uDC00-\uDFFF]/.test(text[offset])) fail('VALIDATION_FAILED', 'Chunk offset splits a Unicode code point');
    return freeze({ text: text.slice(offset, end), offset, nextOffset: end, total: text.length, truncated: end < text.length });
  }
  key(id: string): string { return this.#options.projectId + '\u0000' + id; }
  record(summary: ArtifactSummary, payload: Payload): RecordData { return freeze({ schema: 1, projectId: this.#options.projectId, summary, payload }); }
  async persist(records: readonly RecordData[]): Promise<void> { await this.#options.backend.put(records.map(row => ({ key: this.key(row.summary.id), text: canonicalJson(row, defaults.maxArtifactBytes + 1_048_576) }))); }
}
function pageRows(store: ArtifactStore, rows: readonly JsonRecord[], options: { offset: number; limit: number }, maxBytes: number): ResultPage {
  if (!Number.isSafeInteger(options.offset) || options.offset < 0 || !Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 1000) fail('VALIDATION_FAILED', 'Invalid page bounds');
  const end = Math.min(rows.length, options.offset + options.limit);
  if (!Number.isSafeInteger(options.offset + options.limit)) fail('VALIDATION_FAILED', 'Invalid page end');
  const result = { rows: rows.slice(options.offset, end), offset: options.offset, limit: options.limit, total: rows.length, truncated: end < rows.length, diagnostics: [] };
  inspectJson(result, { ...wire, maxBytes }); store.check('ResultPage', result); return copy(result, maxBytes);
}
type Collection = { ref: CollectionRef; rows: readonly JsonRecord[]; payload?: Payload; hash?: string };
export class RunArtifacts {
  readonly runId: string; readonly source: SourceSnapshot; readonly provenance: Provenance; readonly limits: ArtifactLimits;
  #store: ArtifactStore; #options: RunArtifactOptions; #collections = new Map<string, Collection>(); #records: RecordData[] = []; #bytes = 0; #collectionBytes = 0; #closed = false; #busy = false;
  #pending: Promise<void> = Promise.resolve(); #finalizing?: Promise<readonly ArtifactSummary[]>; #partial = false;
  constructor(store: ArtifactStore, options: RunArtifactOptions) { this.#store = store; this.#options = options; this.runId = options.runId; this.source = copy(options.source); this.provenance = copy(options.provenance); this.limits = freeze(boundedLimits(options.limits)); }
  #active(): void { if (this.#closed || this.#options.signal?.aborted) fail('CANCELLED', 'Artifact run closed or cancelled'); }
  #reference(ref: CollectionRef): Collection {
    this.#active(); this.#store.check('CollectionRef', ref);
    const entry = this.#collections.get(ref.id);
    if (!entry || ref.runId !== this.runId || canonicalJson(ref) !== canonicalJson(entry.ref)) fail('HANDLE_INVALID', 'Collection ownership rejected');
    this.#options.handles?.validateReference({ id: ref.id, runId: ref.runId, rowType: ref.rowType, count: ref.count }); return entry;
  }
  #create(rows: readonly JsonRecord[], rowType: CollectionRef['rowType'], payload?: Payload, hash?: string): CollectionRef {
    this.#active();
    if (this.#collections.size >= this.limits.maxCollections || rows.length > this.limits.maxRows) fail('RESOURCE_LIMIT', 'Collection quota exceeded');
    const text = canonicalJson(rows, this.limits.maxCollectionBytes), bytes = encoder.encode(text).length;
    if (bytes > this.limits.maxCollectionBytes - this.#collectionBytes) fail('RESOURCE_LIMIT', 'Collection byte quota exceeded');
    for (const row of rows) this.#store.check('JsonRecord', row);
    const ref: CollectionRef = freeze({ id: this.#store.id(), runId: this.runId, rowType, count: rows.length }); this.#store.check('CollectionRef', ref);
    if (this.#collections.has(ref.id)) fail('INTERNAL_ERROR', 'Duplicate native handle identity');
    const retained = freeze(JSON.parse(text) as JsonRecord[]); this.#options.handles?.register({ id: ref.id, runId: ref.runId, rowType: ref.rowType, count: ref.count });
    this.#collections.set(ref.id, { ref, rows: retained, payload, hash }); this.#collectionBytes += bytes; return ref;
  }
  createCollection(rows: readonly JsonRecord[], rowType: CollectionRef['rowType'] = 'generic'): CollectionRef { return this.#create(rows, rowType); }
  page(ref: CollectionRef, options: { offset: number; limit: number }): ResultPage { return pageRows(this.#store, this.#reference(ref).rows, options, this.limits.maxPageBytes); }
  rebind(selection: ArtifactSelection): CollectionRef {
    this.#active(); const row = this.#store.selected(selection);
    const rows = row.payload.format === 'table' ? row.payload.value as JsonRecord[] : [{ value: row.payload.value }];
    return this.#create(rows, row.payload.rowType, row.payload, row.summary.hash);
  }
  binding(ref: CollectionRef): { hash: string | null; source: SourceSnapshot; provenance: Provenance } {
    const entry = this.#reference(ref); return copy({ hash: entry.hash ?? null, source: entry.payload?.source ?? this.source, provenance: entry.payload?.provenance ?? this.provenance });
  }
  async outputJson(input: { name: string; value: JsonValue }): Promise<ArtifactSummary> {
    this.#store.check('OutputJsonArguments', [input]); return this.#commit(input.name, { format: 'json', kind: 'json', value: input.value, rowType: 'generic', source: this.source, provenance: this.provenance });
  }
  async outputTable(input: { name: string; data: CollectionRef }): Promise<ArtifactSummary> {
    this.#store.check('OutputTableArguments', [input]); const entry = this.#reference(input.data);
    return this.#commit(input.name, { format: 'table', kind: 'table', value: entry.rows as JsonRecord[], rowType: entry.ref.rowType, source: entry.payload?.source ?? this.source, provenance: entry.payload?.provenance ?? this.provenance });
  }
  /** Trusted native service promotion. Kind labels JSON-encoded content; it never asserts scientific validity. */
  async commit(input: { kind: ArtifactSummary['kind']; name: string; value: JsonValue; provenance?: Provenance }): Promise<ArtifactSummary> {
    this.#store.check('JsonValue', input.value); const provenance = input.provenance ?? this.provenance; this.#store.check('Provenance', provenance);
    return this.#commit(input.name, { format: 'json', kind: input.kind, value: input.value, rowType: 'generic', source: this.source, provenance });
  }
  #commit(name: string, candidate: Payload): Promise<ArtifactSummary> {
    this.#active(); if (this.#busy) fail('RESOURCE_LIMIT', 'Concurrent artifact mutation rejected'); this.#busy = true;
    const operation = (async () => {
    try {
      if (this.#records.length >= this.limits.maxArtifacts) fail('RESOURCE_LIMIT', 'Artifact count quota exceeded');
      const valueText = canonicalJson(candidate.value, this.limits.maxArtifactBytes), bytes = encoder.encode(valueText).length;
      const payload = copy(candidate, this.limits.maxArtifactBytes + 524_288);
      const retainedBytes = encoder.encode(canonicalJson(payload, this.limits.maxArtifactBytes + 524_288)).length;
      if (retainedBytes > this.limits.maxRunBytes - this.#bytes) fail('RESOURCE_LIMIT', 'Artifact byte quota exceeded');
      const hash = await this.#store.hash(payload); this.#active();
      // Immutable content is committed now, but whole-run acceptance is still pending.
      const summary: ArtifactSummary = freeze({ id: this.#store.id(), runId: this.runId, kind: payload.kind, name, status: 'partial', hash, bytes, mediaType: 'application/json', provenance: payload.provenance }); this.#store.check('ArtifactSummary', summary);
      const record = this.#store.record(summary, payload);
      // Successful backend transaction is the commit point. A concurrent abort cannot roll back a committed immutable output.
      await this.#store.persist([record]); this.#records.push(record); this.#bytes += retainedBytes; return summary;
    } finally { this.#busy = false; }
    })();
    this.#pending = operation.then(() => undefined, () => undefined); return operation;
  }
  finish(state: 'succeeded' | 'failed' | 'cancelled' | 'timed_out'): Promise<readonly ArtifactSummary[]> {
    if (!['succeeded', 'failed', 'cancelled', 'timed_out'].includes(state)) fail('VALIDATION_FAILED', 'Invalid terminal state');
    // Terminal downgrades are idempotent; a later success cannot erase a partial outcome.
    this.#partial ||= state !== 'succeeded' || !!this.#options.signal?.aborted;
    if (this.#finalizing) return this.#finalizing;
    this.#closed = true; this.#collections.clear(); this.#collectionBytes = 0;
    this.#finalizing = (async () => {
      await this.#pending;
      for (;;) {
        this.#partial ||= !!this.#options.signal?.aborted;
        const partial = this.#partial;
        const records = this.#records.map(row => this.#store.record(freeze({ ...row.summary, status: partial ? 'partial' as const : 'complete' as const }), row.payload));
        await this.#store.persist(records); this.#records = records;
        this.#partial ||= !!this.#options.signal?.aborted;
        if (partial === this.#partial) return freeze(records.map(row => row.summary));
      }
    })().finally(() => { this.#finalizing = undefined; });
    return this.#finalizing;
  }
}
