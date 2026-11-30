import ts from 'typescript';
import { createSystem, createVirtualTypeScriptEnvironment } from '@typescript/vfs';
import { compilation, compilerOptions, fileName } from './shared';

// Text declarations are bundled from the exact committed TypeScript installation.
// No runtime CDN, DOM or WebWorker ambient library is supplied to studies.
const bundledLibs = import.meta.glob([
  '../node_modules/typescript/lib/lib.*.d.ts',
  '!../node_modules/typescript/lib/lib.dom*.d.ts',
  '!../node_modules/typescript/lib/lib.webworker*.d.ts',
  '!../node_modules/typescript/lib/lib.scripthost.d.ts'
], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const map = new Map<string, string>();
for (const [name, text] of Object.entries(bundledLibs)) map.set('/' + name.slice(name.lastIndexOf('/') + 1), text);
map.set(fileName, '');
const environment = createVirtualTypeScriptEnvironment(
  createSystem(map), [fileName], ts, compilerOptions
);
self.onmessage = event => {
  const { id, source } = event.data;
  try {
    if (!Number.isSafeInteger(id) || typeof source !== 'string' || source.length > 100_000) throw new Error('Invalid bounded compile request');
    environment.updateFile(fileName, source);
    const service = environment.languageService;
    const syntax = service.getSyntacticDiagnostics(fileName);
    const semantic = service.getSemanticDiagnostics(fileName);
    const emit = service.getEmitOutput(fileName);
    self.postMessage({ id, result: compilation([...syntax, ...semantic], emit) });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
self.postMessage({ ready: true, compilerVersion: ts.version });
