import { validateSolverResult } from '../adapter-contract.mjs';

const fail = () => { throw new TypeError('Invalid bounded HiGHS LP model.'); };
function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail();
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some(key => !keys.includes(key))) fail();
  return keys.map(key => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    return d.value;
  });
}
function array(value, min, max, convert) {
  if (!Array.isArray(value) || value.length < min || value.length > max
    || Reflect.ownKeys(value).length !== value.length + 1) fail();
  return Array.from({ length: value.length }, (_, i) => {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
    return convert(d.value);
  });
}
function integer(n) { if (!Number.isSafeInteger(n) || Math.abs(n) > 1000) fail(); return n; }
const pair = value => array(value, 2, 2, integer);

/** Copy a bounded, data-only maximization model with nonnegative variables. */
export function prepareHighsLP(input) {
  const [objective, rows] = fields(input, ['objective', 'rows']);
  const c = pair(objective);
  if (c.every(n => n === 0)) fail();
  const constraints = array(rows, 1, 4, row => {
    const [coefficients, upper] = fields(row, ['coefficients', 'upper']);
    const a = pair(coefficients), b = integer(upper);
    if (a.every(n => n === 0)) fail();
    return Object.freeze({ coefficients: Object.freeze(a), upper: b });
  });
  return Object.freeze({ objective: Object.freeze(c), rows: Object.freeze(constraints) });
}

const expression = ([a, b]) => `${a < 0 ? '-' : ''}${Math.abs(a)} x1 ${b < 0 ? '-' : '+'} ${Math.abs(b)} x2`;
export function highsLPText(model) {
  const m = prepareHighsLP(model);
  return ['Maximize', ' obj: ' + expression(m.objective), 'Subject To',
    ...m.rows.map((r, i) => ` r${i + 1}: ${expression(r.coefficients)} <= ${r.upper}`),
    'Bounds', ' x1 >= 0', ' x2 >= 0', 'End'].join('\n');
}
export async function highsModelHash(model) {
  const bytes = new TextEncoder().encode(JSON.stringify(prepareHighsLP(model)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('');
}
const close = (a, b) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));
export function validateHighsLPResult(raw, model, hash) {
  const m = prepareHighsLP(model);
  const [status, boundHash, objective, x, y] = fields(raw, ['status', 'modelHash', 'objective', 'x1', 'x2']);
  if (status !== 'Optimal' || boundHash !== hash || !/^[a-f0-9]{64}$/.test(hash)
    || ![objective, x, y].every(Number.isFinite) || x < -1e-7 || y < -1e-7) fail();
  for (const { coefficients: [a, b], upper } of m.rows) {
    const lhs = a * x + b * y;
    if (lhs > upper && !close(lhs, upper)) fail();
  }
  if (!close(objective, m.objective[0] * x + m.objective[1] * y)) fail();
  return validateSolverResult({ summary: 'HiGHS bounded continuous LP, reported optimal.',
    metrics: [{ label: 'Objective', value: objective, units: 'model units' },
      { label: 'x1', value: x, units: 'model units' }, { label: 'x2', value: y, units: 'model units' }],
    provenance: { solver: 'HiGHS-JS', version: '1.16.1', modelHash: hash, kernel: 'single-threaded' } });
}
