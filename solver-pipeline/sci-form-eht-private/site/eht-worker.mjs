import initialize from '../upstream/sci_form_wasm.js';
import { eht_calculate, solve_eht } from '../upstream/sci_form_wasm.js';
import { normalizeResult, parseRequest } from './result-contract.mjs';

let initialized = false;
let initializationError = null;
try {
  await initialize();
  initialized = true;
  self.postMessage({ type: 'ready' });
} catch {
  initializationError = 'wasm_initialization_failed';
  self.postMessage({ type: 'init-error', code: initializationError });
}

self.addEventListener('message', event => {
  const message = event.data;
  if (!message || message.type !== 'run' || !Number.isSafeInteger(message.id)) return;
  try {
    if (!initialized) throw new Error(initializationError || 'engine_not_initialized');
    const request = parseRequest(message.request);
    const calculate = request.api === 'solve_eht' ? solve_eht : eht_calculate;
    const raw = calculate(request.elementsJson, request.coordsFlatJson, request.k);
    const result = normalizeResult(raw, message.request);
    self.postMessage({ type: 'result', id: message.id, result });
  } catch {
    self.postMessage({ type: 'error', id: message.id, code: 'invalid_or_engine_result' });
  }
});
