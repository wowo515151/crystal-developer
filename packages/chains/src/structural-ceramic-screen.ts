import { assessStructuralCeramic as assess } from '../../applications/src/structural-ceramic.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
export function assessStructuralCeramic(input: unknown, signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(Error('Screen cancelled.'), { code: 'CANCELLED' });
  const result = assess(input, ownedCatalogueContracts);
  if (signal?.aborted) throw Object.assign(Error('Screen cancelled.'), { code: 'CANCELLED' });
  return result;
}
