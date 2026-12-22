export interface FirstPartyGNMInput {
  readonly name: string;
  readonly coordinatesAngstrom: readonly (readonly number[])[];
  readonly cutoffAngstrom: number;
  readonly modeCount: number;
  readonly correlationReferenceSite?: number;
}
export function buildFirstPartyGNMContacts(value: unknown): {
  input: FirstPartyGNMInput; siteCount: number; edges: number[][]; degree: number[]; laplacian: number[];
};
export function calculateFirstPartyGNM(value: unknown): {
  summary: string; metrics: { label: string; value: number; units: string }[];
  network: { label: string; nodeCoordinatesAngstrom: readonly (readonly number[])[]; nodeLabels: string[];
    edges: number[][]; nodeValues: number[]; coordinatesMeaning: string; nodeValueMeaning: string; edgeMeaning: string };
  provenance: Record<string, string | number>;
};
