import { compareLiuResponseReference } from '../../../packages/chains/src/liu-response-comparison.ts';
/** Read-only reported points; no detector scenario is issued. */
export function mountLiuResponseView(container) {
  const root = container.ownerDocument.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Liu 2023 response comparison</legend>
    <label>Vacuum wavelength <select data-point><option value="620">620 nm</option><option value="970">970 nm</option><option value="800">800 nm (unreported)</option></select></label>
    <button type="button" data-compare>Compare reported pair</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Ready for conditional comparison.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = key => root.querySelector('[data-' + key + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function cancel(message) {
    ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message;
  }
  el('point').addEventListener('change', () => { cancel('Selection changed. Compare again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => cancel('Comparison cancelled.'), { signal: listeners.signal });
  el('compare').addEventListener('click', async () => {
    cancel('Comparing reported pair.');
    const token = generation, controller = new AbortController(); pending = controller;
    el('cancel').disabled = false; el('result').textContent = '';
    try {
      const value = await compareLiuResponseReference(Number(el('point').value), controller.signal);
      if (!disposed && token === generation) {
        el('result').textContent = JSON.stringify(value, null, 2);
        el('status').textContent = value.status === 'unknown' ? 'No reported pair at this wavelength.' : 'Conditional comparison complete.';
      }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Comparison unavailable.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
