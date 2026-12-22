import { assessSapphireOpticalWindows } from '../../../packages/chains/src/sapphire-optical-window-screen.ts';
import { sapphireDispersionBytes } from '../../../packages/applications/src/sapphire-dispersion.ts';
export function mountSapphireOpticalScreen(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Discrete sapphire optical windows</legend>
    <label>Wavelengths (nm, ascending comma-separated) <input data-wavelengths value="405,589.3,1064"></label>
    <label>Temperature (°C) <input data-temperature type="number" value="20" readonly></label>
    <label>Ordinary index min <input data-omin type="number" step="any" value="1.75"></label>
    <label>Ordinary index max <input data-omax type="number" step="any" value="1.80"></label>
    <label>Extraordinary index min <input data-emin type="number" step="any" value="1.74"></label>
    <label>Extraordinary index max <input data-emax type="number" step="any" value="1.79"></label>
    <label>Ordinary − extraordinary min <input data-bmin type="number" step="any" value="0.007"></label>
    <label>Ordinary − extraordinary max <input data-bmax type="number" step="any" value="0.010"></label>
    <button type="button" data-estimate>Screen windows</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Nominal principal-index screen only.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = k => root.querySelector('[data-' + k + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  for (const k of ['wavelengths','omin','omax','emin','emax','bmin','bmax']) el(k).addEventListener('input', () => {
    stop('Inputs changed. Screen again.'); el('result').textContent = '';
  }, {signal:listeners.signal});
  el('cancel').addEventListener('click', () => stop('Screen cancelled.'), {signal:listeners.signal});
  el('estimate').addEventListener('click', async () => {
    stop('Reading pinned source.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const parts = el('wavelengths').value.split(',');
      if (parts.length > 16 || parts.some(p => !p.trim() || !/^\d+(?:\.\d+)?$/.test(p.trim()))) throw Error();
      const window = (a,b) => ({min:el(a).valueAsNumber,max:el(b).valueAsNumber});
      const request = {schemaVersion:1,temperatureC:el('temperature').valueAsNumber,wavelengthsNm:parts.map(Number),
        windows:{ordinary:window('omin','omax'),extraordinary:window('emin','emax'),birefringence:window('bmin','bmax')},uncertaintyPolicy:'nominal-only'};
      const url = new URL('../../../packages/applications/data/sapphire-malitson-dodge.json',import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url,{credentials:'omit',redirect:'error',signal:controller.signal});
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(sapphireDispersionBytes); let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value,size); size += part.value.length; } } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await assessSapphireOpticalWindows(new TextDecoder('utf-8',{fatal:true}).decode(bytes),request,controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value,null,2);
        el('status').textContent = 'Optical windows screened: ' + value.status + '. Nominal samples only.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Optical screen unavailable for these inputs or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  },{signal:listeners.signal});
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
