export type StructureProjectContext = { readonly projectId: string; readonly revision: number };
export type ScopedStructureSelection<T> =
  | { readonly kind: 'none' }
  | { readonly kind: 'preview'; readonly context: StructureProjectContext; readonly requestId: number; readonly value: T }
  | { readonly kind: 'saved'; readonly context: StructureProjectContext; readonly requestId: number; readonly id: string };

export function clearStructureSelection<T>(): ScopedStructureSelection<T> {
  return { kind: 'none' };
}

export function beginStructureOperation<T>(activeRequestId: number): { readonly requestId: number; readonly selection: ScopedStructureSelection<T> } {
  return { requestId: activeRequestId + 1, selection: clearStructureSelection<T>() };
}

export function sameStructureContext(left: StructureProjectContext, right: StructureProjectContext): boolean {
  return left.projectId === right.projectId && left.revision === right.revision;
}

export function structureOperationIsCurrent(requestId: number, activeRequestId: number, captured: StructureProjectContext, current: StructureProjectContext): boolean {
  return requestId === activeRequestId && sameStructureContext(captured, current);
}

export function currentStructureSelection<T extends { readonly id?: unknown }>(
  selection: ScopedStructureSelection<T>, current: StructureProjectContext, activeRequestId: number, saved: readonly T[],
): T | undefined {
  if (selection.kind === 'none' || selection.requestId !== activeRequestId || !sameStructureContext(selection.context, current)) return undefined;
  if (selection.kind === 'preview') return selection.value;
  return saved.find(value => value.id === selection.id);
}
