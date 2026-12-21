import { prepareHighsLP, highsLPText, highsModelHash } from './highs-lp-contract.mjs';

// Deployment must provision the exact reviewed release beside this worker.
const loaderUrl = new URL('./highs-runtime/highs.mjs', import.meta.url);
const wasmUrl = new URL('./highs-runtime/highs.wasm', import.meta.url);
const pins = ['2ff9053ac85e9474a4ad9b373c5ed85b71e3c49c549b61d4551301debb6bbaf5',
  '6d9b2ac11cf8e748df49ad1a55866dcc41ebf0669a907b4c7193fbeaa9cfe708'];
async function pinnedBytes(url, size, pin) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', credentials: 'same-origin' });
  if (!response.ok || !response.body) throw Error('ASSET');
  const reader = response.body.getReader(), chunks = []; let n = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      n += value.byteLength; if (n > size) throw Error('ASSET'); chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (n !== size) throw Error('ASSET');
  const bytes = new Uint8Array(n); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
  if (digest !== pin) throw Error('ASSET');
  return bytes;
}
self.addEventListener('message', async ({ data }) => {
  if (!Number.isSafeInteger(data?.id) || data.id < 1) return;
  let code = 'HIGHS_BINDING';
  try {
    const model = prepareHighsLP(data.model), hash = await highsModelHash(model);
    if (hash !== data.hash) throw Error('BINDING');
    code = 'HIGHS_ASSET';
    await pinnedBytes(loaderUrl, 168194, pins[0]);
    const wasmBinary = await pinnedBytes(wasmUrl, 4149570, pins[1]);
    code = 'HIGHS_IMPORT';
    const { default: loadHighs } = await import(loaderUrl.href);
    code = 'HIGHS_INIT';
    const highs = await loadHighs({ wasmBinary, locateFile: file => {
      if (file !== 'highs.wasm') throw Error('ASSET');
      return wasmUrl.href;
    } });
    self.postMessage({ type: 'started', id: data.id });
    code = 'HIGHS_SOLVE';
    const result = highs.solve(highsLPText(model), { output_flag: false });
    code = 'HIGHS_RESULT';
    const values = { status: result.Status, modelHash: hash, objective: result.ObjectiveValue,
      x1: result.Columns?.x1?.Primal, x2: result.Columns?.x2?.Primal };
    if (values.status !== 'Optimal' || ![values.objective, values.x1, values.x2].every(Number.isFinite)) throw Error('RESULT');
    self.postMessage({ type: 'result', id: data.id, result: values });
  } catch { self.postMessage({ type: 'error', id: data.id, code }); }
});
