import { assessMgoMagnesiteCalcinationContext } from '../../chains/src/mgo-magnesite-calcination-context.mjs';

export function assessNativeMgoMagnesiteCalcination(request, signal) {
  if (signal?.aborted) throw Object.assign(Error('Request cancelled.'), { code: 'CANCELLED' });
  return assessMgoMagnesiteCalcinationContext(request);
}
