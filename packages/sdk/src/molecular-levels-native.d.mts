export type MolecularSelection = {
  origin: 'retained' | 'authored';
  recordId: string;
  recordSHA256: string;
  atoms: readonly { element: string; position: readonly [number, number, number] }[];
  coordinateUnits: 'angstrom' | 'bohr';
  charge: number;
  multiplicity: number;
  method: string;
  basis: string;
  runtime: { id: string; version: string; sha256: string };
  electronScope: { kind: 'all-electron' | 'valence'; excludedCore: number };
};
type Units = 'eV' | 'Ha' | 'J';
type Reference = 'vacuum' | 'fermi' | 'source-zero';
type Spin = 'paired' | 'alpha' | 'beta';
export interface SuppliedMolecularLevels {
  selection: MolecularSelection;
  report: {
    selection: MolecularSelection;
    kind: 'molecular-levels';
    coverage: 'complete' | 'partial' | 'unknown';
    energyUnits: Units | null;
    sourceEnergyReference: Reference | null;
    levels: readonly {
      sourceSpinChannel: Spin;
      capacity: 1 | 2;
      energies: readonly number[];
      sourceOccupations: readonly (number | null)[] | null;
    }[];
  };
}
type Row = Readonly<{ index: number; energy: number; occupation: number | null }>;
export interface MolecularLevelInspection {
  readonly kind: 'molecular-level-inspection';
  readonly schemaVersion: 1;
  readonly selection: MolecularSelection;
  readonly selectionSHA256: string;
  readonly reportSHA256: string;
  readonly energyUnits: Units | null;
  readonly sourceEnergyReference: Reference | null;
  readonly coverage: 'complete' | 'partial' | 'unknown';
  readonly electrons: number;
  readonly channels: readonly { readonly spin: Spin; readonly capacity: 1 | 2; readonly energyUnits: Units | null;
    readonly rows: readonly Row[]; readonly reportedElectrons: number | null }[];
  readonly reasons: readonly string[];
  readonly frontier: Readonly<{ occupied: Row; vacant: Row; energyUnits: Units; sourceEnergyReference: Reference }> | null;
  readonly trust: 'caller-supplied-unverified';
  readonly executed: false;
  readonly rightsGranted: false;
  readonly admission: 'none';
  readonly spatialField: false;
}
export function inspectMolecularLevels(input: SuppliedMolecularLevels, signal?: AbortSignal): Promise<MolecularLevelInspection>;
