/** A save must use the project and revision actually rendered to its caller. */
export function isRenderedProjectCurrent(callerId: unknown, callerRevision: unknown, activeId: string, activeRevision: number): boolean {
  return typeof callerId === 'string' && callerId.length > 0 && Number.isSafeInteger(callerRevision)
    && Number(callerRevision) >= 1 && callerId === activeId && callerRevision === activeRevision;
}

/** Publish an asynchronous read only while its caller still owns the project context. */
export async function completeCurrentProjectRead<T>(
  current: () => boolean, read: () => Promise<T>, publish: () => void,
): Promise<T> {
  const assertCurrent = () => {
    if (!current()) throw Object.assign(new Error('Project context changed before the read could be presented.'), { code: 'REVISION_CONFLICT' });
  };
  assertCurrent();
  const result = await read();
  assertCurrent();
  publish();
  return result;
}
