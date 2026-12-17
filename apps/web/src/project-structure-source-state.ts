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

/** Link only the exact committed reference, never a preview or another request's result. */
export function retainedStructureSelection(
  requestId: number, activeRequestId: number, captured: StructureProjectContext,
  result: { readonly projectId: string; readonly revision: number; readonly created: boolean; readonly record: unknown },
  current: StructureProjectContext, saved: readonly unknown[],
): Extract<ScopedStructureSelection<never>, { readonly kind: 'saved' }> | undefined {
  if (requestId !== activeRequestId || result.projectId !== captured.projectId || current.projectId !== captured.projectId
    || result.revision !== captured.revision + (result.created ? 1 : 0) || current.revision !== result.revision) return undefined;
  const record = result.record && typeof result.record === 'object' && !Array.isArray(result.record)
    ? result.record as Record<string, unknown> : undefined;
  if (!record || record.projectId !== captured.projectId || typeof record.id !== 'string' || typeof record.recordSHA256 !== 'string') return undefined;
  const matches = saved.filter(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const candidate = value as Record<string, unknown>;
    return candidate.id === record.id;
  });
  if (matches.length !== 1) return undefined;
  const match = matches[0] as Record<string, unknown>;
  if (match.projectId !== captured.projectId || match.recordSHA256 !== record.recordSHA256) return undefined;
  return { kind: 'saved', context: { ...current }, requestId, id: record.id };
}
