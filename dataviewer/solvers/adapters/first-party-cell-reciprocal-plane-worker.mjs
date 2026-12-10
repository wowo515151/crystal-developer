import { calculateFirstPartyCellReciprocalPlane } from './first-party-cell-reciprocal-plane-core.mjs';
import { buildFirstPartyCellReciprocalPlaneResult } from './first-party-cell-reciprocal-plane-result.mjs';
import { validateFirstPartyCellReciprocalPlaneInput } from './first-party-cell-reciprocal-plane-contract.mjs';

const FAILURE_CODES = new Set([
  'FIRST_PARTY_CELL_RECIPROCAL_PLANE_INPUT_REJECTED',
  'FIRST_PARTY_CELL_RECIPROCAL_PLANE_CALCULATION_FAILED',
]);

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const input = validateFirstPartyCellReciprocalPlaneInput(message.input);
    const result = buildFirstPartyCellReciprocalPlaneResult(input, calculateFirstPartyCellReciprocalPlane(input));
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_CELL_RECIPROCAL_PLANE_INPUT_REJECTED'
      : 'FIRST_PARTY_CELL_RECIPROCAL_PLANE_CALCULATION_FAILED';
    self.postMessage({
      type: 'error',
      requestId: 1,
      code: FAILURE_CODES.has(code) ? code : 'FIRST_PARTY_CELL_RECIPROCAL_PLANE_CALCULATION_FAILED',
      message: String(error?.message || 'Cell-geometry worker failed.').slice(0, 240),
    });
  }
});
