import { estimateMunroCeramic } from '../../../packages/chains/src/munro-ceramic-service.ts';
import { munroElasticityBytes } from '../../../packages/ceramics/src/munro-elasticity.ts';
export function mountMunroCeramic(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Polycrystalline ceramic elastic fit</legend>
    <label>Material <select data-material><option value="alumina">Alumina</option><option value="spinel">Magnesium aluminate spinel</option></select></label>
    <label>Temperature (°C) <input data-temperature type="number" min="0" max="1000" step="any" value="20"></label>
    <label>Porosity fraction <input data-porosity type="number" min="0" max="0.9" step="any" value="0.1"></label>
    <button type="button" data-estimate>Evaluate fit</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Source-bound fit only.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = k => root.querySelector('[data-' + k + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  for (const key of ['material','temperature','porosity']) el(key).addEventListener('input', () => {
    stop('Inputs changed. Evaluate again.'); el('result').textContent = '';
    const spinel = el('material').value === 'spinel';
    el('temperature').max = spinel ? '1200' : '1000'; el('porosity').max = spinel ? '0.38' : '0.9';
  }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => stop('Estimate cancelled.'), { signal: listeners.signal });
  el('estimate').addEventListener('click', async () => {
    stop('Reading pinned fit.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const request = { material: el('material').value, temperatureC: el('temperature').valueAsNumber, porosity: el('porosity').valueAsNumber };
      const url = new URL('../../../packages/ceramics/data/munro-2004-elasticity.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(munroElasticityBytes); let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value, size); size += part.value.length; } } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await estimateMunroCeramic(new TextDecoder('utf-8', { fatal: true }).decode(bytes), request, controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value, null, 2);
        el('status').textContent = 'Fit evaluated. Product strength and density remain unknown.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Fit unavailable for this input or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
