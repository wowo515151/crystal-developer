import { evaluateAlnNanocrystallineThermal } from '../../applications/src/aln-nanocrystalline-thermal.ts';
import { sha256Text } from './sha256.ts';
export async function evaluateAlnThermal(text:string, request:unknown, signal?:AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Evaluation cancelled.'), { code:'CANCELLED' }); };
  active(); const value = await evaluateAlnNanocrystallineThermal(text,request,sha256Text); active(); return value;
}
