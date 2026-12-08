import { calculateFirstPartyPairDistanceHistogram } from './first-party-pair-distance-histogram-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const result = calculateFirstPartyPairDistanceHistogram(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_INPUT_REJECTED'
      : 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Pair-distance histogram calculation failed.').slice(0, 240) });
  }
});
