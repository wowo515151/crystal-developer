import { listWorkbenchOrbitalSources, prepareWorkbenchOrbitalEvidence } from '../../headless/src/workbench-orbital-source.ts';
import { inspectNativeOrbitalResearchPackage } from '../../headless/src/workbench-orbital-evidence.ts';

/** One focused view, reusable in the owned workbench. No automatic preparation. */
export function mountOrbitalSource(root, { save, inspectSaved, exportPackage }) {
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
  let datasets = [], live = null, controller = null, epoch = 0;
  const status = text => { el('status').textContent = text; };
  const show = value => { el('raw').textContent = JSON.stringify(value, null, 2); };
  function invalidate() {
    epoch++; controller?.abort(); controller = null; live = null;
    el('save').disabled = true; el('cancel').disabled = true;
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
  el('cancel').onclick = () => { invalidate(); status('Inspection cancelled.'); };
  el('list').onclick = async () => {
    invalidate(); const token = epoch; controller = new AbortController();
    try {
      const list = await listWorkbenchOrbitalSources(controller.signal);
      if (token !== epoch) return;
      datasets = list; options(el('dataset'), list, 'datasetId', d => d.name); fields();
      status('Manifest fields listed. Local availability is checked on inspection.');
    } catch { if (token === epoch) status('Installed orbital source is unavailable.'); }
  };
  el('inspect').onclick = async () => {
    invalidate(); const token = epoch; controller = new AbortController(); el('cancel').disabled = false;
    try {
      const parts = el('indices').value.split(',').map(s => s.trim());
      if (!parts.length || parts.some(s => !/^\d+$/.test(s))) throw Error();
      const value = await prepareWorkbenchOrbitalEvidence({ datasetId: el('dataset').value,
        fieldId: el('field').value, indices: parts.map(Number) }, controller.signal);
      if (token !== epoch) return;
      live = value; show(value); el('save').disabled = false;
      status(value.field.quantity + ' · ' + value.field.units + ' · ' + value.samples.length + ' source samples. Physical accuracy unknown.');
    } catch { if (token === epoch) status('Inspection unavailable or selection invalid.'); }
    finally { if (token === epoch) el('cancel').disabled = true; }
  };
  el('save').onclick = async () => {
    const value = live, token = epoch;
    if (!value) return;
    el('save').disabled = true;
    try { const message = await save(value); if (token === epoch) status(message); }
    catch { if (token === epoch) status('Save rejected. Reinspect the selected project and revision.'); }
  };
  el('saved').onclick = async () => {
    invalidate();
    try { show(await inspectSaved()); status('Saved observations inspected as untrusted data.'); }
    catch { status('No selected project or inspection unavailable.'); }
  };
  el('reopen').onclick = async () => {
    invalidate();
    try { show(await inspectNativeOrbitalResearchPackage(el('package').value)); status('Package inspected without execution.'); }
    catch { status('Package is invalid or exceeds limits.'); }
  };
  el('export').onclick = async () => {
    try { el('package').value = await exportPackage(); status('Project package exported to text.'); }
    catch (error) { status('Project package unavailable · ' +
      (/^[A-Z_]{1,64}$/.test(error?.code ?? '') ? error.code : 'UNCLASSIFIED')); }
  };
  return { invalidate };
}
