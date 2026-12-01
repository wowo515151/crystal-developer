import type { InputSnapshot, SourceSnapshot } from '../../../packages/contracts/generated/dtos.js';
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
  capture(runId: string, document: ProjectDocument): Promise<void> {
    const captured = this.#copy(document);
    return this.#serial(async () => {
      if (!this.store.services.contracts.validateIdentifier?.(runId)) throw new ProjectError('VALIDATION_FAILED', 'Valid native run ID required');
      if (this.#runs.size >= 100) throw new ProjectError('RESOURCE_LIMIT', 'Too many pending project snapshots');
      if (this.#runs.has(runId)) throw new ProjectError('REVISION_CONFLICT', 'A run snapshot is already captured');
      await this.#save(captured);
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
