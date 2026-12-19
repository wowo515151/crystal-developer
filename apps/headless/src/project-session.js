                                                                                                               
import { ProjectError, ProjectStore,                                                                                             } from '../../../packages/projects/src/store.js';
                                                                                          
import { inspectJson } from '../../../packages/contracts/src/json.js';

/** Native-only adapter. Project imports do not issue guest handles or authorize artifacts. */
export class WorkbenchProjectSession {
  #state              ;
  #runs = new Map                                                                                                 ();
  #queue                   = Promise.resolve();
          constructor(readonlyStore              , state              ) { this.store = readonlyStore; this.#state = state; }
           store              ;
  static async open(store              , id        , title        , initial                 )                                   {
    let state              ;
    try { state = await store.open(id); }
    catch (error) { if (!(error instanceof ProjectError) || error.code !== 'NOT_FOUND') throw error; state = await store.create(id, title, initial); }
    return new WorkbenchProjectSession(store, state);
  }
  get state()               { return this.#state; }
  get document()                  { return this.#state.project.revisions[this.#state.project.revisions.length - 1].document; }
  #serial   (work                  )             { const next = this.#queue.then(work); this.#queue = next.then(() => undefined, () => undefined); return next; }
  #copy(document                 )                  { inspectJson(document, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000 }); return JSON.parse(JSON.stringify(document))                   ; }
  async #save(document                 )                        {
    if (JSON.stringify(this.document) !== JSON.stringify(document)) this.#state = await this.store.save(this.#state.project.id, this.#state.project.revision, document);
    return this.#state;
  }
  save(document                 )                        {
    // The store snapshots before yielding. This adapter also captures queued callers.
    const captured = this.#copy(document);
    return this.#serial(() => this.#save(captured));
  }
  /** Merge at queue execution time so intervening evidence appends survive edits. */
  updateSourceInput(source                , input               )                        {
    inspectJson({ source, input }, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000 });
    const captured = JSON.parse(JSON.stringify({ source, input }))                                                    ;
    return this.#serial(() => this.#save({ ...this.document, ...captured }));
  }
  appendAuthoredRecords(expectedRevision        , additions                       )                                                                           {
    inspectJson(additions, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000, maxArrayLength: 1000 });
    if (!Array.isArray(additions) || additions.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new ProjectError('VALIDATION_FAILED', 'Authored records must be JSON objects');
    const captured = JSON.parse(JSON.stringify(additions))                ;
    return this.#serial(async () => {
      try {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || this.#state.project.revision !== expectedRevision) throw new ProjectError('REVISION_CONFLICT', 'Project revision changed before evidence append');
      if (captured.length) await this.#save({ ...this.document, authoredRecords: [...this.document.authoredRecords, ...captured] });
      else this.#state = await this.store.confirmRevision(this.#state.project.id, expectedRevision);
      if (this.#state.durability === 'memory') this.#state = { ...this.#state, unsaved: true, warning: this.#state.warning ?? 'Project changes are in memory. Export a portable copy before closing.' };
      return { state: this.#state, accepted: this.#state.durability === 'indexeddb' && !this.#state.unsaved ? 'durable' : 'unsaved-memory' };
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
  capture(runId        , document                 )                {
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
  discardCapture(runId        )                { return this.#serial(async () => { this.#runs.delete(runId); }); }
  finalize(result                     , manifest             )                        {
    inspectJson(manifest, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000 });
    const capturedManifest = JSON.parse(JSON.stringify(manifest))               ;
    const source = JSON.stringify(result.run.source), input = JSON.stringify(result.run.input), runId = result.run.runId;
    const state = result.state, emittedJavaScript = result.compilation?.emitted?.javascript ?? null;
    const artifacts = JSON.parse(JSON.stringify(result.artifacts))                           ;
    return this.#serial(async () => {
      const captured = this.#runs.get(runId);
      if (!captured || source !== JSON.stringify(captured.source) || input !== JSON.stringify(captured.input)) throw new ProjectError('DATA_CORRUPT', 'Run result does not identify the captured project snapshot');
      const run                           = { runId, projectRevision: captured.revision,
        source: captured.source, input: captured.input, packs: captured.packs, state,
        emittedJavaScript, manifest: capturedManifest, artifacts };
      this.#state = await this.store.finalize(this.#state.project.id, this.#state.project.revision, run);
      this.#runs.delete(runId); return this.#state;
    });
  }
  async export()                  { await this.#queue; return this.store.export(this.#state.project.id); }
}
