import { compareNist3452Reference } from '../../../packages/chains/src/nist-srm3452-service.ts';

/** Read-only comparison; the operator's declaration does not certify an artifact. */
export function mountNist3452View(container) {
  const doc = container.ownerDocument, root = doc.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Declared observation</legend>
    <label><input data-material type="checkbox"> I declare this observation refers to SRM 3452.</label>
    <label>Temperature (K) <input data-temperature type="number" min="0" step="any" value="295"></label>
    <label>Observed Seebeck (uV/K) <input data-observed type="number" step="any" value="116.25"></label>
    <label>Optional expanded uncertainty (uV/K, k=2) <input data-uncertainty type="number" min="0" step="any"></label>
    <button type="button" data-compare>Compare exact knot</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Example values are unverified.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = key => root.querySelector('[data-' + key + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  const cancel = message => { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; };
  root.querySelectorAll('input').forEach(input => input.addEventListener('input', () => {
    cancel('Input changed. Compare again.'); el('result').textContent = '';
  }, { signal: listeners.signal }));
  el('cancel').addEventListener('click', () => cancel('Comparison cancelled.'), { signal: listeners.signal });
  el('compare').addEventListener('click', async () => {
    cancel('Reading certificate reference.'); el('result').textContent = '';
    if (!el('material').checked) { el('status').textContent = 'Declare the reference material before comparing.'; el('material').focus(); return; }
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    const input = { materialId: 'NIST-SRM-3452', temperatureK: el('temperature').valueAsNumber,
      observedMicroVPerK: el('observed').valueAsNumber, expandedUncertainty: el('uncertainty').value === '' ? null :
        { value: el('uncertainty').valueAsNumber, unit: 'uV/K', coverageFactor: 2 } };
    try {
      const url = new URL('../../../packages/thermoelectric/data/nist-srm3452-2021.json', import.meta.url);
      if (url.origin !== location.origin) throw Error();
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error();
      const reader = response.body.getReader(), chunks = []; let size = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.length;
        if (size > 2377) { await reader.cancel(); throw Error(); } chunks.push(part.value); } }
      finally { reader.releaseLock(); }
      if (size !== 2377) throw Error();
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      const result = await compareNist3452Reference(new TextDecoder('utf-8', { fatal: true }).decode(bytes), input, controller.signal);
      if (!disposed && token === generation) {
        el('result').textContent = JSON.stringify(result, null, 2);
        el('status').textContent = result.status === 'compared' ? 'Reference comparison complete. Specimen identity is unverified.' : 'Exact certificate knot required.';
      }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Comparison unavailable. Check the declared inputs.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
