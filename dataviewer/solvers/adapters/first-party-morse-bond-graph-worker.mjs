import { calculateFirstPartyMorseBondGraph } from './first-party-morse-bond-graph-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const result = calculateFirstPartyMorseBondGraph(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_MORSE_BOND_GRAPH_INPUT_OR_MODEL_REJECTED'
      : 'FIRST_PARTY_MORSE_BOND_GRAPH_CALCULATION_FAILED';
    self.postMessage({
      type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Morse bond graph calculation failed.').slice(0, 240),
    });
  }
});
