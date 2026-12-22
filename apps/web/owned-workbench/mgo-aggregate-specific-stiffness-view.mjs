import { estimateMgoSpecificStiffness } from '../../../packages/chains/src/mgo-aggregate-specific-stiffness-service.ts';
import { mgoAggregateBytes } from '../../../packages/ceramics/src/mgo-aggregate-specific-stiffness.ts';
export function mountMgoSpecificStiffness(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>MgO aggregate specific stiffness</legend>
    <label>Source temperature (K) <select data-temperature><option>300</option><option>673</option><option>1073</option><option>1510</option></select></label>
    <button type="button" data-estimate>Evaluate E/ρ</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Source-bound ideal aggregate only.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = k => root.querySelector('[data-' + k + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  for (const k of ['temperature']) el(k).addEventListener('input', () => { stop('Inputs changed. Evaluate again.'); el('result').textContent = ''; }, { signal:listeners.signal });
  el('cancel').addEventListener('click', () => stop('Evaluation cancelled.'), { signal:listeners.signal });
  el('estimate').addEventListener('click', async () => {
    stop('Reading pinned source.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    try {
      const request = { temperatureK:Number(el('temperature').value) };
      const url = new URL('../../../packages/ceramics/data/mgo-sinogeikin-2000-aggregate.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials:'omit', redirect:'error', signal:controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), bytes = new Uint8Array(mgoAggregateBytes); let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        if (size + part.value.length > bytes.length) { await reader.cancel(); throw Error(); }
        bytes.set(part.value,size); size += part.value.length; } } finally { reader.releaseLock(); }
      if (size !== bytes.length) throw Error();
      const value = await estimateMgoSpecificStiffness(new TextDecoder('utf-8',{fatal:true}).decode(bytes),request,controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value,null,2);
        el('status').textContent = 'Specific stiffness evaluated. Specimen uncertainty remains unknown.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Specific stiffness unavailable for this input or source.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal:listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
