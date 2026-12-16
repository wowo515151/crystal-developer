/** Distinguish a missing original ZIP from a ZIP that could not be verified. */
export type OriginalZipInspection = { state: 'available'; bytes: Uint8Array } | { state: 'absent' } | { state: 'unverified' };

export async function inspectOriginalPackageZip(read: () => Promise<Uint8Array | undefined>): Promise<OriginalZipInspection> {
  try {
    const bytes = await read();
    return bytes === undefined ? { state: 'absent' } : { state: 'available', bytes };
  } catch {
    return { state: 'unverified' };
  }
}
