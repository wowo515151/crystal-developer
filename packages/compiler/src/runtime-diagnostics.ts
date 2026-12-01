import { TraceMap, originalPositionFor, decodedMappings } from '@jridgewell/trace-mapping';
import type { ResearchCompilationResult, ResearchSourceSnapshot } from './research-policy.js';

export interface RuntimeErrorInput {
  readonly code: string;
  readonly category: 'runtime' | 'resource';
  readonly message: string;
  readonly rawStack?: string;
}
export interface MappedRuntimeDiagnostic {
  readonly code: string;
  readonly category: 'runtime' | 'resource';
  readonly severity: 'error';
  readonly message: string;
  readonly documentId: string;
  readonly sourceRevision: number;
  readonly sourceHash: string;
  readonly rawStack?: string;
  readonly location?: {
    readonly file: 'research.ts';
    readonly line: number;
    readonly column?: number;
    readonly precision: 'line' | 'column';
    readonly basis: 'guest-reported-stack';
  };
}

/** Guest stacks are diagnostic text, never trusted execution/source identity. */
export function mapRuntimeDiagnostic(error: RuntimeErrorInput, snapshot: ResearchSourceSnapshot,
  compilation: ResearchCompilationResult): MappedRuntimeDiagnostic {
  const diagnostic: MappedRuntimeDiagnostic = {
    code: error.code, category: error.category, severity: 'error', message: error.message.slice(0, 4096),
    documentId: snapshot.documentId, sourceRevision: snapshot.revision, sourceHash: snapshot.hash,
    ...(error.rawStack === undefined ? {} : { rawStack: error.rawStack.slice(0, 16384) }),
  };
  if (!compilation.accepted || !compilation.emitted || compilation.hash !== snapshot.hash ||
    compilation.revision !== snapshot.revision || compilation.documentId !== snapshot.documentId || !error.rawStack) return diagnostic;
  try {
    if (compilation.emitted.sourceMap.length > 4 * 1024 * 1024) return diagnostic;
    const input = JSON.parse(compilation.emitted.sourceMap);
    if (input.version !== 3 || input.sources?.length !== 1 || input.sources[0] !== 'research.ts' ||
      input.sourcesContent?.length !== 1 || input.sourcesContent[0] !== snapshot.source) return diagnostic;
    const tracer = new TraceMap(input);
    // Match only the exact guest module filename. Unknown/eval/bootstrap frames stay unmapped.
    for (const frame of error.rawStack.slice(0, 16384).split(/\r?\n/).slice(0, 100)) {
      const match = /(?:^|[\s(])research\.js:(\d+)(?::(\d+))?(?=[)\s]|$)/.exec(frame);
      if (!match) continue;
      const line = Number(match[1]), column = match[2] === undefined ? undefined : Number(match[2]);
      if (!Number.isSafeInteger(line) || line < 1 || line > 1000000 ||
        (column !== undefined && (!Number.isSafeInteger(column) || column < 1 || column > 1000000))) continue;
      if (column !== undefined) {
        const original = originalPositionFor(tracer, { line, column: column - 1 });
        if (original.source === 'research.ts' && original.line !== null && original.column !== null)
          return { ...diagnostic, location: { file: 'research.ts', line: original.line, column: original.column + 1,
            precision: 'column', basis: 'guest-reported-stack' } };
      } else {
        // A line-only stack cannot establish an exact column. Map only if every
        // mapped segment on that generated line agrees on the original line.
        const segments = decodedMappings(tracer)[line - 1] ?? [];
        const originals = segments.filter(segment => segment.length >= 4);
        if (!originals.length || originals.some(segment => segment[1] !== 0 || segment[2] !== originals[0][2])) continue;
        return { ...diagnostic, location: { file: 'research.ts', line: originals[0][2]! + 1,
          precision: 'line', basis: 'guest-reported-stack' } };
      }
    }
  } catch { /* Preserve the bounded raw stack when maps or locations are unavailable. */ }
  return diagnostic;
}
