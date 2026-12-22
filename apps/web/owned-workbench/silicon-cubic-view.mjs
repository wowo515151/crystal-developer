import { inspectSiliconCubicReference, siliconCubicDirections } from '../../../packages/chains/src/silicon-cubic-service.ts';

/** Read-only comparison of the installed source. Selection cannot change the source. */
export function mountSiliconCubicView(container) {
  const doc = container.ownerDocument, root = doc.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Published silicon comparison</legend>
    <label>Crystal direction <select data-direction>${siliconCubicDirections.map(d => `<option value="${d}">[${d}]</option>`).join('')}</select></label>
    <button type="button" data-inspect>Compare direction</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Ready for source comparison.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = key => root.querySelector('[data-' + key + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function cancel(message) {
    ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true;
    el('status').textContent = message;
  }
  el('direction').addEventListener('change', () => { cancel('Selection changed. Compare again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => cancel('Comparison cancelled.'), { signal: listeners.signal });
  el('inspect').addEventListener('click', async () => {
    cancel('Reading retained source.');
    const token = generation, direction = el('direction').value, controller = new AbortController();
    pending = controller; el('cancel').disabled = false; el('result').textContent = '';
    try {
      const url = new URL('../../../packages/ceramics/data/silicon-cubic-zhang-2014.json', import.meta.url);
      if (url.origin !== location.origin) throw Error('Source origin unavailable.');
      const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (!response.ok || response.url !== url.href || !response.body) throw Error('Source unavailable.');
      const reader = response.body.getReader(), chunks = []; let size = 0;
      try {
        for (;;) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.length;
          if (size > 1348) { await reader.cancel(); throw Error('Source size exceeded.'); }
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      if (size !== 1348) throw Error('Source size mismatch.');
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      const result = await inspectSiliconCubicReference(new TextDecoder('utf-8', { fatal: true }).decode(bytes), { direction }, controller.signal);
      if (!disposed && token === generation) {
        el('result').textContent = JSON.stringify(result, null, 2);
        el('status').textContent = 'Published calculation comparison complete. Experimental validation remains unestablished.';
      }
    } catch {
      if (!disposed && token === generation) el('status').textContent = 'Source comparison unavailable.';
    } finally {
      if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; }
    }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
