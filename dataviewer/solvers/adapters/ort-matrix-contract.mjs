// A fixed authored ONNX MatMul graph, A times identity. No model import or training.
const fail = () => { throw Error('ORT_INPUT'); };
function field(value, name) {
  const d = Object.getOwnPropertyDescriptor(value, name);
  if (!d?.enumerable || !Object.hasOwn(d, 'value')) fail();
  return d.value;
}
export function prepareOrtMatrix(value) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype
    || Reflect.ownKeys(value).length !== 2) fail();
  const provider = field(value, 'provider'), matrix = field(value, 'matrix');
  if (!['wasm', 'webgpu'].includes(provider) || !Array.isArray(matrix)
    || Object.getPrototypeOf(matrix) !== Array.prototype || matrix.length !== 4
    || Reflect.ownKeys(matrix).length !== 5) fail();
  const copy = Array.from({ length: 4 }, (_, i) => {
    const n = field(matrix, String(i));
    if (!Number.isSafeInteger(n) || Math.abs(n) > 16) fail();
    return n;
  });
  return Object.freeze({ provider, matrix: Object.freeze(copy) });
}
const text = s => [...new TextEncoder().encode(s)];
const varint = n => { const out = []; while (n > 127) { out.push((n & 127) | 128); n >>>= 7; } out.push(n); return out; };
const number = (key, n) => [...varint(key * 8), ...varint(n)];
const bytes = (key, data) => [...varint(key * 8 + 2), ...varint(data.length), ...data];
const string = (key, s) => bytes(key, text(s));
function valueInfo(name) {
  const dimension = bytes(1, number(1, 2));
  const tensor = [...number(1, 1), ...bytes(2, [...dimension, ...dimension])];
  return [...string(1, name), ...bytes(2, bytes(1, tensor))];
}
export function authoredOrtGraph() {
  const node = [...string(1, 'A'), ...string(1, 'I'), ...string(2, 'Y'), ...string(4, 'MatMul')];
  const graph = [...bytes(1, node), ...string(2, 'identity-matmul'),
    ...bytes(11, valueInfo('A')), ...bytes(11, valueInfo('I')), ...bytes(12, valueInfo('Y'))];
  return Uint8Array.from([...number(1, 8), ...bytes(7, graph), ...bytes(8, number(2, 13))]);
}
export async function ortRequestHash(request) {
  const data = new TextEncoder().encode(JSON.stringify(prepareOrtMatrix(request)));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(n => n.toString(16).padStart(2, '0')).join('');
}
export const ORT_CODES = Object.freeze(['ORT_BIND', 'ORT_ISOLATION', 'ORT_ADAPTER', 'ORT_DEVICE',
  'ORT_IMPORT', 'ORT_FLAGS', 'ORT_SESSION', 'ORT_SESSION_MODEL', 'ORT_SESSION_RUNTIME', 'ORT_SESSION_POLICY',
  'ORT_SESSION_FALLBACK', 'ORT_SESSION_OTHER', 'ORT_TENSOR', 'ORT_RUN', 'ORT_OUTPUT', 'ORT_WORKERS',
  'ORT_DISPATCH', 'ORT_RELEASE', 'ORT_PROTOCOL']);
