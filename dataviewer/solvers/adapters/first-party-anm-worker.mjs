import { calculateFirstPartyANM } from './first-party-anm-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const result = calculateFirstPartyANM(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError ? 'FIRST_PARTY_ANM_INPUT_OR_MODEL_REJECTED' : 'FIRST_PARTY_ANM_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'First-party ANM calculation failed.').slice(0, 240) });
  }
});
