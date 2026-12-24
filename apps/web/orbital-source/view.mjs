import { listWorkbenchOrbitalSources, prepareWorkbenchOrbitalEvidence } from '../../headless/src/workbench-orbital-source.ts';
import { inspectNativeOrbitalResearchPackage } from '../../headless/src/workbench-orbital-evidence.ts';

let nextViewId = 0;

/** One focused view, reusable in the owned workbench. No automatic preparation. */
export function mountOrbitalSource(root, { save, inspectSaved, compareSaved, exportPackage,
  inspectPackage = inspectNativeOrbitalResearchPackage }) {
  let id;
  do { id = 'orbital-source-' + ++nextViewId; }
  while (document.getElementById(id + '-indices-error') || document.getElementById(id + '-package-error'));
  root.innerHTML = `<h2>Stored orbital and density fields</h2>
    <p>Inspect stored grid samples. Density and orbital quantities retain their declared units and provenance. Phase, normalization and physical accuracy remain unqualified. Materials Cloud attribution and sampling changes are included with its record.</p>
    <p>Materials Cloud NiO projector fields remain unavailable here because their scalar units were not supplied. Local field bytes must be provisioned and verified for inspection.</p>
    <button data-part="list">Load installed field list</button>
    <label>Field list <select data-part="availability">
      <option value="staged">Assets in this workbench release</option>
      <option value="all">All fields matching reader format rules</option>
    </select></label>
    <p data-part="availability-counts" role="status">Load the field list to see release availability.</p>
    <label>Calculation <select data-part="dataset"></select></label>
    <label>Field <select data-part="field"></select></label>
    <p data-part="selected-availability" role="status"></p>
    <section data-part="field-actions" hidden>
      <h3>Available actions for this field</h3>
      <p data-part="field-action-status" role="status"></p>
      <p data-part="field-method-limits"></p>
    </section>
    <fieldset data-part="al-controls" hidden>
      <legend>Aluminium density · 50 × 50 × 50 samples</legend>
      <p>Choose a 4 × 4 patch in the deposited grid. The source was sampled every third point from a 150 × 150 × 150 grid. Density units follow the assumed Quantum ESPRESSO convention.</p>
      <label>First i (0–46) <input data-part="al-i" type="number" min="0" max="46" step="1" value="23"></label>
      <label>First j (0–46) <input data-part="al-j" type="number" min="0" max="46" step="1" value="23"></label>
      <label>Layer k (0–49) <input data-part="al-k" type="number" min="0" max="49" step="1" value="25"></label>
      <button data-part="al-patch" type="button">Prepare 16 indices</button>
      <label>Second layer (0–49) <input data-part="al-second" type="number" min="0" max="49" step="1" value="26"></label>
      <button data-part="al-compare" type="button">Prepare both layers (32 indices)</button>
    </fieldset>
    <label>Linear grid indices, comma separated <input data-part="indices" value="0,1" maxlength="250" aria-describedby="${id}-indices-error" aria-invalid="false"></label>
    <span id="${id}-indices-error" data-part="indices-error"></span>
    <button data-part="inspect">Inspect field</button><button data-part="cancel" disabled>Cancel</button>
    <button data-part="save" disabled>Retain observation in project</button>
    <button data-part="saved">Inspect saved observations</button>
    <section data-part="saved-comparison-panel" hidden>
      <label>Saved observation <select data-part="saved-record"></select></label>
      <button data-part="compare-saved" type="button">Compare with installed field</button>
      <p data-part="saved-comparison-status" role="status"></p>
      <table data-part="saved-comparison-table" hidden>
        <caption>Saved and current installed samples</caption>
        <thead><tr><th scope="col">Index</th><th scope="col">Saved value</th><th scope="col">Current value</th><th scope="col">Match</th></tr></thead>
        <tbody data-part="saved-comparison-rows"></tbody>
      </table>
    </section>
    <p data-part="status" role="status">Load the field list to begin.</p>
    <section data-part="sample-panel" hidden>
      <h3 data-part="sample-label"></h3>
      <p data-part="sample-scope"></p>
      <table data-part="comparison" hidden>
        <caption data-part="difference-label"></caption>
        <thead><tr><th scope="col">i, j</th><th scope="col" data-part="first-layer"></th><th scope="col" data-part="second-layer"></th><th scope="col">Second − first</th></tr></thead>
        <tbody data-part="differences"></tbody>
      </table>
      <table>
        <caption data-part="grid-profile"></caption>
        <thead><tr><th scope="col">Index</th><th scope="col">i, j, k</th><th scope="col">X (Å)</th><th scope="col">Y (Å)</th><th scope="col">Z (Å)</th><th scope="col" data-part="sample-unit"></th></tr></thead>
        <tbody data-part="points"></tbody>
      </table>
    </section>
    <details><summary>Observation and source identities</summary><pre data-part="raw"></pre></details>
    <label>Research package text <textarea data-part="package" rows="4" aria-describedby="${id}-package-error" aria-invalid="false"></textarea></label>
    <span id="${id}-package-error" data-part="package-error"></span>
    <button data-part="export">Export selected project package to text</button>
    <button data-part="reopen">Inspect package text without execution</button>`;
  const el = name => root.querySelector('[data-part="' + name + '"]');
  let datasets = [], savedRecords = [], live = null, controller = null, epoch = 0, publication = 0, pending = 0, disposed = false;
  const current = token => !disposed && token === epoch;
  const status = text => { el('status').textContent = text; };
  const show = value => { el('raw').textContent = JSON.stringify(value, null, 2); };
  function compareLayers(samples, units) {
    if (samples.length !== 32) return;
    const first = samples[0].linearIndex % 50, second = samples[16].linearIndex % 50;
    const pairs = samples.slice(0, 16).map((a, n) => [a, samples[n + 16]]);
    if (first === second || !pairs.every(([a,b]) => a.linearIndex % 50 === first &&
      b.linearIndex === a.linearIndex - first + second)) return;
    el('first-layer').textContent = 'k = ' + first;
    el('second-layer').textContent = 'k = ' + second;
    el('difference-label').textContent = 'Pointwise density difference (' + units +
      ', assumed) at matching grid indices. This is a sample comparison, not an integrated charge.';
    for (const [a,b] of pairs) {
      const row = el('differences').insertRow();
      const key = document.createElement('th');
      key.scope = 'row';
      key.textContent = [Math.floor(a.linearIndex / 2500), Math.floor(a.linearIndex / 50) % 50].join(', ');
      row.append(key);
      for (const value of [a.value, b.value, b.value - a.value]) row.insertCell().textContent = String(value);
    }
    el('comparison').hidden = false;
  }
  function renderPoints(observation) {
    const { grid, samples, field, dataset } = observation;
    if (grid.coordinateUnits !== 'angstrom') return;
    const [, ny, nz] = grid.dimensions;
    const rows = document.createDocumentFragment();
    for (const sample of samples) {
      const index = sample.linearIndex;
      const ijk = [Math.floor(index / (ny * nz)), Math.floor(index / nz) % ny, index % nz];
      const xyz = grid.origin.map((origin, axis) =>
        origin + ijk.reduce((sum, step, i) => sum + step * grid.axes[i][axis], 0));
      const row = document.createElement('tr'), key = document.createElement('th');
      key.scope = 'row'; key.textContent = String(index); row.append(key);
      for (const value of [ijk.join(', '), ...xyz.map(v => v.toFixed(6)), sample.value]) {
        const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
      }
      rows.append(row);
    }
    el('sample-label').textContent = dataset.name + ' · ' + field.label;
    el('sample-unit').textContent = field.quantity + ' (' + field.units + ')';
    el('grid-profile').textContent = grid.dimensions.join(' × ') + ' · zero-based source indices · k varies fastest';
    el('sample-scope').textContent = 'Source coordinates rounded to six decimals. ' +
      (dataset.id === 'materials-cloud-al-neutral' ? 'Density units are assumed. This field does not identify orbital contributions.' :
        'These samples alone do not establish normalization or phase.');
    el('points').replaceChildren(rows);
    if (dataset.id === 'materials-cloud-al-neutral') compareLayers(samples, field.units);
    el('sample-panel').hidden = false;
  }
  function fieldError(name, message = '') {
    el(name).setAttribute('aria-invalid', message ? 'true' : 'false');
    el(name + '-error').textContent = message;
    if (message) el(name).focus();
  }
  function invalidate() {
    if (disposed) return;
    epoch++; publication++; pending = 0; controller?.abort(); controller = null; live = null;
    el('raw').textContent = '';
    el('sample-panel').hidden = true;
    el('comparison').hidden = true;
    el('saved-comparison-panel').hidden = true;
    el('saved-comparison-table').hidden = true;
    el('saved-comparison-rows').replaceChildren();
    el('saved-comparison-status').textContent = '';
    savedRecords = [];
    for (const name of ['differences','first-layer','second-layer','difference-label']) el(name).replaceChildren();
    for (const name of ['points','sample-label','sample-scope','sample-unit','grid-profile']) el(name).replaceChildren();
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
  const isStaged = field => field.releaseAvailable === true;
  function updateAvailability() {
    const all = datasets.flatMap(dataset => dataset.fields);
    const stagedCount = all.filter(isStaged).length;
    const filter = el('availability').value;
    const visible = datasets.filter(dataset => filter === 'all' || dataset.fields.some(isStaged));
    options(el('dataset'), visible, 'datasetId', dataset => {
      const packaged = dataset.fields.filter(isStaged).length;
      return dataset.name + ' · ' + packaged + ' of ' + dataset.fields.length + ' field assets in this release';
    });
    const manifestOnly = all.length - stagedCount;
    el('availability-counts').textContent = all.length + ' fields matching reader format rules in the pinned baseline library manifest · ' +
      stagedCount + ' field asset' + (stagedCount === 1 ? '' : 's') +
      ' in this workbench release · ' + manifestOnly +
      ' fields listed without their bytes in this release. Included bytes are checked when inspected.';
    fields();
  }
  function showFieldAvailability() {
    const dataset = datasets.find(item => item.datasetId === el('dataset').value);
    const selected = dataset?.fields.find(field => field.fieldId === el('field').value);
    el('selected-availability').textContent = !selected ? '' : isStaged(selected)
      ? 'Asset listed in this workbench release. Its bytes are verified when inspected.'
      : 'Listed in the pinned baseline manifest and matches reader format rules. Its field bytes are not in this workbench release.';
    showFieldActions(dataset, selected);
  }
  function showFieldActions(dataset, selected) {
    const panel = el('field-actions');
    panel.hidden = !selected;
    if (!selected) return;
    if (!isStaged(selected)) {
      el('field-action-status').textContent =
        'No field action is available here because the data bytes are absent from this release.';
      el('field-method-limits').textContent =
        'Select an included field or use a separately provisioned, reviewed data host.';
      return;
    }
    el('field-action-status').textContent =
      'Available method · orbital-source.inspect@1: inspect up to 32 stored grid samples and retain the observation in the current project.';
    const layerComparison = dataset.datasetId === 'materials-cloud-al-neutral' &&
      selected.fieldId === 'neutral-electron-density'
      ? ' The view can also compare two layers over matching 4 × 4 grid positions.'
      : '';
    el('field-method-limits').textContent = (selected.quantity === 'electron-density'
      ? 'The installed method reads density samples. It does not calculate a band structure or attribute density to an orbital. Band weights and transport require compatible periodic electronic data and methods.'
      : 'The installed method reads stored scalar values. It does not calculate band weights, assign orbital contributions, or calculate transport. Those operations require compatible periodic electronic data and methods.') +
      layerComparison;
  }
  function fields() {
    const dataset = datasets.find(d => d.datasetId === el('dataset').value);
    const available = (dataset?.fields ?? []).filter(field => el('availability').value === 'all' || isStaged(field));
    options(el('field'), available, 'fieldId', f => f.fieldId + ' · ' + f.quantity + ' · ' + f.units);
    showFieldAvailability();
    togglePatch();
  }
  function togglePatch() {
    el('al-controls').hidden = el('dataset').value !== 'materials-cloud-al-neutral' ||
      el('field').value !== 'neutral-electron-density';
  }
  for (const key of ['al-i','al-j','al-k','al-second']) el(key).oninput = () => {
    invalidate(); el('indices').value = ''; fieldError('indices');
    status('Patch changed. Prepare its indices before inspecting.');
  };
  function preparePatch(compare) {
    if (disposed || el('al-controls').hidden) return;
    invalidate(); el('indices').value = '';
    const controls = ['al-i','al-j','al-k'].map(el);
    if (compare) controls.push(el('al-second'));
    const invalid = controls.find(item => !Number.isInteger(item.valueAsNumber) || !item.validity.valid);
    if (invalid) { invalid.focus(); status('Enter integer i and j from 0 to 46 and k from 0 to 49.'); return; }
    const [i,j,k,second] = controls.map(item => item.valueAsNumber);
    if (compare && k === second) {
      el('al-second').focus(); status('Choose two distinct layers.'); return;
    }
    const layers = compare ? [k,second] : [k];
    const indices = layers.flatMap(layer => Array.from({ length: 16 }, (_, n) =>
      ((i + Math.floor(n / 4)) * 50 + j + n % 4) * 50 + layer));
    el('indices').value = indices.join(','); fieldError('indices');
    status('Prepared k = ' + layers.join(' and ') + '. Choose Inspect field to read these samples.');
  }
  el('al-patch').onclick = () => preparePatch(false);
  el('al-compare').onclick = () => preparePatch(true);
  el('dataset').onchange = () => { invalidate(); fieldError('indices'); fields(); status('Selection changed. Inspect explicitly.'); };
  el('availability').onchange = () => {
    invalidate(); fieldError('indices'); updateAvailability(); status('Field-list filter changed. Inspect explicitly.');
  };
  el('field').onchange = () => {
    invalidate(); togglePatch(); fieldError('indices'); showFieldAvailability();
    status('Selection changed. Inspect explicitly.');
  };
  el('indices').oninput = () => { invalidate(); togglePatch(); fieldError('indices'); status('Selection changed. Inspect explicitly.'); };
  el('package').oninput = () => { invalidate(); fieldError('package'); status('Package changed. Inspect explicitly.'); };
  el('cancel').onclick = () => { invalidate(); status('Inspection cancelled.'); };
  el('list').onclick = async () => {
    invalidate(); const token = epoch; controller = new AbortController(); begin(token);
    try {
      const list = await listWorkbenchOrbitalSources(controller.signal);
      if (!current(token)) return;
      datasets = list; updateAvailability();
      status('Release availability comes from its build manifest. Field bytes are checked on inspection.');
    } catch { if (current(token)) status('Installed orbital source is unavailable.'); }
    finally { finish(token); }
  };
  el('inspect').onclick = async () => {
    invalidate(); const token = epoch; fieldError('indices');
    const dataset = datasets.find(item => item.datasetId === el('dataset').value);
    if (!dataset || !dataset.fields.some(item => item.fieldId === el('field').value)) {
      status('Load and select an installed dataset and field before inspecting.');
      el(dataset ? 'field' : 'list').focus(); return;
    }
    const selected = dataset.fields.find(item => item.fieldId === el('field').value);
    if (!isStaged(selected)) {
      status('Cannot inspect this field because its data is not included in this workbench release.');
      return;
    }
    controller = new AbortController(); begin(token);
    try {
      const parts = el('indices').value.split(',').map(s => s.trim());
      const indices = parts.map(Number);
      if (!parts.length || parts.length > 32 || parts.some(s => !/^\d+$/.test(s))
        || indices.some(n => !Number.isSafeInteger(n)) || new Set(indices).size !== indices.length) {
        fieldError('indices', 'Enter 1–32 distinct nonnegative integer indices, separated by commas.');
        status('Check the grid indices.'); return;
      }
      const value = await prepareWorkbenchOrbitalEvidence({ datasetId: el('dataset').value,
        fieldId: el('field').value, indices }, controller.signal);
      if (!current(token)) return;
      renderPoints(value);
      live = value; show(value); el('save').disabled = false;
      const source = value.dataset.source;
      status(value.field.quantity + ' · ' + value.field.units + ' · ' + value.samples.length + ' source samples. Physical accuracy unknown.' +
        (source?.doi ? ' DOI ' + source.doi + ' · ' + (source.creators ?? []).join('; ') + ' · ' + source.license +
          ' · ' + (value.dataset.provenance?.densityConvention ?? '') : ''));
    } catch (error) {
      if (current(token)) {
        if (error?.code === 'VALIDATION_FAILED') {
          fieldError('indices', 'Check that each index is within the selected grid.');
          status('Check the grid indices.');
        } else status('Installed orbital source is unavailable.');
      }
    }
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
      savedRecords = value.entries.filter(row => row.status === 'integrity-checked-untrusted')
        .map(row => row.record);
      options(el('saved-record'), savedRecords, 'sha256', record =>
        record.observation.dataset.name + ' · ' + record.observation.field.label + ' · ' +
        record.observation.samples.length + ' samples · ' + record.sha256.slice(0, 12));
      el('saved-comparison-panel').hidden = savedRecords.length === 0;
      show(value); status('Saved observations inspected as untrusted data.');
    } catch { if (current(token)) status('No selected project or inspection unavailable.'); }
    finally { finish(token); }
  };
  el('saved-record').onchange = () => {
    controller?.abort(); controller = null; epoch++; pending = 0;
    el('cancel').disabled = true;
    el('saved-comparison-table').hidden = true;
    el('saved-comparison-rows').replaceChildren();
    el('saved-comparison-status').textContent = '';
  };
  el('compare-saved').onclick = async () => {
    controller?.abort();
    epoch++; pending = 0; el('cancel').disabled = true;
    const token = epoch, record = savedRecords.find(row => row.sha256 === el('saved-record').value);
    if (!record || typeof compareSaved !== 'function') return;
    controller = new AbortController(); begin(token);
    el('saved-comparison-table').hidden = true;
    el('saved-comparison-rows').replaceChildren();
    el('saved-comparison-status').textContent = 'Reading the selected indices from the installed field…';
    try {
      const currentObservation = await compareSaved(record, controller.signal);
      if (!current(token)) return;
      const saved = record.observation, expectedIndices = record.plan.request.indices;
      const fieldChecks = [
        ['dataset', saved.dataset.id === currentObservation.dataset.id],
        ['field', saved.field.id === currentObservation.field.id],
        ['units', saved.field.units === currentObservation.field.units],
        ['source digest', saved.field.compressedSHA256 === currentObservation.field.compressedSHA256],
        ['manifest', saved.manifest.sha256 === currentObservation.manifest.sha256]
      ];
      const sameField = fieldChecks.every(([, matches]) => matches);
      const rows = document.createDocumentFragment();
      let exact = sameField && expectedIndices.length === currentObservation.samples.length;
      for (const [i, sample] of currentObservation.samples.entries()) {
        const prior = saved.samples[i], indexMatches = prior && prior.linearIndex === expectedIndices[i] &&
          prior.linearIndex === sample.linearIndex;
        const valueMatches = indexMatches && prior.value === sample.value;
        exact &&= Boolean(valueMatches);
        const row = document.createElement('tr');
        for (const text of [String(sample.linearIndex), prior ? String(prior.value) : 'Unavailable',
          String(sample.value), valueMatches ? 'Exact' : 'Different']) {
          const cell = document.createElement('td'); cell.textContent = text; row.append(cell);
        }
        rows.append(row);
      }
      el('saved-comparison-rows').replaceChildren(rows);
      el('saved-comparison-table').hidden = false;
      el('saved-comparison-status').textContent = (exact ? 'All ordered samples match exactly.'
        : 'The saved and current installed field differ.') + ' Checks: ' +
        fieldChecks.map(([name, matches]) => name + ' ' + (matches ? 'matches' : 'differs')).join(', ') +
        '. The installed field was read now. No result was saved or replayed.';
    } catch (error) {
      if (current(token)) el('saved-comparison-status').textContent =
        error?.code === 'CANCELLED' ? 'Current-field comparison cancelled.' :
          'Current installed field is unavailable.';
    } finally { finish(token); }
  };
  el('reopen').onclick = async () => {
    invalidate(); const token = epoch; begin(token); fieldError('package');
    try {
      const value = await inspectPackage(el('package').value);
      if (!current(token)) return;
      show(value); status('Package inspected without execution.');
    } catch (error) {
      if (current(token)) {
        if (['VALIDATION_FAILED', 'RESOURCE_LIMIT', 'INTEGRITY_MISMATCH'].includes(error?.code)) {
          fieldError('package', error.code === 'RESOURCE_LIMIT' ? 'Package exceeds the supported size or structure limits.'
            : 'Enter a valid, intact research package JSON.');
          status('Check the research package text.');
        } else status('Package inspection is unavailable.');
      }
    }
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
    for (const name of ['dataset', 'field', 'indices', 'package', 'cancel', 'list', 'inspect', 'save', 'saved', 'saved-record', 'compare-saved', 'reopen', 'export', 'availability']) {
      const node = el(name); node.onclick = node.onchange = node.oninput = null;
    }
    for (const name of ['al-i','al-j','al-k','al-second','al-patch','al-compare']) el(name).onclick = el(name).oninput = null;
  }
  return { invalidate, dispose };
}
