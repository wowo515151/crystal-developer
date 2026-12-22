import { readNativeSiliconCubicSource } from './native-silicon-cubic-host.mjs';
import { predictSiliconDirection } from '../../../packages/chains/src/silicon-directional-prediction.ts';
export async function predictNativeSiliconDirection(request, signal) {
  return predictSiliconDirection(await readNativeSiliconCubicSource(signal), request, signal);
}
