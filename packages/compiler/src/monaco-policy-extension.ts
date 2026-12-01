import { inspectResearchSource, researchCompilerOptions } from './research-policy.js';
import type { ResearchPolicyResult, ResearchSourceSnapshot, ResearchTypeScript } from './research-policy.js';

export interface MonacoPolicyInspection extends ResearchPolicyResult {
  readonly entry?: { readonly start: number; readonly end: number };
}

// Public WorkerOptions.customWorkerPath hook. The compiler is supplied by Monaco;
// this module has no runtime TypeScript import and never opens private LS fields.
type WorkerConstructor = new (...args: any[]) => object;
interface PolicyWorkerGlobal {
  customTSWorkerFactory?: (base: WorkerConstructor, compiler: unknown) => WorkerConstructor;
}

(self as unknown as PolicyWorkerGlobal).customTSWorkerFactory = (Base, injected) => {
  const candidate = injected as Partial<ResearchTypeScript> | undefined;
  if (!candidate || typeof candidate.version !== 'string' || typeof candidate.createSourceFile !== 'function' ||
    typeof candidate.createScanner !== 'function' || typeof candidate.forEachChild !== 'function' || !candidate.ScriptTarget || !candidate.ScriptKind)
    throw new Error('Monaco custom worker did not supply the public TypeScript parser API');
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
