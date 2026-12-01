import sdkDeclarations from '../packages/sdk/generated/crystal.d.ts?raw';
import type { CompilerService } from '../packages/compiler/src/compiler-service';
import type { ResearchSourceSnapshot } from '../packages/compiler/src/research-policy';

let service: CompilerService | undefined;
let revision = 0;
const mode = new URLSearchParams(location.search).get('mode') ?? 'monaco';
async function createSelected(signal?: AbortSignal): Promise<CompilerService> {
  if (mode === 'monaco') {
    const { createMonacoCompilerService } = await import('../packages/compiler/src/monaco-adapter');
    return createMonacoCompilerService({ container: document.querySelector('#editor') as HTMLElement, sdkDeclarations, signal });
  }
  if (mode === 'standalone' || mode === 'headless') {
    const { createStandaloneCompilerService } = await import('../packages/compiler/src/standalone-adapter');
    return createStandaloneCompilerService({ ...(mode === 'standalone' ? { container: document.querySelector('#editor') as HTMLElement } : {}), sdkDeclarations, signal });
  }
  throw new Error('Unknown compiler mode');
}
async function hash(text: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function publicState() {
  if (mode !== 'monaco') return undefined;
  const [monaco, { typescriptDefaults: defaults }] = await Promise.all([
    import('monaco-editor/editor/editor.api'), import('monaco-editor/languages/features/typescript/register'),
  ]);
  return { models: monaco.editor.getModels().map(model => model.uri.toString()).sort(),
    compilerOptions: JSON.stringify(defaults.getCompilerOptions()), workerOptions: JSON.stringify(defaults.workerOptions),
    modeConfiguration: JSON.stringify(defaults.modeConfiguration), diagnostics: JSON.stringify(defaults.getDiagnosticsOptions()),
    eager: defaults.getEagerModelSync(), extraLibs: Object.keys(defaults.getExtraLibs()).sort() };
}
interface StartupObservation {
  mode: string;
  preaborted?: { rejected: boolean; code: string; created: number; terminated: number };
  activeAbort?: { rejected: boolean; code: string; created: number; terminated: number; triggeredByCompilerConstruction: boolean; workerUrls: string[]; editorNodesRestored: boolean; publicDefaultsRestored: boolean; environmentRestored: boolean };
  recovery?: { accepted: boolean; compilerVersion: string; hash: string; revision: number; diagnostics: number; javascriptHash?: string; sourceMapHash?: string; created: number; terminated: number; editorNodesRestored: boolean; publicDefaultsRestored: boolean; environmentRestored: boolean };
  failure?: string;
  restoredWorkerConstructor?: boolean;
}
const probe = {
  ready: false,
  error: '',
  compilerVersion: '',
  async snapshot(source: string, selectedRevision = ++revision): Promise<ResearchSourceSnapshot> {
    const bytes = new TextEncoder().encode(source);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
    return { documentId: 'document:browser-compiler', revision: selectedRevision, hash, source };
  },
  async compile(source: string, selectedRevision?: number) {
    if (!service) throw new Error('Compiler not ready');
    const compiler = service;
    return compiler.compile(await probe.snapshot(source, selectedRevision));
  },
  async compileSnapshot(snapshot: ResearchSourceSnapshot) {
    if (!service) throw new Error('Compiler not ready');
    return service.compile(snapshot);
  },
  setEditorSource(source: string) {
    if (!service) throw new Error('Compiler not ready');
    service.setEditorSource(source);
  },
  dispose() { service?.dispose(); service = undefined; probe.ready = false; },
  async startupAbort(): Promise<StartupObservation> {
    probe.dispose();
    const observation: StartupObservation = { mode };
    const container = document.querySelector('#editor') as HTMLElement;
    const editorNodes = () => container.querySelectorAll('.monaco-editor, textarea').length;
    const originalNodes = editorNodes(), originalPublic = JSON.stringify(await publicState());
    const global = globalThis as unknown as { MonacoEnvironment?: unknown };
    const originalEnvironment = global.MonacoEnvironment;
    const OriginalWorker = globalThis.Worker;
    const created = new Set<Worker>(), terminated = new Set<Worker>();
    const urls = new Map<Worker, string>();
    const abort = new AbortController(); let abortOnConstruction = false, triggered = false;
    const InstrumentedWorker = new Proxy(OriginalWorker, { construct(target, args) {
      const worker = Reflect.construct(target, args) as Worker;
      created.add(worker); urls.set(worker, String(args[0]).slice(0, 500));
      const terminate = worker.terminate.bind(worker);
      worker.terminate = () => { terminated.add(worker); terminate(); };
      const compilerWorker = mode === 'monaco' ? String(args[0]).includes('ts.worker') : String(args[0]).includes('standalone.worker');
      if (abortOnConstruction && compilerWorker && !triggered) { triggered = true; queueMicrotask(() => abort.abort()); }
      return worker;
    } });
    const code = (error: unknown) => error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    let recovery: CompilerService | undefined;
    globalThis.Worker = InstrumentedWorker;
    try {
      const preabort = new AbortController(); preabort.abort();
      let preCode = '', preRejected = false;
      try { const unexpected = await createSelected(preabort.signal); unexpected.dispose(); }
      catch (error) { preRejected = true; preCode = code(error); }
      observation.preaborted = { rejected: preRejected, code: preCode, created: created.size, terminated: terminated.size };
      abortOnConstruction = true;
      let cancelled = false, cancelledCode = '';
      try { const unexpected = await createSelected(abort.signal); unexpected.dispose(); }
      catch (error) { cancelled = true; cancelledCode = code(error); }
      abortOnConstruction = false;
      observation.activeAbort = { rejected: cancelled, code: cancelledCode, created: created.size, terminated: terminated.size,
        triggeredByCompilerConstruction: triggered, workerUrls: [...urls.values()], editorNodesRestored: editorNodes() === originalNodes,
        publicDefaultsRestored: JSON.stringify(await publicState()) === originalPublic, environmentRestored: global.MonacoEnvironment === originalEnvironment };
      const priorCreated = created.size, priorTerminated = terminated.size;
      recovery = await createSelected();
      const source = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> { const value: number = ctx.random(); await ctx.output.json({ name: "startup-recovery", value }); }';
      const snapshot = await probe.snapshot(source, 1000);
      const result = await recovery.compile(snapshot);
      recovery.dispose(); recovery = undefined;
      observation.recovery = { accepted: result.accepted, compilerVersion: result.compilerVersion, hash: result.hash, revision: result.revision,
        diagnostics: result.diagnostics.length,
        ...(result.emitted ? { javascriptHash: await hash(result.emitted.javascript), sourceMapHash: await hash(result.emitted.sourceMap) } : {}),
        created: created.size - priorCreated, terminated: terminated.size - priorTerminated,
        editorNodesRestored: editorNodes() === originalNodes, publicDefaultsRestored: JSON.stringify(await publicState()) === originalPublic,
        environmentRestored: global.MonacoEnvironment === originalEnvironment };
    } catch (error) { observation.failure = (error instanceof Error ? error.message : String(error)).slice(0, 4096); }
    finally {
      recovery?.dispose(); globalThis.Worker = OriginalWorker;
      observation.restoredWorkerConstructor = globalThis.Worker === OriginalWorker;
    }
    return observation;
  },
};
declare global { interface Window { compilerProbe: typeof probe } }
window.compilerProbe = probe;
try {
  service = await createSelected();
  probe.compilerVersion = service.getCompilerVersion();
  probe.ready = true;
  document.querySelector('#status')!.textContent = 'Compiler ready: ' + probe.compilerVersion;
} catch (error) {
  probe.error = error instanceof Error ? error.message : String(error);
  document.querySelector('#status')!.textContent = probe.error;
}
