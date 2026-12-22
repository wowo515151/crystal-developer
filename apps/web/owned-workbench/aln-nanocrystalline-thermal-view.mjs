import { evaluateAlnThermal } from '../../../packages/chains/src/aln-nanocrystalline-thermal-service.ts';
import { alnThermalBytes } from '../../../packages/applications/src/aln-nanocrystalline-thermal.ts';
export function mountAlnThermal(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>AlN nanocrystalline thermal model</legend>
    <label>Grain size (nm) <input data-grain type="number" min="110" max="220" step="any" value="110"></label>
    <label>Porosity (fraction) <input data-porosity type="number" min="0.01" max="0.09" step="any" value="0.09"></label>
    <label>Condition <input value="Room temperature as reported" readonly></label>
    <button type="button" data-estimate>Evaluate thermal model</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Source-bound gray model only.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = k => root.querySelector('[data-' + k + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  for (const k of ['grain','porosity']) el(k).addEventListener('input', () => { stop('Inputs changed. Evaluate again.'); el('result').textContent = ''; }, { signal:listeners.signal });
  el('cancel').addEventListener('click', () => stop('Evaluation cancelled.'), { signal:listeners.signal });
  el('estimate').addEventListener('click', async () => {
    stop('Reading pinned model.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const request = { grainSizeNm:el('grain').valueAsNumber, porosity:el('porosity').valueAsNumber, temperatureCondition:'room-temperature-as-reported' };
      const url = new URL('../../../packages/applications/data/aln-duarte-2021.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials:'omit', redirect:'error', signal:controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(alnThermalBytes); let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value,size); size += part.value.length; } } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await evaluateAlnThermal(new TextDecoder('utf-8',{fatal:true}).decode(bytes),request,controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value,null,2);
        el('status').textContent = 'Thermal model evaluated. Specimen uncertainty remains unknown.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Thermal model unavailable for this input or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal:listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
