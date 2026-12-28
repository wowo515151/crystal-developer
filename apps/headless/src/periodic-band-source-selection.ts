import { selectPeriodicBandSources } from '../../../packages/data/src/periodic-band-source-selection.ts';

/** Headless read-only route to the fixed periodic-band source inventory. */
export async function inspectPeriodicBandSources(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(Error('Periodic band source selection cancelled'), { code: 'CANCELLED' });
  const result = selectPeriodicBandSources(request);
  if (signal?.aborted) throw Object.assign(Error('Periodic band source selection cancelled'), { code: 'CANCELLED' });
  return result;
}
