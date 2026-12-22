import { evaluateMunroElasticity } from '../../ceramics/src/munro-elasticity.ts';
import { sha256Text } from './sha256.ts';
export async function estimateMunroCeramic(text: string, request: unknown, signal?: AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Estimate cancelled.'), { code: 'CANCELLED' }); };
  active(); const value = await evaluateMunroElasticity(text, request, sha256Text); active(); return value;
}
