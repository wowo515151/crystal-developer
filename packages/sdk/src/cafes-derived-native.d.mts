export interface CafesDerivedSelection {
  readonly sampleId: string;
  readonly field: 'rhf-mo' | 'ccsd-density';
  readonly indices: readonly number[];
}
export interface CafesDerivedObservation {
  readonly kind: 'cafes-derived-field-observation'; readonly version: 1;
  readonly sampleId: string; readonly field: 'rhf-mo' | 'ccsd-density';
  readonly source: Readonly<Record<string, string | readonly string[]>>;
  readonly method: string; readonly basis: string; readonly units: string;
  readonly sourceOrbitalIndex: number | null;
  readonly sourceOrbitalOccupation: number | null;
  readonly fieldSemantics: string; readonly sourceSpin: number | null; readonly spinSemantics: string;
  readonly gridPolicy: Readonly<{ spacingBohr: number; marginBohr: number; maxDimension: number; maxVoxels: number }>;
  readonly effectiveMaxVoxels: number;
  readonly representation: string; readonly derivedCubeSHA256: string;
  readonly dimensions: readonly number[]; readonly voxelCount: number;
  readonly origin: readonly number[]; readonly axes: readonly (readonly number[])[]; readonly coordinateUnits: string;
  readonly samples: readonly { readonly index: number; readonly value: number }[];
  readonly scientificAccuracy: 'not-qualified'; readonly solverRun: false;
}
export function listNativeCafesDerivedFields(): readonly { readonly sampleId: string; readonly kind: 'rhf-mo' | 'ccsd-density'; readonly index: number | null }[];
export function inspectNativeCafesDerivedField(selection: CafesDerivedSelection, signal?: AbortSignal): Promise<CafesDerivedObservation>;
