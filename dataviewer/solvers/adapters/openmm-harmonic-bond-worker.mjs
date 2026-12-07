import { validateOpenMMHarmonicBondInput, openmmHarmonicBondBridgeArrays,
  openmmHarmonicBondInitializeArguments, buildOpenMMHarmonicBondResult } from './openmm-harmonic-bond-contract.mjs';
import { loadPinnedOpenMMExplicitRuntime, evaluateOpenMMExplicit } from './openmm-explicit-runtime.mjs';

function errorText(error) {
  return (typeof error?.message === 'string' ? error.message : 'OpenMM harmonic-bond operation failed.').slice(0, 320);
}

async function compute(input) {
  const request = validateOpenMMHarmonicBondInput(input);
  const arrays = openmmHarmonicBondBridgeArrays(request);
  const module = await loadPinnedOpenMMExplicitRuntime();
  return evaluateOpenMMExplicit(module, { kind: 'harmonic-bond', scalarCount: 6, arrays,
    initializeArguments: openmmHarmonicBondInitializeArguments,
    acceptNative: native => buildOpenMMHarmonicBondResult(request, native) });
}

// Same single-request disposable lifecycle. Cancellation termination does not
// guarantee native destruction. Original bond output/provenance stays in its
// unchanged contract; only common loader/heap/getter/cleanup code is extracted.
let accepted = false;
self.addEventListener('message', async event => {
  const message = event.data;
  if (accepted || message?.type !== 'run' || message.requestId !== 1) return;
  accepted = true;
  try { self.postMessage({ type: 'result', requestId: 1, result: await compute(message.request) }); }
  catch (error) { self.postMessage({ type: 'error', requestId: 1, message: errorText(error) }); }
  finally { self.close(); }
});
