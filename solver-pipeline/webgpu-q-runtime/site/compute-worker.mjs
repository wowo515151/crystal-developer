import { runCpuH2 } from './engine.mjs';

self.addEventListener('message', event => {
  const requestId = typeof event.data?.requestId === 'string' ? event.data.requestId.slice(0, 64) : '';
  try {
    const result = runCpuH2(event.data?.request);
    self.postMessage({ requestId, result });
  } catch (error) {
    const message = error instanceof TypeError || error instanceof RangeError ? error.message : 'calculation failed';
    self.postMessage({ requestId, error: { name: error instanceof TypeError ? 'InputError' : 'CalculationError', message: String(message).slice(0, 200) } });
  }
});
