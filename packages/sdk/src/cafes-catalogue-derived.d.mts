export type CafesCatalogueFieldSelection =
  | { readonly sampleId: string; readonly field: 'rhf-mo'; readonly index: number; readonly indices: readonly number[] }
  | { readonly sampleId: string; readonly field: 'ccsd-density'; readonly indices: readonly number[] };
export function listNativeCafesCatalogueFields(signal?: AbortSignal): Promise<readonly {
  readonly sampleId: string; readonly formula: string; readonly rhfMoCount: number; readonly density: true;
}[]>;
export function inspectNativeCafesCatalogueField(selection: CafesCatalogueFieldSelection, signal?: AbortSignal): Promise<import('./cafes-derived-native.mjs').CafesDerivedObservation>;
