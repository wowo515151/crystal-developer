import type { ArtifactSummary, JsonValue, RunBudget, RunState, SourceSnapshot } from '../../../packages/contracts/generated/dtos.js';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import sdkDeclarations from '../../../packages/sdk/generated/crystal.d.ts?raw';
import type { CompilerService } from '../../../packages/compiler/src/compiler-service.ts';
import { mapRuntimeDiagnostic } from '../../../packages/compiler/src/runtime-diagnostics.ts';
import { ArtifactStore, MemoryArtifactBackend, type ArtifactBackend } from '../../../packages/artifacts/src/store.ts';
import { IndexedDbArtifactBackend } from '../../../packages/artifacts/src/indexeddb.ts';
import { RunController, defaultRunBudget, type ControlledRunResult, type RunHandle } from '../../../packages/runner/src/run-controller.ts';
import { createR0NativeRun, sha256, type NativeLog, type NativeView, type R0NativeRun } from './r0-native.ts';
import { tutorialStudy, tutorialStructure } from '../../web/src/tutorial.ts';

export interface WorkbenchDiagnostic {
  code: string | number; message: string; severity: string; category?: string;
  line?: number; column?: number; rawStack?: string;
}
export interface WorkbenchSnapshot {
  readonly mode: 'monaco' | 'standalone' | 'headless';
  readonly ready: boolean; readonly busy: boolean; readonly state: RunState | 'idle';
  readonly source: string; readonly revision: number; readonly runId?: string; readonly sourceHash?: string;
  readonly diagnostics: readonly WorkbenchDiagnostic[]; readonly artifacts: readonly ArtifactSummary[];
  readonly views: readonly NativeView[]; readonly logs: readonly NativeLog[];
  readonly durability: 'memory' | 'indexeddb'; readonly error?: string;
}
export async function createWorkbenchSession(options: { mode: WorkbenchSnapshot['mode'] }): Promise<WorkbenchSession> {
  let backend: ArtifactBackend;
  try { backend = new IndexedDbArtifactBackend(); await backend.get('storage-availability-probe'); }
  catch { backend = new MemoryArtifactBackend(); }
  return new WorkbenchSession(options.mode, backend, await sha256(JSON.stringify(tutorialStructure)),
    await sha256('{"type":"object","additionalProperties":false}'));
}

/** Shared UI/headless orchestration. Guest code never receives this object. */
export class WorkbenchSession {
  #snapshot: WorkbenchSnapshot;
  #listeners = new Set<(snapshot: WorkbenchSnapshot) => void>();
  #controller: RunController; #store: ArtifactStore; #backend: ArtifactBackend;
  #compiler?: CompilerService; #compilerPending?: Promise<CompilerService>;
  #container?: HTMLElement; #editorAbort = new AbortController(); #disposed = false;
  #native = new Map<string, R0NativeRun>(); #inspectable = new Set<string>();
  #catalogHash: string; #schemaHash: string; #latestResult?: ControlledRunResult;
  #preparing?: string;
  constructor(mode: WorkbenchSnapshot['mode'], backend: ArtifactBackend, catalogHash: string, schemaHash: string) {
    if (!['monaco', 'standalone', 'headless'].includes(mode)) throw new TypeError('Unknown editor mode');
    this.#backend = backend; this.#catalogHash = catalogHash; this.#schemaHash = schemaHash;
    this.#snapshot = { mode, ready: mode === 'headless', busy: false, state: 'idle', source: tutorialStudy,
      revision: 1, diagnostics: [], artifacts: [], views: [], logs: [], durability: backend.durability };
    this.#store = new ArtifactStore({ projectId: 'project:r0-local', backend, validators,
      authorizeSelection: metadata => this.#inspectable.has(metadata.summary.id) });
    this.#controller = new RunController({
      validate: context => {
        if (Object.keys(context.run.input.inputs).length) throw new Error('R0 accepts only its static empty input schema');
        this.#native.set(context.run.runId, createR0NativeRun({ runId: context.run.runId, source: context.run.source,
          budget: context.run.budget, signal: context.signal, catalogHash: this.#catalogHash, store: this.#store,
          emitLog: entry => context.emit('log', entry) }));
      },
      createCompiler: context => this.#ensureCompiler(context.signal),
      runtimeOptions: context => ({
        createWorker: () => new Worker(new URL('./r0-runtime.worker.ts', import.meta.url), { type: 'module' }),
        brokerFactory: ({ capabilityToken }) => {
          const native = this.#native.get(context.run.runId); if (!native) throw new Error('Missing native run binding');
          return native.createBroker(capabilityToken);
        },
      }),
      finalize: async context => {
        const native = this.#native.get(context.run.runId);
        return native ? { artifacts: await native.finish(context.terminalState) } : undefined;
      },
      onEvent: event => {
        if (event.runId !== this.#snapshot.runId || this.#disposed) return;
        if (event.type === 'state' && event.payload && typeof event.payload === 'object' && 'state' in event.payload)
          this.#update({ state: event.payload.state as RunState });
      },
    });
  }
  get snapshot(): WorkbenchSnapshot { return this.#snapshot; }
  get latestResult(): ControlledRunResult | undefined { return this.#latestResult; }
  subscribe(listener: (snapshot: WorkbenchSnapshot) => void): () => void {
    this.#listeners.add(listener); listener(this.#snapshot); return () => this.#listeners.delete(listener);
  }
  #update(change: Partial<WorkbenchSnapshot>): void {
    if (this.#disposed) return;
    this.#snapshot = Object.freeze({ ...this.#snapshot, ...change });
    for (const listener of this.#listeners) listener(this.#snapshot);
  }
  setSource(source: string): void {
    if (this.#disposed) throw new Error('Session disposed');
    if (typeof source !== 'string' || new TextEncoder().encode(source).length > 262144) throw new RangeError('Source exceeds256 KiB');
    this.#compiler && !this.#compiler.disposed && this.#compiler.setEditorSource(source);
    if (source !== this.#snapshot.source) this.#update({ source, revision: this.#snapshot.revision + 1 });
  }
  async bindEditor(container: HTMLElement, onSourceChange?: (source: string) => void): Promise<void> {
    this.#container = container;
    if (onSourceChange) this.subscribe(snapshot => onSourceChange(snapshot.source));
    await this.#ensureCompiler(this.#editorAbort.signal); this.#update({ ready: true });
  }
  async #ensureCompiler(signal: AbortSignal): Promise<CompilerService> {
    if (this.#disposed || signal.aborted) throw Object.assign(new Error('Compiler startup cancelled'), { code: 'COMPILER_CANCELLED' });
    if (this.#compiler && !this.#compiler.disposed) return this.#compiler;
    if (this.#compilerPending) return this.#compilerPending;
    const pending = (async () => {
      const options = { sdkDeclarations, initialSource: this.#snapshot.source, signal,
        onSourceChange: (source: string) => this.#update({ source, revision: this.#snapshot.revision + 1 }) };
      if (this.#snapshot.mode === 'monaco') {
        if (!this.#container) throw new Error('Rich editor requires a mounted container');
        const { createMonacoCompilerService } = await import('../../../packages/compiler/src/monaco-adapter.ts');
        return createMonacoCompilerService({ ...options, container: this.#container });
      }
      const { createStandaloneCompilerService } = await import('../../../packages/compiler/src/standalone-adapter.ts');
      return createStandaloneCompilerService({ ...options,
        ...(this.#snapshot.mode === 'standalone' && this.#container ? { container: this.#container } : {}) });
    })();
    this.#compilerPending = pending;
    try {
      const compiler = await pending;
      if (this.#disposed) { compiler.dispose(); throw new Error('Session disposed'); }
      // The fallback document can change while this adapter imports/starts.
      // Its captured initialSource must not replace the current document.
      if (compiler.getSource() !== this.#snapshot.source) compiler.setEditorSource(this.#snapshot.source);
      return this.#compiler = compiler;
    }
    finally { if (this.#compilerPending === pending) this.#compilerPending = undefined; }
  }
  async run(options: { budget?: Partial<RunBudget> } = {}): Promise<void> {
    if (this.#disposed) throw new Error('Session disposed');
    const runId = 'run:' + crypto.randomUUID();
    const text = this.#snapshot.source, revision = this.#snapshot.revision;
    this.#preparing = runId;
    this.#update({ runId, busy: true, state: 'queued', diagnostics: [], error: undefined });
    const [sourceHash, inputHash] = await Promise.all([sha256(text), sha256('{}')]);
    if (this.#disposed || this.#preparing !== runId || this.#snapshot.runId !== runId) return;
    this.#preparing = undefined;
    const source: SourceSnapshot = { documentId: 'document:research', revision, source: text, hash: sourceHash };
    this.#update({ sourceHash });
    let handle: RunHandle;
    try { handle = this.#controller.submit({ runId, mode: this.#snapshot.mode === 'headless' ? 'headless' : 'visual', source,
      input: { revision: 1, schemaId: 'inputs:r0-empty', schemaVersion: '1.0.0', schemaHash: this.#schemaHash, inputs: {}, hash: inputHash },
      budget: { ...defaultRunBudget, artifactBytes: 8388608, ...options.budget }, seed: 1 }); }
    catch (failure) {
      this.#update({ busy: false, state: 'failed', error: failure instanceof Error ? failure.message : 'Invalid run submission' }); return;
    }
    const result = await handle.completion;
    for (const artifact of result.artifacts) this.#inspectable.add(artifact.id);
    const native = this.#native.get(runId); this.#native.delete(runId);
    if (this.#snapshot.runId !== runId || this.#disposed) return;
    this.#latestResult = result;
    const diagnostics: WorkbenchDiagnostic[] = result.compilation?.diagnostics.map(diagnostic => ({
      code: diagnostic.code, category: diagnostic.category, message: diagnostic.message, severity: diagnostic.severity,
      line: diagnostic.start?.line, column: diagnostic.start?.column,
    })) ?? [];
    let runtimeError = result.runtime?.error;
    if (result.failure && (result.failure.code === 'TIMED_OUT' || result.failure.code === 'CANCELLED')) {
      // The controller may cancel its Worker while enforcing a host deadline.
      // Cleanup's CANCELLED result must not replace the actual timeout reason.
      runtimeError = { ...runtimeError, code: result.failure.code, message: result.failure.message,
        category: result.failure.code === 'TIMED_OUT' ? 'resource' : 'runtime' };
    }
    if (runtimeError && result.compilation) {
      const mapped = mapRuntimeDiagnostic(runtimeError, source, result.compilation);
      diagnostics.push({ ...mapped, line: mapped.location?.line, column: mapped.location?.column });
    } else if (result.failure) diagnostics.push({ code: result.failure.code, message: result.failure.message, severity: 'error' });
    for (const outcome of result.runtime?.bridge?.outcomes ?? []) {
      if (!outcome.error || diagnostics.length >= 256) continue;
      diagnostics.push({ code: outcome.error.code, severity: 'warning',
        category: outcome.error.code === 'RESOURCE_LIMIT' ? 'resource' : 'runtime',
        message: ('Capability ' + outcome.method + ': ' + outcome.error.message).slice(0, 4096) });
    }
    this.#update({ busy: false, state: result.state, artifacts: result.artifacts, views: native?.views() ?? [], logs: native?.logs() ?? [],
      diagnostics, ready: this.#snapshot.mode === 'headless' });
    if (this.#container && !this.#disposed) {
      try { await this.#ensureCompiler(this.#editorAbort.signal); this.#update({ ready: true }); }
      catch (failure) { this.#update({ error: failure instanceof Error ? failure.message : 'Editor restart failed', ready: false }); }
    }
  }
  async stop(): Promise<void> {
    const preparing = this.#preparing; this.#preparing = undefined;
    await this.#controller.stop();
    if (preparing && this.#snapshot.runId === preparing) this.#update({ busy: false, state: 'cancelled' });
  }
  async readArtifact(id: string): Promise<{ summary: ArtifactSummary; value: JsonValue; source: SourceSnapshot }> {
    const selection = await this.#store.select(id), metadata = this.#store.inspect(selection);
    const page = this.#store.read(selection, { offset: 0, limit: 1000 });
    if (page.truncated) throw new Error('Artifact exceeds this bounded inspection page');
    return { summary: metadata.summary, source: metadata.source,
      value: metadata.format === 'table' ? page.rows : page.rows[0]?.value ?? null };
  }
  async dispose(): Promise<void> {
    this.#preparing = undefined; this.#editorAbort.abort(); await this.#controller.dispose(); this.#disposed = true;
    this.#compiler?.dispose(); this.#listeners.clear();
    if (this.#backend instanceof IndexedDbArtifactBackend) await this.#backend.close().catch(() => {});
  }
}
