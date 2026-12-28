import type { InputSnapshot, SourceSnapshot, JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { ProjectError, ProjectStore, type PinnedPack, type ProjectDocument, type ProjectRun, type RunManifest, type ProjectState } from '../../../packages/projects/src/store.ts';
import type { ControlledRunResult } from '../../../packages/runner/src/run-controller.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';

/** Native-only adapter. Project imports do not issue guest handles or authorize artifacts. */
export class WorkbenchProjectSession {
  #state: ProjectState;
  #runs = new Map<string, { revision: number; source: SourceSnapshot; input: InputSnapshot; packs: PinnedPack[] }>();
  #queue: Promise<unknown> = Promise.resolve();
  private constructor(readonlyStore: ProjectStore, state: ProjectState) { this.store = readonlyStore; this.#state = state; }
  readonly store: ProjectStore;
  static async open(store: ProjectStore, id: string, title: string, initial: ProjectDocument): Promise<WorkbenchProjectSession> {
    let state: ProjectState;
    try { state = await store.open(id); }
    catch (error) { if (!(error instanceof ProjectError) || error.code !== 'NOT_FOUND') throw error; state = await store.create(id, title, initial); }
    return new WorkbenchProjectSession(store, state);
  }
  get state(): ProjectState { return this.#state; }
  get document(): ProjectDocument { return this.#state.project.revisions[this.#state.project.revisions.length - 1].document; }
  #serial<T>(work: () => Promise<T>): Promise<T> { const next = this.#queue.then(work); this.#queue = next.then(() => undefined, () => undefined); return next; }
  #copy(document: ProjectDocument): ProjectDocument { inspectJson(document, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000 }); return JSON.parse(JSON.stringify(document)) as ProjectDocument; }
  async #save(document: ProjectDocument): Promise<ProjectState> {
    if (JSON.stringify(this.document) !== JSON.stringify(document)) this.#state = await this.store.save(this.#state.project.id, this.#state.project.revision, document);
    return this.#state;
  }
  save(document: ProjectDocument): Promise<ProjectState> {
    // The store snapshots before yielding. This adapter also captures queued callers.
    const captured = this.#copy(document);
    return this.#serial(() => this.#save(captured));
  }
  /** Merge at queue execution time so intervening evidence appends survive edits. */
  updateSourceInput(source: SourceSnapshot, input: InputSnapshot): Promise<ProjectState> {
    inspectJson({ source, input }, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000 });
    const captured = JSON.parse(JSON.stringify({ source, input })) as { source: SourceSnapshot; input: InputSnapshot };
    return this.#serial(() => this.#save({ ...this.document, ...captured }));
  }
  appendAuthoredRecords(expectedRevision: number, additions: readonly JsonRecord[], isCurrent: () => boolean = () => true): Promise<{ state: ProjectState; accepted: 'durable' | 'unsaved-memory'; selection: 'current' | 'superseded' }> {
    inspectJson(additions, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000, maxArrayLength: 1000 });
    if (!Array.isArray(additions) || additions.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new ProjectError('VALIDATION_FAILED', 'Authored records must be JSON objects');
    const captured = JSON.parse(JSON.stringify(additions)) as JsonRecord[];
    return this.#serial(async () => {
      try {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || this.#state.project.revision !== expectedRevision) throw new ProjectError('REVISION_CONFLICT', 'Project revision changed before evidence append');
      if (!isCurrent()) throw new ProjectError('REVISION_CONFLICT', 'Evidence selection changed before append');
      // Sample the revision-bound guard against the base before installing the
      // acknowledgement. Selection loss cannot undo a conditional write.
      const acknowledged = captured.length
        ? await this.store.save(this.#state.project.id, expectedRevision,
          { ...this.document, authoredRecords: [...this.document.authoredRecords, ...captured] })
        : await this.store.confirmRevision(this.#state.project.id, expectedRevision);
      let selection: 'current' | 'superseded' = 'superseded';
      try {
        if (isCurrent()) selection = 'current';
      } catch {
        // An unavailable view loses publication, never the acknowledged rows.
      }
      this.#state = acknowledged;
      if (this.#state.durability === 'memory') this.#state = { ...this.#state, unsaved: true, warning: this.#state.warning ?? 'Project changes are in memory. Export a portable copy before closing.' };
      return { state: this.#state, selection, accepted: this.#state.durability === 'indexeddb' && !this.#state.unsaved ? 'durable' : 'unsaved-memory' };
      } catch (error) {
        if (error instanceof ProjectError && error.code === 'REVISION_CONFLICT') {
          // Refresh validated saved data only. Live editor/input buffers belong
          // to the workbench and are not overwritten by this recovery step.
          this.#state = await this.store.open(this.#state.project.id);
        }
        throw error;
      }
    });
  }
  capture(runId: string, document: ProjectDocument): Promise<void> {
    const captured = this.#copy(document);
    return this.#serial(async () => {
      if (!this.store.services.contracts.validateIdentifier?.(runId)) throw new ProjectError('VALIDATION_FAILED', 'Valid native run ID required');
      if (this.#runs.size >= 100) throw new ProjectError('RESOURCE_LIMIT', 'Too many pending project snapshots');
      if (this.#runs.has(runId)) throw new ProjectError('REVISION_CONFLICT', 'A run snapshot is already captured');
      const current = this.document;
      if (captured.packs.length !== current.packs.length || !captured.packs.every(pack => current.packs.some(other => pack.id === other.id && pack.version === other.version && pack.manifestSHA256 === other.manifestSHA256))
        || captured.input.schemaId !== current.input.schemaId || captured.input.schemaVersion !== current.input.schemaVersion || captured.input.schemaHash !== current.input.schemaHash) {
        throw new ProjectError('REVISION_CONFLICT', 'Native dependencies changed before queued run capture');
      }
      // Keep the immutable submitted science, while retaining evidence appended
      // after submission and before this queued capture. Imports grant no handles.
      await this.#save({ ...current, source: captured.source, input: captured.input });
      const revision = this.#state.project.revisions[this.#state.project.revisions.length - 1];
      this.#runs.set(runId, { revision: revision.revision, source: revision.document.source, input: revision.document.input, packs: revision.document.packs });
    });
  }
  discardCapture(runId: string): Promise<void> { return this.#serial(async () => { this.#runs.delete(runId); }); }
  finalize(result: ControlledRunResult, manifest: RunManifest): Promise<ProjectState> {
    inspectJson(manifest, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000 });
    const capturedManifest = JSON.parse(JSON.stringify(manifest)) as RunManifest;
    const source = JSON.stringify(result.run.source), input = JSON.stringify(result.run.input), runId = result.run.runId;
    const state = result.state, emittedJavaScript = result.compilation?.emitted?.javascript ?? null;
    const artifacts = JSON.parse(JSON.stringify(result.artifacts)) as ProjectRun['artifacts'];
    return this.#serial(async () => {
      const captured = this.#runs.get(runId);
      if (!captured || source !== JSON.stringify(captured.source) || input !== JSON.stringify(captured.input)) throw new ProjectError('DATA_CORRUPT', 'Run result does not identify the captured project snapshot');
      const run: Omit<ProjectRun, 'hash'> = { runId, projectRevision: captured.revision,
        source: captured.source, input: captured.input, packs: captured.packs, state,
        emittedJavaScript, manifest: capturedManifest, artifacts };
      this.#state = await this.store.finalize(this.#state.project.id, this.#state.project.revision, run);
      this.#runs.delete(runId); return this.#state;
    });
  }
  async export(): Promise<string> { await this.#queue; return this.store.export(this.#state.project.id); }
}
