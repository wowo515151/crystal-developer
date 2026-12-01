import { inspectResearchSource, researchCompilerOptions } from './research-policy.js';
import type { ResearchPolicyResult, ResearchSourceSnapshot, ResearchTypeScript } from './research-policy.js';

export interface MonacoPolicyInspection extends ResearchPolicyResult {
  readonly entry?: { readonly start: number; readonly end: number };
}

// Public WorkerOptions.customWorkerPath hook. The compiler is supplied by Monaco;
// this module has no runtime TypeScript import and never opens private LS fields.
type WorkerConstructor = new (...args: any[]) => object;
interface PolicyWorkerGlobal {
  customTSWorkerFactory?: (base: WorkerConstructor, compiler: unknown, third?: unknown) => WorkerConstructor;
}

const parserProperties = ['version', 'createSourceFile', 'createScanner', 'forEachChild', 'ScriptTarget', 'ScriptKind', 'createProgram', 'createLanguageService'] as const;
function publicShape(value: unknown) {
  const type = value === null ? 'null' : typeof value;
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') return { type };
  const properties = Object.fromEntries(parserProperties.map(name => {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    let valueType: string;
    try { valueType = typeof Reflect.get(value as object, name); } catch { valueType = 'unreadable'; }
    return [name, { type: valueType, own: !!descriptor,
      kind: !descriptor ? 'absent' : 'value' in descriptor ? 'value' : 'accessor' }];
  }));
  const keys = Object.getOwnPropertyNames(value).filter(name => !name.startsWith('_')).sort();
  let version: unknown;
  try { version = Reflect.get(value as object, 'version'); } catch { /* Property types already report an unreadable getter. */ }
  return { type, properties, ...(typeof version === 'string' ? { version: version.slice(0, 80) } : {}),
    publicKeyCount: keys.length, publicKeys: keys.slice(0, 40).map(name => name.slice(0, 80)) };
}

(self as unknown as PolicyWorkerGlobal).customTSWorkerFactory = function (Base, injected, third) {
  const candidate = injected as Partial<ResearchTypeScript> | undefined;
  if (!candidate || typeof candidate.version !== 'string' || typeof candidate.createSourceFile !== 'function' ||
    typeof candidate.createScanner !== 'function' || typeof candidate.forEachChild !== 'function' || !candidate.ScriptTarget || !candidate.ScriptKind) {
    const wrapper = injected && (typeof injected === 'object' || typeof injected === 'function')
      ? Object.getOwnPropertyDescriptor(injected, 'default') : undefined;
    let defaultShape;
    if (wrapper) {
      try { defaultShape = publicShape(Reflect.get(injected as object, 'default')); }
      catch { defaultShape = { type: 'unreadable' }; }
    }
    const observation = { argumentCount: arguments.length, baseType: typeof Base,
      second: publicShape(injected), third: publicShape(third), ...(defaultShape ? { secondDefault: defaultShape } : {}) };
    throw new Error('Monaco custom worker parser API missing; public callback shape: ' + JSON.stringify(observation).slice(0, 16384));
  }
  const compiler = candidate as ResearchTypeScript;
  return class ResearchPolicyWorker extends Base {
    getCompilerVersion(): string { return compiler.version; }
    getResearchCompilerOptions() { return researchCompilerOptions(compiler); }
    inspectResearchSource(snapshot: ResearchSourceSnapshot): MonacoPolicyInspection {
      const policy = inspectResearchSource(compiler, snapshot);
      if (!policy.accepted) return policy;
      const source = compiler.createSourceFile('/research.ts', snapshot.source, compiler.ScriptTarget.ES2022, true, compiler.ScriptKind.TS);
      const entry = source.statements.find(statement => compiler.isFunctionDeclaration(statement) && statement.name?.text === 'main');
      return { ...policy, ...(entry ? { entry: { start: entry.getStart(source), end: entry.getEnd() } } : {}) };
    }
  };
};
