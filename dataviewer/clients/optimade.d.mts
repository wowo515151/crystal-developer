export interface OptimadeProvider { readonly id: string; readonly name: string; readonly base: string; readonly entriesBase?: string; readonly license: string }
export interface OptimadeClientRecord { readonly id: string; readonly source: string; readonly title: string; readonly format: string; readonly data?: string; readonly metadata?: unknown; readonly sourceUrl?: string; readonly license?: string }
export const optimadeProviders: Readonly<Record<string, OptimadeProvider>>;
export function createOptimadeClient(provider: OptimadeProvider): {
  search(query: unknown, options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<unknown[]>;
  searchPublicNomadFormula(query: string, options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<unknown[]>;
  searchPublicNomadEntry(id: string, options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<unknown[]>;
  load(id: string, options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }): Promise<unknown>;
  loadSelectedNomadEntry(id: string, expectedFormula?: string, options?: { signal?: AbortSignal; fetchImpl?: typeof fetch; expectedUploadId?: string }): Promise<unknown>;
};
