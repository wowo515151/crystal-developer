import { openRetainedCatalogue } from './retained-structure-host.ts';
import { executeVerifiedRetainedReciprocalPlane } from '../../../packages/chains/src/retained-reciprocal-plane.ts';

export async function executeRetainedReciprocalPlane(request: unknown, signal?: AbortSignal) {
  return executeVerifiedRetainedReciprocalPlane(await openRetainedCatalogue(signal), request, signal);
}
