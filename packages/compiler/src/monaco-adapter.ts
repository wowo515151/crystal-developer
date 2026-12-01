import * as monaco from 'monaco-editor/editor';
// Register editor services before creating any model, including recreated sessions.
// Language definitions/features remain limited to the separately selected TypeScript entries.
import 'monaco-editor/features/register.all';
import 'monaco-editor/languages/definitions/typescript/register';
import { getTypeScriptWorker, typescriptDefaults, typescriptVersion, type CompilerOptions as MonacoWorkerOptions } from 'monaco-editor/languages/features/typescript/register';
import TypeScriptWorker from 'monaco-editor/languages/features/typescript/ts.worker?worker';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import policyWorkerUrl from './monaco-policy-extension.ts?worker&url';
import { researchCompilerSettings, researchSignatureCheck, researchSourceProblem, researchVirtualFiles } from './research-policy.js';
import type { ResearchCompilationResult, ResearchDiagnostic, ResearchPosition, ResearchSourceSnapshot } from './research-policy.js';
import type { CompilerRequestOptions, CompilerService, CompilerServiceError, CompilerServiceErrorCode, CompilerTimeouts } from './compiler-service.js';
import type { MonacoPolicyInspection } from './monaco-policy-extension.js';

export interface MonacoCompilerOptions {
  readonly container: HTMLElement;
  readonly sdkDeclarations: string;
  readonly initialSource?: string;
  readonly timeouts?: CompilerTimeouts;
  /** Cancels session startup; compile requests have their own signal. */
  readonly signal?: AbortSignal;
  readonly onSourceChange?: (source: string) => void;
}

export interface MonacoCompilerService extends CompilerService {
  readonly mode: 'monaco';
  readonly model: monaco.editor.ITextModel;
  readonly editor: monaco.editor.IStandaloneCodeEditor;
}

interface WorkerDiagnostic {
  readonly code: number;
  readonly category: number;
  readonly start?: number;
  readonly length?: number;
  readonly messageText?: string | { readonly messageText: string; readonly next?: readonly WorkerDiagnostic['messageText'][] };
}

interface PolicyWorker {
  getCompilerVersion(): Promise<string>;
  getResearchCompilerOptions(): Promise<Record<string, unknown>>;
  inspectResearchSource(snapshot: ResearchSourceSnapshot): Promise<MonacoPolicyInspection>;
  getSyntacticDiagnostics(fileName: string): Promise<readonly WorkerDiagnostic[]>;
  getSemanticDiagnostics(fileName: string): Promise<readonly WorkerDiagnostic[]>;
  getCompilerOptionsDiagnostics(fileName: string): Promise<readonly WorkerDiagnostic[]>;
  getEmitOutput(fileName: string): Promise<{ readonly emitSkipped: boolean; readonly outputFiles: readonly { name: string; text: string }[] }>;
}

interface MonacoEnvironment {
  getWorker(moduleId: string, label: string): Worker;
}
interface EnvironmentGlobal { MonacoEnvironment?: MonacoEnvironment }

let active = false;
const snapshotRoot = 'file:///study-snapshot';
const snapshotName = snapshotRoot + researchVirtualFiles.research;
const signatureName = snapshotRoot + researchVirtualFiles.signature;
const sdkName = 'file://' + researchVirtualFiles.sdk;
const error = (code: CompilerServiceErrorCode, message: string): CompilerServiceError => Object.assign(new Error(message), { code });
const pause = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));

function timeoutValue(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > 120000) throw new RangeError('Compiler timeout must be 1..120000 ms');
  return value;
}

function position(source: string, offset: number): ResearchPosition {
  const bounded = Math.min(source.length, Math.max(0, offset));
  let line = 1, column = 1;
  for (let index = 0; index < bounded; index++) {
    const unit = source.charCodeAt(index);
    if (unit === 13) { line++; column = 1; if (source.charCodeAt(index + 1) === 10 && index + 1 < bounded) index++; }
    else if (unit === 10 || unit === 0x2028 || unit === 0x2029) { line++; column = 1; }
    else column++;
  }
  return { offset: bounded, line, column };
}

function flatten(message: WorkerDiagnostic['messageText']): string {
  if (typeof message === 'string') return message;
  if (!message) return '';
  return message.messageText + (message.next ?? []).map(next => '\n' + flatten(next)).join('');
}

/** Load this module only after selecting Monaco mode. No standalone TypeScript is imported. */
export async function createMonacoCompilerService(options: MonacoCompilerOptions): Promise<MonacoCompilerService> {
  if (options.signal?.aborted) throw error('COMPILER_CANCELLED', 'Compiler startup was cancelled');
  if (active) throw error('COMPILER_UNAVAILABLE', 'A Monaco compiler session is already active');
  const startupMs = timeoutValue(options.timeouts?.startupMs, 20000);
  const compileMs = timeoutValue(options.timeouts?.compileMs, 15000);
  if (!options.sdkDeclarations || options.sdkDeclarations.length > 4 * 1024 * 1024) throw new TypeError('Bounded generated SDK declarations are required');
  active = true;
  const workers = new Set<Worker>();
  const global = globalThis as unknown as EnvironmentGlobal;
  const oldEnvironment = global.MonacoEnvironment;
  const oldOptions = typescriptDefaults.getCompilerOptions();
  const oldWorkerOptions = typescriptDefaults.workerOptions;
  const oldMode = typescriptDefaults.modeConfiguration;
  const oldDiagnostics = typescriptDefaults.getDiagnosticsOptions();
  const oldEager = typescriptDefaults.getEagerModelSync();
  const ownedLibs = new Set<monaco.IDisposable>();
  let model: monaco.editor.ITextModel | undefined, editor: monaco.editor.IStandaloneCodeEditor | undefined;
  let editorListener: monaco.IDisposable | undefined;
  let disposed = false, rawEditorSource = options.initialSource ?? '', changingModel = false;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  const abortStartup = () => {
    stop(error('COMPILER_CANCELLED', 'Compiler startup was cancelled'));
    dispose();
  };
  let stop: (reason: CompilerServiceError) => void = () => {};
  const stopped = new Promise<never>((_, reject) => { stop = reject; });
  // A disposal before the next RPC must not produce an unhandled rejection.
  void stopped.catch(() => {});
  const check = () => { if (disposed) throw error('COMPILER_DISPOSED', 'Compiler session was disposed'); };
  const guarded = async <T>(pending: Promise<T>): Promise<T> => { const result = await Promise.race([pending, stopped]); check(); return result; };

  const dispose = () => {
    if (disposed) return;
    clearTimeout(startupTimer);
    options.signal?.removeEventListener('abort', abortStartup);
    disposed = true; stop(error('COMPILER_DISPOSED', 'Compiler session was disposed'));
    editorListener?.dispose(); editor?.dispose(); model?.dispose();
    for (const lib of ownedLibs) lib.dispose(); ownedLibs.clear();
    // Public defaults changes stop Monaco's worker manager before owned Workers terminate.
    typescriptDefaults.setWorkerOptions(oldWorkerOptions);
    typescriptDefaults.setCompilerOptions(oldOptions);
    typescriptDefaults.setDiagnosticsOptions(oldDiagnostics);
    typescriptDefaults.setModeConfiguration(oldMode);
    typescriptDefaults.setEagerModelSync(oldEager);
    for (const worker of workers) worker.terminate(); workers.clear();
    if (global.MonacoEnvironment === environment) global.MonacoEnvironment = oldEnvironment;
    active = false;
  };
  const environment: MonacoEnvironment = {
    getWorker(_moduleId, label) {
      check();
      if (label !== 'typescript' && label !== 'javascript' && label !== 'editorWorkerService')
        throw error('COMPILER_UNAVAILABLE', 'Unconfigured editor language worker: ' + label);
      const worker = label === 'typescript' || label === 'javascript' ? new TypeScriptWorker() : new EditorWorker();
      worker.addEventListener('error', event => {
        if (disposed) return;
        // Surface the concrete initialization failure through the pending RPC
        // race instead of waiting for the generic startup/compile deadline.
        stop(error('COMPILER_UNAVAILABLE', 'Owned Monaco Worker failed: ' + String(event.message || 'Worker error').slice(0, 16384)));
        dispose();
      });
      workers.add(worker); return worker;
    },
  };
  options.signal?.addEventListener('abort', abortStartup, { once: true });
  try {
    global.MonacoEnvironment = environment;
    typescriptDefaults.setWorkerOptions({ customWorkerPath: new URL(policyWorkerUrl, location.href).href });
    // Monaco declares its own target enum. The actual selected parser verifies
    // ES2022=9 at startup; the browser corpus checks that target's semantics.
    typescriptDefaults.setCompilerOptions({ ...researchCompilerSettings,
      target: researchCompilerSettings.target as MonacoWorkerOptions['target'],
      lib: ['lib.es2022.d.ts'], types: [], typeRoots: [], allowNonTsExtensions: true });
    typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: false, noSyntaxValidation: false });
    typescriptDefaults.setEagerModelSync(false);
    // Never mirror an unchecked editor model into the frozen compilation program.
    // Later UI completion/hover providers must explicitly query checked snapshots.
    typescriptDefaults.setModeConfiguration({ completionItems: false, hovers: false, documentSymbols: false,
      definitions: false, references: false, documentHighlights: false, rename: false, diagnostics: false,
      documentRangeFormattingEdits: false, signatureHelp: false, onTypeFormattingEdits: false,
      inlayHints: false, codeActions: false });
    ownedLibs.add(typescriptDefaults.addExtraLib(options.sdkDeclarations, sdkName));
    model = monaco.editor.createModel(rawEditorSource, 'typescript', monaco.Uri.parse('file:///editor/research-editor.ts'));
    editor = monaco.editor.create(options.container, { model, minimap: { enabled: false }, automaticLayout: false, fontSize: 14 });
    editorListener = model.onDidChangeContent(() => {
      if (!changingModel && model) { rawEditorSource = model.getValue(); options.onSourceChange?.(rawEditorSource); }
    });
    const deadline = performance.now() + startupMs;
    const startup = async () => {
      let factory: Awaited<ReturnType<typeof getTypeScriptWorker>> | undefined;
      while (!factory) {
        check();
        try { factory = await guarded(getTypeScriptWorker()); }
        catch (failure) {
          if (disposed || String(failure) !== 'TypeScript not registered!' || performance.now() >= deadline) throw failure;
          await guarded(pause(25));
        }
      }
      // No editor model URI is passed to withSyncedResources.
      const worker = await guarded(factory(monaco.Uri.parse(snapshotName))) as unknown as PolicyWorker;
      const version = await guarded(worker.getCompilerVersion());
      const workerOptions = await guarded(worker.getResearchCompilerOptions());
      if (version !== '5.9.3' || version !== typescriptVersion || workerOptions.target !== 9 || workerOptions.module !== 99 || workerOptions.strict !== true)
        throw error('COMPILER_UNAVAILABLE', 'Actual Monaco factory compiler/options do not match the pinned research compiler');
      return { worker, version };
    };
    const timeout = new Promise<never>((_, reject) => {
      startupTimer = setTimeout(() => { reject(error('COMPILER_TIMEOUT', 'Monaco compiler startup exceeded its deadline')); dispose(); }, startupMs);
    });
    const { worker, version } = await Promise.race([startup(), timeout]);
    clearTimeout(startupTimer); options.signal?.removeEventListener('abort', abortStartup); check();
    const liveModel = model, liveEditor = editor;
    let queue: Promise<unknown> = Promise.resolve();
    const service: MonacoCompilerService = {
      mode: 'monaco', compilerVersion: version, model: liveModel, editor: liveEditor,
      get disposed() { return disposed; },
      getCompilerVersion: () => version,
      setEditorSource(source) {
        check(); if (typeof source !== 'string' || source.length > 262144) throw new RangeError('Editor source exceeds the supported size');
        rawEditorSource = source; changingModel = true;
        try { liveModel.setValue(source); } finally { changingModel = false; }
      },
      getSource() { check(); return rawEditorSource; },
      compile(input, requestOptions: CompilerRequestOptions = {}) {
        const snapshot = { ...input };
        if (disposed) return Promise.reject(error('COMPILER_DISPOSED', 'Compiler session was disposed'));
        if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || typeof snapshot.documentId !== 'string' ||
          typeof snapshot.source !== 'string' || !/^[a-f0-9]{64}$/.test(snapshot.hash))
          return Promise.reject(error('SOURCE_SNAPSHOT_INVALID', 'Invalid immutable source snapshot'));
        let cancelled = false, running = false, timer: ReturnType<typeof setTimeout> | undefined;
        let rejectRequest: (reason: unknown) => void = () => {};
        const cancelledRequest = new Promise<never>((_, reject) => { rejectRequest = reject; });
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
          const policy = await guarded(worker.inspectResearchSource(snapshot));
          if (policy.hash !== snapshot.hash || policy.revision !== snapshot.revision || policy.documentId !== snapshot.documentId)
            throw error('COMPILER_UNAVAILABLE', 'Stale policy response does not identify this snapshot');
          if (!policy.accepted) return { ...policy, compilerVersion: version };
          const sourceLib = typescriptDefaults.addExtraLib(snapshot.source, snapshotName);
          const helperLib = typescriptDefaults.addExtraLib(researchSignatureCheck, signatureName);
          ownedLibs.add(sourceLib); ownedLibs.add(helperLib);
          try {
            // Public defaults coalesce extra-lib notifications into the next task.
            // Let that update reach the same Worker before requesting diagnostics.
            await guarded(pause(0));
            const diagnostics: ResearchDiagnostic[] = [];
            const collect = async (fileName: string, category: 'syntax' | 'type', kind: 'syntax' | 'semantic' | 'options') => {
              const values = await guarded(kind === 'syntax' ? worker.getSyntacticDiagnostics(fileName)
                : kind === 'semantic' ? worker.getSemanticDiagnostics(fileName) : worker.getCompilerOptionsDiagnostics(fileName));
              const helper = fileName === signatureName;
              for (const item of values) {
                const start = helper ? policy.entry?.start : item.start;
                const end = helper ? policy.entry?.end : start === undefined ? undefined : start + (item.length ?? 0);
                diagnostics.push({ documentId: snapshot.documentId, revision: snapshot.revision, hash: snapshot.hash,
                  category, severity: item.category === 1 ? 'error' : item.category === 0 ? 'warning' : 'info',
                  code: helper ? 'ENTRY_SIGNATURE' : item.code,
                  message: ((helper ? 'Entrypoint must accept StudyContext exactly and return Promise<void>. ' : '') + flatten(item.messageText)).slice(0, 4096),
                  fileName: fileName === sdkName ? 'crystal-sdk.d.ts' : 'research.ts',
                  ...(fileName !== sdkName && start !== undefined ? { start: position(snapshot.source, start), end: position(snapshot.source, end ?? start) } : {}) });
              }
            };
            await collect(snapshotName, 'syntax', 'syntax'); await collect(signatureName, 'syntax', 'syntax');
            await collect(snapshotName, 'type', 'options'); await collect(snapshotName, 'type', 'semantic');
            await collect(signatureName, 'type', 'semantic'); await collect(sdkName, 'type', 'semantic');
            const base = { documentId: snapshot.documentId, revision: snapshot.revision, hash: snapshot.hash,
              compilerVersion: version, diagnostics: diagnostics.slice(0, 200) };
            if (diagnostics.some(item => item.severity === 'error')) return { ...base, accepted: false };
            const emission = await guarded(worker.getEmitOutput(snapshotName));
            const javascript = emission.outputFiles.find(file => file.name.endsWith('/research.js'))?.text;
            const sourceMap = emission.outputFiles.find(file => file.name.endsWith('/research.js.map'))?.text;
            if (emission.emitSkipped || javascript === undefined || sourceMap === undefined) throw error('COMPILER_UNAVAILABLE', 'Public Monaco worker did not emit the checked research source');
            const map = JSON.parse(sourceMap) as { sourcesContent?: unknown[] };
            if (map.sourcesContent?.length !== 1 || map.sourcesContent[0] !== snapshot.source || javascript.includes('\r'))
              throw error('COMPILER_UNAVAILABLE', 'Emission/source map did not preserve the exact checked snapshot and LF contract');
            check(); if (cancelled) throw error('COMPILER_CANCELLED', 'Compilation was cancelled');
            return { ...base, accepted: true, emitted: { javascript, sourceMap } };
          } finally {
            sourceLib.dispose(); helperLib.dispose(); ownedLibs.delete(sourceLib); ownedLibs.delete(helperLib);
          }
        });
        queue = work.then(() => undefined, () => undefined);
        return Promise.race([work, cancelledRequest, stopped]).finally(() => {
          running = false; clearTimeout(timer); requestOptions.signal?.removeEventListener('abort', abort);
        });
      },
      dispose,
    };
    return service;
  } catch (failure) { clearTimeout(startupTimer); dispose(); throw failure; }
}
