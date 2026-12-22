import { compareNist3451Calibration } from '../../../packages/chains/src/nist-srm3451-calibration-service.ts';
/** Read-only comparison with the certificate's batch fit. */
export function mountNist3451CalibrationView(container) {
  const doc = container.ownerDocument, root = doc.createElement('div');
  root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Declared low-temperature observation</legend>
    <label><input data-material type="checkbox"> I declare this observation refers to SRM 3451.</label>
    <label>Temperature (K) <input data-temperature type="number" min="0" step="any" value="295"></label>
    <label>Observed Seebeck (uV/K) <input data-observed type="number" step="any" value="-230.03"></label>
    <label>Optional expanded uncertainty (uV/K, k=2) <input data-uncertainty type="number" min="0" step="any"></label>
    <button type="button" data-compare>Compare source fit</button><button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">Example observation is unverified.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = key => root.querySelector('[data-' + key + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  const cancel = message => { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; };
  root.querySelectorAll('input').forEach(input => input.addEventListener('input', () => {
    cancel('Input changed. Compare again.'); el('result').textContent = '';
  }, { signal: listeners.signal }));
  el('cancel').addEventListener('click', () => cancel('Comparison cancelled.'), { signal: listeners.signal });
  el('compare').addEventListener('click', async () => {
    cancel('Reading certificate fit.'); el('result').textContent = '';
    if (!el('material').checked) { el('status').textContent = 'Declare the reference material before comparing.'; el('material').focus(); return; }
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    const request = { materialId: 'NIST-SRM-3451', temperatureK: el('temperature').valueAsNumber,
      observedMicroVPerK: el('observed').valueAsNumber, expandedUncertainty: el('uncertainty').value === '' ? null :
        { value: el('uncertainty').valueAsNumber, unit: 'uV/K', coverageFactor: 2 } };
    try {
      const result = await compareNist3451Calibration(request, controller.signal);
      if (!disposed && token === generation) {
        el('result').textContent = JSON.stringify(result, null, 2);
        el('status').textContent = result.status === 'compared' ? 'Source fit comparison complete. Specimen identity is unverified.' : 'Outside certificate fit range.';
      }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Comparison unavailable. Check the declared inputs.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
