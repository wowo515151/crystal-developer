import { assessStructuralCeramic } from '../../../packages/chains/src/structural-ceramic-screen.ts';
/** User-declared records and limits only. No default material or hidden evidence. */
export function mountStructuralCeramicView(container) {
  const root = container.ownerDocument.createElement('div'); root.dataset.independentChainView = '';
  root.innerHTML = `<fieldset><legend>Structural ceramic screen</legend>
    <label>Declared request JSON <textarea data-request rows="8" spellcheck="false" placeholder="Supply schemaVersion, subject, context, strength, porosity, modulus, density, limits and uncertaintyPolicy"></textarea></label>
    <p>Declare temperature, pressure, form, direction and tensor convention in context. Each metric needs conditions and a property record. Limits use pressure, dimensionless porosity and Pa/(kg/m3) specific stiffness.</p>
    <button type="button" data-assess>Assess declared evidence</button><button type="button" data-cancel disabled>Cancel</button>
    </fieldset><p data-status role="status" aria-live="polite">No evidence supplied.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el = key => root.querySelector('[data-' + key + ']'), listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  function stop(message) { ++generation; pending?.abort(); pending = undefined; el('cancel').disabled = true; el('status').textContent = message; }
  el('request').addEventListener('input', () => { stop('Request changed. Assess again.'); el('result').textContent = ''; }, { signal: listeners.signal });
  el('cancel').addEventListener('click', () => stop('Assessment cancelled.'), { signal: listeners.signal });
  el('assess').addEventListener('click', async () => {
    stop('Assessing declared evidence.'); const token = generation, controller = new AbortController(); pending = controller;
    el('cancel').disabled = false; el('result').textContent = '';
    try {
      const raw = el('request').value;
      if (new TextEncoder().encode(raw).length > 131072) throw Error('size');
      const value = await assessStructuralCeramic(JSON.parse(raw), controller.signal);
      if (!disposed && token === generation) { el('result').textContent = JSON.stringify(value, null, 2); el('status').textContent = 'Conditional screen: ' + value.status + '.'; }
    } catch { if (!disposed && token === generation) el('status').textContent = 'Request rejected or unavailable.'; }
    finally { if (!disposed && token === generation) { pending = undefined; el('cancel').disabled = true; } }
  }, { signal: listeners.signal });
  return { dispose() { if (disposed) return; disposed = true; stop('Disposed.'); listeners.abort(); root.remove(); } };
}
