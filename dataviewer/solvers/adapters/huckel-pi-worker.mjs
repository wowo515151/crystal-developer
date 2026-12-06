import { calculateHuckelPi } from './huckel-pi-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  let phase = 'calculation';
  try {
    const result = calculateHuckelPi(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError ? 'HUCKEL_INPUT_OR_MODEL_REJECTED' : 'HUCKEL_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase, code, message: String(error?.message || 'Hückel calculation failed.').slice(0, 240) });
  }
});
