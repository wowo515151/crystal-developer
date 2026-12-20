/** Host-owned proposal controls. No guest, catalogue writes or model activation. */
export function mountCandidateProposals(container, client) {
  const document = container.ownerDocument;
  const root = document.createElement('div');
  root.innerHTML = `<p>Select an admitted parent and policy. Outputs are hypothetical and unrelaxed.</p>
    <button data-load>Load admitted selections</button>
    <label>Parent and policy <select data-selection></select></label>
    <label>Run ID <input data-run value="candidate-run"></label>
    <label>Seed <input data-seed value="seed-1"></label>
    <label>Maximum candidates <input data-candidates type="number" min="1"></label>
    <label>Maximum tuples <input data-tuples type="number" min="1"></label>
    <label>Maximum site visits <input data-visits type="number" min="1"></label>
    <button data-start disabled>Generate proposals</button><button data-screen disabled>Generate and screen</button><button data-cancel disabled>Cancel</button>
    <p data-status role="status" aria-live="polite">No selection loaded.</p>
    <details><summary>Proposal and lineage receipt</summary><pre data-result></pre></details>`;
  container.append(root);
  const get = name => root.querySelector('[data-' + name + ']');
  let choices = [], current;
  function select() {
    const item = choices[get('selection').selectedIndex];
    for (const [field, key] of [['candidates','maxCandidates'], ['tuples','maxTuples'], ['visits','maxSiteVisits']]) {
      get(field).value = item ? String(item.limits[key]) : '';
      get(field).max = item ? String(item.limits[key]) : '';
    }
    get('start').disabled = get('screen').disabled = !item;
  }
  get('selection').addEventListener('change', select);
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
  async function execute(screen) {
    if (current) return;
    const item = choices[get('selection').selectedIndex];
    if (!item) return;
    current = new AbortController();
    get('start').disabled = get('screen').disabled = get('load').disabled = get('selection').disabled = true;
    get('cancel').disabled = false; get('result').textContent = '';
    get('status').textContent = screen ? 'Generating and screening bounded proposals.' : 'Generating bounded proposals.';
    try {
      const result = await (screen ? client.screen : client.run)({ parentId: item.parentId, policyId: item.policyId,
        runId: get('run').value, seed: get('seed').value,
        budget: { maxCandidates: Number(get('candidates').value), maxTuples: Number(get('tuples').value), maxSiteVisits: Number(get('visits').value) } }, current.signal);
      if (current.signal.aborted) throw Error('Cancelled');
      get('result').textContent = JSON.stringify(result, null, 2);
      get('status').textContent = screen
        ? 'Scoped screening abstained: ' + result.screening.decisions.length + ' hypothetical candidates. ' +
          (result.screening.oxidationPolicy ? 'Formal-state balance is conditional on conventional chloride/oxide assumptions. ' : 'Formal-state balance unknown. ') +
          'No scientific qualification.'
        : 'Hypothetical unrelaxed proposals: ' + result.batch.candidates.length + '. No scientific qualification.';
    } catch (error) {
      const code = current.signal.aborted ? 'CANCELLED' : error?.code;
      const safe = ['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','PROTOTYPE_NOT_ADMITTED','REFERENCE_NOT_ADMITTED','INTEGRITY_MISMATCH','UNSUPPORTED','DEPENDENCY_UNAVAILABLE'].includes(code) ? code : 'OPERATOR_FAILED';
      get('status').textContent = 'Proposal unavailable: ' + safe;
    } finally {
      current = undefined; get('load').disabled = get('selection').disabled = false;
      get('cancel').disabled = true; select();
    }
  }
  get('start').addEventListener('click', () => execute(false));
  get('screen').addEventListener('click', () => execute(true));
}
