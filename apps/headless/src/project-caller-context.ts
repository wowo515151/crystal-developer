/** A save must use the project and revision actually rendered to its caller. */
export function isRenderedProjectCurrent(callerId: unknown, callerRevision: unknown, activeId: string, activeRevision: number): boolean {
  return typeof callerId === 'string' && callerId.length > 0 && Number.isSafeInteger(callerRevision)
    && Number(callerRevision) >= 1 && callerId === activeId && callerRevision === activeRevision;
}
