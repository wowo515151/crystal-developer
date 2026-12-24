import { CampaignController, inspectCampaign } from '../../../packages/chains/src/chain-campaign-controller.ts';
import { campaignMethodAvailability } from '../../../packages/chains/src/chain-campaign.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';

/** Mount the declared synthetic campaign without sharing execution handles between views. */
export function mountChainCampaign(container, { prefix = '', getAcquiredStudy, saveEvidence } = {}) {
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
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Ready.</p>
    <h3>Coverage</h3><p ${part('coverage')}>No campaign retained.</p>
    <details ${part('stage-details')} hidden><summary>Acquired campaign stage and terminal coverage</summary><pre ${part('stages')}></pre></details>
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
  const feedback = bindProjectFeedback(el('project'), root.querySelector('[data-project-error]'), listeners.signal, () => {
    if (!inspecting) return;
    ++generation; inspecting = false; controller.cancel(); controls();
    status('Project text changed. Pending inspection cancelled. Prior campaign retained.');
  });
  function controls() {
    const state = controller.state;
    el('run').disabled = state.busy || saving;
    el('cache-enabled').checked = state.cacheEnabled;
    el('cache-enabled').disabled = state.busy || saving;
    el('cache-clear').disabled = !state.cache || saving;
    el('cache-status').textContent = state.cache
      ? 'View-local cache · ' + Object.entries(state.cache).map(([key, value]) => key + ': ' + value).join(' · ') +
        (state.cacheEnabled ? '' : ' · Not selected for new runs')
      : 'Cache not selected.';
    if (getAcquiredStudy) el('run-acquired').disabled = state.busy || saving;
    el('cancel').disabled = state.operation !== 'run' || cancelling;
    el('resume').disabled = !state.canResume || saving;
    el('reopen').disabled = state.busy || saving;
    el('export').disabled = state.busy || saving || !state.evidence;
    el('selection').disabled = state.busy || saving || !state.evidence;
    el('project').disabled = (state.busy && !inspecting) || saving;
    if (saveEvidence) el('save-evidence').disabled = state.busy || saving || !state.evidence || state.imported || state.evidence.schemaVersion !== 2;
  }
  function render() {
    const state = controller.state;
    controls();
    if (state.busy && state.progress && !cancelling)
      status('Settled ' + state.progress.settled + '/' + state.progress.executable + ' executable · ' +
        state.progress.requested + ' requested · ' + state.progress.id + ' · ' + state.progress.disposition + ' · ' + state.progress.status);
    if (!state.evidence) return;
    const view = inspectCampaign(state.evidence);
    el('stage-details').hidden = !view.coverageReport;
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
  async function execute(action) {
    const token = ++generation; cancelling = false; status('Working locally.');
    try {
      if (await action() && current(token)) { render(); status('Campaign retained. Inspect coverage and row outcomes.'); }
    } catch (error) { if (current(token)) status('Operation rejected: ' + error.message); }
    finally { if (current(token)) { cancelling = false; controls(); } }
  }
  el('cache-enabled').addEventListener('change', () => controller.setCacheEnabled(el('cache-enabled').checked), { signal: listeners.signal });
  on('cache-clear', () => controller.clearCache());
  on('run', () => execute(() => controller.run()));
  if (getAcquiredStudy) on('run-acquired', () => execute(() => controller.runAcquired(getAcquiredStudy())));
  on('resume', () => execute(() => controller.resume()));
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
    cancelling = true; controller.cancel(); controls();
    status('Cancellation requested. Waiting for retained outcomes.');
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
  return { dispose() {
    if (disposed) return;
    disposed = true; ++generation; listeners.abort(); controller.cancel(); controller.clearCache(); root.remove();
  } };
}
