import { CampaignController, inspectCampaign } from '../../../packages/chains/src/chain-campaign-controller.ts';
import { campaignMethodAvailability, clearDeclaredCheckpoint } from '../../../packages/chains/src/chain-campaign.ts';
import { campaignDependencyText, campaignReviewText } from '../../../packages/chains/src/chain-campaign-coverage.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';

/** Mount the declared synthetic campaign without sharing execution handles between views. */
export function mountChainCampaign(container, { prefix = '', getAcquiredStudy, saveEvidence, checkpointBuild } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid campaign view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-campaign-view';
  root.innerHTML = `
    <p>Finite supplied points and raw distances only. The declared example is synthetic. A local Chain A study can be captured explicitly without new acquisition. Source identity and rights remain unverified. Scientific qualification is zero.</p>
    <fieldset><legend>Declared campaign</legend>
      <p>The cohort includes a duplicate, an invalid source pin and an operator-range failure.</p>
      <label><input ${part('cache-enabled')} type="checkbox"> Reuse completed native results in this view</label>
      <button ${part('cache-clear')} type="button" disabled>Clear process-local cache</button>
      <p ${part('cache-status')}>Cache not selected.</p>
      <button ${part('run')} type="button">Run declared campaign</button>
      ${getAcquiredStudy ? `<button ${part('run-acquired')} type="button">Run current local Chain A study as campaign</button>` : ''}
      <button ${part('cancel')} type="button" disabled>Cancel remaining work</button>
      <button ${part('resume')} type="button" disabled>Resume missing entries</button>
      ${checkpointBuild ? `<details><summary>Recover the synthetic example after reload</summary>
        <p>Turn off reuse before starting. After cancellation, save one example in this tab and copy the receipt separately.
          Reload this same page and enter your original receipt to review the saved rows. Closing the tab may erase them.</p>
        <p>Review replaces the current rows. The saved copy stays at the cancellation point until you delete it.
          Reviewing it again after resuming can repeat work. Use only a receipt you saved yourself.</p>
        <button ${part('checkpoint-save')} type="button" disabled>Save tab checkpoint</button>
        <label>Original checkpoint receipt <input ${part('receipt')} type="text" autocomplete="off" spellcheck="false" maxlength="64"></label>
        <button ${part('checkpoint-read')} type="button" disabled>Review saved rows</button>
        <button ${part('checkpoint-clear')} type="button">Delete tab checkpoint</button>
      </details>` : ''}
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Ready.</p>
    <h3>Coverage</h3><p ${part('coverage')}>No campaign retained.</p>
    <details ${part('stage-details')} hidden>
      <summary>Acquired source-class coverage</summary>
      <div ${part('coverage-report')}></div>
      <fieldset><legend>Coverage for review</legend>
        <p>Copy this record to discuss the retained campaign. It includes public CIDs and fingerprints.
          It cannot resume work or establish independent scientific validation.</p>
        <button ${part('review')} type="button" disabled>Prepare coverage JSON</button>
        <label>Coverage only, separate from project text
          <textarea ${part('review-text')} readonly rows="9" autocomplete="off" spellcheck="false"></textarea>
        </label>
        <p ${part('review-status')} role="status"></p>
        <details ${part('inventory-details')} hidden>
          <summary>Project contents and coverage omissions</summary>
          <p>The full portable campaign stores source text and available notices, inputs, definitions and retained results.
            Coverage JSON carries selected identifiers and hashes only. This separate inventory describes the retained
            campaign, not the draft. A hash cannot supply a missing record or grant redistribution rights.</p>
          <label>Dependency inventory, for inspection only
            <textarea ${part('inventory-text')} readonly rows="10" autocomplete="off" spellcheck="false"></textarea>
          </label>
        </details>
      </fieldset>
      <details ${part('raw-stage-details')}><summary>Full retained coverage report (JSON)</summary><pre ${part('stages')}></pre></details>
    </details>
    ${getAcquiredStudy ? `<fieldset><legend>Compare imported coverage with a separate local run</legend>
      <p>Recompute from the current locally prepared Chain A snapshot only. The complete capture, CID selection and installed method must match. Imported evidence remains untrusted. Neither the retained project nor its execution state is replaced.</p>
      <button type="button" ${part('compare-acquired')} disabled>Run fresh local comparison</button>
      <p ${part('compare-status')} role="status"></p><pre ${part('comparison')}></pre>
    </fieldset>` : ''}
    <pre ${part('identity')}></pre><ol ${part('rows')}></ol>
    <label>Inspect retained entry <select ${part('selection')} disabled></select></label>
    <pre ${part('selected')}></pre>
    <fieldset><legend>Portable project text</legend>
      <p>Copy the JSON to retain it. Imported evidence remains untrusted and cannot resume execution.</p>
      <label>Project JSON <textarea ${part('project')} rows="8" maxlength="8388608" spellcheck="false"></textarea></label><span data-project-error></span>
      <button ${part('export')} type="button" disabled>Export to text</button>
      <button ${part('reopen')} type="button">Inspect pasted project</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save acquired campaign to open project</button>` : ''}
    </fieldset>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`);
  const listeners = new AbortController();
  let disposed = false, generation = 0, saving = false, cancelling = false, inspecting = false;
  const current = token => !disposed && token === generation;
  const status = message => { el('status').textContent = message; };
  const on = (name, handler) => el(name).addEventListener('click', handler, { signal: listeners.signal });
  const controller = new CampaignController(undefined, render);
  function invalidateComparison() {
    if (!getAcquiredStudy || disposed) return;
    el('comparison').textContent = '';
    el('compare-status').textContent = '';
    if (controller.state.operation === 'compare') {
      ++generation; controller.cancel();
      status('Local comparison cancelled. Imported campaign retained.');
    }
  }
  function clearReview() {
    el('inventory-details').hidden = true;
    el('inventory-details').open = false;
    el('inventory-text').value = '';
    el('review-text').value = '';
    el('review-status').textContent = '';
  }
  const feedback = bindProjectFeedback(el('project'), root.querySelector('[data-project-error]'), listeners.signal, () => {
    invalidateComparison();
    clearReview();
    if (!inspecting) return;
    ++generation; inspecting = false; controller.cancel(); controls();
    status('Project text changed. Pending inspection cancelled. Prior campaign retained.');
  });
  function controls() {
    const state = controller.state;
    if (state.busy || inspecting) clearReview();
    el('review').disabled = state.busy || saving || inspecting || state.evidence?.schemaVersion !== 2;
    el('run').disabled = state.busy || saving;
    el('cache-enabled').checked = state.cacheEnabled;
    el('cache-enabled').disabled = state.busy || saving;
    el('cache-clear').disabled = !state.cache || saving;
    el('cache-status').textContent = state.cache
      ? 'View-local cache · ' + Object.entries(state.cache).map(([key, value]) => key + ': ' + value).join(' · ') +
        (state.cacheEnabled ? '' : ' · Not selected for new runs')
      : 'Cache not selected.';
    if (getAcquiredStudy) el('run-acquired').disabled = state.busy || saving;
    if (getAcquiredStudy) el('compare-acquired').disabled = state.busy || saving || inspecting ||
      !state.imported || state.evidence?.schemaVersion !== 2;
    el('cancel').disabled = !['run','compare'].includes(state.operation) || cancelling;
    el('resume').disabled = !state.canResume || saving;
    if (checkpointBuild) {
      const busy = state.busy || saving || inspecting;
      el('checkpoint-save').disabled = busy || !state.canResume || state.evidence?.schemaVersion !== 1 || state.imported || state.resumeCached;
      el('checkpoint-read').disabled = busy || !/^[a-f0-9]{64}$/.test(el('receipt').value);
      el('checkpoint-clear').disabled = busy;
      el('receipt').disabled = busy;
    }
    el('reopen').disabled = state.busy || saving;
    el('export').disabled = state.busy || saving || !state.evidence;
    el('selection').disabled = state.busy || saving || !state.evidence;
    el('project').disabled = (state.busy && !inspecting) || saving;
    if (saveEvidence) el('save-evidence').disabled = state.busy || saving || !state.evidence || state.imported || state.evidence.schemaVersion !== 2;
  }
  function renderCoverage(report) {
    const target = el('coverage-report');
    target.replaceChildren();
    if (!report) return;
    const document = target.ownerDocument;
    const table = document.createElement('table'), caption = document.createElement('caption');
    caption.textContent = 'Requested → retrieved → eligible → attempted → completed counts by acquired source class';
    const head = document.createElement('thead'), header = document.createElement('tr');
    for (const label of ['Source class', 'Source', 'Requested', 'Retrieved', 'Eligible', 'Attempted', 'Completed', 'Retrieved dimensions']) {
      const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; header.append(cell);
    }
    head.append(header); table.append(caption, head);
    const body = document.createElement('tbody');
    for (const source of report.sourceClasses) {
      const row = document.createElement('tr'), name = document.createElement('th');
      name.scope = 'row'; name.textContent = source.id; row.append(name);
      const values = [source.source, source.requested, source.retrieved, source.eligible, source.attempted, source.completed,
        '2D ' + source.retrievedDimensions['2d'] + '; 3D ' + source.retrievedDimensions['3d'] +
        '; dimensionality unknown ' + source.retrievedDimensions.unknown];
      for (const value of values) { const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell); }
      body.append(row);
    }
    table.append(body); target.append(table);
    const checks = document.createElement('dl'); checks.setAttribute('aria-label', 'Method and validation applicability');
    const checkLabels = { method: 'Method availability', solver: 'Solver applicability', model: 'Model applicability',
      independentValidation: 'Independent validation' };
    for (const key of Object.keys(checkLabels)) {
      const item = report.checks[key], term = document.createElement('dt'), description = document.createElement('dd');
      term.textContent = checkLabels[key];
      description.textContent = item.status + (item.reason ? ': ' + item.reason : '');
      checks.append(term, description);
    }
    target.append(checks);
    const limits = document.createElement('p');
    limits.textContent = 'Convergence: no convergence test was run. Scientific qualification: ' +
      (report.stages.scientificallyQualified === 0 ? 'none established (0 records).' : 'not stated by this report.') +
      ' This is retained acquisition and campaign coverage only.';
    target.append(limits);
    const counts = report.terminal, summary = document.createElement('p');
    summary.setAttribute('aria-label', 'Outcomes across all requested records');
    summary.textContent = 'Of ' + report.stages.requested + ' requested records, ' + counts.succeeded +
      ' completed. Source unavailable: ' + counts.unavailable + '. Ineligible: ' + counts.ineligible +
      '. Preflight rejected: ' + counts['validation-failed'] + '. Failed attempts: ' + counts['operator-failed'] +
      '. Cancelled attempts: ' + counts.cancelled + '. Skipped before start: ' + counts.skipped +
      '. Duplicate references: ' + counts.duplicate + '.';
    target.append(summary);
    const filterLabel = document.createElement('label'), filter = document.createElement('select');
    filterLabel.textContent = 'Filter records by campaign outcome ';
    const all = document.createElement('option');
    all.value = ''; all.textContent = 'All outcomes (' + report.rows.length + ')';
    filter.append(all);
    for (const [status, count] of Object.entries(report.terminal)) {
      if (!count) continue;
      const option = document.createElement('option');
      option.value = status; option.textContent = status + ' (' + count + ')';
      filter.append(option);
    }
    filterLabel.append(filter);
    const visible = document.createElement('p');
    visible.setAttribute('role', 'status');
    const rowList = document.createElement('ul');
    rowList.setAttribute('aria-label', 'Per-record acquisition outcomes, exclusions and missing evidence');
    for (const item of report.rows) {
      const row = document.createElement('li'), parts = ['CID ' + item.cid, 'acquisition ' + item.acquisition];
      if (item.acquisitionReason) parts.push('acquisition reason: ' + item.acquisitionReason);
      parts.push('campaign ' + item.status);
      if (item.reason) parts.push('reason: ' + item.reason);
      if (item.duplicateOf) parts.push('duplicate of ' + item.duplicateOf);
      if (item.executionCode) parts.push('execution code: ' + item.executionCode);
      if (item.missingEvidence.length) parts.push('missing evidence: ' + item.missingEvidence.join(' '));
      row.dataset.outcome = item.status;
      row.textContent = parts.join('; '); rowList.append(row);
      if (item.status !== 'succeeded') {
        const references = document.createElement('details'), label = document.createElement('summary');
        label.textContent = 'Inspect retained references for CID ' + item.cid;
        references.append(label);
        for (const [name, value] of [
          ['Campaign evidence SHA-256', report.evidenceSHA256], ['Source SHA-256', item.sourceSHA256],
          ['Execution row', item.executionId], ['Input SHA-256', item.inputSHA256],
          ['Definition SHA-256', item.definitionSHA256], ['Output artifact SHA-256', item.artifactSHA256]
        ]) {
          const line = document.createElement('p');
          line.textContent = name + ': ' + (value ?? 'not retained');
          references.append(line);
        }
        row.append(references);
      }
    }
    function showOutcomes() {
      let count = 0;
      for (const row of rowList.children) {
        row.hidden = filter.value !== '' && row.dataset.outcome !== filter.value;
        if (!row.hidden) count++;
      }
      visible.textContent = 'Showing ' + count + ' of ' + report.rows.length + ' requested records.';
    }
    filter.addEventListener('change', showOutcomes);
    showOutcomes();
    target.append(filterLabel, visible, rowList);
  }
  function render() {
    const state = controller.state;
    controls();
    if (state.busy && state.progress)
      status('Settled ' + state.progress.settled + '/' + state.progress.executable + ' executable · ' +
        state.progress.requested + ' requested · ' + state.progress.id + ' · ' + state.progress.disposition + ' · ' + state.progress.status);
    if (!state.evidence) return;
    const view = inspectCampaign(state.evidence);
    el('stage-details').hidden = !view.coverageReport;
    renderCoverage(view.coverageReport);
    el('stages').textContent = view.coverageReport ? JSON.stringify(view.coverageReport, null, 2) : '';
    el('coverage').textContent = (state.imported ? 'Imported, untrusted' : 'Local campaign') + ' · ' +
      (view.acquiredCoverage ? view.acquiredCoverage.length : view.denominator) + ' requested · ' +
      view.denominator + ' executable · ' + Object.entries(view.counts).map(([key, count]) => key + ': ' + count).join(' · ');
    el('identity').textContent = JSON.stringify({ scope: view.scope, manifestSHA256: view.manifestSHA256, method: view.method,
      methodBundleSHA256: view.methodBundleSHA256, methodAvailability: campaignMethodAvailability(view.methodBundleSHA256),
      policy: view.policy, sourceCaptureSHA256: view.sourceCaptureSHA256, sourceStudySHA256: view.sourceStudySHA256,
      sourceSelection: view.sourceSelection }, null, 2);
    const list = el('rows'); list.replaceChildren();
    if (view.acquiredCoverage) {
      for (const row of view.acquiredCoverage) {
        const li = document.createElement('li');
        li.textContent = 'CID ' + row.cid + ' \u00b7 ' + row.status + (row.reason ? ' \u00b7 ' + row.reason : '') +
          (row.selected ? ' \u00b7 source selection' : '');
        list.append(li);
      }
    }
    for (const row of view.rows) {
      const li = document.createElement('li'), title = document.createElement('p'), details = document.createElement('details');
      const summary = document.createElement('summary'), detail = document.createElement('pre');
      title.textContent = row.id + ' · ' + row.status + (row.duplicateOf ? ' · owner ' + row.duplicateOf : '') + (row.code ? ' · ' + row.code : '');
      summary.textContent = 'Source, method inputs and retained artifacts'; detail.textContent = JSON.stringify(row, null, 2);
      details.append(summary, detail); li.append(title, details); list.append(li);
    }
    const select = el('selection'), previous = select.value;
    select.replaceChildren();
    if (view.acquiredCoverage) {
      for (const row of view.acquiredCoverage) {
        const option = document.createElement('option'); option.value = 'cid' + row.cid;
        option.textContent = 'CID ' + row.cid + ' · ' + row.status; select.append(option);
      }
      if (view.acquiredCoverage.some(row => 'cid' + row.cid === previous)) select.value = previous;
      else select.value = 'cid' + view.sourceSelection.cid;
    } else {
      for (const row of view.rows) {
        const option = document.createElement('option'); option.value = row.id;
        option.textContent = row.id + ' · ' + row.status; select.append(option);
      }
      if (view.rows.some(row => row.id === previous)) select.value = previous;
    }
    showSelection();
  }
  function showSelection() {
    const evidence = controller.state.evidence;
    if (!evidence) return;
    const view = inspectCampaign(evidence), row = view.rows.find(item => item.id === el('selection').value);
    const cid = view.acquiredCoverage?.find(item => 'cid' + item.cid === el('selection').value);
    const source = cid ? view.sources.find(item => item.cid === cid.cid) : null;
    el('selected').textContent = row || cid ? JSON.stringify(cid ? { coverage: cid, source, result: row ?? null } : row, null, 2) : '';
  }
  el('selection').addEventListener('change', showSelection, { signal: listeners.signal });
  async function execute(action, message = 'Campaign retained. Inspect coverage and row outcomes.') {
    invalidateComparison();
    const token = ++generation; cancelling = false; status('Working locally.');
    try {
      if (await action() && current(token)) { render(); status(message); }
    } catch (error) { if (current(token)) status('Operation rejected: ' + error.message); }
    finally { if (current(token)) { cancelling = false; controls(); } }
  }
  el('cache-enabled').addEventListener('change', () => controller.setCacheEnabled(el('cache-enabled').checked), { signal: listeners.signal });
  on('cache-clear', () => controller.clearCache());
  on('run', () => execute(() => controller.run()));
  if (getAcquiredStudy) on('run-acquired', () => execute(() => controller.runAcquired(getAcquiredStudy())));
  on('resume', () => execute(() => controller.resume()));
  if (checkpointBuild) {
    el('receipt').addEventListener('input', controls, { signal: listeners.signal });
    on('checkpoint-save', async () => {
      const token = ++generation;
      try {
        const receipt = await controller.saveCheckpoint(checkpointBuild);
        if (!current(token)) return;
        el('receipt').value = receipt;
        status('Saved in this tab. Copy the receipt separately before reloading.');
      } catch (error) { if (current(token)) status('Save rejected. ' + error.message); }
      finally { if (current(token)) controls(); }
    });
    on('checkpoint-read', () => execute(() => controller.restoreCheckpoint(checkpointBuild, el('receipt').value),
      'Saved rows verified. Review the missing entries before resuming. The saved copy stays at the cancellation point.'));
    on('checkpoint-clear', () => {
      try {
        clearDeclaredCheckpoint(checkpointBuild);
        el('receipt').value = '';
        status('Tab checkpoint cleared. Current rows are still in memory.');
      } catch (error) { status('Delete rejected. ' + error.message); }
      controls();
    });
  }
  if (saveEvidence) on('save-evidence', async () => {
    const state = controller.state;
    if (state.busy || state.imported || state.evidence?.schemaVersion !== 2 || saving) return;
    const token = ++generation; saving = true; controls(); status('Saving acquired campaign.');
    try {
      const message = await saveEvidence('chain-campaign', async () => {
        const text = await controller.export();
        if (!text || !current(token)) throw Error('Campaign changed before save.');
        return text;
      });
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('cancel', () => {
    if (controller.state.operation === 'compare') { invalidateComparison(); return; }
    cancelling = true; controller.cancel(); controls();
    status('Cancellation requested. Waiting for retained outcomes.');
  });
  if (getAcquiredStudy) on('compare-acquired', async () => {
    if (disposed || saving || inspecting || controller.state.busy) return;
    invalidateComparison();
    const token = ++generation;
    status('Checking the current local study.');
    try {
      const result = await controller.compareAcquired(getAcquiredStudy);
      if (!current(token) || !result) return;
      el('comparison').textContent = JSON.stringify(result, null, 2);
      el('compare-status').textContent = result.requested + ' requested · ' + result.matched + ' matching · ' +
        result.different + ' different · ' + result.unknown + ' unknown. Independent validation unknown.';
      status('Comparison retained separately. Imported evidence stays untrusted.');
    } catch {
      if (current(token)) status('Comparison unavailable. Verify a local run, identical capture, selection and installed method.');
    } finally { if (current(token)) controls(); }
  });
  on('review', () => {
    const state = controller.state;
    clearReview();
    if (disposed || saving || inspecting || state.busy || !state.evidence) return;
    const text = campaignReviewText(state.evidence, state.imported);
    const inventory = campaignDependencyText(state.evidence, state.imported);
    if (!text || !inventory) return;
    el('inventory-text').value = inventory;
    el('inventory-details').hidden = false;
    // Bind the visible review to the retained campaign, even when a different
    // uninspected draft is open in the editable project field.
    const output = el('review-text');
    output.value = text;
    output.setAttribute('aria-label', 'Retained campaign coverage only, not the editable project draft');
    el('review-status').textContent = state.imported
      ? 'Imported, untrusted campaign. Review text ready to copy.'
      : 'Locally retained campaign. Review text ready to copy.';
  });
  on('export', async () => {
    const token = ++generation; saving = true; controls();
    try {
      const text = await controller.export();
      if (text !== null && current(token)) { el('project').value = text; status('Project JSON ready to copy.'); }
    } catch (error) { if (current(token)) status('Export rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('reopen', async () => {
    invalidateComparison();
    const token = ++generation; inspecting = true; feedback.clear(); status('Inspecting portable evidence.');
    const text = el('project').value;
    try {
      if (await controller.reopen(text) && current(token)) {
        render(); status('Imported evidence checked for consistency. Restart unavailable.');
      }
    } catch (error) {
      if (current(token)) {
        feedback.show(error?.code === 'CAMPAIGN_VALIDATION_FAILED' ? { code: 'VALIDATION_FAILED' } : error);
        status('Project rejected: ' + error.message);
      }
    }
    finally { if (current(token)) { inspecting = false; controls(); } }
  });
  controls();
  return { invalidateComparison, dispose() {
    if (disposed) return;
    clearReview();
    disposed = true; ++generation; listeners.abort(); controller.cancel(); controller.clearCache(); root.remove();
  } };
}
