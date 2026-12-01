import type { ResearchCompilationResult, ResearchSourceSnapshot } from './research-policy.js';

export interface CompilerRequestOptions {
  readonly signal?: AbortSignal;
}

/** The session controller selects one adapter before loading its module. */
export interface CompilerService {
  readonly mode: 'monaco' | 'standalone';
  readonly compilerVersion: string;
  readonly disposed: boolean;
  getCompilerVersion(): string;
  setEditorSource(source: string): void;
  getSource(): string;
  compile(snapshot: ResearchSourceSnapshot, options?: CompilerRequestOptions): Promise<ResearchCompilationResult>;
  dispose(): void;
}

export interface CompilerTimeouts {
  readonly startupMs?: number;
  readonly compileMs?: number;
}

export type CompilerServiceErrorCode = 'COMPILER_DISPOSED' | 'COMPILER_TIMEOUT' | 'COMPILER_CANCELLED'
  | 'SOURCE_HASH_MISMATCH' | 'SOURCE_SNAPSHOT_INVALID' | 'COMPILER_UNAVAILABLE';

export interface CompilerServiceError extends Error {
  readonly code: CompilerServiceErrorCode;
}
