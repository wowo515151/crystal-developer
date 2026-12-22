import { evaluateSapphireDispersion } from '../../applications/src/sapphire-dispersion.ts';
import { sha256Text } from './sha256.ts';
export async function evaluateSapphireIndices(text: string, request: unknown, signal?: AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Evaluation cancelled.'), { code: 'CANCELLED' }); };
  active(); const value = await evaluateSapphireDispersion(text, request, sha256Text); active(); return value;
}
