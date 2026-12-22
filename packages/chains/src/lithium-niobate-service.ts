import { evaluateLithiumNiobate } from '../../applications/src/lithium-niobate.ts';
import { sha256Text } from './sha256.ts';
export async function evaluateLithiumNiobateAxial(text: string, request: unknown, signal?: AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Evaluation cancelled.'), { code: 'CANCELLED' }); };
  active(); const value = await evaluateLithiumNiobate(text, request, sha256Text); active(); return value;
}
