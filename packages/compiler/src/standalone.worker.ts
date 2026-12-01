import ts from 'typescript';
import { createSystem, createVirtualLanguageServiceHost } from '@typescript/vfs';
import { inspectResearchSource, researchCompilerOptions, researchSignatureCheck, researchVirtualFiles } from './research-policy.js';
import type { ResearchCompilationResult, ResearchDiagnostic, ResearchSourceSnapshot } from './research-policy.js';
import type { StandaloneWorkerRequest, StandaloneWorkerResponse } from './standalone-protocol.js';

// Build-time raw declarations from the exact lockfile installation. No CDN,
// automatic types, DOM, WebWorker, ESNext, or filesystem-backed virtual system.
const bundledLibs = import.meta.glob([
  '../../../node_modules/typescript/lib/lib.es5.d.ts',
  '../../../node_modules/typescript/lib/lib.es2015*.d.ts',
  '../../../node_modules/typescript/lib/lib.es2016*.d.ts',
  '../../../node_modules/typescript/lib/lib.es2017*.d.ts',
  '../../../node_modules/typescript/lib/lib.es2018*.d.ts',
  '../../../node_modules/typescript/lib/lib.es2019*.d.ts',
  '../../../node_modules/typescript/lib/lib.es2020*.d.ts',
  '../../../node_modules/typescript/lib/lib.es2021*.d.ts',
  '../../../node_modules/typescript/lib/lib.es2022*.d.ts',
  '../../../node_modules/typescript/lib/lib.decorators*.d.ts',
  '!../../../node_modules/typescript/lib/lib.*.full.d.ts',
], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const available = new Map(Object.entries(bundledLibs).map(([name, text]) => [name.slice(name.lastIndexOf('/') + 1), text]));
const libraries = new Map<string, string>();
function collectLibrary(name: string): void {
  if (libraries.has('/' + name)) return;
  const source = available.get(name);
  if (typeof source !== 'string') throw new Error('Missing packaged ES2022 library: ' + name);
  libraries.set('/' + name, source);
  const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  if (parsed.referencedFiles.length || parsed.typeReferenceDirectives.length) throw new Error('Unexpected packaged library reference');
  for (const reference of parsed.libReferenceDirectives) collectLibrary('lib.' + reference.fileName + '.d.ts');
}
collectLibrary('lib.es2022.d.ts');
if (libraries.size > 100 || ts.version !== '5.9.3') throw new Error('Standalone compiler/library profile differs from the pinned release');

const { research: sourceName, sdk: sdkName, signature: helperName } = researchVirtualFiles;
const compilerOptions = researchCompilerOptions(ts);
let sdkDeclarations: string | undefined;

function flatten(message: ts.Diagnostic['messageText']): string {
  return typeof message === 'string' ? message : message.messageText + (message.next ?? []).map(next => '\n' + flatten(next)).join('');
}

function compileSnapshot(snapshot: ResearchSourceSnapshot): ResearchCompilationResult {
  const policy = inspectResearchSource(ts, snapshot);
  if (!policy.accepted) return { ...policy, compilerVersion: ts.version };
  if (sdkDeclarations === undefined) throw new Error('Standalone compiler has not been initialized');
  const source = ts.createSourceFile(sourceName, snapshot.source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const entry = source.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'main');
  const map = new Map(libraries);
  map.set(sourceName, ''); map.set(sdkName, sdkDeclarations); map.set(helperName, researchSignatureCheck);
  const system = createSystem(map);
  const virtual = createVirtualLanguageServiceHost(system, [sourceName, sdkName, helperName], compilerOptions, ts);
  // The default VFS getter treats empty text as absent. This public host override
  // keeps raw strings, including empty snapshots and their original line endings.
  virtual.languageServiceHost.getScriptSnapshot = name => {
    const text = system.readFile(name);
    return typeof text === 'string' ? ts.ScriptSnapshot.fromString(text) : undefined;
  };
  virtual.languageServiceHost.getDefaultLibFileName = () => '/lib.es2022.d.ts';
  virtual.languageServiceHost.resolveModuleNames = (names, containingFile) => names.map(name => name === '@crystal/sdk'
    ? { resolvedFileName: sdkName, extension: ts.Extension.Dts, isExternalLibraryImport: true }
    : name === './research' && containingFile === helperName ? { resolvedFileName: sourceName, extension: ts.Extension.Ts } : undefined);
  virtual.languageServiceHost.resolveTypeReferenceDirectives = names => names.map(() => undefined);
  // VFS actually owns the source update and all subsequent LS snapshots/resolution.
  virtual.updateFile(source);
  const service = ts.createLanguageService(virtual.languageServiceHost);
  try {
    const diagnostics: ResearchDiagnostic[] = [];
    const collect = (items: readonly ts.Diagnostic[], fileName: string, category: 'syntax' | 'type') => {
      const helper = fileName === helperName;
      for (const item of items) {
        const start = helper ? entry?.getStart(source) : item.start;
        const end = helper ? entry?.getEnd() : start === undefined ? undefined : start + (item.length ?? 0);
        const location = (offset: number) => {
          const bounded = Math.min(snapshot.source.length, Math.max(0, offset));
          const found = source.getLineAndCharacterOfPosition(bounded);
          return { offset: bounded, line: found.line + 1, column: found.character + 1 };
        };
        diagnostics.push({ documentId: snapshot.documentId, revision: snapshot.revision, hash: snapshot.hash,
          category, severity: item.category === ts.DiagnosticCategory.Error ? 'error' : item.category === ts.DiagnosticCategory.Warning ? 'warning' : 'info',
          code: helper ? 'ENTRY_SIGNATURE' : item.code,
          message: ((helper ? 'Entrypoint must accept StudyContext exactly and return Promise<void>. ' : '') + flatten(item.messageText)).slice(0, 4096),
          fileName: fileName === sdkName ? 'crystal-sdk.d.ts' : 'research.ts',
          ...(fileName !== sdkName && start !== undefined ? { start: location(start), end: location(end ?? start) } : {}) });
      }
    };
    collect(service.getSyntacticDiagnostics(sourceName), sourceName, 'syntax');
    collect(service.getSyntacticDiagnostics(helperName), helperName, 'syntax');
    collect(service.getCompilerOptionsDiagnostics(), sourceName, 'type');
    collect(service.getSemanticDiagnostics(sourceName), sourceName, 'type');
    collect(service.getSemanticDiagnostics(helperName), helperName, 'type');
    collect(service.getSemanticDiagnostics(sdkName), sdkName, 'type');
    const base = { documentId: snapshot.documentId, revision: snapshot.revision, hash: snapshot.hash,
      compilerVersion: ts.version, diagnostics: diagnostics.slice(0, 200) };
    if (diagnostics.some(item => item.severity === 'error')) return { ...base, accepted: false };
    const emission = service.getEmitOutput(sourceName);
    const javascript = emission.outputFiles.find(file => file.name.endsWith('/research.js'))?.text;
    const sourceMap = emission.outputFiles.find(file => file.name.endsWith('/research.js.map'))?.text;
    if (emission.emitSkipped || javascript === undefined || sourceMap === undefined) throw new Error('VFS language service did not emit the checked research source');
    return { ...base, accepted: true, emitted: { javascript, sourceMap } };
  } finally { service.dispose(); }
}

const scope = self as DedicatedWorkerGlobalScope;
scope.onmessage = (event: MessageEvent<StandaloneWorkerRequest>) => {
  const message = event.data;
  if (!message || !Number.isSafeInteger(message.id) || message.id < 1) return;
  let response: StandaloneWorkerResponse;
  try {
    if (message.kind === 'initialize') {
      if (sdkDeclarations !== undefined || typeof message.sdkDeclarations !== 'string' || !message.sdkDeclarations || message.sdkDeclarations.length > 4 * 1024 * 1024)
        throw new Error('Invalid or repeated standalone initialization');
      sdkDeclarations = message.sdkDeclarations;
      response = { id: message.id, kind: 'initialized', compilerVersion: ts.version, libraryCount: libraries.size };
    } else if (message.kind === 'compile') {
      response = { id: message.id, kind: 'compiled', result: compileSnapshot(message.snapshot) };
    } else throw new Error('Unsupported standalone compiler request');
  } catch (failure) {
    response = { id: message.id, kind: 'error', error: { code: 'COMPILER_UNAVAILABLE',
      message: (failure instanceof Error ? failure.message : 'Standalone compiler request failed').slice(0, 4096) } };
  }
  scope.postMessage(response);
};
