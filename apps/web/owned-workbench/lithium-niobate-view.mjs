import { evaluateLithiumNiobateAxial } from '../../../packages/chains/src/lithium-niobate-service.ts';
import { lithiumNiobateBytes } from '../../../packages/applications/src/lithium-niobate.ts';
export function mountLithiumNiobate(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>LiNbO3 real axial response</legend>
    <label>Temperature (°C) <select data-temperature>${[25,100,200,300,400,500,600,700,800,900].map(t => '<option>' + t + '</option>').join('')}</select></label>
    <label>Axial strain <input data-strain type="number" min="-0.001" max="0.001" step="any" value="0.0001"></label>
    <label>Axial field (V/m) <input data-field type="number" min="-1000000" max="1000000" step="any" value="1000"></label>
    <button type="button" data-estimate>Evaluate response</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Real source-bound response only.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = k => root.querySelector('[data-' + k + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  for (const key of ['temperature','strain','field']) el(key).addEventListener('input', () => {
    stop('Inputs changed. Evaluate again.'); el('result').textContent = '';
  }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => stop('Evaluation cancelled.'), { signal: listeners.signal });
  el('estimate').addEventListener('click', async () => {
    stop('Reading pinned coefficients.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const request = { temperatureC: Number(el('temperature').value), strain3: el('strain').valueAsNumber, field3VPerM: el('field').valueAsNumber };
      const url = new URL('../../../packages/applications/data/lithium-niobate-bouchy-2022.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(lithiumNiobateBytes); let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value, size); size += part.value.length; } } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await evaluateLithiumNiobateAxial(new TextDecoder('utf-8', { fatal: true }).decode(bytes), request, controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value, null, 2);
        el('status').textContent = 'Response evaluated. Loss and specimen uncertainty remain unmodeled.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Response unavailable for this input or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
