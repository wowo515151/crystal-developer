import { estimateSiliconAggregate } from '../../../packages/chains/src/silicon-aggregate-elasticity.ts';

export function mountSiliconAggregate(container) {
  const root = container.ownerDocument.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Ideal random aggregate estimate</legend>
    <label>Shear averaging <select data-averaging><option value="voigt">Voigt</option>
    <option value="reuss">Reuss</option><option value="hill" selected>Hill arithmetic</option></select></label>
    <button type="button" data-estimate>Estimate</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Select an averaging assumption.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-' + name + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function cancel(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  el('averaging').addEventListener('change', () => { cancel('Selection changed. Estimate again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => cancel('Estimate cancelled.'), { signal: listeners.signal });
  el('estimate').addEventListener('click', async () => {
    cancel('Reading the pinned source.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const averaging = el('averaging').value;
      const url = new URL('../../../packages/ceramics/data/silicon-cubic-zhang-2014.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(1348);
      let size = 0;
      try {
        for (;;) {
          const part = await reader.read(); if (part.done) break;
          if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
          bytes.set(part.value, size); size += part.value.length;
        }
      } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await estimateSiliconAggregate(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { averaging }, controller.signal);
      if (!disposed && token === generation) {
        el('result').textContent = JSON.stringify(value, null, 2);
        el('status').textContent = 'Ideal aggregate estimate complete. Specimen and temperature remain unknown.';
      }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Estimate unavailable.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
