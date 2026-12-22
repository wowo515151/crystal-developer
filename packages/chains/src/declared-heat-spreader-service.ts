import { assessHeatSpreader } from '../../applications/src/heat-spreader.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
export function screenDeclaredHeatSpreader(request: unknown, signal?: AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Screen cancelled.'),{code:'CANCELLED'}); };
  active(); const result=assessHeatSpreader(request,ownedCatalogueContracts); active(); return result;
}
