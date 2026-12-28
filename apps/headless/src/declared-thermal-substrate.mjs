import { reassessDeclaredThermalSubstrateConditions, screenDeclaredThermalSubstrate }
  from '../../../packages/sdk/src/declared-thermal-substrate-native.mjs';

/** Headless caller surface for the shared conditional thermal-substrate service. */
export function screenThermalSubstrate(request, signal) {
  return screenDeclaredThermalSubstrate(request, signal);
}

/** Recheck an exact retained result at new declared conditions; no transfer or qualification. */
export function reassessThermalSubstrateConditions(retainedResult, changes, signal) {
  return reassessDeclaredThermalSubstrateConditions(retainedResult, changes, signal);
}
