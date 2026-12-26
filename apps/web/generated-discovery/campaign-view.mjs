import { mountConditionTable } from './condition-table.mjs';

/** Explicit native campaign controls. Retained and pasted evidence never supplies a handle. */
export function mountGeneratedDiscoveryCampaign(container, services) {
  const doc = container.ownerDocument, root = doc.createElement('div');
  root.dataset.discoveryCampaign = '';
  root.dataset.independentChainView = '';
  root.innerHTML = `<p>Run a bounded hypothetical campaign using declared candidates. No candidate-bound models are configured here, so missing evidence remains explicit. Results are unqualified.</p>
    <label>Declared parent and policy <select data-choice></select></label>
    <button type="button" data-run>Run new campaign</button>
    <button type="button" data-cancel>Cancel at next boundary</button>
    <button type="button" data-resume>Resume live campaign</button>
    <button type="button" data-save>Save live evidence to selected project</button>
    <p data-status role="status" aria-live="polite">Loading declared choices…</p>
    <details><summary>Live campaign outcomes</summary><pre data-result></pre></details>`;
  container.append(root);
  const get = name => root.querySelector('[data-' + name + ']');
  const listeners = new AbortController(), host = services.createHost();
  let choices = [], handle = null, request = null, controller = null, generation = 0;
  let running = false, saving = false, disposed = false, saved = null, project = services.current();
  let projectRevision = project?.state.project.revision;
  const study = mountConditionTable(root, () => handle && services.read(handle),
    services.conditionReader, services.coverageChanged);
  const on = (name, event, fn) => get(name).addEventListener(event, fn, { signal: listeners.signal });
  const status = text => { get('status').textContent = text; };
  function controls() {
    const current = services.current();
    get('choice').disabled = running || saving || !choices.length;
    get('run').disabled = running || saving || !choices.length;
    get('cancel').disabled = !running;
    get('resume').disabled = running || saving || !handle || !services.read(handle).accounting.pending;
    get('save').disabled = running || saving || !handle || !current || saved?.handle === handle;
  }
  function reset() {
    study.replace(null);
    ++generation; controller?.abort(); controller = null; running = false;
    handle = null; request = null; saved = null; get('result').textContent = '';
    if (!disposed) { status('Start a new campaign explicitly.'); controls(); }
  }
  function projectChanged(current) {
    if (disposed) return;
    const revision = current?.state.project.revision;
    if (project === current && projectRevision === revision) return;
    const ownSave = project === current && saving && saved?.projectId === current?.state.project.id;
    project = current; projectRevision = revision;
    if (!ownSave) reset();
  }
  function show() {
    const e = services.read(handle);
    study.replace(e);
    get('result').textContent = JSON.stringify({ scope: e.scope, evidenceSHA256: e.evidenceSHA256,
      accounting: e.accounting, rows: e.rows.map(row => ({ id: row.id, domain: row.domain,
        status: row.status, reason: row.reason, outcomes: row.decisions.map(d => ({ candidateId: d.candidateId, outcome: d.outcome, reason: d.reason })) })) }, null, 2);
  }
  async function execute(resume) {
    if (disposed || running || saving || !choices.length || resume && !handle) return;
    if (!resume) {
      reset();
      const choice = choices[Number(get('choice').value)];
      if (!choice) return;
      const key = crypto.randomUUID();
      const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:' + key,
        seed: 'workbench:declared', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
      request = { method: 'generated-discovery-campaign@1', id: 'discovery:' + key,
        entries: ['photovoltaic','thermoelectric','ceramic'].map(domain => ({ id: domain, domain, selection })) };
    }
    study.replace(null);
    const token = ++generation, previous = handle, captured = request;
    controller = new AbortController(); running = true; controls(); status('Running bounded native campaign…');
    try {
      const next = resume ? await host.resume(previous, captured, controller.signal) :
        await host.run(captured, controller.signal);
      if (disposed || token !== generation) return;
      handle = next; show(); status('Native campaign settled. Inspect outcomes before saving.');
    } catch {
      if (!disposed && token === generation) status('Campaign could not be completed. Start a new run explicitly.');
    } finally {
      if (!disposed && token === generation) { running = false; controller = null; controls(); }
    }
  }
  on('choice', 'change', reset);
  on('run', 'click', () => execute(false));
  on('resume', 'click', () => execute(true));
  on('cancel', 'click', () => { controller?.abort(); status('Cancellation requested; waiting for the current boundary.'); });
  on('save', 'click', async () => {
    const current = services.current();
    if (!current || !handle || running || saving || saved?.handle === handle) return;
    const token = generation, issued = handle, { id, revision } = current.state.project;
    const selected = () => !disposed && token === generation && services.current() === current && current.state.project.id === id;
    const parent = saved?.projectId === id ? saved.sha256 : null;
    saving = true; controls(); status('Saving native evidence to the selected project…');
    try {
      const result = await services.save(current, issued, id, revision, parent, selected);
      if (!selected() || !result.publicationAllowed) return;
      saved = { handle: issued, projectId: result.projectId, sha256: result.recordSHA256 };
      services.changed(current);
      const target = result.accepted === 'durable' ? 'Project evidence committed' : 'Evidence retained in memory only';
      status(result.readback === 'verified-untrusted' ? target + '; readback verified as untrusted.' :
        target + '; readback unavailable. Inspect the project before retrying.');
    } catch {
      if (selected()) status('Save did not complete. Inspect the selected project before retrying.');
    } finally { saving = false; if (!disposed) controls(); }
  });
  controls();
  services.choices(listeners.signal).then(list => {
    if (disposed) return;
    choices = list;
    list.forEach((choice, i) => { const option = doc.createElement('option'); option.value = String(i);
      option.textContent = choice.label; get('choice').append(option); });
    status('Start a new campaign explicitly.'); controls();
  }).catch(() => { if (!disposed) { status('Declared choices unavailable.'); controls(); } });
  function coverage() {
    const active=services.current();
    if (disposed || running || saving || !handle || !active || active!==project ||
        active.state.project.revision!==projectRevision || saved?.handle!==handle) return null;
    const report=study.coverage();
    if(!report) return null;
    return {projectId:project.state.project.id,revision:projectRevision,recordSHA256:saved.sha256,report};
  }
  return { projectChanged, coverage, dispose() { if (disposed) return; disposed = true; ++generation;
    study.dispose(); controller?.abort(); listeners.abort(); root.remove(); } };
}
