import { calculateFirstPartySphereUnionArea } from './first-party-sphere-union-area-core.mjs';

self.addEventListener('message', event => {
  const message = event.data;
  if (message?.type !== 'run' || message.requestId !== 1) return;
  try {
    const result = calculateFirstPartySphereUnionArea(message.input);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    const code = error instanceof TypeError || error instanceof RangeError
      ? 'FIRST_PARTY_SPHERE_UNION_AREA_INPUT_REJECTED'
      : 'FIRST_PARTY_SPHERE_UNION_AREA_CALCULATION_FAILED';
    self.postMessage({ type: 'error', requestId: 1, phase: 'calculation', code,
      message: String(error?.message || 'Sphere-union-area calculation failed.').slice(0, 240) });
  }
});
