export function calculateFirstPartyCellReciprocalPlane(value: unknown): {
  convention: string; millerIndices: number[]; planeFamilyEquationFractional: string;
  cellVolumeAngstrom3: number; cellConditionInfinity: number;
  reciprocalBasisVectorsAngstromInv: { aStar: number[]; bStar: number[]; cStar: number[] };
  reciprocalVectorAngstromInv: number[]; reciprocalMagnitudeAngstromInv: number; dSpacingAngstrom: number;
  geometry: { cellCornersAngstrom: number[][]; cellEdges: number[][]; cellEdgesMeaning: string;
    fractionalSites: { label: string; fractionalCoordinates: number[]; cartesianCoordinatesAngstrom: number[] }[];
    fractionalSitesMeaning: string; normalIndicator: { endpointsAngstrom: number[][]; displayLengthAngstrom: number; meaning: string } };
};
