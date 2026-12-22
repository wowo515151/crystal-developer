import { readNativeSiliconCubicSource } from './native-silicon-cubic-host.mjs';
import { estimateSiliconAggregate } from '../../../packages/chains/src/silicon-aggregate-elasticity.ts';
export async function estimateNativeSiliconAggregate(request, signal) {
  return estimateSiliconAggregate(await readNativeSiliconCubicSource(signal), request, signal);
}
