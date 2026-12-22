import { estimateMgoEos } from '../../../packages/chains/src/mgo-eos-service.ts';

export function mountMgoEos(container) {
  const root = container.ownerDocument.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Periclase 300 K compression model</legend>
    <label>Pressure (GPa, 0–52.2) <input data-pressure type="number" min="0" max="52.2" step="any" value="16"></label>
    <button type="button" data-estimate>Estimate crystal density</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Fixed 300 K isotherm. Product density is unknown.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-' + name + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function cancel(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  el('pressure').addEventListener('input', () => { cancel('Pressure changed. Estimate again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => cancel('Estimate cancelled.'), { signal: listeners.signal });
  el('estimate').addEventListener('click', async () => {
    cancel('Reading the pinned source.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const pressureGPa = el('pressure').valueAsNumber;
      const url = new URL('../../../packages/ceramics/data/mgo-speziale-2001-eos.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(1477); let size = 0;
      try {
        for (;;) { const part = await reader.read(); if (part.done) break;
          if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
          bytes.set(part.value, size); size += part.value.length; }
      } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await estimateMgoEos(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { pressureGPa }, controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value, null, 2);
        el('status').textContent = 'Crystal model estimate complete. Product density and strength remain unknown.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Estimate unavailable for this input or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
