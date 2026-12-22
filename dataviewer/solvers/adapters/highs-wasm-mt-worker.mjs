import { prepareHighsLP, highsModelHash, validateHighsLPResult } from './highs-lp-contract.mjs';

const base = new URL('./highs-mt-runtime/', import.meta.url);
const pins = [['lazy.mjs', 34994, '3d93de97bd92498ef9981b7ca6edadf0ab03f2e4'],
  ['highs.mt.mjs', 3833763, 'bcb6fe9fa6ee70d6dcd3ea5d4897ae9f5303f3ff']];
async function verifyAsset([name, size, pin]) {
  const response = await fetch(new URL(name, base), { cache: 'no-store', redirect: 'error', credentials: 'same-origin' });
  if (!response.ok || !response.body) throw Error();
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try { for (;;) { const { value, done } = await reader.read(); if (done) break;
    length += value.length; if (length > size) throw Error(); chunks.push(value); } }
  finally { await reader.cancel().catch(() => {}); }
  if (length !== size) throw Error();
  const prefix = new TextEncoder().encode(`blob ${size}\0`), bytes = new Uint8Array(prefix.length + size);
  bytes.set(prefix); let offset = prefix.length;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-1', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
  if (hash !== pin) throw Error();
}
self.addEventListener('message', async ({ data }) => {
  let code = 'HMT_BIND', solver, workers = 0, messages = 0, shared = false;
  try {
    const model = prepareHighsLP(data.model), hash = await highsModelHash(model);
    if (hash !== data.hash || !Number.isSafeInteger(data.id)) throw Error();
    code = 'HMT_ISOLATION';
    if (!crossOriginIsolated || typeof SharedArrayBuffer !== 'function') throw Error();
    const RealWorker = self.Worker, RealMemory = WebAssembly.Memory;
    self.Worker = class extends RealWorker {
      constructor(...args) { super(...args); workers++; this.addEventListener('message', () => messages++); }
    };
    WebAssembly.Memory = new Proxy(RealMemory, { construct(target, args) {
      const memory = Reflect.construct(target, args);
      if (memory.buffer instanceof SharedArrayBuffer) shared = true;
      return memory;
    } });
    code = 'HMT_ASSET'; await Promise.all(pins.map(verifyAsset));
    code = 'HMT_IMPORT'; const { create } = await import(new URL('lazy.mjs', base).href);
    code = 'HMT_INIT'; solver = await create({ variant: 'mt', moduleUrl: new URL('highs.mt.mjs', base).href });
    code = 'HMT_SOLVE';
    const x = model.objective.map((cost, i) => solver.addVar({ lb: 0, cost, name: 'x' + (i + 1) }));
    for (const [i, row] of model.rows.entries()) solver.addConstraint({
      terms: row.coefficients.map((coefficient, j) => [x[j], coefficient]), ub: row.upper, name: 'r' + (i + 1),
    });
    solver.setObjectiveSense('maximize');
    const result = solver.solve({ threads: 2, timeLimit: 10 });
    code = 'HMT_RESULT';
    if (!result.isOptimal || !shared || !workers || !messages) throw Error();
    const raw = { status: 'Optimal', modelHash: hash, objective: result.objectiveValue,
      x1: result.value(x[0]), x2: result.value(x[1]) };
    validateHighsLPResult(raw, model, hash);
    code = 'HMT_RELEASE'; solver[Symbol.dispose](); solver = null;
    self.postMessage({ id: data.id, ok: true, raw, workers, messages, shared });
  } catch {
    try { solver?.[Symbol.dispose](); } catch {}
    self.postMessage({ id: data?.id, ok: false, code });
  }
}, { once: true });
