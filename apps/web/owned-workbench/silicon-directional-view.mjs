import { predictSiliconDirection } from '../../../packages/chains/src/silicon-directional-prediction.ts';

export function mountSiliconDirectionalPrediction(container) {
  const root = container.ownerDocument.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Conditional single-crystal prediction</legend>
    <label>Conventional cubic direction <input data-direction value="2,1,0" maxlength="32"></label>
    <button type="button" data-predict>Predict Young modulus</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Enter three integer Miller direction indices.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-' + name + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function cancel(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  el('direction').addEventListener('input', () => { cancel('Direction changed. Predict again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => cancel('Prediction cancelled.'), { signal: listeners.signal });
  el('predict').addEventListener('click', async () => {
    cancel('Reading the pinned source.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const parts = el('direction').value.split(',').map(s => s.trim());
      if (parts.length !== 3 || parts.some(s => !/^-?\d{1,7}$/.test(s))) throw Error();
      const direction = parts.map(Number);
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
      const result = await predictSiliconDirection(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { direction }, controller.signal);
      if (!disposed && token === generation) {
        el('result').textContent = JSON.stringify(result, null, 2);
        el('status').textContent = 'Conditional single-crystal prediction complete. Temperature and specimen remain unknown.';
      }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Prediction unavailable. Enter a nonzero integer direction within the supported range.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
