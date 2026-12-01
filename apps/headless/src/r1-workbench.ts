import type { ArtifactSummary, InputSnapshot, SourceSnapshot, JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonicalJson, type ArtifactMetadata } from '../../../packages/artifacts/src/store.ts';
import { ProjectStore, MemoryProjectBackend, type ProjectBackend, type ProjectState, type ProjectDocument } from '../../../packages/projects/src/store.ts';
import { DexieProjectBackend } from '../../../packages/projects/src/dexie.ts';
import type { ControlledRunResult } from '../../../packages/runner/src/run-controller.ts';
import { WorkbenchProjectSession } from './project-session.ts';
import { createBrowserR1Environment, type BrowserR1Environment } from './r1-bootstrap.ts';
import { createProjectRunManifest, type WorkbenchBuildIdentity } from './project-manifest.ts';
import { createR1NativeRun, type R1NativeOptions, type R1NativeRun } from './r1-native.ts';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import { limits as automationLimits } from './automation-profile.mjs';

export interface R1WorkbenchOptions {
  readonly baseURL: string; readonly identity: WorkbenchBuildIdentity;
  /** Native hosted fixture only; bootstrap still enforces exact loopback origin/base. */
  readonly allowLoopbackTestOrigin?: boolean;
  readonly project?: { readonly action: 'open' | 'create' | 'import'; readonly id: string; readonly title?: string; readonly portable?: string };
}
const initialSource = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {}\n';
function mismatch(message: string): never { throw Object.assign(new Error(message), { code: 'DEPENDENCY_UNAVAILABLE' }); }
function samePacks(a: ProjectDocument['packs'], b: ProjectDocument['packs']): boolean {
  return a.length === b.length && a.every(pack => b.some(other => pack.id === other.id && pack.version === other.version && pack.manifestSHA256 === other.manifestSHA256));
}
/** Lazy native-only ownership; imports do not issue capability handles or artifact selections. */
export class R1Workbench {
  readonly project: WorkbenchProjectSession; readonly environment: BrowserR1Environment;
  readonly identity: WorkbenchBuildIdentity; readonly warnings: readonly string[];
  readonly restoredArtifacts: readonly ArtifactSummary[];
  #backend: ProjectBackend; #authorized = new Map<string, { summary: ArtifactSummary; source: SourceSnapshot }>();
  constructor(project: WorkbenchProjectSession, environment: BrowserR1Environment, backend: ProjectBackend, options: R1WorkbenchOptions, restore: boolean, warnings: string[]) {
    this.project = project; this.environment = environment; this.#backend = backend; this.identity = Object.freeze({ ...options.identity }); this.warnings = Object.freeze(warnings);
    if (restore) for (const run of project.state.project.runs) for (const summary of run.artifacts) this.#authorized.set(summary.id, { summary, source: run.source });
    this.restoredArtifacts = restore ? project.state.project.runs.at(-1)?.artifacts ?? [] : [];
  }
  get state(): ProjectState { return this.project.state; }
  get input(): InputSnapshot { return this.project.document.input; }
  #assertBindings(): void {
    if (!samePacks(this.project.document.packs, this.environment.packs)) mismatch('Saved pack versions/hashes differ from the native environment; reopen with exact dependencies');
    const input = this.input, expected = this.environment.input;
    if (input.schemaId !== expected.schemaId || input.schemaVersion !== expected.schemaVersion || input.schemaHash !== expected.schemaHash) mismatch('Saved input schema differs from the native environment; reopen the project');
  }
  authorize(metadata: ArtifactMetadata): boolean {
    const expected = this.#authorized.get(metadata.summary.id);
    return Boolean(expected && canonicalJson(expected.summary) === canonicalJson(metadata.summary) && canonicalJson(expected.source) === canonicalJson(metadata.source));
  }
  native(options: Omit<R1NativeOptions, 'services'>): R1NativeRun { return createR1NativeRun({ ...options, services: this.environment.services }); }
  document(source: SourceSnapshot, input: InputSnapshot = this.input): ProjectDocument { return { ...this.project.document, source, input }; }
  async capture(runId: string, source: SourceSnapshot, input: InputSnapshot = this.input): Promise<void> { this.#assertBindings(); await this.project.capture(runId, this.document(source, input)); }
  async save(source: SourceSnapshot, input: InputSnapshot = this.input): Promise<void> { this.#assertBindings(); await this.project.updateSourceInput(source, input); }
  validateInputs(inputs: JsonRecord): void {
    inspectJson(inputs, { maxBytes: 524288, maxDepth: 64, maxNodes: 100000 });
    const values = inputs.costScenarios;
    if (Object.keys(inputs).join(',') !== 'costScenarios' || !values || typeof values !== 'object' || Array.isArray(values)
      || Object.keys(values).length < 1 || Object.keys(values).length > 16) throw new Error('Inputs do not match the approved R1 schema');
    const engine = this.environment.services.createEconomics();
    for (const [name, value] of Object.entries(values)) {
      if (!name.length || name.length > 128 || !value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).length > 128) throw new Error('Invalid named R1 cost scenario');
      engine.scenario(value);
    }
  }
  async importInert(data: JsonRecord): Promise<JsonRecord> {
    inspectJson(data, { maxBytes: automationLimits.responseBytes, maxDepth: 64, maxNodes: 100000 });
    const captured: JsonRecord = JSON.parse(JSON.stringify(data));
    let text: string;
    let expectedHash: string | undefined;
    if (Object.hasOwn(captured, 'format')) {
      if (Object.keys(captured).sort().join(',') !== 'bytes,encoding,format,sha256,text,version'
        || captured.format !== 'crystal-project-text' || captured.version !== 1 || captured.encoding !== 'utf-8'
        || typeof captured.text !== 'string' || typeof captured.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(captured.sha256)
        || typeof captured.bytes !== 'number' || !Number.isSafeInteger(captured.bytes) || captured.bytes < 0
        || captured.bytes > automationLimits.stagedExportBytes
        || new TextEncoder().encode(captured.text).length !== captured.bytes) throw new Error('Invalid portable project text envelope');
      text = captured.text;
      expectedHash = captured.sha256;
    } else {
      // Direct object imports retain their incoming insertion order; no sorting,
      // repair or rehash of the existing project history is performed here.
      text = JSON.stringify(captured);
    }
    const sha256 = await this.environment.services.hashText(text);
    if (expectedHash !== undefined && expectedHash !== sha256) throw new Error('Portable project text hash differs');
    const state = await this.project.store.import(text, 'project:import:' + crypto.randomUUID());
    return { projectId: state.project.id, revision: state.project.revision, imported: true,
      executed: false, activeProjectUnchanged: true, durability: state.durability,
      transferSHA256: sha256, transferBytes: new TextEncoder().encode(text).length,
      revisionHashes: state.project.revisions.map(revision => revision.hash),
      inputHashes: state.project.revisions.map(revision => revision.document.input.hash),
      runHashes: state.project.runs.map(run => run.hash), runInputHashes: state.project.runs.map(run => run.input.hash) };
  }
  async finalize(result: ControlledRunResult, native?: R1NativeRun): Promise<void> {
    this.#assertBindings();
    const manifest = await createProjectRunManifest({ result, identity: this.identity, packs: this.project.document.packs,
      nativeData: native?.manifestData() ?? { candidateProfile: true, partial: true, reason: 'Native validation did not initialize' }, hash: this.environment.services.hashText });
    await this.project.finalize(result, manifest);
  }
  async close(): Promise<void> { try { await this.#backend.close?.(); } finally { this.environment.close(); } }
}
export async function createR1Workbench(options: R1WorkbenchOptions, signal: AbortSignal): Promise<R1Workbench> {
  const environment = await createBrowserR1Environment(options.baseURL, signal, { allowLoopbackTestOrigin: options.allowLoopbackTestOrigin }); let backend: ProjectBackend | undefined;
  const warnings = [...environment.warnings], selected = options.project ?? { action: 'create' as const, id: 'project:' + crypto.randomUUID(), title: 'R1 local study' };
  try {
    try { const persistent = new DexieProjectBackend(); backend = persistent; await persistent.get(selected.id); }
    catch (error) { await backend?.close?.(); if (selected.action === 'open') throw error; backend = new MemoryProjectBackend(); warnings.push('Project storage is unavailable; this project is explicitly unsaved and must be exported.'); }
    if (!backend) throw new Error('Project backend did not initialize');
    const hash = environment.services.hashText, store = new ProjectStore(backend, { hash, timestamp: () => new Date().toISOString(), contracts: validators });
    let state: ProjectState;
    if (selected.action === 'open') state = await store.open(selected.id);
    else if (selected.action === 'import') { if (typeof selected.portable !== 'string') throw new Error('Portable project text required'); state = await store.import(selected.portable, selected.id); }
    else state = await store.create(selected.id, selected.title ?? 'R1 local study', {
      source: { documentId: 'document:research', revision: 1, source: initialSource, hash: await hash(initialSource) }, input: environment.input, packs: environment.packs,
      priceOverrides: {}, authoredRecords: [], preferences: {} });
    const project = await WorkbenchProjectSession.open(store, state.project.id, state.project.title, state.project.revisions.at(-1)!.document), input = project.document.input, expected = environment.input;
    if (!samePacks(project.document.packs, environment.packs)) mismatch('Saved pack versions/hashes are unavailable in this build; no newer pack was substituted');
    if (input.schemaId !== expected.schemaId || input.schemaVersion !== expected.schemaVersion || input.schemaHash !== expected.schemaHash) mismatch('Saved input-schema version/hash is unavailable in this build');
    const values = input.inputs; if (Object.keys(values).join(',') !== 'costScenarios' || !values.costScenarios || typeof values.costScenarios !== 'object' || Array.isArray(values.costScenarios) || Object.keys(values.costScenarios).length < 1 || Object.keys(values.costScenarios).length > 16 || Object.entries(values.costScenarios).some(([key, value]) => !key.length || key.length > 128 || !value || typeof value !== 'object' || Array.isArray(value))) throw new Error('Saved inputs do not match the approved R1 static input schema');
    if (signal.aborted) throw Object.assign(new Error('Workbench startup cancelled'), { code: 'CANCELLED' });
    return new R1Workbench(project, environment, backend, options, selected.action === 'open', warnings);
  } catch (error) { await backend?.close?.(); environment.close(); throw error; }
}
