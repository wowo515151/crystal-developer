import { screenSiliconAM0Finite } from '../../../packages/sdk/src/silicon-am0-finite-screen.mjs';

export function mountSiliconAM0FiniteScreen(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Conditional silicon screening</legend>
    <label>Thickness (m) <input data-thickness type="number" min="0.000000001" max="0.01" step="any" value="0.0001"></label>
    <button data-run type="button">Calculate finite-band screen</button><button data-cancel type="button" disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">AM0 slice only. Gaps are declared assumptions.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-' + name + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function cancel(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  el('thickness').addEventListener('input', () => { cancel('Input changed. Calculate again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => cancel('Calculation cancelled.'), { signal: listeners.signal });
  el('run').addEventListener('click', async () => {
    cancel('Loading pinned source references.'); el('result').textContent = '';
    const token = generation, controller = new AbortController(); pending = controller; el('cancel').disabled = false;
    const thicknessM = el('thickness').valueAsNumber;
    try {
      const read = async path => { const response = await fetch(new URL(path, import.meta.url), { signal: controller.signal });
        if (!response.ok) throw Error(); return response; };
      const [alpha, solar] = await Promise.all([
        read('../../../solar-reference/schinke-2015-silicon-alpha-table-i.json').then(r => r.arrayBuffer()),
        read('../../../solar-reference/lasp-am0-v2.bundle.json').then(r => r.text())]);
      const result = await screenSiliconAM0Finite(new Uint8Array(alpha), solar, { thicknessM }, controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(result, null, 2);
        el('status').textContent = result.result.status === 'calculated-finite-band'
          ? 'Finite-band screen complete. No device efficiency is established.'
          : 'Screen unavailable for the declared band. See the reported reason.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Screen unavailable. Check the declared thickness and pinned sources.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; cancel('Disposed.'); listeners.abort(); root.remove(); } };
}
