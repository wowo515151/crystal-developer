import { evaluateSapphireIndices } from '../../../packages/chains/src/sapphire-dispersion-service.ts';
import { sapphireDispersionBytes } from '../../../packages/applications/src/sapphire-dispersion.ts';
export function mountSapphireDispersion(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Sapphire principal indices</legend>
    <label>Wavelength (nm) <input data-wavelength type="number" min="200" max="5000" step="any" value="589.3"></label>
    <label>Temperature (°C) <input data-temperature type="number" value="20" readonly></label>
    <button type="button" data-estimate>Evaluate indices</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Source-bound principal indices only.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = k => root.querySelector('[data-' + k + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  el('wavelength').addEventListener('input', () => { stop('Inputs changed. Evaluate again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => stop('Evaluation cancelled.'), { signal: listeners.signal });
  el('estimate').addEventListener('click', async () => {
    stop('Reading pinned coefficients.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const request = { wavelengthNm: el('wavelength').valueAsNumber, temperatureC: el('temperature').valueAsNumber };
      const url = new URL('../../../packages/applications/data/sapphire-malitson-dodge.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(sapphireDispersionBytes); let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value, size); size += part.value.length; } } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await evaluateSapphireIndices(new TextDecoder('utf-8', { fatal: true }).decode(bytes), request, controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value, null, 2);
        el('status').textContent = 'Indices evaluated. Extinction and specimen uncertainty remain unknown.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Indices unavailable for this input or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
