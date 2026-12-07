import { validateOpenMMHarmonicAngleInput, openmmHarmonicAngleBridgeArrays,
  openmmHarmonicAngleInitializeArguments, buildOpenMMHarmonicAngleResult } from './openmm-harmonic-angle-contract.mjs';
import { loadPinnedOpenMMExplicitRuntime, evaluateOpenMMExplicit } from './openmm-explicit-runtime.mjs';

function errorText(error) {
  return (typeof error?.message === 'string' ? error.message : 'OpenMM harmonic-angle operation failed.').slice(0, 320);
}

async function compute(input) {
  const request = validateOpenMMHarmonicAngleInput(input);
  const arrays = openmmHarmonicAngleBridgeArrays(request);
  const module = await loadPinnedOpenMMExplicitRuntime();
  return evaluateOpenMMExplicit(module, { kind: 'harmonic-angle', scalarCount: 9, arrays,
    initializeArguments: openmmHarmonicAngleInitializeArguments,
    acceptNative: native => buildOpenMMHarmonicAngleResult(request, native) });
}

// One initialization/request per disposable worker. Adapter cancellation/timeout
// terminates the worker; it cannot guarantee that native destroy ran.
let accepted = false;
self.addEventListener('message', async event => {
  const message = event.data;
  if (accepted || message?.type !== 'run' || message.requestId !== 1) return;
  accepted = true;
  try { self.postMessage({ type: 'result', requestId: 1, result: await compute(message.request) }); }
  catch (error) { self.postMessage({ type: 'error', requestId: 1, message: errorText(error) }); }
  finally { self.close(); }
});
