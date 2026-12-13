/** Return an independent copy of the validated JSON result exposed by the solver API. */
export function cloneSolverResult(result) {
  return result === null || result === undefined ? result : structuredClone(result);
}
