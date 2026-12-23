/** Native source inspection only. These declarations do not qualify the data scientifically. */
export type OrbitalJson = null | boolean | number | string | readonly OrbitalJson[] | { readonly [key: string]: OrbitalJson };
export type OrbitalMetadata = Readonly<Record<string, OrbitalJson>>;
export type OrbitalQuantity = 'orbital' | 'electron-density' | 'valence-electron-density';
export interface OrbitalSourceSelection {
  readonly datasetId: string;
  readonly fieldId: string;
  readonly indices: readonly number[];
}
export interface OrbitalSourceListing {
  readonly datasetId: string;
  readonly name: string;
  readonly availability: 'manifest-declared; local read required';
  readonly fields: readonly { readonly fieldId: string; readonly quantity: OrbitalQuantity; readonly units: string }[];
}
export interface OrbitalSourceObservation {
  readonly kind: 'native-orbital-source-observation';
  readonly version: 1;
  readonly observedAt: string;
  readonly host: 'fixed-archived-orbital-library@1' | 'fixed-materials-cloud-density@1';
  readonly operator: 'orbital-source.inspect@1';
  readonly executionKind: 'native';
  readonly manifest: { readonly path: string; readonly bytes: number; readonly sha256: string };
  readonly dataset: {
    readonly id: string; readonly name: string; readonly kind: string;
    readonly method: string | null; readonly basis: string | null;
    readonly declaredCharge: number | null; readonly declaredMultiplicity: number | null;
    readonly source: OrbitalMetadata; readonly licenseDeclaration: string | null;
    readonly provenance: OrbitalMetadata | null; readonly calculationSourceGeometry: OrbitalMetadata | null;
    readonly geometry: { readonly format: string; readonly units: string; readonly declaredSHA256: string | null; readonly textSHA256: string };
  };
  readonly field: {
    readonly id: string; readonly label: string; readonly quantity: OrbitalQuantity; readonly units: string;
    readonly compressedSHA256: string; readonly compressedBytes: number; readonly textSHA256: string;
    readonly textBytes: number; readonly file: string; readonly compression: string;
    readonly orbitalIndex: number | null; readonly occupation: number | null; readonly spin: string | null;
    readonly declaredEnergyHartree: number | null;
  };
  readonly grid: {
    readonly format: string; readonly dimensions: readonly number[]; readonly voxelCount: number;
    readonly origin: readonly number[]; readonly axes: readonly (readonly number[])[];
    readonly coordinateUnits: string; readonly inputUnits: string;
    readonly atoms: readonly { readonly atomicNumber: number; readonly charge: number; readonly position: readonly number[] }[];
    readonly orbitalIds: readonly number[]; readonly datasetCount: number;
  };
  readonly samples: readonly { readonly linearIndex: number; readonly value: number }[];
  readonly representation: 'source-cube-parsed-float32';
  readonly limits: {
    readonly atomMapping: 'not-validated'; readonly charge: 'not-inferred'; readonly bonds: 'not-inferred';
    readonly phase: 'unknown'; readonly normalization: 'unknown'; readonly physicalAccuracy: 'not-qualified';
    readonly coefficients: 'unavailable'; readonly wavefunction: 'not-reconstructed';
    readonly rights: 'repository-declaration-only; upstream-geometry-rights-not-established' | 'CC-BY-4.0; attribution-and-transformations-in-dataset-provenance';
  };
}
export function listNativeOrbitalSources(signal?: AbortSignal): Promise<readonly OrbitalSourceListing[]>;
export function inspectNativeOrbitalSource(selection: OrbitalSourceSelection, signal?: AbortSignal): Promise<OrbitalSourceObservation>;
