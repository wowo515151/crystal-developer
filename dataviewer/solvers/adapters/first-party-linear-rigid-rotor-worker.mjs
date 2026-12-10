import { calculateFirstPartyLinearRigidRotor } from './first-party-linear-rigid-rotor-core.mjs';

let requestAccepted = false;
self.addEventListener('message', event => {
  const message = event.data;
  if (requestAccepted || message?.type !== 'run' || message.requestId !== 1) return;
  requestAccepted = true;
  try {
    const result = calculateFirstPartyLinearRigidRotor(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_LINEAR_RIGID_ROTOR_INPUT_OR_MODEL_REJECTED'
      : 'FIRST_PARTY_LINEAR_RIGID_ROTOR_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Linear rigid-rotor calculation failed.').slice(0, 240) });
  }
});
