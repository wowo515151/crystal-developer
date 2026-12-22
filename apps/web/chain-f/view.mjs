import { ChainFController, inspectChainF } from '../../../packages/chains/src/chain-f-controller.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';
import { prepareChainFReplay, runChainFReplay } from './replay.mjs';

/** Mount the shared conditional-study view with a host-owned Chain F client. */
export function mountChainF(container, client, { prefix = '', saveEvidence, exactCommand } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  const comparisonFields = ['costPerKgAccepted','batchCost','purchaseCashOutlay'];
  const comparisonLabels = { costPerKgAccepted: 'Cost per accepted kg (scenario currency/kg)',
    batchCost: 'Batch cost (scenario currency/batch)', purchaseCashOutlay: 'Purchase cash outlay (scenario currency/batch)' };
  const objectiveControls = comparisonFields.map((field, index) => `
    <fieldset data-objective="${field}"><legend>${comparisonLabels[field]}</legend>
      <label><input type="checkbox" data-enable ${index === 0 ? 'checked' : ''}> Include objective</label>
      <label>Direction <select data-direction><option>minimize</option><option>maximize</option></select></label>
      <label>Absolute tolerance (same units as objective) <input data-absolute value="0"></label>
      <label>Relative tolerance <input data-relative value="0"></label>
      <label>Weight <input data-weight value="${index === 0 ? '1' : ''}"></label>
      <label>Lower bound (same units as objective) <input data-lower value="0"></label>
      <label>Upper bound (same units as objective) <input data-upper value="${index === 0 ? '100' : ''}"></label>
      <label>Clipping <select data-clipping><option>reject</option><option>clamp</option></select></label>
    </fieldset>`).join('');
  root.className = 'chain-f-view';
  root.innerHTML = `
    <p>Declared synthetic studies only. Costs are dated scenario assumptions. They do not establish market prices or qualified manufacturing costs.</p>
    <fieldset><legend>Study and missing declarations</legend>
      <label>Source study <select ${part('study')} disabled></select></label>
      <p>Leave unchecked to use the source scenario. Checked inputs become explicitly unknown.</p>
      <div ${part('unknowns')}></div>
      <button ${part('run')} type="button" disabled>Run native study</button>
      <button ${part('cancel')} type="button" disabled>Cancel pending request</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Loading source studies.</p>
    <h3>Conditional result</h3><pre ${part('summary')}>No result.</pre>
    <h3>Source and effective inputs</h3><pre ${part('inputs')}>No result.</pre>
    <h3>Route, flow and cost evidence</h3><pre ${part('steps')}>No result.</pre>
    <fieldset><legend>Portable evidence</legend>
      <p>Text export and inspection only. Reopened evidence is integrity checked and remains untrusted. View state is temporary.</p>
      <label>Portable project JSON <textarea ${part('package')} rows="8" spellcheck="false"></textarea></label><span data-feedback-for="package"></span>
      <button ${part('export')} type="button" disabled>Export retained result to text</button>
      <button ${part('reopen')} type="button" disabled>Inspect portable text</button>
    </fieldset>
    ${client.prepareReplay ? `<fieldset><legend>Version-bound recalculation</legend>
      <p>Recheck the retained study against the current fixed scientific and data contracts.
      This starts a new synthetic study only after a separate action. Runtime code is not pinned.</p>
      <button ${part('prepare-replay')} type="button" disabled>Inspect retained study versions</button>
      <button ${part('run-replay')} type="button" disabled>Recalculate declared study</button>
      <p ${part('replay-status')} role="status">No version binding prepared.</p>
      <pre ${part('replay-comparison')}>No comparison.</pre>
      <label>Fresh project JSON <textarea ${part('replay-project')} rows="6" readonly></textarea></label>
    </fieldset>` : ''}
    ${exactCommand ? `<fieldset><legend>Exact native replay</legend>
      <p>Create a new native capsule from the selected study. Retained project JSON without a runtime identity cannot be upgraded. Preparation does not execute.</p>
      <button ${part('exact-create')} type="button">Create native replay capsule</button>
      <label>Replay capsule JSON <textarea ${part('exact-capsule')} rows="6" spellcheck="false"></textarea></label>
      <button ${part('exact-prepare')} type="button">Prepare exact replay</button>
      <button ${part('exact-run')} type="button" disabled>Recalculate explicitly</button>
      <p ${part('exact-status')} role="status">No exact version prepared.</p>
      <pre ${part('exact-comparison')}>No comparison.</pre>
      <label>Fresh replay capsule JSON <textarea ${part('exact-fresh')} rows="6" readonly></textarea></label>
    </fieldset>` : ''}
    <fieldset><legend>Compare the two declared synthetic alternatives</legend>
      <p>Financial objectives use the declared scenario only. Initial weights and bounds are software demonstration assumptions.</p>
      <p>Processed counts source cases handled. Comparable counts ranking assessments eligible for the displayed frontier and weighted groups. Excluded cases remain visible.</p>
      <div ${part('comparison-unknowns')}></div>
      <label><input ${part('weighted')} type="checkbox" checked> Request explicit weighted scores</label>
      <div ${part('objectives')}>${objectiveControls}</div>
      <button ${part('compare')} type="button" disabled>Compare native alternatives</button>
      ${saveEvidence ? `<button ${part('save-comparison')} type="button" disabled>Save comparison to open project</button>` : ''}
      <p ${part('comparison-status')} role="status" aria-live="polite">No comparison.</p>
      <pre ${part('comparison-result')}>No comparison.</pre>
      <label>Retained individual <select ${part('comparison-individual')} disabled>
        <option value="0">First requested study</option><option value="1">Second requested study</option>
      </select></label>
      <button ${part('comparison-individual-export')} type="button" disabled>Export selected individual text</button>
      <label>Comparison project JSON <textarea ${part('comparison-package')} rows="8" spellcheck="false"></textarea></label><span data-feedback-for="comparison-package"></span>
      <button ${part('comparison-export')} type="button" disabled>Export comparison text</button>
      <button ${part('comparison-reopen')} type="button" disabled>Inspect comparison text</button>
    </fieldset>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`);
  const controller = new ChainFController(client), listeners = new AbortController();
  let disposed = false, generation = 0, saving = false, inspecting = null;
  let replayGeneration = 0, replayAbort = null, preparedReplay = null;
  let exactGeneration = 0, exactAbort = null, exactPreview = null;
  function invalidateExact() {
    ++exactGeneration; exactAbort?.abort(); exactAbort = null; exactPreview = null;
    if (exactCommand) { el('exact-run').disabled = true; el('exact-status').textContent = 'No exact version prepared.'; }
  }
  function invalidateReplay() {
    ++replayGeneration; replayAbort?.abort(); replayAbort = null; preparedReplay = null;
    if (!client.prepareReplay) return;
    el('run-replay').disabled = true;
    el('replay-status').textContent = 'No version binding prepared.';
  }
  const current = token => !disposed && token === generation;
  const on = (name, handler) => el(name).addEventListener('click', handler, { signal: listeners.signal });
  const status = message => { el('status').textContent = message; };
  const feedback = Object.fromEntries(["package","comparison-package"].map(field => [field,
    bindProjectFeedback(el(field), root.querySelector('[data-feedback-for="' + field + '"]'), listeners.signal, () => {
      if (inspecting !== field) return;
      ++generation; inspecting = null; controller.cancel(); controls();
      status('Project text changed. Pending inspection cancelled. Prior result retained.');
    })]));
  const show = (name, data) => { el(name).textContent = JSON.stringify(data, null, 2); };
  function controls() {
    const { busy, choices, presentation } = controller.state;
    if (client.prepareReplay) {
      el('prepare-replay').disabled = busy || saving || !presentation;
      el('run-replay').disabled = busy || saving || !preparedReplay;
    }
    for (const id of ['study','run','reopen']) el(id).disabled = busy || saving || !choices.length;
    for (const input of el('unknowns').querySelectorAll('input')) input.disabled = busy || saving;
    el('cancel').disabled = !busy; el('export').disabled = busy || saving || !presentation;
    if (saveEvidence) el('save-evidence').disabled = busy || saving || presentation?.trust !== 'native-produced';
    const comparison = controller.state.comparison;
    el('compare').disabled = busy || saving || choices.length !== 2;
    el('comparison-export').disabled = busy || saving || !comparison;
    el('comparison-individual').disabled = busy || saving || !comparison;
    el('comparison-individual-export').disabled = busy || saving || !comparison;
    el('comparison-reopen').disabled = busy || saving || choices.length !== 2;
    for (const input of el('comparison-unknowns').querySelectorAll('input')) input.disabled = busy || saving;
    for (const input of el('objectives').querySelectorAll('input,select')) input.disabled = busy || saving;
    el('weighted').disabled = busy || saving;
    if (saveEvidence) el('save-comparison').disabled = busy || saving || comparison?.trust !== 'native-produced';
  }
  function render() {
    const presentation = controller.state.presentation;
    if (!presentation) return;
    const view = inspectChainF(presentation), cost = presentation.evidence.result.outputs[0]?.artifact?.value?.cost;
    show('summary', { trust: view.trust, study: view.source.studyId, currency: cost?.currency,
      priceDate: cost?.priceDate, completeness: cost?.completeness, financiallyRankable: cost?.financiallyRankable,
      costPerKgAccepted: cost?.costPerKgAccepted, consumedMaterialValue: cost?.consumedMaterialValue,
      purchaseCashOutlay: cost?.purchaseCashOutlay, batchCost: cost?.batchCost,
      categories: cost?.categories, missing: cost?.missing, limitations: cost?.limitations });
    show('inputs', { source: view.source, declaredUnreported: view.case.unreported,
      caseSHA256: view.case.caseSHA256, original: view.sourceStudy, effective: view.effective });
    show('steps', view.steps);
  }
  function renderComparison() {
    const presentation = controller.state.comparison;
    if (!presentation) return;
    const comparison = presentation.evidence.comparison;
    const target = comparison.ranking?.targets[0];
    el('comparison-status').textContent = presentation.trust === 'native-produced'
      ? 'Native comparison retained. Only comparable rows participate.' : 'Imported comparison is untrusted and cannot be saved as native.';
    show('comparison-result', { trust: presentation.trust, request: comparison.request,
      candidates: comparison.rows, counts: comparison.counts, scope: 'Frontier and weighted groups: comparable eligible subset only',
      state: comparison.ranking?.state ?? 'unavailable',
      frontier: target?.frontier ?? null, dominated: target?.dominated ?? [],
      exactTies: target?.exactTies ?? [], weightedOrder: target?.weightedOrder ?? null,
      rows: target?.rows.map(row => ({ id: row.id, category: row.category, checks: row.checks,
        metrics: row.metrics, reasons: row.reasons, score: row.score, scoreStatus: row.scoreStatus,
        source: { phase: row.sources.phase?.id, specimen: row.sources.specimen?.id,
          processing: row.sources.processing, economicHash: row.sources.economic?.outputHash } })) ?? [] });
  }
  async function operation(action, working, success, rejected, field = null) {
    invalidateReplay(); invalidateExact();
    inspecting = field; if (field) feedback[field].clear();
    const token = ++generation, pending = action(); controls(); status(working);
    try { if (await pending && current(token)) { render(); renderComparison(); status(success); } }
    catch (error) { if (current(token)) { if (field) feedback[field].show(error); status(rejected + error.message); } }
    finally { if (current(token)) { inspecting = null; controls(); } }
  }
  if (exactCommand) {
    el('exact-capsule').addEventListener('input', invalidateExact, { signal: listeners.signal });
    el('study').addEventListener('change', invalidateExact, { signal: listeners.signal });
    el('unknowns').addEventListener('change', invalidateExact, { signal: listeners.signal });
    async function exactOperation(command, publish) {
      invalidateExact(); const token = exactGeneration, controller = new AbortController(); exactAbort = controller;
      el('exact-status').textContent = 'Checking native replay request.';
      try {
        const result = await exactCommand(command, controller.signal);
        if (!disposed && token === exactGeneration) publish(result);
      } catch {
        if (!disposed && token === exactGeneration) el('exact-status').textContent = 'Exact replay unavailable or rejected. Prior output retained.';
      } finally { if (token === exactGeneration) exactAbort = null; }
    }
    on('exact-create', () => {
      const studyId = el('study').value;
      const unknowns = [...el('unknowns').querySelectorAll('input:checked')].map(input => input.value);
      void exactOperation({ method: 'create', studyId, unknowns }, result => {
        el('exact-capsule').value = result.capsule; el('exact-status').textContent = 'Native capsule created. Prepare separately.';
      });
    });
    on('exact-prepare', () => {
      const capsule = el('exact-capsule').value;
      void exactOperation({ method: 'prepare', capsule }, preview => {
        if (el('exact-capsule').value !== capsule) return;
        exactPreview = { capsule, preview }; el('exact-run').disabled = false;
        el('exact-status').textContent = 'Exact versions match. Recalculate separately.';
      });
    });
    on('exact-run', () => {
      const selected = exactPreview;
      if (!selected || selected.capsule !== el('exact-capsule').value) return;
      void exactOperation({ method: 'recalculate', ...selected }, result => {
        el('exact-comparison').textContent = JSON.stringify(result.comparison, null, 2);
        el('exact-fresh').value = result.capsule;
        el('exact-status').textContent = 'Fresh result compared. Original capsule unchanged.';
      });
    });
  }
  if (client.prepareReplay) {
    on('prepare-replay', async () => {
      invalidateReplay();
      const project = controller.state.presentation?.project, token = replayGeneration;
      if (!project || controller.state.busy || saving) return;
      replayAbort = new AbortController();
      el('replay-status').textContent = 'Checking retained versions without calculation.';
      try {
        const preview = await prepareChainFReplay(client, project, replayAbort.signal);
        if (disposed || token !== replayGeneration || controller.state.presentation?.project !== project) return;
        preparedReplay = { project, preview };
        el('replay-status').textContent = 'Versions match. Recalculate separately.';
      } catch {
        if (!disposed && token === replayGeneration) el('replay-status').textContent = 'Version binding unavailable or mismatched.';
      } finally { if (!disposed && token === replayGeneration) { replayAbort = null; controls(); } }
    });
    on('run-replay', async () => {
      const selected = preparedReplay;
      if (!selected || controller.state.busy || saving || controller.state.presentation?.project !== selected.project) return;
      invalidateReplay();
      const token = replayGeneration; replayAbort = new AbortController();
      el('replay-status').textContent = 'Recalculating the fixed declared study.';
      try {
        const result = await runChainFReplay(client, selected.project, selected.preview, replayAbort.signal);
        if (disposed || token !== replayGeneration || controller.state.presentation?.project !== selected.project) return;
        el('replay-comparison').textContent = JSON.stringify(result.comparison, null, 2);
        el('replay-project').value = result.project;
        el('replay-status').textContent = 'Fresh result compared. Original retained study is unchanged.';
      } catch {
        if (!disposed && token === replayGeneration) el('replay-status').textContent = 'Recalculation rejected or unavailable.';
      } finally { if (!disposed && token === replayGeneration) { replayAbort = null; controls(); } }
    });
  }
  on('run', () => {
    const unknowns = [...el('unknowns').querySelectorAll('input:checked')].map(input => input.value);
    return operation(() => controller.run(el('study').value, unknowns), 'Running the declared native case.',
      'Native case retained. Inspect the conditional evidence.', 'Run rejected: ');
  });
  on('cancel', () => { inspecting = null; ++generation; controller.cancel(); controls(); status('Pending request superseded. Previous evidence retained.'); });
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || controller.state.presentation?.trust !== 'native-produced') return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-f', async () => controller.export());
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('export', () => {
    try { el('package').value = controller.export(); status('Portable JSON ready in the text field.'); }
    catch (error) { status('Export rejected: ' + error.message); }
  });
  on('reopen', () => operation(() => controller.reopen(el('package').value), 'Inspecting portable evidence.',
    'Integrity checked. Imported evidence remains untrusted.', 'Package rejected: ', 'package'));
  on('compare', () => {
    try {
      const cases = [...el('comparison-unknowns').querySelectorAll('[data-study]')].map(group => ({
        studyId: group.dataset.study, unknowns: [...group.querySelectorAll('input:checked')].map(input => input.value)
      }));
      const objectives = [], weighted = [];
      for (const group of el('objectives').querySelectorAll('[data-objective]')) {
        if (!group.querySelector('[data-enable]').checked) continue;
        const field = group.dataset.objective, value = selector => group.querySelector(selector).value;
        objectives.push({ field, direction: value('[data-direction]'),
          tolerance: { absolute: value('[data-absolute]'), relative: value('[data-relative]') } });
        weighted.push({ field, weight: value('[data-weight]'), lower: value('[data-lower]'),
          upper: value('[data-upper]'), clipping: value('[data-clipping]') });
      }
      const request = { version: 1, cases, objectives, weighted: el('weighted').checked ? weighted : null };
      return operation(() => controller.compare(request), 'Comparing declared alternatives.',
        'Comparison retained. Review eligibility and limits.', 'Comparison rejected: ');
    } catch (error) { status('Comparison rejected: ' + error.message); }
  });
  on('comparison-export', () => {
    try { el('comparison-package').value = controller.exportComparison(); status('Comparison JSON ready.'); }
    catch (error) { status('Comparison export rejected: ' + error.message); }
  });
  on('comparison-individual-export', () => {
    const project = controller.state.comparison?.evidence.projects[Number(el('comparison-individual').value)];
    if (typeof project === 'string') {
      el('package').value = project;
      status('Selected individual project ready. Inspect it in the individual study panel.');
    }
  });
  on('comparison-reopen', () => operation(() => controller.reopenComparison(el('comparison-package').value),
    'Inspecting comparison.', 'Comparison integrity checked. Imported evidence remains untrusted.', 'Comparison rejected: ', 'comparison-package'));
  if (saveEvidence) on('save-comparison', async () => {
    if (controller.state.busy || controller.state.comparison?.trust !== 'native-produced') return;
    const token = ++generation; saving = true; controls(); status('Saving comparison.');
    try {
      const message = await saveEvidence('chain-f-comparison', async () => controller.exportComparison());
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Comparison save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  const token = ++generation, loading = controller.load(); controls();
  void (async () => {
    try {
      if (!await loading || !current(token)) return;
      const choices = controller.state.choices;
      for (const choice of choices) {
        const option = document.createElement('option'); option.value = choice.source.studyId;
        option.textContent = choice.source.studyId; el('study').append(option);
        const group = document.createElement('fieldset'), legend = document.createElement('legend');
        group.dataset.study = choice.source.studyId; legend.textContent = choice.source.studyId + ' missing inputs'; group.append(legend);
        for (const key of choice.unknowns) {
          const label = document.createElement('label'), input = document.createElement('input');
          input.type = 'checkbox'; input.value = key; label.append(input, document.createTextNode(' ' + key + ' ')); group.append(label);
        }
        el('comparison-unknowns').append(group);
      }
      for (const key of choices[0]?.unknowns ?? []) {
        const label = document.createElement('label'), input = document.createElement('input');
        input.type = 'checkbox'; input.value = key; label.append(input, document.createTextNode(' ' + key + ' '));
        el('unknowns').append(label);
      }
      status('Source studies loaded.');
    } catch (error) { if (current(token)) status('Source studies unavailable: ' + error.message); }
    finally { if (current(token)) controls(); }
  })();
  return { dispose() {
    if (disposed) return;
      invalidateReplay(); invalidateExact();
    disposed = true; ++generation; controller.cancel(); listeners.abort(); root.remove();
  } };
}
