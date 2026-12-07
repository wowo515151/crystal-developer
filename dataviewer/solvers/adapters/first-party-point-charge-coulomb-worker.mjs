import { calculateFirstPartyPointChargeCoulomb } from './first-party-point-charge-coulomb-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const result = calculateFirstPartyPointChargeCoulomb(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_POINT_CHARGE_COULOMB_INPUT_OR_MODEL_REJECTED'
      : 'FIRST_PARTY_POINT_CHARGE_COULOMB_CALCULATION_FAILED';
    self.postMessage({
      type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Point-charge calculation failed.').slice(0, 240),
    });
  }
});