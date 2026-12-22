import { evaluateMgoAggregateSpecificStiffness } from '../../ceramics/src/mgo-aggregate-specific-stiffness.ts';
import { sha256Text } from './sha256.ts';
export async function estimateMgoSpecificStiffness(text:string,request:unknown,signal?:AbortSignal) {
  const active = () => { if (signal?.aborted) throw Object.assign(Error('Evaluation cancelled.'),{code:'CANCELLED'}); };
  active(); const value = await evaluateMgoAggregateSpecificStiffness(text,request,sha256Text); active(); return value;
}
