import { ChainAController } from '../../../packages/chains/src/chain-a-controller.ts';
import { inspectChainASelection, inspectChainAComparison } from '../../../packages/chains/src/chain-a-study.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';

/** Mount the same finite-point inspection in a standalone page or workbench. */
export function mountChainA(container, { prefix = '', portable = 'text', saveEvidence, onCaptureChange, onStudyChange, exactCommand } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)) ||
      !['text','file'].includes(portable)) throw new Error('Invalid Chain A view options.');
  const document = container.ownerDocument, root = document.createElement('div');
  root.className = 'chain-a-view';
  root.dataset.independentChainView = '';
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.innerHTML = `
    <p>Chain A inspects supplied finite points. Distances do not establish bonds or bulk properties.</p>
    <p>Capture identity and rights remain unverified. Scientific qualification is zero. Results live in page memory.</p>
    <p ${part('cohort')}></p><p ${part('status')} role="status" aria-live="polite">No retained capture.</p>
    <div class="actions"><button ${part('run')} type="button" disabled>Run retained cohort</button>
      <button ${part('cancel')} type="button" disabled>Cancel</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
      <button ${part('export')} type="button" disabled>${portable === 'file' ? 'Save package file' : 'Export to text'}</button></div>
    <h3>Records</h3><label>Selected record <select ${part('selection')} disabled></select></label>
    <p ${part('source')}></p><h3>Selected result</h3><p ${part('identity')}></p>
    <table><thead><tr><th scope="col">Metric</th><th scope="col">Value</th><th scope="col">Unit</th></tr></thead><tbody ${part('metrics')}></tbody></table>
    <h3>Retained chain inspection</h3><p>Changing the selection reads the retained result without rerunning the chain.</p>
    <h4>Source-to-projection site mapping</h4>
    <table><thead><tr><th scope="col">Projected index</th><th scope="col">Source index</th><th scope="col">Site</th><th scope="col">Coordinates (Å)</th></tr></thead><tbody ${part('sites')}></tbody></table>
    <h4>Ordered steps and receipts</h4><ol ${part('steps')}></ol>
    <fieldset><legend>Compare retained records</legend>
      <p>Compare raw unordered point-pair counts in compatible distance bins. This inspection does not change the selected export or establish bonds, bulk correlations or material ranking.</p>
      <label>Left record <select ${part('compare-left')} disabled></select></label>
      <label>Right record <select ${part('compare-right')} disabled></select></label>
      <pre ${part('compare-detail')}>No retained comparison.</pre>
      <table><thead><tr><th scope="col">Distance bin (Å)</th><th scope="col">Left pairs</th><th scope="col">Right pairs</th></tr></thead>
        <tbody ${part('compare-bins')}></tbody></table>
    </fieldset>
    <h3>Open a portable package</h3><p>Reopening checks integrity and source bindings without running the chain.</p>
    ${portable === 'file' ? `<label>Package JSON file <input ${part('package-file')} type="file" accept=".json,application/json"></label>`
      : `<label>Package JSON <textarea ${part('package')} rows="8" spellcheck="false"></textarea></label><p data-part="package-feedback"></p>`}
    <button ${part('reopen')} type="button" disabled>Inspect package</button>
    ${exactCommand ? `<fieldset><legend>Exact native replay</legend>
      <p>Create a new version-bound baseline from the current locally run study. An older package has no observed runtime identity. Preparation does not run a study.</p>
      <button ${part('exact-create')} type="button" disabled>Create native baseline</button>
      <label>Exact capsule JSON <textarea ${part('exact-capsule')} rows="6" spellcheck="false"></textarea></label>
      <button ${part('exact-prepare')} type="button">Prepare exact replay</button>
      <button ${part('exact-run')} type="button" disabled>Recalculate explicitly</button>
      <p ${part('exact-status')} role="status">No exact version prepared.</p>
      <pre ${part('exact-comparison')}>No comparison.</pre>
      <label>Fresh capsule <textarea ${part('exact-fresh')} rows="6" readonly></textarea></label>
    </fieldset>` : ''}`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`);
  const listeners = new AbortController(), urls = new Set();
  let controller = new ChainAController(), capture = null, disposed = false, generation = 0, saving = false, reopening = false;
  const current = token => !disposed && token === generation;
  const status = message => { el('status').textContent = message; };
  const on = (name, event, handler) => el(name).addEventListener(event, handler, { signal: listeners.signal });
  function controls() {
    const { busy, study } = controller.state;
    if (exactCommand) el('exact-create').disabled = busy || saving || !study || controller.state.imported;
    el('run').disabled = busy || saving || !capture || controller.state.imported;
    el('cancel').disabled = !busy;
    el('export').disabled = busy || saving || !study;
    if (saveEvidence) el('save-evidence').disabled = busy || saving || !study || controller.state.imported;
    el('reopen').disabled = busy || saving || (portable === 'file' && !el('package-file').files[0]);
    el('selection').disabled = busy || saving || !study;
    for (const name of ['compare-left','compare-right']) el(name).disabled = busy || saving || !study || study.rows.length < 2;
    if (portable === 'file') el('package-file').disabled = busy || saving;
    else el('package').disabled = (busy && !reopening) || saving;
  }
  const feedback = portable === 'text' ? bindProjectFeedback(el('package'), el('package-feedback'), listeners.signal, () => {
    if (!reopening) return;
    ++generation; reopening = false; controller.cancel(); controls();
    status('Pending inspection superseded. Any prior retained evidence is unchanged.');
  }) : null;
  function showComparison() {
    const { study, imported } = controller.state;
    const body = el('compare-bins'); body.replaceChildren();
    const cids = ['compare-left','compare-right'].map(name => el(name).value);
    if (!study || !cids[0] || !cids[1] || cids[0] === cids[1]) {
      el('compare-detail').textContent = 'Choose two distinct retained records.'; return;
    }
    const comparison = inspectChainAComparison(study, cids);
    el('compare-detail').textContent = JSON.stringify({ trust: imported ? 'imported-unverified' : 'native-retained',
      selectedExport: comparison.selection, rows: comparison.rows, compatibleBins: comparison.compatible }, null, 2);
    if (!comparison.compatible) {
      const tr = document.createElement('tr'), td = document.createElement('td'); td.colSpan = 3;
      td.textContent = 'Compatible retained bins unavailable.'; tr.append(td); body.append(tr); return;
    }
    for (const bin of comparison.bins) {
      const tr = document.createElement('tr');
      for (const value of [`[${bin.lower}, ${bin.upper}${bin.finalInclusive ? ']' : ')'}`, ...bin.counts]) {
        const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
      }
      body.append(tr);
    }
  }
  function showSelection() {
    const { study, imported } = controller.state;
    if (!study) return;
    const row = study.rows.find(item => item.cid === study.selection.cid);
    const source = study.capture.records.find(item => item.cid === row?.cid);
    el('source').textContent = source?.sdf
      ? source.representation + ' · ' + source.retrievedAt + ' · ' + source.rights + ' · SHA-256 ' + source.sha256
      : 'Source unavailable.';
    const output = row?.result?.outputs[0];
    el('identity').textContent = output?.artifact
      ? (imported ? 'Imported result, integrity checked only · SHA-256 ' : 'Native result SHA-256 ') + output.artifact.sha256 + ' · source ' + source.sourceUrl
      : 'No retained histogram · ' + (row?.reason ?? row?.status ?? 'unknown');
    const body = el('metrics'); body.replaceChildren();
    const metrics = output?.artifact?.value?.metrics;
    for (const metric of Array.isArray(metrics) ? metrics : []) {
      if (!metric || typeof metric !== 'object') continue;
      const tr = document.createElement('tr');
      for (const value of [metric.label, metric.value, metric.units]) {
        const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
      }
      body.append(tr);
    }
    const inspection = inspectChainASelection(study), sites = el('sites'); sites.replaceChildren();
    for (const site of inspection.siteMapping) {
      const tr = document.createElement('tr');
      for (const value of [site.projectedIndex, site.sourceIndex, site.label, site.coordinatesAngstrom?.join(', ') ?? 'Unknown']) {
        const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
      }
      sites.append(tr);
    }
    const steps = el('steps'); steps.replaceChildren();
    for (const step of inspection.steps) {
      const li = document.createElement('li'), title = document.createElement('p'), detail = document.createElement('pre');
      title.textContent = step.id + ' · ' + (step.operator ?? 'Unknown operator') + ' · ' + step.status;
      detail.textContent = JSON.stringify({ binding: step.binding, parameters: step.parameters, receipt: step.receipt,
        artifact: step.artifact, code: step.code }, null, 2);
      li.append(title, detail); steps.append(li);
    }
  }
  function render() {
    const { study } = controller.state;
    if (!study) { controls(); return; }
    el('cohort').textContent = 'Retained ordered cohort: ' + study.rows.map(row => row.cid).join(', ');
    const select = el('selection'); select.replaceChildren();
    for (const row of study.rows) {
      const option = document.createElement('option'); option.value = row.cid;
      option.textContent = 'CID ' + row.cid + ' · ' + row.status; select.append(option);
    }
    select.value = study.selection.cid; showSelection(); controls();
    for (const [index, name] of ['compare-left','compare-right'].entries()) {
      const choice = el(name); choice.replaceChildren();
      for (const row of study.rows) {
        const option = document.createElement('option'); option.value = row.cid;
        option.textContent = 'CID ' + row.cid + ' · ' + row.status; choice.append(option);
      }
      if (study.rows[index]) choice.value = study.rows[index].cid;
    }
    showComparison();
  }
  function setCapture(value, message = 'No retained capture.') {
    if (disposed) return;
    ++generation; controller.cancel(); controller = new ChainAController(); saving = false; reopening = false;
    capture = value ? JSON.parse(JSON.stringify(value)) : null;
    onStudyChange?.();
    onCaptureChange?.(capture?.records.map(record => record.cid) ?? []);
    for (const name of ['cohort','source','identity','metrics','sites','steps','selection','compare-left','compare-right','compare-bins']) el(name).replaceChildren();
    el('compare-detail').textContent = 'No retained comparison.';
    if (portable === 'file') el('package-file').value = ''; else { el('package').value = ''; feedback.clear(); }
    el('cohort').textContent = capture ? 'Requested CIDs in order: ' + capture.records.map(record => record.cid).join(', ') : '';
    status(capture ? capture.records.length + ' retained outcomes ready.' : message); controls();
  }
  on('selection', 'change', () => { controller.select(el('selection').value); onStudyChange?.(); showSelection(); showComparison(); controls(); });
  for (const name of ['compare-left','compare-right']) on(name, 'change', showComparison);
  on('run', 'click', async () => {
    onStudyChange?.();
    const token = ++generation, pending = controller.run(capture); controls(); status('Running retained cohort.');
    try {
      if (await pending && current(token)) {
        render(); const counts = controller.state.study.counts;
        status('Completed ' + counts.completed + ' of ' + counts.requested + ' requested records. Scientific qualification: 0.');
      }
    } catch (error) { if (current(token)) status(error.message); }
    finally { if (current(token)) controls(); }
  });
  on('cancel', 'click', () => {
    controller.cancel(); controls();
    status(controller.state.busy
      ? 'Cancellation requested. Waiting for the cohort to settle and retain its outcomes.'
      : 'Pending inspection superseded. Any prior retained evidence is unchanged.');
  });
  if (saveEvidence) on('save-evidence', 'click', async () => {
    if (controller.state.busy || !controller.state.study || controller.state.imported) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-a', async () => {
        const result = await controller.export();
        if (!result || !current(token)) throw new Error('Study changed before save.');
        return result.text;
      });
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('export', 'click', async () => {
    const token = ++generation; saving = true; controls();
    try {
      const result = await controller.export();
      if (!result || !current(token)) return;
      if (portable === 'text') { el('package').value = result.text; feedback.clear(); status('Portable JSON ready in the text field.'); }
      else {
        const url = URL.createObjectURL(new Blob([result.text], { type: 'application/json;charset=utf-8' })); urls.add(url);
        const link = document.createElement('a'); link.href = url; link.download = 'chain-a-cid-' + controller.state.study.selection.cid + '.json';
        document.body.append(link);
        try { link.click(); } finally { link.remove(); setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url); }, 1000); }
        status('Package file prepared from the retained study and selection.');
      }
    } catch (error) { if (current(token)) status(error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('reopen', 'click', async () => {
    onStudyChange?.();
    const file = portable === 'file' ? el('package-file').files[0] : null;
    if (portable === 'file' && !file) return;
    if (portable === 'text') { reopening = true; feedback.clear(); }
    const token = ++generation, pending = file ? controller.reopenFile(file) : controller.reopen(el('package').value);
    controls(); status('Inspecting portable evidence.');
    try {
      if (await pending && current(token)) {
        onCaptureChange?.([]); render(); status('Package integrity checked. Imported evidence remains unverified.');
      }
    } catch (error) { if (current(token)) {
      if (portable === 'text') {
        const code = error instanceof SyntaxError ? 'VALIDATION_FAILED'
          : error?.code === 'INTEGRITY_MISMATCH' ? 'DATA_CORRUPT' : error?.code;
        const invalid = feedback.show({ code });
        status(invalid ? 'Package rejected: check the package JSON.' : 'Package inspection unavailable.');
      } else status('Package rejected: ' + error.message);
    } }
    finally { if (current(token)) { reopening = false; controls(); } }
  });
  if (portable === 'file') on('package-file', 'change', controls);
  if (exactCommand) {
    let exactGeneration = 0, pendingExact = null, prepared = null;
    function invalidateExact() {
      ++exactGeneration; pendingExact?.abort(); pendingExact = null; prepared = null; el('exact-run').disabled = true;
    }
    async function exactOperation(command, publish) {
      invalidateExact();
      const token = exactGeneration, abort = new AbortController(); pendingExact = abort;
      el('exact-status').textContent = 'Checking native replay request.';
      try { const result = await exactCommand(command, abort.signal); if (token === exactGeneration) publish(result); }
      catch { if (token === exactGeneration) el('exact-status').textContent = 'Replay unavailable or rejected. Prior output retained.'; }
      finally { if (token === exactGeneration) pendingExact = null; }
    }
    listeners.signal.addEventListener('abort', invalidateExact, { once: true });
    on('exact-capsule', 'input', invalidateExact);
    on('exact-create', 'click', async () => {
      const state = controller.state;
      if (state.busy || state.imported || !state.study || saving) return;
      let exported;
      try { exported = await controller.export(); }
      catch { if (!disposed && controller.state.study === state.study) el('exact-status').textContent = 'Study export unavailable. Prior output retained.'; return; }
      if (!exported || controller.state.study !== state.study || disposed) return;
      void exactOperation({ method: 'create-a', project: exported.text }, result => {
        if (controller.state.study !== state.study) return;
        el('exact-capsule').value = result.capsule;
        el('exact-status').textContent = 'New native baseline created. Prepare separately.';
      });
    });
    on('exact-prepare', 'click', () => {
      const capsule = el('exact-capsule').value;
      void exactOperation({ method: 'prepare-a', capsule }, preview => {
        if (el('exact-capsule').value !== capsule) return;
        prepared = { capsule, preview }; el('exact-run').disabled = false;
        el('exact-status').textContent = 'Versions match. Recalculate separately.';
      });
    });
    on('exact-run', 'click', () => {
      const selected = prepared;
      if (!selected || selected.capsule !== el('exact-capsule').value) return;
      void exactOperation({ method: 'recalculate-a', ...selected }, result => {
        el('exact-comparison').textContent = JSON.stringify(result.comparison, null, 2);
        el('exact-fresh').value = result.capsule;
        el('exact-status').textContent = 'Fresh result compared. Original capsule unchanged.';
      });
    });
  }
  controls();
  return { setCapture, retainedCohort() {
    if (disposed || controller.state.imported || !capture) throw new Error('No native retained cohort is available.');
    return JSON.parse(JSON.stringify(capture));
  }, retainedCapture(cid) {
    if (disposed || controller.state.imported || !capture) throw new Error('No native retained capture is available.');
    const record = capture.records.find(item => item.cid === cid);
    if (!record || 'unavailable' in record) throw new Error('The selected capture is unavailable.');
    return JSON.parse(JSON.stringify(record));
  }, campaignSnapshot() {
    if (disposed || saving) throw new Error('Chain A view is unavailable.');
    return controller.campaignSnapshot();
  }, dispose() {
    if (disposed) return;
    disposed = true; ++generation; controller.cancel(); listeners.abort(); onCaptureChange?.([]);
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear(); root.remove();
  } };
}
