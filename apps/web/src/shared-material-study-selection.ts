/** Selection identifies a validated saved input, never an unscoped ID. */
export interface FlowSelection {
  readonly projectId: string; readonly revision: number; readonly id: string; readonly bindingSHA256: string;
  readonly routeId: string; readonly routeBindingSHA256: string;
}

type RecordData = Readonly<Record<string, unknown>>;
const record = (value: unknown): RecordData => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};

export function currentFlowSelection(selection: FlowSelection | undefined, projectId: string, revision: number, routeId: string,
  routes: readonly RecordData[], inputs: readonly RecordData[]): RecordData | undefined {
  if (!selection || selection.projectId !== projectId || selection.revision !== revision || selection.routeId !== routeId) return undefined;
  const routeMatches = routes.filter(route => route.id === selection.routeId);
  const inputMatches = inputs.filter(input => input.id === selection.id);
  if (routeMatches.length !== 1 || routeMatches[0].bindingSHA256 !== selection.routeBindingSHA256 || inputMatches.length !== 1) return undefined;
  const input = inputMatches[0], route = record(input.routeReference);
  return input.projectId === projectId && input.bindingSHA256 === selection.bindingSHA256
    && route.id === selection.routeId && route.bindingSHA256 === selection.routeBindingSHA256 ? input : undefined;
}
