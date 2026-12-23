import { compareSnSeSource, snseSourceTemperatures } from '../../../packages/chains/src/snse-source-comparison.ts';
/** Read-only source-class transport comparisons. */
export function mountSnSeSourceView(container) {
  const doc = container.ownerDocument, root = doc.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>SnSe source-class transport</legend>
    <label>Source <select data-source><option value="nguyen">Nguyen 2018</option><option value="zhou">Zhou 2021</option></select></label>
    <label>Temperature <select data-temperature></select></label>
    <button type="button" data-compare>Inspect source comparison</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Ready for exact source knots.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = key => root.querySelector('[data-' + key + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function temperatures() {
    const values = [...snseSourceTemperatures(el('source').value), 9999];
    el('temperature').replaceChildren(...values.map(value => {
      const option = doc.createElement('option'); option.value = String(value);
      option.textContent = value === 9999 ? 'Unreported temperature' : value + ' K'; return option;
    }));
  }
  function cancel(message) {
    ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message;
  }
  temperatures();
  el('source').addEventListener('change', () => { cancel('Source changed. Inspect again.'); temperatures(); el('result').textContent = ''; }, { signal: listeners.signal });
  el('temperature').addEventListener('change', () => { cancel('Temperature changed. Inspect again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => cancel('Comparison cancelled.'), { signal: listeners.signal });
  el('compare').addEventListener('click', async () => {
    cancel('Verifying source curves.');
    const token = generation, controller = new AbortController(); pending = controller;
    el('cancel').disabled = false; el('result').textContent = '';
    try {
      const value = await compareSnSeSource(el('source').value, Number(el('temperature').value), controller.signal);
      if (!disposed && token === generation) {
        el('result').textContent = JSON.stringify(value, null, 2);
        el('status').textContent = value.status === 'unknown' ? 'No exact source knot.' :
          value.thermalEligibility?.status === 'abstained' ? 'Source comparison complete. ZT unavailable: specimen and thermal conditions are unestablished.' : 'Source comparison complete.';
      }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Source comparison unavailable.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
