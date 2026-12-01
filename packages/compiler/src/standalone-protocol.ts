import type { ResearchCompilationResult, ResearchSourceSnapshot } from './research-policy.js';
import type { CompilerServiceErrorCode } from './compiler-service.js';

/** Private compiler Worker transport. Contains no editor/DOM model types. */
export type StandaloneWorkerRequest =
  | { readonly id: number; readonly kind: 'initialize'; readonly sdkDeclarations: string }
  | { readonly id: number; readonly kind: 'compile'; readonly snapshot: ResearchSourceSnapshot };

export type StandaloneWorkerSuccess =
  | { readonly id: number; readonly kind: 'initialized'; readonly compilerVersion: string; readonly libraryCount: number }
  | { readonly id: number; readonly kind: 'compiled'; readonly result: ResearchCompilationResult };

export type StandaloneWorkerResponse = StandaloneWorkerSuccess
  | { readonly id: number; readonly kind: 'error'; readonly error: { readonly code: CompilerServiceErrorCode; readonly message: string } };

export type StandaloneWorkerCall =
  | { readonly kind: 'initialize'; readonly sdkDeclarations: string }
  | { readonly kind: 'compile'; readonly snapshot: ResearchSourceSnapshot };
