import StandaloneWorker from './standalone.worker.ts?worker';
import { researchSourceProblem } from './research-policy.js';
import type { ResearchCompilationResult, ResearchSourceSnapshot } from './research-policy.js';
import type { CompilerRequestOptions, CompilerService, CompilerServiceError, CompilerServiceErrorCode, CompilerTimeouts } from './compiler-service.js';
import type { StandaloneWorkerCall, StandaloneWorkerRequest, StandaloneWorkerResponse, StandaloneWorkerSuccess } from './standalone-protocol.js';

export interface StandaloneCompilerOptions {
  readonly container?: HTMLElement;
  readonly sdkDeclarations: string;
  readonly initialSource?: string;
  readonly timeouts?: CompilerTimeouts;
  /** Cancels session startup; compile requests have their own signal. */
  readonly signal?: AbortSignal;
  readonly onSourceChange?: (source: string) => void;
}

export interface StandaloneCompilerService extends CompilerService {
  readonly mode: 'standalone';
  readonly textarea?: HTMLTextAreaElement;
}

const error = (code: CompilerServiceErrorCode, message: string): CompilerServiceError => Object.assign(new Error(message), { code });
let active = false;

function timeoutValue(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > 120000) throw new RangeError('Compiler timeout must be 1..120000 ms');
  return value;
}

/** Dynamically select this adapter for plain/headless mode. It never imports Monaco. */
export async function createStandaloneCompilerService(options: StandaloneCompilerOptions): Promise<StandaloneCompilerService> {
  if (options.signal?.aborted) throw error('COMPILER_CANCELLED', 'Compiler startup was cancelled');
  if (active) throw error('COMPILER_UNAVAILABLE', 'A standalone compiler session is already active');
  const startupMs = timeoutValue(options.timeouts?.startupMs, 20000), compileMs = timeoutValue(options.timeouts?.compileMs, 15000);
  if (!options.sdkDeclarations || options.sdkDeclarations.length > 4 * 1024 * 1024) throw new TypeError('Bounded generated SDK declarations are required');
  if (typeof (options.initialSource ?? '') !== 'string' || (options.initialSource?.length ?? 0) > 262144) throw new RangeError('Editor source exceeds the supported size');
  active = true;
  let worker: Worker | undefined, textarea: HTMLTextAreaElement | undefined, disposed = false;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  const abortStartup = () => {
    stop(error('COMPILER_CANCELLED', 'Compiler startup was cancelled'));
    dispose();
  };
  let rawEditorSource = options.initialSource ?? '', nextId = 1;
  const pending = new Map<number, { resolve(value: StandaloneWorkerSuccess): void; reject(reason: CompilerServiceError): void }>();
  let stop: (reason: CompilerServiceError) => void = () => {};
  const stopped = new Promise<never>((_, reject) => { stop = reject; });
  void stopped.catch(() => {});
  const check = () => { if (disposed) throw error('COMPILER_DISPOSED', 'Compiler session was disposed'); };
  const guarded = async <T>(promise: Promise<T>): Promise<T> => { const value = await Promise.race([promise, stopped]); check(); return value; };
  const onInput = () => { if (textarea) { rawEditorSource = textarea.value; options.onSourceChange?.(rawEditorSource); } };
  const rejectPending = (reason: CompilerServiceError) => { for (const request of pending.values()) request.reject(reason); pending.clear(); };
  const dispose = () => {
    if (disposed) return;
    clearTimeout(startupTimer);
    options.signal?.removeEventListener('abort', abortStartup);
    disposed = true;
    const reason = error('COMPILER_DISPOSED', 'Compiler session was disposed');
    stop(reason); rejectPending(reason);
    textarea?.removeEventListener('input', onInput); textarea?.remove();
    worker?.terminate(); active = false;
  };
  const fail = (reason: CompilerServiceError) => { if (!disposed) { stop(reason); rejectPending(reason); dispose(); } };
  const rpc = (call: StandaloneWorkerCall): Promise<StandaloneWorkerSuccess> => {
    check();
    if (!worker || nextId >= Number.MAX_SAFE_INTEGER) return Promise.reject(error('COMPILER_UNAVAILABLE', 'Standalone Worker is unavailable'));
    const id = nextId++;
    const message = { ...call, id } as StandaloneWorkerRequest;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try { worker!.postMessage(message); }
      catch { pending.delete(id); reject(error('COMPILER_UNAVAILABLE', 'Unable to send compiler Worker request')); }
    });
  };
  options.signal?.addEventListener('abort', abortStartup, { once: true });
  try {
    worker = new StandaloneWorker();
    worker.addEventListener('message', (event: MessageEvent<StandaloneWorkerResponse>) => {
      if (disposed) return;
      const message = event.data;
      if (!message || !Number.isSafeInteger(message.id)) return;
      const request = pending.get(message.id);
      if (!request) return; // Discard stale/unknown responses.
      pending.delete(message.id);
      if (message.kind === 'error') request.reject(error(message.error.code, message.error.message));
      else if (message.kind === 'initialized' || message.kind === 'compiled') request.resolve(message);
      else request.reject(error('COMPILER_UNAVAILABLE', 'Invalid standalone Worker response'));
    });
    worker.addEventListener('error', event => fail(error('COMPILER_UNAVAILABLE', 'Owned standalone Worker failed: ' + String(event.message || 'Worker error').slice(0, 16384))));
    worker.addEventListener('messageerror', () => fail(error('COMPILER_UNAVAILABLE', 'Standalone Worker response could not be cloned')));
    const timeout = new Promise<never>((_, reject) => {
      startupTimer = setTimeout(() => { reject(error('COMPILER_TIMEOUT', 'Standalone compiler startup exceeded its deadline')); dispose(); }, startupMs);
    });
    const ready = await Promise.race([guarded(rpc({ kind: 'initialize', sdkDeclarations: options.sdkDeclarations })), timeout]);
    clearTimeout(startupTimer); options.signal?.removeEventListener('abort', abortStartup); check();
    if (ready.kind !== 'initialized' || ready.compilerVersion !== '5.9.3' || ready.libraryCount < 1 || ready.libraryCount > 100)
      throw error('COMPILER_UNAVAILABLE', 'Actual standalone compiler/library profile does not match the pinned release');
    const version = ready.compilerVersion;
    if (options.container) {
      // No document/element access in the headless path.
      textarea = options.container.ownerDocument.createElement('textarea');
      textarea.value = rawEditorSource; textarea.spellcheck = false;
      textarea.setAttribute('aria-label', 'Research TypeScript source');
      textarea.style.width = '100%'; textarea.style.height = '100%';
      textarea.addEventListener('input', onInput); options.container.append(textarea);
    }
    let queue: Promise<unknown> = Promise.resolve();
    return {
      mode: 'standalone', compilerVersion: version, textarea,
      get disposed() { return disposed; },
      getCompilerVersion: () => version,
      setEditorSource(source) {
        check(); if (typeof source !== 'string' || source.length > 262144) throw new RangeError('Editor source exceeds the supported size');
        rawEditorSource = source; if (textarea) textarea.value = source;
      },
      getSource() { check(); return rawEditorSource; },
      compile(input, requestOptions: CompilerRequestOptions = {}) {
        const snapshot = { ...input };
        if (disposed) return Promise.reject(error('COMPILER_DISPOSED', 'Compiler session was disposed'));
        if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || typeof snapshot.documentId !== 'string' ||
          typeof snapshot.source !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot.hash))
          return Promise.reject(error('SOURCE_SNAPSHOT_INVALID', 'Invalid immutable source snapshot'));
        let cancelled = false, running = false, timer: ReturnType<typeof setTimeout> | undefined;
        let rejectRequest: (reason: CompilerServiceError) => void = () => {};
        const cancellation = new Promise<never>((_, reject) => { rejectRequest = reject; });
        const cancel = (code: 'COMPILER_TIMEOUT' | 'COMPILER_CANCELLED') => {
          if (cancelled) return; cancelled = true;
          rejectRequest(error(code, code === 'COMPILER_TIMEOUT' ? 'Compilation exceeded its deadline' : 'Compilation was cancelled'));
          if (running) dispose();
        };
        const abort = () => cancel('COMPILER_CANCELLED');
        requestOptions.signal?.addEventListener('abort', abort, { once: true });
        if (requestOptions.signal?.aborted) abort();
        timer = setTimeout(() => cancel('COMPILER_TIMEOUT'), compileMs);
        const work = queue.then(async (): Promise<ResearchCompilationResult> => {
          check(); if (cancelled) throw error('COMPILER_CANCELLED', 'Queued compilation was cancelled'); running = true;
          const sourceError = researchSourceProblem(snapshot.source);
          if (sourceError) return { documentId: snapshot.documentId, revision: snapshot.revision, hash: snapshot.hash,
            compilerVersion: version, accepted: false, diagnostics: [{ documentId: snapshot.documentId, revision: snapshot.revision, hash: snapshot.hash,
              fileName: 'research.ts', category: 'resource', severity: 'error', code: 'SOURCE_LIMIT', message: sourceError }] };
          const digest = await guarded(crypto.subtle.digest('SHA-256', new TextEncoder().encode(snapshot.source)));
          const actualHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
          if (actualHash !== snapshot.hash) throw error('SOURCE_HASH_MISMATCH', 'Snapshot hash does not match its exact source');
          const response = await guarded(rpc({ kind: 'compile', snapshot }));
          if (response.kind !== 'compiled') throw error('COMPILER_UNAVAILABLE', 'Unexpected standalone compilation response');
          const result = response.result;
          if (result.documentId !== snapshot.documentId || result.revision !== snapshot.revision || result.hash !== snapshot.hash || result.compilerVersion !== version)
            throw error('COMPILER_UNAVAILABLE', 'Stale compiler response does not identify this snapshot');
          for (const diagnostic of result.diagnostics) {
            if (diagnostic.documentId !== snapshot.documentId || diagnostic.revision !== snapshot.revision || diagnostic.hash !== snapshot.hash)
              throw error('COMPILER_UNAVAILABLE', 'Compiler diagnostic does not identify this snapshot');
          }
          if (result.accepted) {
            if (!result.emitted || result.emitted.javascript.length > 4 * 1024 * 1024 || result.emitted.sourceMap.length > 4 * 1024 * 1024)
              throw error('COMPILER_UNAVAILABLE', 'Missing or oversized standalone emission');
            const map = JSON.parse(result.emitted.sourceMap) as { sourcesContent?: unknown[] };
            if (map.sourcesContent?.length !== 1 || map.sourcesContent[0] !== snapshot.source || result.emitted.javascript.includes('\r'))
              throw error('COMPILER_UNAVAILABLE', 'Emission/source map did not preserve the exact checked snapshot and LF contract');
          } else if (result.emitted) throw error('COMPILER_UNAVAILABLE', 'Standalone compiler emitted code for a failing snapshot');
          check(); if (cancelled) throw error('COMPILER_CANCELLED', 'Compilation was cancelled');
          return result;
        });
        queue = work.then(() => undefined, () => undefined);
        return Promise.race([work, cancellation, stopped]).finally(() => {
          running = false; clearTimeout(timer); requestOptions.signal?.removeEventListener('abort', abort);
        });
      },
      dispose,
    };
  } catch (failure) { clearTimeout(startupTimer); dispose(); throw failure; }
}
