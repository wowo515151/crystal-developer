import { listWorkbenchOrbitalSources, prepareWorkbenchOrbitalEvidence } from '../../headless/src/workbench-orbital-source.ts';
import { inspectNativeOrbitalResearchPackage } from '../../headless/src/workbench-orbital-evidence.ts';

/** One focused view, reusable in the owned workbench. No automatic preparation. */
export function mountOrbitalSource(root, { save, inspectSaved, exportPackage, inspectPackage = inspectNativeOrbitalResearchPackage }) {
  root.innerHTML = `<h2>Archived orbital fields</h2>
    <p>Inspect a stored calculation field. Values are parsed grid samples. Phase, normalization, physical accuracy and upstream geometry rights remain unqualified.</p>
    <button data-part="list">Load installed field list</button>
    <label>Calculation <select data-part="dataset"></select></label>
    <label>Field <select data-part="field"></select></label>
    <label>Linear grid indices, comma separated <input data-part="indices" value="0,1" maxlength="250"></label>
    <button data-part="inspect">Inspect field</button><button data-part="cancel" disabled>Cancel</button>
    <button data-part="save" disabled>Retain observation in project</button>
    <button data-part="saved">Inspect saved observations</button>
    <p data-part="status" role="status">Load the field list to begin.</p>
    <details><summary>Observation and source identities</summary><pre data-part="raw"></pre></details>
    <label>Research package text <textarea data-part="package" rows="4"></textarea></label>
    <button data-part="export">Export selected project package to text</button>
    <button data-part="reopen">Inspect package text without execution</button>`;
  const el = name => root.querySelector('[data-part="' + name + '"]');
  let datasets = [], live = null, controller = null, epoch = 0, publication = 0, pending = 0, disposed = false;
  const current = token => !disposed && token === epoch;
  const status = text => { el('status').textContent = text; };
  const show = value => { el('raw').textContent = JSON.stringify(value, null, 2); };
  function invalidate() {
    if (disposed) return;
    epoch++; publication++; pending = 0; controller?.abort(); controller = null; live = null;
    el('raw').textContent = '';
    el('save').disabled = true; el('cancel').disabled = true;
  }
  function begin(token) {
    if (!current(token)) return;
    pending++; el('cancel').disabled = false;
  }
  function finish(token) {
    if (!current(token)) return;
    pending--; el('cancel').disabled = pending === 0;
  }
  function options(select, items, key, label) {
    select.replaceChildren(...items.map(item => {
      const option = document.createElement('option'); option.value = item[key]; option.textContent = label(item); return option;
    }));
  }
  function fields() {
    const dataset = datasets.find(d => d.datasetId === el('dataset').value);
    options(el('field'), dataset?.fields ?? [], 'fieldId', f => f.fieldId + ' · ' + f.quantity + ' · ' + f.units);
  }
  el('dataset').onchange = () => { invalidate(); fields(); status('Selection changed. Inspect explicitly.'); };
  el('field').onchange = el('indices').oninput = () => { invalidate(); status('Selection changed. Inspect explicitly.'); };
  el('package').oninput = () => { invalidate(); status('Package changed. Inspect explicitly.'); };
  el('cancel').onclick = () => { invalidate(); status('Inspection cancelled.'); };
  el('list').onclick = async () => {
    invalidate(); const token = epoch; controller = new AbortController(); begin(token);
    try {
      const list = await listWorkbenchOrbitalSources(controller.signal);
      if (!current(token)) return;
      datasets = list; options(el('dataset'), list, 'datasetId', d => d.name); fields();
      status('Manifest fields listed. Local availability is checked on inspection.');
    } catch { if (current(token)) status('Installed orbital source is unavailable.'); }
    finally { finish(token); }
  };
  el('inspect').onclick = async () => {
    invalidate(); const token = epoch; controller = new AbortController(); begin(token);
    try {
      const parts = el('indices').value.split(',').map(s => s.trim());
      if (!parts.length || parts.some(s => !/^\d+$/.test(s))) throw Error();
      const value = await prepareWorkbenchOrbitalEvidence({ datasetId: el('dataset').value,
        fieldId: el('field').value, indices: parts.map(Number) }, controller.signal);
      if (!current(token)) return;
      live = value; show(value); el('save').disabled = false;
      status(value.field.quantity + ' · ' + value.field.units + ' · ' + value.samples.length + ' source samples. Physical accuracy unknown.');
    } catch { if (current(token)) status('Inspection unavailable or selection invalid.'); }
    finally { finish(token); }
  };
  el('save').onclick = async () => {
    const value = live, token = epoch;
    if (!value) return;
    el('save').disabled = true;
    try { const message = await save(value); if (current(token)) status(message); }
    catch { if (current(token)) status('Save rejected. Reinspect the selected project and revision.'); }
  };
  el('saved').onclick = async () => {
    invalidate(); const token = epoch; begin(token);
    try {
      const value = await inspectSaved();
      if (!current(token)) return;
      show(value); status('Saved observations inspected as untrusted data.');
    } catch { if (current(token)) status('No selected project or inspection unavailable.'); }
    finally { finish(token); }
  };
  el('reopen').onclick = async () => {
    invalidate(); const token = epoch; begin(token);
    try {
      const value = await inspectPackage(el('package').value);
      if (!current(token)) return;
      show(value); status('Package inspected without execution.');
    } catch { if (current(token)) status('Package is invalid or exceeds limits.'); }
    finally { finish(token); }
  };
  el('export').onclick = async () => {
    const token = epoch, request = ++publication; begin(token);
    try {
      const value = await exportPackage();
      if (!current(token) || request !== publication) return;
      el('package').value = value; status('Project package exported to text.');
    } catch (error) {
      if (current(token) && request === publication) status('Project package unavailable · ' +
        (/^[A-Z_]{1,64}$/.test(error?.code ?? '') ? error.code : 'UNCLASSIFIED'));
    } finally { finish(token); }
  };
  function dispose() {
    if (disposed) return;
    invalidate(); disposed = true;
    for (const name of ['dataset', 'field', 'indices', 'package', 'cancel', 'list', 'inspect', 'save', 'saved', 'reopen', 'export']) {
      const node = el(name); node.onclick = node.onchange = node.oninput = null;
    }
  }
  return { invalidate, dispose };
}
