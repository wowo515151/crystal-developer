import type { ArtifactSummary, Diagnostic, InputSnapshot, JsonRecord, JsonValue, RunBudget, SourceSnapshot } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';

export interface PinnedPack { id: string; version: string; manifestSHA256: string }
export interface ProjectDocument {
  source: SourceSnapshot; input: InputSnapshot; packs: PinnedPack[];
  priceOverrides: JsonRecord; authoredRecords: JsonRecord[]; preferences: JsonRecord;
}
export interface ProjectRevision { revision: number; savedAt: string; document: ProjectDocument; hash: string }
export interface RunManifest {
  schema: 1; runId: string; state: ProjectRun['state']; sourceHash: string; inputHash: string; emittedHash: string | null;
  releaseId: string;
  versions: { sdk: string; compiler: string | null; runtime: string | null; algorithms: { id: string; version: string }[] };
  seed: number; budget: RunBudget; packs: PinnedPack[]; models: { id: string; version: string; sha256: string }[];
  /** inputPath resolves from captured input.inputs; normalizedHash is separate native-engine metadata, not a store-issued scientific certificate. */
  scenarios: { id: string; inputPath: string[]; inputHash: string; normalizedHash: string | null }[];
  coverage: JsonRecord; diagnostics: Diagnostic[];
  artifacts: Pick<ArtifactSummary, 'id' | 'hash' | 'bytes' | 'status'>[];
}
export interface ProjectRun {
  runId: string; projectRevision: number; source: SourceSnapshot; input: InputSnapshot; packs: PinnedPack[];
  state: 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
  emittedJavaScript: string | null; manifest: RunManifest; artifacts: ArtifactSummary[]; hash: string;
}
export interface ProjectEnvelope { schema: 1; id: string; title: string; revision: number; revisions: ProjectRevision[]; runs: ProjectRun[] }
export interface ProjectBackend {
  readonly durability: 'memory' | 'indexeddb';
  get(id: string): Promise<string | undefined>;
  /** Compare and replace atomically. A revision conflict must not change storage.
   * Honour import cancellation until commit and report a completed commit even on late abort. */
  compareAndSwap(id: string, expected: number | null, text: string, signal?: AbortSignal): Promise<boolean>;
  close?(): Promise<void>;
}
export interface ProjectContracts { [name: string]: ((value: unknown) => boolean) | undefined }
export interface ProjectServices { hash(text: string): Promise<string>; timestamp(): string; contracts: ProjectContracts }
export interface ProjectState { project: ProjectEnvelope; durability: 'memory' | 'indexeddb'; unsaved: boolean; warning?: string }
export class ProjectError extends Error {
  readonly code: 'CANCELLED' | 'VALIDATION_FAILED' | 'REVISION_CONFLICT' | 'RESOURCE_LIMIT' | 'NOT_FOUND' | 'DATA_CORRUPT' | 'STORAGE_UNAVAILABLE';
  constructor(code: ProjectError['code'], message: string) { super(message); this.code = code; this.name = 'ProjectError'; }
}
const limit = 8 * 1024 * 1024, digest = /^[a-f0-9]{64}$/, identifier = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,199}$/;
function fail(code: ProjectError['code'], message: string): never { throw new ProjectError(code, message); }
/** Check before parsing or allocating an encoded copy, including oversized stored/corrupt text. */
function boundedText(text: string): void {
  if (typeof text !== 'string') fail('VALIDATION_FAILED', 'Project text required');
  if (text.length > limit) fail('RESOURCE_LIMIT', 'Project exceeds 8 MiB');
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) bytes++; else if (code <= 0x7ff) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length && text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; }
    else bytes += 3;
    if (bytes > limit) fail('RESOURCE_LIMIT', 'Project exceeds 8 MiB');
  }
}
function parsePortableText(text: string): unknown {
  boundedText(text);
  try { return JSON.parse(text) as unknown; }
  catch { return fail('VALIDATION_FAILED', 'Portable project must be JSON'); }
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== keys.sort().join(',')) fail('VALIDATION_FAILED', 'Project fields do not match the supported schema');
}
// Preserve key order: the run controller hashes the exact JSON.stringify(input.inputs).
function json(value: unknown): string { try { inspectJson(value, { maxBytes: limit, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000 }); return JSON.stringify(value); } catch { fail('VALIDATION_FAILED', 'Project must contain bounded finite JSON data'); } }
function clone<T>(value: T): T { return JSON.parse(json(value)) as T; }
function freeze<T>(value: T): T { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; }
function object(value: unknown): value is JsonRecord { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
function check(services: ProjectServices, schema: string, value: unknown): void { if (!services.contracts['validate' + schema]?.(value)) fail('VALIDATION_FAILED', schema + ' failed its project contract'); }
function packs(value: unknown): asserts value is PinnedPack[] {
  if (!Array.isArray(value) || value.length > 16) fail('RESOURCE_LIMIT', 'At most 16 immutable packs may be selected');
  const ids = new Set<string>();
  for (const row of value) { exact(row, ['id', 'version', 'manifestSHA256']); if (typeof row.id !== 'string' || !identifier.test(row.id) || typeof row.version !== 'string' || !row.version || row.version.length > 160 || !digest.test(String(row.manifestSHA256)) || ids.has(row.id)) fail('VALIDATION_FAILED', 'Invalid or duplicate immutable pack binding'); ids.add(row.id); }
}
async function document(value: unknown, services: ProjectServices): Promise<ProjectDocument> {
  exact(value, ['source', 'input', 'packs', 'priceOverrides', 'authoredRecords', 'preferences']);
  check(services, 'SourceSnapshot', value.source); check(services, 'InputSnapshot', value.input); packs(value.packs);
  if (!object(value.priceOverrides) || !object(value.preferences) || !Array.isArray(value.authoredRecords) || value.authoredRecords.length > 1000 || !value.authoredRecords.every(object)) fail('VALIDATION_FAILED', 'Project records and preferences must be bounded JSON objects');
  const source = value.source as SourceSnapshot;
  if (await services.hash(source.source) !== source.hash) fail('DATA_CORRUPT', 'Project source hash mismatch');
  // Keep the controller's exact immutable input serialization, including key order.
  const input = value.input as InputSnapshot;
  if (await services.hash(JSON.stringify(input.inputs)) !== input.hash) fail('DATA_CORRUPT', 'Project input hash mismatch');
  return value as unknown as ProjectDocument;
}
function shortText(value: unknown, max = 160): asserts value is string { if (typeof value !== 'string' || !value.trim() || value.length > max) fail('VALIDATION_FAILED', 'Bounded manifest text required'); }
function hashValue(value: unknown): asserts value is string { if (typeof value !== 'string' || !digest.test(value)) fail('VALIDATION_FAILED', 'Manifest SHA-256 required'); }
function manifestId(value: unknown): asserts value is string { if (typeof value !== 'string' || !identifier.test(value)) fail('VALIDATION_FAILED', 'Manifest identity required'); }
function boundedList(value: unknown, max: number): asserts value is unknown[] { if (!Array.isArray(value)) fail('VALIDATION_FAILED', 'Manifest list required'); if (value.length > max) fail('RESOURCE_LIMIT', 'Manifest list exceeds profile'); }
async function runManifest(value: unknown, run: ProjectRun, services: ProjectServices): Promise<void> {
  exact(value, ['schema', 'runId', 'state', 'sourceHash', 'inputHash', 'emittedHash', 'releaseId', 'versions', 'seed', 'budget', 'packs', 'models', 'scenarios', 'coverage', 'diagnostics', 'artifacts']);
  if (value.schema !== 1) fail('VALIDATION_FAILED', 'Unsupported run manifest version');
  if (value.runId !== run.runId || value.state !== run.state || value.sourceHash !== run.source.hash || value.inputHash !== run.input.hash) fail('DATA_CORRUPT', 'Manifest identity/outcome/snapshot mismatch');
  shortText(value.releaseId, 200); exact(value.versions, ['sdk', 'compiler', 'runtime', 'algorithms']); shortText(value.versions.sdk);
  for (const key of ['compiler', 'runtime'] as const) if (value.versions[key] !== null) shortText(value.versions[key]);
  if (run.state === 'succeeded' && (run.emittedJavaScript === null || value.versions.compiler === null || value.versions.runtime === null)) fail('DATA_CORRUPT', 'Successful run requires actual emission and compiler/runtime versions');
  if (run.emittedJavaScript !== null && typeof run.emittedJavaScript !== 'string') fail('VALIDATION_FAILED', 'Actual emitted JavaScript or explicit null required');
  if (run.emittedJavaScript === null) { if (value.emittedHash !== null) fail('DATA_CORRUPT', 'No emission requires a null emitted hash'); }
  else { hashValue(value.emittedHash); if (value.versions.compiler === null || await services.hash(run.emittedJavaScript) !== value.emittedHash) fail('DATA_CORRUPT', 'Actual emitted JavaScript hash/compiler mismatch'); }
  if (!Number.isSafeInteger(value.seed) || (value.seed as number) < 0 || (value.seed as number) > 0xffffffff) fail('VALIDATION_FAILED', 'Manifest seed must be uint32');
  check(services, 'RunBudget', value.budget); packs(value.packs); if (json(value.packs) !== json(run.packs)) fail('DATA_CORRUPT', 'Manifest immutable packs mismatch');
  boundedList(value.versions.algorithms, 64); const algorithmIds = new Set<string>();
  for (const algorithm of value.versions.algorithms) { exact(algorithm, ['id', 'version']); manifestId(algorithm.id); shortText(algorithm.version); if (algorithmIds.has(algorithm.id)) fail('VALIDATION_FAILED', 'Duplicate algorithm binding'); algorithmIds.add(algorithm.id); }
  boundedList(value.models, 64); const modelIds = new Set<string>();
  for (const model of value.models) { exact(model, ['id', 'version', 'sha256']); manifestId(model.id); shortText(model.version); hashValue(model.sha256); if (modelIds.has(model.id)) fail('VALIDATION_FAILED', 'Duplicate model binding'); modelIds.add(model.id); }
  boundedList(value.scenarios, 64); const scenarioIds = new Set<string>();
  for (const scenario of value.scenarios) {
    exact(scenario, ['id', 'inputPath', 'inputHash', 'normalizedHash']); manifestId(scenario.id); hashValue(scenario.inputHash); if (scenario.normalizedHash !== null) hashValue(scenario.normalizedHash);
    if (scenarioIds.has(scenario.id)) fail('VALIDATION_FAILED', 'Duplicate scenario binding'); scenarioIds.add(scenario.id); boundedList(scenario.inputPath, 16);
    let captured: JsonValue = run.input.inputs;
    for (const key of scenario.inputPath) {
      shortText(key, 256);
      if (Array.isArray(captured)) { if (!/^(0|[1-9][0-9]{0,4})$/.test(key) || Number(key) >= captured.length) fail('DATA_CORRUPT', 'Scenario array path is absent'); captured = captured[Number(key)]; }
      else { if (!object(captured) || !Object.hasOwn(captured, key)) fail('DATA_CORRUPT', 'Scenario path does not resolve in exact captured input JSON'); captured = captured[key]; }
    }
    if (!object(captured) || await services.hash(json(captured)) !== scenario.inputHash) fail('DATA_CORRUPT', 'Scenario exact captured input hash mismatch');
  }
  if (!object(value.coverage)) fail('VALIDATION_FAILED', 'Explicit manifest coverage record required');
  boundedList(value.diagnostics, 2000); for (const diagnostic of value.diagnostics) { check(services, 'Diagnostic', diagnostic); const item = diagnostic as Diagnostic; if (item.sourceRevision !== undefined && item.sourceRevision !== run.source.revision) fail('DATA_CORRUPT', 'Diagnostic references another source revision'); }
  boundedList(value.artifacts, 64); if (value.artifacts.length !== run.artifacts.length) fail('DATA_CORRUPT', 'Manifest must bind every actual artifact exactly once');
  const ids = new Set<string>();
  for (const binding of value.artifacts) {
    exact(binding, ['id', 'hash', 'bytes', 'status']); manifestId(binding.id); hashValue(binding.hash); const actual = run.artifacts.find(item => item.id === binding.id);
    if (ids.has(binding.id) || !actual || actual.hash !== binding.hash || actual.bytes !== binding.bytes || actual.status !== binding.status) fail('DATA_CORRUPT', 'Manifest artifact binding mismatch'); ids.add(binding.id);
  }
}
async function validate(value: unknown, services: ProjectServices): Promise<ProjectEnvelope> {
  inspectJson(value, { maxBytes: limit, maxDepth: 64, maxNodes: 200000, maxArrayLength: 10000 });
  exact(value, ['schema', 'id', 'title', 'revision', 'revisions', 'runs']);
  if (value.schema !== 1 || typeof value.id !== 'string' || !identifier.test(value.id) || typeof value.title !== 'string' || !value.title.trim() || value.title.length > 200 || !Number.isSafeInteger(value.revision) || (value.revision as number) < 1) fail('VALIDATION_FAILED', 'Unsupported project identity or version');
  if (!Array.isArray(value.revisions) || value.revisions.length < 1 || value.revisions.length > 100 || !Array.isArray(value.runs) || value.runs.length > 100) fail('RESOURCE_LIMIT', 'Project retains at most 100 revisions and 100 runs; export before creating another project');
  let previous = 0; const revisions = new Map<number, ProjectRevision>();
  for (const row of value.revisions) {
    exact(row, ['revision', 'savedAt', 'document', 'hash']);
    if (!Number.isSafeInteger(row.revision) || (row.revision as number) <= previous || (row.revision as number) > (value.revision as number) || typeof row.savedAt !== 'string' || !Number.isFinite(Date.parse(row.savedAt))) fail('VALIDATION_FAILED', 'Invalid revision history');
    await document(row.document, services);
    if (typeof row.hash !== 'string' || await services.hash(json(row.document)) !== row.hash) fail('DATA_CORRUPT', 'Project revision hash mismatch');
    previous = row.revision as number; revisions.set(previous, row as unknown as ProjectRevision);
  }
  const runs = new Set<string>();
  for (const row of value.runs) {
    exact(row, ['runId', 'projectRevision', 'source', 'input', 'packs', 'state', 'emittedJavaScript', 'manifest', 'artifacts', 'hash']);
    if (typeof row.runId !== 'string' || !identifier.test(row.runId) || runs.has(row.runId) || !['succeeded', 'failed', 'cancelled', 'timed_out'].includes(String(row.state))) fail('VALIDATION_FAILED', 'Invalid immutable run identity/state');
    const revision = revisions.get(row.projectRevision as number); if (!revision) fail('VALIDATION_FAILED', 'Run refers to an absent project revision');
    for (const key of ['source', 'input', 'packs'] as const) if (json(row[key]) !== json(revision.document[key])) fail('DATA_CORRUPT', 'Run differs from its immutable project revision');
    if (!object(row.manifest) || !Array.isArray(row.artifacts) || row.artifacts.length > 64) fail('VALIDATION_FAILED', 'Run requires a bounded manifest and artifact summaries');
    const artifactIds = new Set<string>();
    for (const item of row.artifacts) { check(services, 'ArtifactSummary', item); const artifact = item as ArtifactSummary; if (artifact.runId !== row.runId || artifactIds.has(artifact.id)) fail('DATA_CORRUPT', 'Artifact is duplicated or belongs to another run'); artifactIds.add(artifact.id); }
    await runManifest(row.manifest, row as unknown as ProjectRun, services);
    const { hash: runHash, ...content } = row;
    if (typeof runHash !== 'string' || await services.hash(json(content)) !== runHash) fail('DATA_CORRUPT', 'Immutable run hash mismatch');
    runs.add(row.runId);
  }
  return value as unknown as ProjectEnvelope;
}

/** Validate an exported envelope without creating, importing, or changing a stored project. */
export async function validatePortableProject(text: string, services: ProjectServices): Promise<Readonly<ProjectEnvelope>> {
  return freeze(clone(await validate(parsePortableText(text), services)));
}

export class MemoryProjectBackend implements ProjectBackend {
  readonly durability = 'memory' as const; #rows = new Map<string, string>();
  async get(id: string): Promise<string | undefined> { return this.#rows.get(id); }
  async compareAndSwap(id: string, expected: number | null, text: string, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) fail('CANCELLED', 'Project import cancelled');
    const old = this.#rows.get(id); if ((old === undefined ? null : (JSON.parse(old) as ProjectEnvelope).revision) !== expected) return false;
    const next = JSON.parse(text) as ProjectEnvelope;
    if (next.id !== id || !Number.isSafeInteger(next.revision) || next.revision < 1 || (expected !== null && next.revision !== expected && next.revision !== expected + 1)) throw new TypeError('Invalid transactional project revision');
    if (expected !== null && next.revision === expected) return old === text;
    this.#rows.set(id, text); return true;
  }
}
/** Native project controller. User projects are never repaired by deleting databases. */
export class ProjectStore {
  #fallback = new Map<string, ProjectEnvelope>(); #queue: Promise<unknown> = Promise.resolve();
  readonly backend: ProjectBackend; readonly services: ProjectServices;
  constructor(backend: ProjectBackend, services: ProjectServices) { this.backend = backend; this.services = services; }
  #serial<T>(work: () => Promise<T>): Promise<T> { const pending = this.#queue.then(work); this.#queue = pending.then(() => undefined, () => undefined); return pending; }
  async open(id: string): Promise<ProjectState> {
    if (!identifier.test(id)) fail('VALIDATION_FAILED', 'Invalid project ID');
    const fallback = this.#fallback.get(id); if (fallback) return { project: freeze(clone(fallback)), durability: 'memory', unsaved: true, warning: 'Project changes are in memory. Export a portable copy before closing.' };
    let text: string | undefined;
    try { text = await this.backend.get(id); } catch { fail('STORAGE_UNAVAILABLE', 'Project storage is unavailable; stored projects were preserved'); }
    if (text === undefined) fail('NOT_FOUND', 'Project does not exist');
    boundedText(text);
    let parsed: unknown; try { parsed = JSON.parse(text); } catch { fail('DATA_CORRUPT', 'Stored project is not valid JSON; no repair or deletion was attempted'); }
    const project = await validate(parsed, this.services); if (project.id !== id) fail('DATA_CORRUPT', 'Stored project ID mismatch');
    return { project: freeze(clone(project)), durability: this.backend.durability, unsaved: this.backend.durability === 'memory',
      ...(this.backend.durability === 'memory' ? { warning: 'Project changes are in memory. Export a portable copy before closing.' } : {}) };
  }
  #write(project: ProjectEnvelope, expected: number | null,
    beforeCommit?: (validated: Readonly<ProjectEnvelope>) => void | Promise<void>, signal?: AbortSignal): Promise<ProjectState> {
    return (async () => {
      await validate(project, this.services);
      if (beforeCommit) await beforeCommit(freeze(clone(project)));
      if (signal?.aborted) fail('CANCELLED', 'Project import cancelled');
      const text = json(project);
      const memory = this.#fallback.get(project.id);
      if (memory) { if (memory.revision !== expected) fail('REVISION_CONFLICT', 'Project changed since the expected revision'); this.#fallback.set(project.id, clone(project)); return this.open(project.id); }
      let committed: boolean;
      try { committed = await this.backend.compareAndSwap(project.id, expected, text, signal); }
      catch (error) {
        if (signal?.aborted && (error as { code?: unknown })?.code === 'CANCELLED')
          fail('CANCELLED', 'Project import cancelled before commit');
        // An unavailable create/import CAS cannot establish that this ID is
        // absent. Never shadow a possibly existing durable project in memory.
        if (expected === null) fail('STORAGE_UNAVAILABLE', 'Project storage is unavailable; creation or import was not confirmed');
        // A backend may commit and then lose its acknowledgement. Only the
        // exact already-validated envelope confirms this write. Never shadow
        // a concurrent successor or treat an unreadable row as confirmation.
        let stored: string | undefined;
        let readAvailable = false;
        try { stored = await this.backend.get(project.id); readAvailable = true; } catch { /* retain an explicitly unsaved copy */ }
        if (readAvailable && stored === text) committed = true;
        else {
          if (readAvailable) {
            if (stored === undefined) fail('REVISION_CONFLICT', 'Project disappeared after an unconfirmed write');
            boundedText(stored);
            let parsed: unknown;
            try { parsed = JSON.parse(stored) as unknown; }
            catch { fail('DATA_CORRUPT', 'Stored project is not valid JSON; no repair or deletion was attempted'); }
            const current = await validate(parsed, this.services);
            if (current.id !== project.id) fail('DATA_CORRUPT', 'Stored project ID mismatch');
            if (current.revision !== expected) fail('REVISION_CONFLICT', 'Project changed after an unconfirmed write; the stored revision was preserved');
          }
          this.#fallback.set(project.id, clone(project)); return this.open(project.id);
        }
      }
      if (!committed) fail('REVISION_CONFLICT', 'Project changed in another session; the stored revision was preserved');
      return { project: freeze(clone(project)), durability: this.backend.durability, unsaved: this.backend.durability === 'memory',
        ...(this.backend.durability === 'memory' ? { warning: 'Project changes are in memory. Export a portable copy before closing.' } : {}) };
    })();
  }
  create(id: string, title: string, input: ProjectDocument): Promise<ProjectState> {
    const snapshot = clone(input);
    return this.#serial(async () => { await document(snapshot, this.services); return this.#write({ schema: 1, id, title, revision: 1, revisions: [{ revision: 1, savedAt: this.services.timestamp(), document: snapshot, hash: await this.services.hash(json(snapshot)) }], runs: [] }, null); });
  }
  save(id: string, expectedRevision: number, input: ProjectDocument): Promise<ProjectState> {
    const snapshot = clone(input);
    return this.#serial(async () => { const { project } = await this.open(id); if (project.revision !== expectedRevision) fail('REVISION_CONFLICT', 'Project revision changed'); await document(snapshot, this.services); const next = clone(project); next.revision++; next.revisions.push({ revision: next.revision, savedAt: this.services.timestamp(), document: snapshot, hash: await this.services.hash(json(snapshot)) }); return this.#write(next, expectedRevision); });
  }
  /** Confirm a no-op against the actual backend CAS without inventing a revision. */
  confirmRevision(id: string, expectedRevision: number): Promise<ProjectState> {
    return this.#serial(async () => {
      const { project } = await this.open(id);
      if (!Number.isSafeInteger(expectedRevision) || project.revision !== expectedRevision) fail('REVISION_CONFLICT', 'Project revision changed');
      return this.#write(project, expectedRevision);
    });
  }
  finalize(id: string, expectedRevision: number, input: Omit<ProjectRun, 'hash'>): Promise<ProjectState> {
    const snapshot = clone(input);
    return this.#serial(async () => { const { project } = await this.open(id); if (project.revision !== expectedRevision) fail('REVISION_CONFLICT', 'Project revision changed'); const old = project.runs.find(row => row.runId === snapshot.runId); const run = { ...snapshot, hash: await this.services.hash(json(snapshot)) }; if (old) { if (old.hash !== run.hash) fail('REVISION_CONFLICT', 'An immutable run cannot be replaced'); return this.open(id); } const next = clone(project); next.revision++; next.runs.push(run); return this.#write(next, expectedRevision); });
  }
  async export(id: string): Promise<string> { return json((await this.open(id)).project); }
  import(text: string, newId: string,
    beforeCommit?: (validated: Readonly<ProjectEnvelope>) => void | Promise<void>, signal?: AbortSignal): Promise<ProjectState> {
    const parsed = parsePortableText(text);
    return this.#serial(async () => { const next = clone(await validate(parsed, this.services)); next.id = newId; return this.#write(next, null, beforeCommit, signal); });
  }
}
