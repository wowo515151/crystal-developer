import { openRetainedCatalogue } from './retained-structure-host.ts';
import { projectVerifiedRetainedGeometry } from '../../../packages/chains/src/retained-geometry-projection.ts';

export async function projectRetainedGeometry(request: unknown, signal?: AbortSignal) {
  return projectVerifiedRetainedGeometry(await openRetainedCatalogue(signal), request, signal);
}
