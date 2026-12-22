export interface InspectedPeriodicGeometry {
  cell: { vectors: number[][] };
  sites: { element: string; fractional: number[]; occupancy: number }[];
  dimensionTypes?: number[];
}
export function inspectOptimadeGeometry(value: unknown): null |
  { error: string; structure?: never; warnings: string[]; kind: string; count: number } |
  { structure: InspectedPeriodicGeometry; error?: never; warnings: string[]; kind: string; count: number };
