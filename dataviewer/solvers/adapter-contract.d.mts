/** The normalized result of the runtime validator. Optional specialized payloads
 * remain opaque until their own contracts are checked. */
export interface ValidatedSolverResult {
  schema: 1;
  summary: string;
  metrics: { label: string; value: number; units: string }[];
  structure: unknown;
  network: unknown;
  provenance: unknown;
  forceVectors?: unknown;
  conformerViews?: unknown;
  selectedConformerKey?: string;
  molstarTraceViews?: unknown;
  sphereGeometry?: unknown;
  shiftedLJ?: unknown;
  rotor?: unknown;
  pairMeasurement?: unknown;
}
export function validateSolverResult(result: unknown): ValidatedSolverResult;
