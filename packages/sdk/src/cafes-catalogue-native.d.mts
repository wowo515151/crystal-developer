export interface CafesSelection {
  readonly sampleId: string;
  readonly field: { readonly kind: 'rhf-mo'; readonly index: number } | { readonly kind: 'ccsd-density' };
}
export interface CafesSourceMetadata {
  readonly kind: 'cafes-stored-source-metadata'; readonly version: 1;
  readonly sampleId: string; readonly moleculeId: string; readonly formula: string;
  readonly catalogueSHA256: string; readonly shardSHA256: string;
  readonly compressedSHA256: string; readonly sourceRecordSHA256: string; readonly matrixSHA256: string;
  readonly matrixHashEncoding: string; readonly matrixConvention: string;
  readonly field: { readonly kind: 'rhf-mo' | 'ccsd-density'; readonly index: number | null;
    readonly quantity: 'orbital' | 'electron-density'; readonly units: string;
    readonly energyHartree: number | null; readonly occupation: number | null };
  readonly method: string; readonly basis: string;
  readonly rights: Readonly<Record<string, string>>;
  readonly limits: { readonly derivedGridSHA256: null; readonly grid: string; readonly nextAction: string; readonly scientificAccuracy: string };
}
export function listNativeCafesCatalogue(query?: string, signal?: AbortSignal): Promise<unknown>;
export function inspectNativeCafesCatalogue(selection: CafesSelection, signal?: AbortSignal): Promise<CafesSourceMetadata>;
