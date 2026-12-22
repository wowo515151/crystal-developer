export interface FirstPartyCellReciprocalPlaneInput {
  readonly latticeVectorsAngstrom: { readonly a: readonly number[]; readonly b: readonly number[]; readonly c: readonly number[] };
  readonly millerIndices: readonly number[];
  readonly fractionalSites: readonly { readonly label: string; readonly fractionalCoordinates: readonly number[] }[];
}
export function validateFirstPartyCellReciprocalPlaneInput(value: unknown): FirstPartyCellReciprocalPlaneInput;
