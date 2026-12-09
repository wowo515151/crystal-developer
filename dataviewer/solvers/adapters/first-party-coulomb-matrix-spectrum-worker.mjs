import { calculateFirstPartyCoulombMatrixSpectrum } from './first-party-coulomb-matrix-spectrum-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const result = calculateFirstPartyCoulombMatrixSpectrum(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_COULOMB_MATRIX_SPECTRUM_INPUT_OR_MODEL_REJECTED'
      : 'FIRST_PARTY_COULOMB_MATRIX_SPECTRUM_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Coulomb-matrix spectrum worker failed.').slice(0, 240) });
  }
});
