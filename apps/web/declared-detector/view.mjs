import { DeclaredDetectorController, declaredDetectorExample } from '../../../packages/chains/src/declared-detector-workbench.ts';
import { parseJSON } from '../../../packages/imports/src/json.ts';

let nextPanelId = 0;

/** Reusable workbench section for explicit, editable detector declarations. */
export function mountDeclaredDetector(container, project = null) {
  const doc = container.ownerDocument, root = doc.createElement('div');
  root.dataset.independentChainView = '';
  const panelId = 'declared-detector-' + (++nextPanelId);
  root.innerHTML = `
    <p>Evaluate declared external EQE and detector conditions. The starting example is synthetic.
      Source, device association and measured performance are unverified. Missing illumination or noise leaves dependent results unknown.</p>
    <fieldset><legend>Common declared conditions</legend>
      <label>Point (nm) <input data-part="wavelength" type="number" min="0" step="any"></label><span data-error="wavelength"></span>
      <label>Bias (V) <input data-part="bias" type="number" step="any"></label><span data-error="bias"></span>
      <label>Temperature (K) <input data-part="temperature" type="number" min="0" step="any"></label><span data-error="temperature"></span>
      <button data-part="apply" type="button">Apply to declarations and EQE binding</button>
      <p>Applying changes the declared association, including the EQE temperature and bias binding.
        It does not establish a measurement. Update any noise context separately in JSON.</p>
    </fieldset>
    <label>Study declarations (JSON)
      <textarea data-part="request" rows="14" maxlength="32768" spellcheck="false"></textarea>
    </label><span data-error="request"></span>
    <p>Keep the EQE binding consistent with bias, temperature, orientation, area and thickness.
      Noise declarations must also state their density and bandwidth conventions.</p>
    <button data-part="example" type="button">Restore synthetic example</button>
    <button data-part="run" type="button">Evaluate declarations</button>
    <button data-part="cancel" type="button" disabled>Cancel pending evaluation</button>
    <p data-part="status" role="status" aria-live="polite">Synthetic example ready. Evaluate explicitly.</p>
    <h3>Declared conditions and results</h3>
    <p data-part="identity">No current result.</p><pre data-part="summary"></pre>
    <details><summary>Exact result and source identities</summary><pre data-part="result"></pre></details>
    <fieldset><legend>Portable study text</legend>
      <p>Export the captured result for copying. Inspect pasted text for integrity only. Imported text is untrusted and never evaluated automatically.</p>
      <button data-part="export" type="button" disabled>Export current result to text</button>
      <label>Study JSON <textarea data-part="portable" rows="8" maxlength="140000" spellcheck="false"></textarea></label><span data-error="portable"></span>
      <button data-part="inspect" type="button">Inspect pasted study</button>
    </fieldset>`;
  if (project) root.insertAdjacentHTML('beforeend', `<fieldset><legend>Project observations</legend>
    <p>Retain the current calculated declaration as caller-unverified data. This does not establish device or source admission.</p>
    <button data-part="project-save" type="button" disabled>Retain current observation</button>
    <button data-part="project-list" type="button">List saved observations</button>
    <label>Saved observation <select data-part="project-select"></select></label>
    <button data-part="project-open" type="button" disabled>Inspect selected observation</button>
    <button data-part="project-export" type="button">Export project package to text</button>
    <label>Project package JSON <textarea data-part="project-text" rows="6" maxlength="8388608" spellcheck="false"></textarea></label>
    <button data-part="project-inspect" type="button">Inspect package text</button>
    <p data-part="project-status" role="status" aria-live="polite">Open a project to retain observations.</p>
  </fieldset>`);
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-part="' + name + '"]');
  const fields = ['wavelength', 'bias', 'temperature', 'request', 'portable'];
  const errorEl = name => root.querySelector('[data-error="' + name + '"]');
  for (const name of fields) {
    const error = errorEl(name); error.id = panelId + '-' + name + '-error';
    el(name).setAttribute('aria-describedby', error.id);
  }
  function clearErrors() {
    for (const name of fields) { el(name).removeAttribute('aria-invalid'); errorEl(name).textContent = ''; }
  }
  function fieldError(name, message, focus = true) {
    el(name).setAttribute('aria-invalid', 'true'); errorEl(name).textContent = message;
    if (focus && !el(name).disabled) el(name).focus();
  }
  const controller = new DeclaredDetectorController(), listeners = new AbortController();
  let generation = 0, disposed = false, quickDirty = false, quickAvailable = false, activeTarget = null;
  let projectGeneration = 0, observations = [], observationContext = null, projectPending = false;
  const projectStatus = message => { if (project) el('project-status').textContent = message; };
  function invalidateProject() {
    ++projectGeneration; observations = []; observationContext = null;
    if (!project) return;
    el('project-select').replaceChildren(); el('project-open').disabled = true;
    el('project-text').value = ''; projectStatus('Project changed. List saved observations explicitly.');
  }
  const current = token => !disposed && generation === token;
  const status = message => { el('status').textContent = message; };
  const show = (name, value) => { el(name).textContent = JSON.stringify(value, null, 2); };
  const on = (name, event, fn) => el(name).addEventListener(event, fn, { signal: listeners.signal });
  const example = () => JSON.stringify(declaredDetectorExample(), null, 2);
  function readDraft() {
    const text = el('request').value;
    if (text.length > 32768) throw Error();
    return parseJSON(text);
  }
  el('request').value = example();
  function syncQuick() {
    quickAvailable = false;
    try {
      const request = readDraft();
      if (request?.point?.axis !== 'nm' || !request.scenario?.eqeBinding || !request.spectrum?.context) return;
      el('wavelength').value = String(request.point.x);
      el('bias').value = String(request.scenario.biasV);
      el('temperature').value = String(request.scenario.temperatureK);
      quickAvailable = true;
    } catch { /* The full JSON editor may be incomplete. */ }
  }
  syncQuick();
  function controls() {
    const state = controller.state;
    el('cancel').disabled = !state.busy;
    el('export').disabled = state.busy || !state.study;
    if (project) el('project-save').disabled = projectPending || state.busy || !state.study || state.imported;
    el('run').disabled = quickDirty;
    el('apply').disabled = !quickAvailable || !quickDirty;
    for (const name of ['wavelength', 'bias', 'temperature']) el(name).disabled = !quickAvailable;
  }
  function clearResult() {
    el('identity').textContent = 'No current result.';
    el('summary').textContent = ''; el('result').textContent = '';
    el('portable').value = '';
  }
  function render() {
    const { study, imported } = controller.state;
    if (!study) return;
    const { scenario, point, illumination, noise } = study.input, result = study.result;
    el('identity').textContent = (imported ? 'Imported, integrity checked only' : 'Calculated from declarations')
      + ' · ' + scenario.id + ' · ' + study.inputSHA256.slice(0, 12);
    show('summary', { device: scenario.deviceId, biasV: scenario.biasV, temperatureK: scenario.temperatureK,
      area: scenario.area, thicknessM: scenario.thicknessM, orientation: scenario.orientation,
      gain: scenario.gain, point, illumination, electrical: scenario.electrical, noiseDeclaration: noise,
      response: result.response, current: result.current, noise: result.noise, responseTime: result.responseTime,
      scientificAdmission: result.scientificAdmission, sourceAssociation: result.sourceAssociation });
    show('result', study);
  }
  async function operation(action, message, target) {
    const token = ++generation;
    ++projectGeneration;
    activeTarget = target;
    clearErrors();
    try {
      const pending = action(); controls(); status('Working on declared study.');
      if (await pending && current(token)) { render(); status(message); }
    } catch (error) {
      if (current(token)) {
        const field = typeof error?.field === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(error.field) ? ' · ' + error.field : '';
        // Other field names can occur in more than one nested declaration.
        const quick = target === 'request' && error?.field === 'biasV' ? 'bias' : undefined;
        fieldError(quick ?? target, target === 'portable' ? 'Check the pasted study JSON and its identities.' :
          quick ? 'Check this value and its declaration binding.' : 'Check the study JSON and its declared conditions' + field + '.');
        status('Study rejected' + field + '. Check the declarations and try again.');
      }
    } finally { if (current(token)) { activeTarget = null; controls(); } }
  }
  function edited() {
    ++generation; ++projectGeneration; activeTarget = null; clearErrors(); controller.invalidate(); clearResult(); controls();
    status('Declarations changed. Evaluate again to produce a current result.');
  }
  on('request', 'input', () => { quickDirty = false; syncQuick(); edited(); });
  for (const name of ['wavelength', 'bias', 'temperature']) on(name, 'input', () => {
    quickDirty = true; edited(); status('Condition edits are pending. Apply them before evaluating.');
  });
  on('apply', 'click', () => {
    clearErrors();
    try {
      const request = readDraft();
      const wavelength = el('wavelength').valueAsNumber, bias = el('bias').valueAsNumber;
      const temperature = el('temperature').valueAsNumber;
      const invalid = [!Number.isFinite(wavelength) || wavelength <= 0 ? 'wavelength' : null,
        !Number.isFinite(bias) ? 'bias' : null,
        !Number.isFinite(temperature) || temperature <= 0 ? 'temperature' : null].filter(Boolean);
      if (!quickAvailable || invalid.length) {
        for (const name of invalid) fieldError(name, 'Enter a finite ' + (name === 'bias' ? 'bias' : 'positive value') + '.', false);
        if (invalid.length) el(invalid[0]).focus();
        status('Study rejected. Check the condition values.'); return;
      }
      request.point.x = wavelength; request.scenario.biasV = bias; request.scenario.temperatureK = temperature;
      request.scenario.eqeBinding.biasV = bias; request.scenario.eqeBinding.temperatureK = temperature;
      request.spectrum.context.temperatureK = temperature;
      el('request').value = JSON.stringify(request, null, 2); quickDirty = false; syncQuick(); edited();
      status('Declared conditions applied. Evaluate explicitly.');
    } catch { fieldError('request', 'Check the study JSON.'); status('Study rejected. Check the condition values and JSON.'); }
  });
  on('example', 'click', () => {
    el('request').value = example(); quickDirty = false; syncQuick(); edited();
    status('Synthetic example restored. Evaluate explicitly.');
  });
  on('run', 'click', () => {
    const text = el('request').value;
    void operation(() => controller.run(text), 'Declared study complete. Review known and unknown outputs.', 'request');
  });
  on('inspect', 'click', () => {
    const text = el('portable').value;
    void operation(() => controller.inspect(text), 'Imported study inspected. It remains untrusted.', 'portable');
  });
  on('portable', 'input', () => {
    el('portable').removeAttribute('aria-invalid'); errorEl('portable').textContent = '';
    if (activeTarget !== 'portable') return;
    ++generation; activeTarget = null; controller.cancel(); controls();
    status('Pasted study changed. Pending inspection cancelled. Prior result retained.');
  });
  on('cancel', 'click', () => {
    ++generation; activeTarget = null; controller.cancel(); controls(); status('Pending study cancelled. Prior result retained.');
  });
  on('export', 'click', () => {
    try { el('portable').value = controller.export(); status('Captured study ready to copy.'); }
    catch { status('No current study to export.'); }
  });
  if (project) {
    const snapshot = () => {
      const session = project.current();
      if (!session) { projectStatus('Open a project first.'); return null; }
      const { id, revision } = session.state.project, token = ++projectGeneration;
      const selected = () => !disposed && token === projectGeneration && project.current() === session;
      const current = () => selected() && session.state.project.id === id && session.state.project.revision === revision;
      return { session, id, revision, selected, current };
    };
    on('project-save', 'click', async () => {
      const state = controller.state;
      if (projectPending || state.busy || !state.study || state.imported) return;
      const ctx = snapshot(); if (!ctx) return;
      const text = controller.export();
      projectPending = true; controls(); projectStatus('Retaining caller-unverified observation…');
      try {
        const saved = await project.save(ctx, text);
        if (ctx.selected() && saved.publicationAllowed) {
          project.changed(ctx.session);
          projectStatus('Retained caller-unverified observation at revision ' + saved.revision + ' · ' + saved.accepted + '.' +
            (saved.readback === 'unavailable' ? ' Readback unavailable. List saved observations before retrying.' : ''));
        }
      } catch { if (ctx.selected()) projectStatus('Observation could not be retained. Check the project revision.'); }
      finally { projectPending = false; if (!disposed) controls(); }
    });
    on('project-list', 'click', async () => {
      const ctx = snapshot(); if (!ctx) return;
      try {
        const result = await project.inspectSaved(ctx.session.document.authoredRecords);
        if (!ctx.current()) return;
        observations = result.entries.filter(e => e.status === 'integrity-checked-caller-unverified').map(e => e.record);
        observationContext = ctx.current;
        const select = el('project-select'); select.replaceChildren();
        observations.forEach((record, index) => { const option = doc.createElement('option'); option.value = String(index);
          option.textContent = record.study.input.scenario.id + ' · ' + record.sha256; select.append(option); });
        el('project-open').disabled = !observations.length;
        projectStatus(observations.length + ' caller-unverified observations available for inspection.');
      } catch { if (ctx.current()) projectStatus('Saved observations could not be inspected.'); }
    });
    on('project-open', 'click', () => {
      if (!observationContext?.()) { invalidateProject(); return; }
      const record = observations[Number(el('project-select').value)];
      if (!record) return;
      el('portable').value = JSON.stringify(record.study);
      void operation(() => controller.inspect(el('portable').value), 'Imported study inspected. It remains untrusted.', 'portable');
    });
    on('project-export', 'click', async () => {
      const ctx = snapshot(); if (!ctx) return;
      try { const text = await project.exportPackage(ctx); if (!ctx.current()) return;
        el('project-text').value = text; projectStatus('Project package ready to copy.');
      } catch { if (ctx.current()) projectStatus('Project package unavailable.'); }
    });
    on('project-inspect', 'click', async () => {
      const token = ++projectGeneration, text = el('project-text').value;
      try { const result = await project.inspectPackage(text);
        if (!disposed && token === projectGeneration && el('project-text').value === text)
          projectStatus('Package ' + result.packageSHA256 + ' inspected as untrusted data. Nothing was imported or executed.');
      } catch { if (!disposed && token === projectGeneration) projectStatus('Package could not be inspected.'); }
    });
    on('project-text', 'input', () => { ++projectGeneration; projectStatus('Package text changed. Inspect explicitly.'); });
  }
  controls();
  return { invalidateProject, dispose() { if (disposed) return; disposed = true; ++generation; ++projectGeneration; controller.cancel(); listeners.abort(); root.remove(); } };
}
