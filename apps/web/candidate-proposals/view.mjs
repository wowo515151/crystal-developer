let nextBudgetFeedbackId = 0;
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
    <label>Maximum candidates <input data-candidates type="number" min="1" step="1"></label><span data-candidates-error></span>
    <label>Maximum tuples <input data-tuples type="number" min="1" step="1"></label><span data-tuples-error></span>
    <label>Maximum site visits <input data-visits type="number" min="1" step="1"></label><span data-visits-error></span>
    <button data-start disabled>Generate proposals</button><button data-screen disabled>Generate and screen</button><button data-cancel disabled>Cancel</button>
    <p data-demo-label>Terminal processing is an authored synthetic demonstration. No physically admitted template is available.</p>
    <label>Requested form <select data-form><option>powder</option><option>film</option><option>single-crystal</option><option>dense-ceramic</option></select></label>
    <button data-terminal disabled>Run synthetic terminal demonstration</button>
    <p data-terminal-summary></p>
    <fieldset data-terminal-source-fit><legend>Review one issued hypothesis against a source context</legend>
      <label>Issued hypothesis <select data-fit-hypothesis disabled></select></label>
      <label>Source context <select data-source-context><option value="confined-kcl">Confined KCl crystallization</option><option value="magnesite">Magnesite calcination</option><option value="electrodeposited-film">Directional Bi₂Te₃ film property point</option></select></label>
      <button data-fit-review disabled>Assess selected issued output</button>
      <p data-fit-status role="status">Run a terminal demonstration first. This source comparison does not admit a route or physical product.</p>
      <details><summary>Bound source and product-form assessment</summary><pre data-fit-result></pre></details>
    </fieldset>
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
  let choices = [], current, liveTerminal, saving = false, loading = false, disposed = false, generation = 0, fitGeneration = 0;
  const listeners = new AbortController();
  const on = (name, event, handler) => get(name).addEventListener(event, handler, { signal: listeners.signal });
  const budgets = [['candidates','maxCandidates','Maximum candidates'], ['tuples','maxTuples','Maximum tuples'],
    ['visits','maxSiteVisits','Maximum site visits']];
  function clearBudgetError(name) {
    get(name).removeAttribute('aria-invalid'); get(name + '-error').textContent = '';
  }
  for (const [name] of budgets) {
    let id;
    do { id = 'candidate-budget-error-' + (++nextBudgetFeedbackId); } while (document.getElementById(id));
    get(name + '-error').id = id; get(name).setAttribute('aria-describedby', id);
  }
  function validBudgets(item) {
    let first;
    for (const [name, key, label] of budgets) {
      clearBudgetError(name);
      const value = get(name).valueAsNumber, max = item.limits[key];
      if (!Number.isSafeInteger(value) || value < 1 || value > max) {
        get(name).setAttribute('aria-invalid', 'true');
        get(name + '-error').textContent = label + ' must be a whole number from 1 to ' + max + '.';
        first ??= name;
      }
    }
    if (first) { get(first).focus(); get('status').textContent = 'Check the highlighted budget fields.'; return false; }
    return true;
  }
  const owns = token => !disposed && generation === token;
  function controls() {
    if (disposed) return;
    const busy = !!current || saving || loading;
    const selected = !!choices[get('selection').selectedIndex];
    get('load').disabled = busy;
    get('start').disabled = get('screen').disabled = get('terminal').disabled = busy || !selected;
    get('selection').disabled = get('form').disabled = busy;
    for (const name of ['run','seed','candidates','tuples','visits','parent']) get(name).disabled = busy;
    get('cancel').disabled = !current || current.signal.aborted;
    get('save').disabled = busy || !liveTerminal;
    get('fit-hypothesis').disabled = busy || !liveTerminal;
    get('fit-review').disabled = busy || !liveTerminal || typeof client.reviewTerminal !== 'function';
    get('inspect').disabled = get('export').disabled = busy;
  }
  function invalidate(message, clear = true) {
    ++generation; ++fitGeneration; current?.abort(); liveTerminal = undefined;
    if (clear) {
      get('result').textContent = ''; get('terminal-summary').textContent = ''; get('package').value = '';
      get('fit-result').textContent = ''; get('fit-status').textContent = 'Run a terminal demonstration first. This source comparison does not admit a route or physical product.';
      get('fit-hypothesis').replaceChildren();
    }
    if (message) get('status').textContent = message;
    controls();
  }
  function select() {
    const item = choices[get('selection').selectedIndex];
    for (const [field] of budgets) clearBudgetError(field);
    for (const [field, key] of [['candidates','maxCandidates'], ['tuples','maxTuples'], ['visits','maxSiteVisits']]) {
      get(field).value = item ? String(item.limits[key]) : '';
      get(field).max = item ? String(item.limits[key]) : '';
    }
    controls();
  }
  on('selection', 'change', () => { invalidate('Selection changed. Run explicitly.'); select(); });
  for (const name of ['run','seed','candidates','tuples','visits','form'])
    on(name, 'input', () => {
      if (budgets.some(([field]) => field === name)) clearBudgetError(name);
      invalidate('Inputs changed. Run explicitly.');
    });
  on('source-context', 'change', () => { get('fit-result').textContent = ''; get('fit-status').textContent = 'Source context changed. Assess the live issued output again.'; controls(); });
  on('fit-hypothesis', 'change', () => { get('fit-result').textContent = ''; get('fit-status').textContent = 'Hypothesis selection changed. Assess the live issued output again.'; controls(); });
  on('load', 'click', async () => {
    if (current || saving || loading) return;
    invalidate(); const token = generation; loading = true; controls();
    try {
      const loaded = await client.choices();
      if (!owns(token)) return;
      choices = loaded;
      get('selection').replaceChildren();
      choices.forEach((item, index) => {
        const option = document.createElement('option');
        option.value = String(index); option.dataset.parentId = item.parentId; option.dataset.policyId = item.policyId;
        option.textContent = item.label; get('selection').append(option);
      });
      select(); get('status').textContent = choices.length ? 'Admitted selections loaded.' : 'No admitted selections.';
    } catch { if (owns(token)) { choices = []; get('selection').replaceChildren(); get('status').textContent = 'Selection unavailable.'; } }
    finally { loading = false; controls(); }
  });
  on('cancel', 'click', () => { if (current) invalidate('Cancellation requested. Pending output will not be displayed.'); });
  async function execute(mode) {
    if (current || saving || loading || disposed) return;
    const item = choices[get('selection').selectedIndex];
    if (!item || !validBudgets(item)) return;
    invalidate();
    const token = generation, operation = new AbortController();
    current = operation; controls();
    get('status').textContent = 'Running bounded candidate operation.';
    try {
      const selection = { parentId: item.parentId, policyId: item.policyId,
        runId: get('run').value, seed: get('seed').value,
        budget: { maxCandidates: Number(get('candidates').value), maxTuples: Number(get('tuples').value), maxSiteVisits: Number(get('visits').value) } };
      const result = mode === 'terminal'
        ? await client.terminal({ selection, templateId: client.terminalDemo.templateId, requiredForm: get('form').value,
          budget: { maxAttempts: 8, maxHypotheses: 8, maxSiteVisits: 128, maxBalanceOperations: 20000, maxRouteCalls: 1, maxRouteTargets: 2 } }, operation.signal)
        : await (mode === 'screen' ? client.screen : client.run)(selection, operation.signal);
      if (!owns(token) || operation.signal.aborted) return;
      get('result').textContent = JSON.stringify(result, null, 2);
      if (mode === 'terminal') {
        liveTerminal = result;
        get('fit-hypothesis').replaceChildren();
        result.terminal.hypotheses.forEach((hypothesis, index) => {
          const option = document.createElement('option'); option.value = String(index);
          option.textContent = hypothesis.id + ' · ' + hypothesis.candidateId + ' · ' + hypothesis.recipe.states.find(state => state.id === hypothesis.processAssessment.outputStateId)?.form?.value;
          get('fit-hypothesis').append(option);
        });
        get('terminal-summary').textContent = result.terminal.hypotheses.map(h =>
          'Synthetic hypothesis ' + h.id + ' · conversion ' + h.phaseBinding.conversionSpeciesId +
          ' · final ' + h.phaseBinding.finalSpeciesId + ' · conservation residuals ' + h.conservation.residuals.join(', ') +
          ' · conditions ' + h.processAssessment.checks.conditions.status + ' · yield ' + h.unresolved.manufacturingYield +
          ' · candidate validation ' + h.applicability.candidateValidation + ' · precursor search ' + h.precursorConnection.status
        ).join('\n') || 'No applicable synthetic hypothesis. No physical route is established.';
        if (result.terminal.hypotheses.length && typeof client.reviewTerminal === 'function')
          await reviewSelectedFit(result, token);
      }
      get('status').textContent = mode === 'terminal' ? 'Synthetic terminal demonstration: ' + result.terminal.hypotheses.length + ' incomplete hypotheses. No physical qualification.' : mode === 'screen'
        ? 'Scoped screening abstained: ' + result.screening.decisions.length + ' hypothetical candidates. ' +
          (result.screening.oxidationPolicy ? 'Formal-state balance is conditional on conventional chloride/oxide assumptions. ' : 'Formal-state balance unknown. ') +
          'No scientific qualification.'
        : 'Hypothetical unrelaxed proposals: ' + result.batch.candidates.length + '. No scientific qualification.';
    } catch (error) {
      if (!owns(token)) return;
      if (mode === 'terminal' && client.canSaveTerminal(error)) liveTerminal = error;
      const code = operation.signal.aborted ? 'CANCELLED' : error?.code;
      const safe = ['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','PROTOTYPE_NOT_ADMITTED','REFERENCE_NOT_ADMITTED','INTEGRITY_MISMATCH','UNSUPPORTED','DEPENDENCY_UNAVAILABLE'].includes(code) ? code : 'OPERATOR_FAILED';
      get('status').textContent = 'Proposal unavailable: ' + safe;
    } finally {
      if (current === operation) current = undefined;
      controls();
    }
  }
  on('start', 'click', () => execute('generate'));
  on('screen', 'click', () => execute('screen'));
  on('terminal', 'click', () => execute('terminal'));
  async function reviewSelectedFit(result = liveTerminal, token = generation) {
    const index = get('fit-hypothesis').selectedIndex, hypothesis = result?.terminal?.hypotheses?.[index];
    if (!hypothesis || typeof client.reviewTerminal !== 'function') return;
    const fitToken = ++fitGeneration, context = get('source-context').value;
    get('fit-status').textContent = 'Checking the exact native issuance, selected output form and source binding…';
    try {
      const record = await client.reviewTerminal(result, hypothesis.id, context);
      if (!owns(token) || liveTerminal !== result || fitGeneration !== fitToken) return;
      get('fit-result').textContent = JSON.stringify(record, null, 2);
      get('fit-status').textContent = record.assessment.status + ': source context is bound to candidate ' +
        record.selectedOutput.candidateId + ', phase ' + record.selectedOutput.candidatePhaseId + ', output ' +
        record.selectedOutput.outputStateId + ' (' + record.selectedOutput.outputForm + '). Rights and physical lot remain unverified/unbound.';
    } catch (error) {
      if (owns(token) && fitGeneration === fitToken) get('fit-status').textContent = 'Assessment withheld (' + (error?.code ?? 'VALIDATION_FAILED') + '). Run a fresh terminal operation.';
    }
  }
  on('fit-review', 'click', () => reviewSelectedFit());
  on('source-context', 'change', () => { if (liveTerminal) reviewSelectedFit(); });
  on('fit-hypothesis', 'change', () => { if (liveTerminal) reviewSelectedFit(); });
  on('save', 'click', async () => {
    if (!liveTerminal || current || saving) return;
    const token = ++generation, issued = liveTerminal, parent = get('parent').value.trim() || null;
    saving = true; controls();
    try {
      const saved = await client.saveTerminal(issued, parent);
      if (!owns(token)) return;
      if (saved.publicationAllowed) get('status').textContent = 'Saved to project ' + saved.projectId +
        ' at revision ' + saved.revision + ' · ' + saved.accepted + ' · ' + saved.readback;
      liveTerminal = undefined;
      ++fitGeneration;
      get('fit-result').textContent = '';
      get('fit-status').textContent = 'Saved terminal evidence is historical and untrusted. Run a fresh native operation to create a new assessment.';
    } catch { if (owns(token)) get('status').textContent = 'Save unavailable or project changed. Inspect the selected project before retrying.'; }
    finally { saving = false; controls(); }
  });
  on('inspect', 'click', async () => {
    if (current || saving || loading) return;
    liveTerminal = undefined;
    get('save').disabled = true;
    get('result').textContent = ''; get('terminal-summary').textContent = '';
    const token = ++generation;
    try {
      const evidence = await client.inspectTerminal();
      if (!owns(token)) return;
      get('result').textContent = JSON.stringify(evidence, null, 2);
      get('status').textContent = 'Saved terminal evidence is integrity-checked untrusted data. No execution authority.';
    } catch { if (owns(token)) get('status').textContent = 'Saved terminal evidence unavailable or invalid.'; }
  });
  on('export', 'click', async () => {
    if (current || saving || loading) return;
    const token = ++generation;
    saving = true; controls(); get('package').value = '';
    try {
      const text = await client.exportTerminal();
      if (!owns(token)) return;
      get('package').value = text;
      get('status').textContent = 'Selected whole project sealed as an incomplete research package. No replay was performed.';
    } catch { if (owns(token)) get('status').textContent = 'Research package export unavailable or project changed.'; }
    finally { saving = false; controls(); }
  });
  controls();
  return Object.freeze({
    invalidate: () => { if (!disposed) invalidate('Project changed. Prior output is no longer displayed.'); },
    dispose: () => { if (disposed) return; disposed = true; ++generation; current?.abort(); listeners.abort(); root.remove(); }
  });
}
