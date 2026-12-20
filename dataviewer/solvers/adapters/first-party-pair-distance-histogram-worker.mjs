import { calculateFirstPartyPairDistanceHistogram } from './first-party-pair-distance-histogram-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  const tracked = message?.type === 'run-tracked' && Number.isSafeInteger(message.requestId) && message.requestId > 0;
  if (!tracked && (message?.type !== 'run' || message.requestId !== 1)) return;
  try {
    if (tracked) self.postMessage({ type: 'started', requestId: message.requestId });
    const result = calculateFirstPartyPairDistanceHistogram(message.input);
    self.postMessage({ type: 'result', requestId: message.requestId, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_INPUT_REJECTED'
      : 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: message.requestId, phase: 'calculation', code,
      message: String(error?.message || 'Pair-distance histogram calculation failed.').slice(0, 240) });
  }
});
