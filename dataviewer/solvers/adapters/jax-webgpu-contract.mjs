import { validateSolverResult } from '../adapter-contract.mjs';

const invalid = () => { throw new TypeError('Invalid bounded JAX WebGPU system.'); };
function own(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  const actual = Reflect.ownKeys(value);
  if (actual.length !== keys.length || actual.some(k => !keys.includes(k))) invalid();
  return keys.map(k => {
    const d = Object.getOwnPropertyDescriptor(value, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) invalid();
    return d.value;
  });
}
function pair(a, convert) {
  if (!Array.isArray(a) || a.length !== 2 || Reflect.ownKeys(a).length !== 3) invalid();
  return Object.freeze([0, 1].map(i => {
    const d = Object.getOwnPropertyDescriptor(a, String(i));
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) invalid();
    return convert(d.value);
  }));
}
const integer = n => { if (!Number.isSafeInteger(n) || Math.abs(n) > 1000) invalid(); return n; };
export function prepareJaxSystem(input) {
  const [matrix, rhs] = own(input, ['matrix', 'rhs']);
  const a = pair(matrix, row => pair(row, integer)), b = pair(rhs, integer);
  if (a[0][0] * a[1][1] === a[0][1] * a[1][0]) invalid();
  return Object.freeze({ matrix: a, rhs: b });
}
export function inspectJaxSolution(raw, model) {
  const m = prepareJaxSystem(model);
  const [solution, dispatches, device] = own(raw, ['solution', 'dispatches', 'device']);
  const x = pair(solution, n => { if (!Number.isFinite(n) || Math.abs(n) > 1e9) invalid(); return n; });
  if (device !== 'webgpu' || !Number.isSafeInteger(dispatches) || dispatches < 1) invalid();
  const residual = Math.max(...m.matrix.map((r, i) => Math.abs(r[0]*x[0] + r[1]*x[1] - m.rhs[i])));
  if (residual > 2e-5 * Math.max(1, ...m.rhs.map(Math.abs))) invalid();
  return validateSolverResult({ summary: 'JAX-js WebGPU bounded linear solve.',
    metrics: [{ label: 'x1', value: x[0], units: 'model units' },
      { label: 'x2', value: x[1], units: 'model units' },
      { label: 'Residual infinity norm', value: residual, units: 'model units' }],
    provenance: { solver: 'JAX-js', version: '0.1.30', backend: device, dispatches } });
}
