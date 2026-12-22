export function calculateFirstPartyPairDistanceHistogram(value: unknown): {
  summary: string;
  metrics: { label: string; value: number; units: string }[];
  network: { label: string; nodeCoordinatesAngstrom: number[][]; nodeLabels: string[]; edges: number[][];
    nodeValues: null; coordinatesMeaning: string; nodeValueMeaning: string; edgeMeaning: string };
  pairMeasurement: { kind: string; firstIndex: number; secondIndex: number; firstLabel: string;
    secondLabel: string; distanceAngstrom: number; meaning: string };
  provenance: Record<string, string | number>;
};
