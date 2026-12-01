import type { WorkbenchSession } from '../../apps/headless/src/workbench-session.ts';
import type { RunBudget } from '../../packages/contracts/generated/dtos.js';

declare global { interface Window { crystalWorkbench?: WorkbenchSession; runtimeBoundaryProbe: ReturnType<typeof installBoundaryInstrumentation> } }

/** Serialized by Playwright before app startup; contains no imported runtime dependencies. */
export function installBoundaryInstrumentation() {
  type Kind = 'compiler' | 'runtime' | 'editor' | 'other';
  type Record = { id: number; kind: Kind; terminated: boolean; listeners: number; pending: Map<string, string>; runId?: string };
  const records = new Map<number, Record>(); let next = 0, created = 0, terminated = 0, listenerAdds = 0, listenerRemoves = 0;
  let compilerCompilePosts = 0, runtimeExecutePosts = 0, peakPending = 0, viewAcknowledgments = 0, lateIncoming = 0, postAfterTerminate = 0;
  let lastViewArtifact: { id: string; runId: string } | undefined;
  const kinds = { compiler: { created: 0, terminated: 0 }, runtime: { created: 0, terminated: 0 }, editor: { created: 0, terminated: 0 }, other: { created: 0, terminated: 0 } };
  const OriginalWorker = globalThis.Worker;
  globalThis.Worker = new Proxy(OriginalWorker, { construct(target, args) {
    const worker = Reflect.construct(target, args) as Worker, url = String(args[0]);
    const kind: Kind = /standalone\.worker|\/ts\.worker/.test(url) ? 'compiler' : /r0-runtime\.worker|\/runtime\.worker/.test(url) ? 'runtime' : /editor\.worker/.test(url) ? 'editor' : 'other';
    const record: Record = { id: ++next, kind, terminated: false, listeners: 0, pending: new Map() };
    records.set(record.id, record); created++; kinds[kind].created++;
    const stop = worker.terminate.bind(worker), post = worker.postMessage.bind(worker), add = worker.addEventListener.bind(worker), remove = worker.removeEventListener.bind(worker);
    // Metadata only: never retain Worker objects, native tokens, arguments or source strings.
    add('message', (event: MessageEvent) => {
      if (record.terminated) lateIncoming++;
      const message = event.data;
      if (kind === 'runtime' && message?.type === 'bridge-request' && typeof message.request?.requestId === 'string') {
        record.pending.set(message.request.requestId, typeof message.request.method === 'string' ? message.request.method : '');
        peakPending = Math.max(peakPending, record.pending.size);
      }
    });
    worker.terminate = () => {
      if (!record.terminated) { record.terminated = true; terminated++; kinds[kind].terminated++; record.pending.clear(); records.delete(record.id); }
      stop();
    };
    worker.postMessage = ((message: unknown, transfer?: Transferable[] | StructuredSerializeOptions) => {
      if (record.terminated) postAfterTerminate++;
      const data = message as { kind?: string; type?: string; request?: { runId?: string }; response?: { requestId?: string; ok?: boolean; value?: { descriptorArtifactId?: string } } };
      if (kind === 'compiler' && data?.kind === 'compile') compilerCompilePosts++;
      if (kind === 'runtime' && data?.type === 'execute') { runtimeExecutePosts++; record.runId = data.request?.runId; }
      if (kind === 'runtime' && data?.type === 'bridge-response' && typeof data.response?.requestId === 'string') {
        if (data.response.ok && record.pending.get(data.response.requestId) === 'view.table') {
          viewAcknowledgments++;
          if (record.runId && typeof data.response.value?.descriptorArtifactId === 'string') lastViewArtifact = { id: data.response.value.descriptorArtifactId, runId: record.runId };
        }
        record.pending.delete(data.response.requestId);
      }
      if (Array.isArray(transfer)) post(message, transfer); else post(message, transfer);
    }) as Worker['postMessage'];
    worker.addEventListener = ((...values: Parameters<Worker['addEventListener']>) => { listenerAdds++; record.listeners++; add(...values); }) as Worker['addEventListener'];
    worker.removeEventListener = ((...values: Parameters<Worker['removeEventListener']>) => { listenerRemoves++; record.listeners = Math.max(0, record.listeners - 1); remove(...values); }) as Worker['removeEventListener'];
    return worker;
  } });

  const contextRefs = new Map<number, { kind: 'dom' | 'offscreen'; canvas: WeakRef<HTMLCanvasElement | OffscreenCanvas>; context: WeakRef<WebGLRenderingContext | WebGL2RenderingContext> }>();
  const contextIds = new WeakMap<object, number>(); let nextContext = 0;
  const registerContext = (kind: 'dom' | 'offscreen', canvas: HTMLCanvasElement | OffscreenCanvas, id: unknown, context: unknown) => {
    if ((id === 'webgl' || id === 'webgl2' || id === 'experimental-webgl') && context && typeof context === 'object' && 'isContextLost' in context && !contextIds.has(context)) {
      const identity = ++nextContext; contextIds.set(context, identity);
      contextRefs.set(identity, { kind, canvas: new WeakRef(canvas), context: new WeakRef(context as WebGLRenderingContext) });
    }
  };
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<HTMLCanvasElement['getContext']>) {
    const context = Reflect.apply(getContext, this, args) as RenderingContext | null;
    registerContext('dom', this, args[0], context);
    return context;
  } as HTMLCanvasElement['getContext'];
  const offscreenGetContext = typeof OffscreenCanvas === 'undefined' ? undefined : OffscreenCanvas.prototype.getContext;
  if (offscreenGetContext) {
    OffscreenCanvas.prototype.getContext = function (this: OffscreenCanvas, ...args: Parameters<OffscreenCanvas['getContext']>) {
      const context = Reflect.apply(offscreenGetContext, this, args);
      registerContext('offscreen', this, args[0], context); return context;
    } as OffscreenCanvas['getContext'];
  }
  const rendererContexts = () => [...contextRefs].map(([id, item]) => {
    const canvas = item.canvas.deref(), context = item.context.deref();
    const domCanvas = item.kind === 'dom' && canvas instanceof HTMLCanvasElement ? canvas : undefined;
    return { id, kind: item.kind, collected: !context, lost: context?.isContextLost() ?? null,
      connected: domCanvas ? domCanvas.isConnected : null, renderer: domCanvas ? Boolean(domCanvas.closest('[data-testid="crystal-view"]')) : null };
  });
  const metrics = () => ({ created, terminated, live: records.size, kinds: JSON.parse(JSON.stringify(kinds)) as typeof kinds,
    liveWorkerListenerRegistrations: [...records.values()].reduce((sum, item) => sum + item.listeners, 0), listenerAdds, listenerRemoves,
    compilerCompilePosts, runtimeExecutePosts, peakPending, viewAcknowledgments, lateIncoming, postAfterTerminate,
    rendererContexts: rendererContexts(), connectedCanvases: document.querySelectorAll('canvas').length,
    performanceMemoryAvailable: typeof Reflect.get(performance, 'memory') === 'object' });
  const session = () => { if (!window.crystalWorkbench) throw new Error('Workbench is not ready'); return window.crystalWorkbench; };
  const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(value => value.toString(16).padStart(2, '0')).join('');
  const summarize = async () => {
    const workbench = session(), result = workbench.latestResult;
    if (!result) throw new Error('Workbench did not retain a result');
    const artifacts = [];
    for (const summary of workbench.snapshot.artifacts) {
      const stored = await workbench.readArtifact(summary.id);
      artifacts.push({ id: summary.id, runId: summary.runId, name: summary.name, kind: summary.kind, bytes: summary.bytes,
        hash: summary.hash, status: summary.status, storedStatus: stored.summary.status, sourceHash: stored.source.hash,
        inspectedValueHash: await sha(JSON.stringify(stored.value)) });
    }
    return { state: result.state, snapshotState: workbench.snapshot.state, runId: result.run.runId, sourceHash: result.run.source.hash,
      revision: result.run.source.revision, busy: workbench.snapshot.busy, durability: workbench.snapshot.durability,
      failure: result.failure, runtimeState: result.runtime?.state, runtimeError: result.runtime?.error, runtimeStats: result.runtime?.stats,
      bridge: result.runtime?.bridge, cleanup: result.cleanup, artifacts,
      views: workbench.snapshot.views.map(value => ({ ...value })), logs: workbench.snapshot.logs.length,
      logEvents: result.events.filter(event => event.type === 'log').length,
      terminalEvents: result.events.filter(event => event.type === 'state' && ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(String((event.payload as { state?: string }).state))).length,
      eventsNumbered: result.events.every((event, index) => event.sequence === index + 1 && event.runId === result.run.runId),
      phases: result.events.filter(event => event.type === 'state').map(event => (event.payload as { state: string }).state),
      diagnostics: workbench.snapshot.diagnostics.map(value => ({ code: value.code, severity: value.severity, message: value.message.slice(0, 512) })),
      compilation: result.compilation ? { accepted: result.compilation.accepted, version: result.compilation.compilerVersion,
        ...(result.compilation.emitted ? { javascriptHash: await sha(result.compilation.emitted.javascript), sourceMapHash: await sha(result.compilation.emitted.sourceMap) } : {}) } : null };
  };
  const waitFor = async (condition: () => boolean, limit: number) => {
    const end = performance.now() + limit;
    while (!condition()) { if (performance.now() >= end) throw new Error('Bounded workbench condition timed out'); await new Promise(resolve => setTimeout(resolve, 5)); }
  };
  const probe = {
    metrics,
    async run(options: { source: string; budget?: Partial<RunBudget> }) {
      const before = metrics(), started = performance.now(); session().setSource(options.source);
      await session().run({ budget: { compileTimeMs: 5000, wallTimeMs: 5000, ...options.budget } });
      return { ...await summarize(), elapsedMs: performance.now() - started, workersBefore: before, workersAfter: metrics() };
    },
    async cancel(source: string) {
      const before = metrics(), started = performance.now(); session().setSource(source); const pending = session().run({ budget: { compileTimeMs: 5000, wallTimeMs: 5000 } });
      await waitFor(() => session().snapshot.state === 'running' || !session().snapshot.busy, 10000);
      if (session().snapshot.state !== 'running') throw new Error('Cancellation fixture did not enter the VM');
      const stopping = performance.now(); await session().stop(); await pending;
      return { ...await summarize(), stopElapsedMs: performance.now() - stopping, elapsedMs: performance.now() - started, workersBefore: before, workersAfter: metrics() };
    },
    async replace(oldSource: string, nextSource: string) {
      const beforeViews = viewAcknowledgments; session().setSource(oldSource); const old = session().run({ budget: { compileTimeMs: 5000, wallTimeMs: 5000 } });
      await waitFor(() => viewAcknowledgments > beforeViews, 10000);
      const oldRunId = session().snapshot.runId, oldArtifact = lastViewArtifact;
      session().setSource(nextSource); const next = session().run({ budget: { compileTimeMs: 5000, wallTimeMs: 5000 } });
      await Promise.all([old, next]); const result = await summarize();
      const retained = oldArtifact ? await session().readArtifact(oldArtifact.id) : undefined;
      const identity = JSON.stringify({ runId: session().snapshot.runId, views: session().snapshot.views, artifacts: session().snapshot.artifacts });
      await new Promise(resolve => setTimeout(resolve, 100));
      return { ...result, oldRunId, retainedOldArtifact: retained ? { id: retained.summary.id, runId: retained.summary.runId, status: retained.summary.status, sourceHash: retained.source.hash } : null,
        lateViewsUnchanged: identity === JSON.stringify({ runId: session().snapshot.runId, views: session().snapshot.views, artifacts: session().snapshot.artifacts }), workersAfter: metrics() };
    },
    async read(id: string) { const value = await session().readArtifact(id); return { id, runId: value.summary.runId, status: value.summary.status, hash: value.summary.hash, sourceHash: value.source.hash }; },
    async dispose() { await session().dispose(); return metrics(); },
    restore() {
      globalThis.Worker = OriginalWorker; HTMLCanvasElement.prototype.getContext = getContext;
      if (offscreenGetContext) OffscreenCanvas.prototype.getContext = offscreenGetContext;
      return globalThis.Worker === OriginalWorker && HTMLCanvasElement.prototype.getContext === getContext &&
        (!offscreenGetContext || OffscreenCanvas.prototype.getContext === offscreenGetContext);
    },
  };
  window.runtimeBoundaryProbe = probe; return probe;
}
