import { compareMgoIndependentReference } from '../../../packages/chains/src/mgo-independent-reference.ts';
import { renderMgoProductContext } from '../../../packages/chains/src/mgo-product-applicability.mjs';

export function mountMgoIndependent(container) {
  const root = container.ownerDocument.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Periclase cross-study density screen</legend>
    <p>Compare the fixed 300 K model with the Li et al. initial increasing-pressure rows. The 0.5% threshold is a screening choice.</p>
    <p>These crystal-volume estimates cannot supply a product density, accepted yield or cost. See <a href="#nominal-process">nominal process</a> and <a href="#cost-study">cost comparison</a>.</p>
    <button type="button" data-run>Compare references</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">No comparison requested.</p><div data-context></div><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-' + name + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  const stop = message => { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; };
  async function read(url, length, signal) {
    if (url.origin !== location.origin) throw Error();
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal });
    if (!response.ok || response.url !== url.href || !response.body) throw Error();
    const reader = response.body.getReader(), bytes = new Uint8Array(length);
    let offset = 0;
    try {
      for (;;) {
        const part = await reader.read(); if (part.done) break;
        if (offset + part.value.length > length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value, offset); offset += part.value.length;
      }
    } finally { reader.releaseLock(); }
    if (offset !== length) throw Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  el('cancel').addEventListener('click', () => stop('Comparison cancelled.'), { signal: listeners.signal });
  el('run').addEventListener('click', async () => {
    stop('Reading pinned references.'); el('result').textContent = ''; el('context').replaceChildren();
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const base = '../../../packages/ceramics/data/';
      const model = await read(new URL(base + 'mgo-speziale-2001-eos.json', import.meta.url), 1477, controller.signal);
      const reference = await read(new URL(base + 'mgo-li-2006-independent.json', import.meta.url), 2281, controller.signal);
      const result = await compareMgoIndependentReference(model, reference, controller.signal);
      if (!disposed && token === generation) {
        renderMgoProductContext(el('context'), result);
        el('result').textContent = JSON.stringify(result, null, 2);
        el('status').textContent = 'Comparison complete. Absolute pressure and specimen qualification remain unknown.';
      }
    } catch {
      if (!disposed && token === generation) el('status').textContent = 'Comparison unavailable.';
    } finally {
      if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; }
    }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
