import { evaluateMgoEosReference } from '../../ceramics/src/mgo-eos-reference.ts';
import { sha256Text } from './sha256.ts';

export async function estimateMgoEos(text: string, request: unknown, signal?: AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Estimate cancelled.'), { code: 'CANCELLED' }); };
  active();
  const value = await evaluateMgoEosReference(text, request, sha256Text);
  active();
  return value;
}
