/** Host-owned proposal controls. No guest, catalogue writes or model activation. */
export function mountCandidateProposals(container, client) {
  const document = container.ownerDocument;
  const root = document.createElement('div');
  // The workbench's project-action busy handler must not overwrite this
  // panel's own capability-dependent disabled states.
  root.dataset.independentChainView = '';
  root.innerHTML = `<p>Select an admitted parent and policy. Outputs are hypothetical and unrelaxed.</p>
    <button data-load>Load admitted selections</button>
    <label>Parent and policy <select data-selection></select></label>
    <label>Run ID <input data-run value="candidate-run"></label>
    <label>Seed <input data-seed value="seed-1"></label>
    <label>Maximum candidates <input data-candidates type="number" min="1"></label>
    <label>Maximum tuples <input data-tuples type="number" min="1"></label>
    <label>Maximum site visits <input data-visits type="number" min="1"></label>
    <button data-start disabled>Generate proposals</button><button data-screen disabled>Generate and screen</button><button data-cancel disabled>Cancel</button>
    <p data-demo-label>Terminal processing is an authored synthetic demonstration. No physically admitted template is available.</p>
    <label>Requested form <select data-form><option>powder</option><option>film</option><option>single-crystal</option><option>dense-ceramic</option></select></label>
    <button data-terminal disabled>Run synthetic terminal demonstration</button>
    <p data-terminal-summary></p>
    <label>Prior evidence SHA256 (optional lineage) <input data-parent maxlength="64"></label>
    <button data-save disabled>Save live terminal evidence to selected project</button>
    <button data-inspect>Inspect saved terminal evidence</button>
    <button data-export>Seal selected whole project as research package</button>
    <label>Research package text (includes the entire selected project) <textarea data-package readonly rows="4"></textarea></label>
    <p>Saved and imported evidence is inert. Package text remains in this workbench until explicitly copied.</p>
    <p data-status role="status" aria-live="polite">No selection loaded.</p>
    <details><summary>Proposal and lineage receipt</summary><pre data-result></pre></details>`;
  container.append(root);
  const get = name => root.querySelector('[data-' + name + ']');
  let choices = [], current, liveTerminal, saving = false;
  function select() {
    const item = choices[get('selection').selectedIndex];
    for (const [field, key] of [['candidates','maxCandidates'], ['tuples','maxTuples'], ['visits','maxSiteVisits']]) {
      get(field).value = item ? String(item.limits[key]) : '';
      get(field).max = item ? String(item.limits[key]) : '';
    }
    get('start').disabled = get('screen').disabled = get('terminal').disabled = !item;
  }
  get('selection').addEventListener('change', () => { liveTerminal = undefined; get('save').disabled = true; select(); });
  get('load').addEventListener('click', async () => {
    get('load').disabled = true; get('start').disabled = true;
    try {
      choices = await client.choices();
      get('selection').replaceChildren();
      choices.forEach((item, index) => {
        const option = document.createElement('option');
        option.value = String(index); option.dataset.parentId = item.parentId; option.dataset.policyId = item.policyId;
        option.textContent = item.label; get('selection').append(option);
      });
      select(); get('status').textContent = choices.length ? 'Admitted selections loaded.' : 'No admitted selections.';
    } catch { choices = []; get('status').textContent = 'Selection unavailable.'; }
    finally { get('load').disabled = false; }
  });
  get('cancel').addEventListener('click', () => current?.abort());
  async function execute(mode) {
    if (current || saving) return;
    const item = choices[get('selection').selectedIndex];
    if (!item) return;
    current = new AbortController();
    liveTerminal = undefined; get('save').disabled = true;
    get('start').disabled = get('screen').disabled = get('terminal').disabled = get('load').disabled = get('selection').disabled = get('form').disabled = true;
    get('cancel').disabled = false; get('result').textContent = ''; get('terminal-summary').textContent = '';
    get('status').textContent = 'Running bounded candidate operation.';
    try {
      const selection = { parentId: item.parentId, policyId: item.policyId,
        runId: get('run').value, seed: get('seed').value,
        budget: { maxCandidates: Number(get('candidates').value), maxTuples: Number(get('tuples').value), maxSiteVisits: Number(get('visits').value) } };
      const result = mode === 'terminal'
        ? await client.terminal({ selection, templateId: client.terminalDemo.templateId, requiredForm: get('form').value,
          budget: { maxAttempts: 8, maxHypotheses: 8, maxSiteVisits: 128, maxBalanceOperations: 20000, maxRouteCalls: 1, maxRouteTargets: 2 } }, current.signal)
        : await (mode === 'screen' ? client.screen : client.run)(selection, current.signal);
      if (current.signal.aborted) throw Error('Cancelled');
      get('result').textContent = JSON.stringify(result, null, 2);
      if (mode === 'terminal') {
        liveTerminal = result;
        get('terminal-summary').textContent = result.terminal.hypotheses.map(h =>
          'Synthetic hypothesis ' + h.id + ' · conversion ' + h.phaseBinding.conversionSpeciesId +
          ' · final ' + h.phaseBinding.finalSpeciesId + ' · conservation residuals ' + h.conservation.residuals.join(', ') +
          ' · conditions ' + h.processAssessment.checks.conditions.status + ' · yield ' + h.unresolved.manufacturingYield +
          ' · candidate validation ' + h.applicability.candidateValidation + ' · precursor search ' + h.precursorConnection.status
        ).join('\n') || 'No applicable synthetic hypothesis. No physical route is established.';
      }
      get('status').textContent = mode === 'terminal' ? 'Synthetic terminal demonstration: ' + result.terminal.hypotheses.length + ' incomplete hypotheses. No physical qualification.' : mode === 'screen'
        ? 'Scoped screening abstained: ' + result.screening.decisions.length + ' hypothetical candidates. ' +
          (result.screening.oxidationPolicy ? 'Formal-state balance is conditional on conventional chloride/oxide assumptions. ' : 'Formal-state balance unknown. ') +
          'No scientific qualification.'
        : 'Hypothetical unrelaxed proposals: ' + result.batch.candidates.length + '. No scientific qualification.';
    } catch (error) {
      if (mode === 'terminal' && client.canSaveTerminal(error)) liveTerminal = error;
      const code = current.signal.aborted ? 'CANCELLED' : error?.code;
      const safe = ['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','PROTOTYPE_NOT_ADMITTED','REFERENCE_NOT_ADMITTED','INTEGRITY_MISMATCH','UNSUPPORTED','DEPENDENCY_UNAVAILABLE'].includes(code) ? code : 'OPERATOR_FAILED';
      get('status').textContent = 'Proposal unavailable: ' + safe;
    } finally {
      current = undefined; get('load').disabled = get('selection').disabled = get('form').disabled = false;
      get('cancel').disabled = true; select();
      get('save').disabled = !liveTerminal;
    }
  }
  get('start').addEventListener('click', () => execute('generate'));
  get('screen').addEventListener('click', () => execute('screen'));
  get('terminal').addEventListener('click', () => execute('terminal'));
  get('save').addEventListener('click', async () => {
    if (!liveTerminal || current || saving) return;
    saving = true; get('save').disabled = get('inspect').disabled = true;
    try {
      const saved = await client.saveTerminal(liveTerminal, get('parent').value.trim() || null);
      if (saved.publicationAllowed) get('status').textContent = 'Saved to project ' + saved.projectId +
        ' at revision ' + saved.revision + ' · ' + saved.accepted + ' · ' + saved.readback;
      liveTerminal = undefined;
    } catch { get('status').textContent = 'Save unavailable or project changed. Inspect the selected project before retrying.'; }
    finally { saving = false; get('save').disabled = !liveTerminal; get('inspect').disabled = false; }
  });
  get('inspect').addEventListener('click', async () => {
    if (current || saving) return;
    try {
      const evidence = await client.inspectTerminal();
      get('result').textContent = JSON.stringify(evidence, null, 2);
      get('status').textContent = 'Saved terminal evidence is integrity-checked untrusted data. No execution authority.';
    } catch { get('status').textContent = 'Saved terminal evidence unavailable or invalid.'; }
  });
  get('export').addEventListener('click', async () => {
    if (current || saving) return;
    saving = true; get('export').disabled = true; get('package').value = '';
    try {
      const text = await client.exportTerminal();
      get('package').value = text;
      get('status').textContent = 'Selected whole project sealed as an incomplete research package. No replay was performed.';
    } catch { get('status').textContent = 'Research package export unavailable or project changed.'; }
    finally { saving = false; get('export').disabled = false; }
  });
}
