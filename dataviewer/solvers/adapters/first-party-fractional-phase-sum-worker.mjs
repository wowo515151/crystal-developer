import { calculateFirstPartyFractionalPhaseSum } from './first-party-fractional-phase-sum-core.mjs';
import { validateFirstPartyFractionalPhaseSumInput } from './first-party-fractional-phase-sum-contract.mjs';
import { buildFirstPartyFractionalPhaseSumResult } from './first-party-fractional-phase-sum-result.mjs';

const FAILURE_CODES = new Set([
  'FIRST_PARTY_FRACTIONAL_PHASE_SUM_INPUT_REJECTED',
  'FIRST_PARTY_FRACTIONAL_PHASE_SUM_CALCULATION_FAILED',
]);

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const input = validateFirstPartyFractionalPhaseSumInput(message.input);
    const coreResult = calculateFirstPartyFractionalPhaseSum(input);
    const result = buildFirstPartyFractionalPhaseSumResult(input, coreResult);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_FRACTIONAL_PHASE_SUM_INPUT_REJECTED'
      : 'FIRST_PARTY_FRACTIONAL_PHASE_SUM_CALCULATION_FAILED';
    self.postMessage({
      type: 'error', requestId: 1,
      code: FAILURE_CODES.has(code) ? code : 'FIRST_PARTY_FRACTIONAL_PHASE_SUM_CALCULATION_FAILED',
      message: String(error?.message || 'Fractional phase-sum worker failed.').slice(0, 240),
    });
  }
});

