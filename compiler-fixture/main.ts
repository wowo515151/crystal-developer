import sdkDeclarations from '../packages/sdk/generated/crystal.d.ts?raw';
import type { CompilerService } from '../packages/compiler/src/compiler-service';
import type { ResearchSourceSnapshot } from '../packages/compiler/src/research-policy';

let service: CompilerService | undefined;
let revision = 0;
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
};
declare global { interface Window { compilerProbe: typeof probe } }
window.compilerProbe = probe;
try {
  const mode = new URLSearchParams(location.search).get('mode') ?? 'monaco';
  if (mode === 'monaco') {
    const { createMonacoCompilerService } = await import('../packages/compiler/src/monaco-adapter');
    service = await createMonacoCompilerService({ container: document.querySelector('#editor') as HTMLElement, sdkDeclarations });
  } else if (mode === 'standalone' || mode === 'headless') {
    const { createStandaloneCompilerService } = await import('../packages/compiler/src/standalone-adapter');
    service = await createStandaloneCompilerService({
      ...(mode === 'standalone' ? { container: document.querySelector('#editor') as HTMLElement } : {}), sdkDeclarations });
  } else throw new Error('Unknown compiler mode');
  probe.compilerVersion = service.getCompilerVersion();
  probe.ready = true;
  document.querySelector('#status')!.textContent = 'Compiler ready: ' + probe.compilerVersion;
} catch (error) {
  probe.error = error instanceof Error ? error.message : String(error);
  document.querySelector('#status')!.textContent = probe.error;
}
