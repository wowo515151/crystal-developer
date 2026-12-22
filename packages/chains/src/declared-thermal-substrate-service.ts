import { assessThermalSubstrate } from '../../applications/src/thermal-substrate.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
/** Evaluate caller-declared records under the existing applicability contract. No model output is promoted to specimen evidence. */
export function screenDeclaredThermalSubstrate(request:unknown, signal?:AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Screen cancelled.'),{code:'CANCELLED'}); };
  active(); const result = assessThermalSubstrate(request,ownedCatalogueContracts); active(); return result;
}
