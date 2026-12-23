import { listBrowserCafesFields, inspectBrowserCafesField } from '../../../packages/data/src/cafes-browser-catalogue.mjs';

/** Standalone opt-in CAFES field inspection. Selection and cancellation never trigger evaluation. */
export function mountCafesField(root) {
  root.innerHTML = `<h2>CAFES stored fields</h2>
    <p>Source RHF orbitals and CCSD density from Li and Sun, <a href="https://doi.org/10.5281/zenodo.23068308">CAFES-QM9</a> (CC BY 4.0). Display sampling has no independent scientific qualification.</p>
    <button data-part="load">Load provisioned catalogue</button>
    <label>Source sample <select data-part="sample"></select></label>
    <label>Field <select data-part="field"><option value="rhf-mo">RHF MO</option><option value="ccsd-density">CCSD density</option></select></label>
    <label>Source MO index <input data-part="mo" type="number" min="1" value="1"></label>
    <label>Grid indices <input data-part="indices" value="0,1" maxlength="250"></label>
    <button data-part="inspect">Inspect field</button><button data-part="cancel" disabled>Cancel</button>
    <p data-part="status" role="status">Load the catalogue to begin.</p><pre data-part="result"></pre>`;
  const el = name => root.querySelector('[data-part="' + name + '"]');
  let rows = [], epoch = 0, controller = null, disposed = false;
  function invalidate() {
    epoch++; controller?.abort(); controller = null;
    el('result').textContent = ''; el('cancel').disabled = true;
  }
  const status = text => { el('status').textContent = text; };
  const current = token => !disposed && token === epoch;
  function updateIndex() {
    const row = rows.find(r => r.sampleId === el('sample').value);
    el('mo').disabled = el('field').value !== 'rhf-mo';
    if (row) el('mo').max = String(row.rhfMoCount);
  }
  for (const name of ['sample', 'field', 'mo', 'indices']) el(name).oninput = el(name).onchange = () => {
    invalidate(); updateIndex(); status('Selection changed. Inspect explicitly.');
  };
  el('cancel').onclick = () => { invalidate(); status('Inspection cancelled.'); };
  el('load').onclick = async () => {
    invalidate(); const token = epoch; controller = new AbortController(); el('cancel').disabled = false;
    try {
      const list = await listBrowserCafesFields(controller.signal);
      if (!current(token)) return;
      rows = list;
      el('sample').replaceChildren(...rows.map(row => {
        const option = document.createElement('option'); option.value = row.sampleId;
        option.textContent = row.sampleId + ' · ' + row.formula; return option;
      }));
      updateIndex(); status('Catalogue listed. Field assets are checked on inspection.');
    } catch { if (current(token)) status('Provisioned CAFES catalogue unavailable.'); }
    finally { if (current(token)) el('cancel').disabled = true; }
  };
  el('inspect').onclick = async () => {
    invalidate(); const token = epoch; controller = new AbortController(); el('cancel').disabled = false;
    const sampleId = el('sample').value, field = el('field').value;
    const parts = el('indices').value.split(',').map(s => s.trim());
    if (!rows.some(r => r.sampleId === sampleId) || !parts.length || parts.length > 32
      || parts.some(s => !/^\d+$/.test(s)) || new Set(parts.map(Number)).size !== parts.length) {
      status('Select a sample and enter 1–32 distinct grid indices.'); el('cancel').disabled = true; return;
    }
    const selection = { sampleId, field, indices: parts.map(Number), ...(field === 'rhf-mo' ? { index: Number(el('mo').value) } : {}) };
    try {
      const result = await inspectBrowserCafesField(selection, controller.signal);
      if (!current(token)) return;
      el('result').textContent = JSON.stringify(result, null, 2);
      status('Derived display samples · ' + result.units + ' · CC BY 4.0.');
    } catch (error) {
      if (current(token)) status(error?.code === 'COVERAGE_UNAVAILABLE' ? 'Selected field assets unavailable.'
        : 'Field inspection unavailable · ' + (error?.code ?? 'DATA_CORRUPT') + '.');
    } finally { if (current(token)) el('cancel').disabled = true; }
  };
  return { dispose() { invalidate(); disposed = true; for (const name of ['load', 'sample', 'field', 'mo', 'indices', 'inspect', 'cancel']) {
    const node = el(name); node.onclick = node.onchange = node.oninput = null;
  } } };
}
