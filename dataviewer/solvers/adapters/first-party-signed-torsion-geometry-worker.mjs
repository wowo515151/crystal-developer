import { calculateFirstPartySignedTorsionGeometry } from './first-party-signed-torsion-geometry-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const result = calculateFirstPartySignedTorsionGeometry(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_SIGNED_TORSION_GEOMETRY_INPUT_OR_MODEL_REJECTED'
      : 'FIRST_PARTY_SIGNED_TORSION_GEOMETRY_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Signed-torsion worker failed.').slice(0, 240) });
  }
});
