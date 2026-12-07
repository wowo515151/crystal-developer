import { calculateFirstPartyMassWeightedANM } from './first-party-mass-weighted-anm-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    // Calculation always revalidates the exact six-key request in this worker.
    const result = calculateFirstPartyMassWeightedANM(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_MASS_WEIGHTED_ANM_INPUT_OR_MODEL_REJECTED' : 'FIRST_PARTY_MASS_WEIGHTED_ANM_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Mass-weighted ANM calculation failed.').slice(0, 240) });
  }
});
