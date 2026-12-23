import { assessSapphireSourceUse } from '../../../packages/chains/src/sapphire-dispersion-service.ts';
import { sapphireDispersionBytes } from '../../../packages/applications/src/sapphire-dispersion.ts';
export function mountSapphireDispersion(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Sapphire principal indices</legend>
    <label>Wavelength (nm) <input data-wavelength type="number" min="200" max="5000" step="any" value="589.3"></label>
    <label>Temperature (°C) <input data-temperature type="number" value="20" step="any"></label>
    <label>Requested polarization <select data-polarization><option value="unspecified">Unspecified</option><option value="ordinary">Ordinary</option><option value="extraordinary">Extraordinary</option></select></label>
    <label>Propagation <select data-geometry><option value="unspecified">Unspecified</option><option value="propagation-perpendicular-to-c">Perpendicular to c</option><option value="arbitrary-angle">Arbitrary angle</option></select></label>
    <label>Requested form <select data-form><option value="unspecified">Unspecified</option><option value="synthetic-sapphire">Synthetic sapphire</option><option value="polycrystal">Polycrystal</option><option value="film">Film</option></select></label>
    <label>Required property <select data-property><option value="principal-index">Principal index</option><option value="extinction">Extinction</option><option value="damage-threshold">Damage threshold</option><option value="continuous-band">Continuous band</option></select></label>
    <button type="button" data-estimate>Evaluate indices</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Source-bound principal indices only.</p><p data-context></p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = k => root.querySelector('[data-' + k + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  const changed = () => { stop('Inputs changed. Evaluate again.'); el('result').textContent = ''; el('context').textContent = ''; };
  for (const name of ['wavelength', 'temperature']) el(name).addEventListener('input', changed, { signal: listeners.signal });
  for (const name of ['polarization', 'geometry', 'form', 'property']) el(name).addEventListener('change', changed, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => stop('Evaluation cancelled.'), { signal: listeners.signal });
  el('estimate').addEventListener('click', async () => {
    stop('Reading pinned coefficients.'); el('result').textContent = ''; el('context').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const request = { wavelengthNm: el('wavelength').valueAsNumber, temperatureC: el('temperature').valueAsNumber,
        polarization: el('polarization').value, geometry: el('geometry').value, form: el('form').value, property: el('property').value };
      const url = new URL('../../../packages/applications/data/sapphire-malitson-dodge.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(sapphireDispersionBytes); let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value, size); size += part.value.length; } } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const checked = await assessSapphireSourceUse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), request, controller.signal);
      if (!disposed && token === generation) { const value = checked.indices, context = checked.applicability;
        el('result').textContent = JSON.stringify(value, null, 2);
        el('context').textContent = 'Requested use · ' + context.status + ' · ' + (context.reasons.join(', ') || 'nominal principal index only')
          + ' · specimen identity unknown · device qualification unavailable.';
        el('status').textContent = 'Indices evaluated. Extinction and specimen uncertainty remain unknown.'; }
    } catch (error) { if (!disposed && token === generation) el('status').textContent = error?.field === 'sapphire.domain'
      ? 'Requested conditions are outside the source domain: 200–5000 nm at 20 °C.'
      : 'Indices unavailable for this input or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
