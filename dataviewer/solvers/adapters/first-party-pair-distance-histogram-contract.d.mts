export interface PairDistanceHistogramInput {
  readonly name: string;
  readonly coordinatesAngstrom: readonly (readonly number[])[];
  readonly siteLabels: readonly string[];
  readonly binEdgesAngstrom: readonly number[];
}
export function validateFirstPartyPairDistanceHistogramInput(value: unknown): PairDistanceHistogramInput;
