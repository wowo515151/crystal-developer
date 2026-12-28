import { preparePubChemMMFF94Input } from '../../../packages/chains/src/pubchem-mmff94-selection.ts';
import { runOpenChemLibMMFF94 } from '../../../dataviewer/solvers/adapters/openchemlib-adapter.mjs';
import { validateOpenChemLibRequest } from '../../../dataviewer/solvers/adapters/openchemlib-input.mjs';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
import { pubchemSolverProfiles, pubchemMmff94Profile } from '../../../dataviewer/solvers/pubchem-profiles.mjs';
import { createPubChemMMFF94Study } from '../../../packages/chains/src/pubchem-mmff94-study.ts';
import { executePubChemMMFF94GeometryChain } from '../../../packages/chains/src/pubchem-mmff94-geometry-chain.ts';
import { acquireBrowserWorkerSlot } from '../../../dataviewer/solvers/adapters/browser-worker-capacity.mjs';

// Only a successful reply can release this worker for the next molecule.
// On any failure the caller discards it before attempting the next row.
function minimizeOne(worker, input, signal) {
  const { smiles, maxIterations, forceFieldTable, conformerCount } = validateOpenChemLibRequest(input);
  if (forceFieldTable !== 'MMFF94' || conformerCount !== 1) throw Error('Unsupported batch input.');
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = (callback, value) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      callback(value);
    };
    const cancel = () => finish(reject, signal.reason);
    const timer = setTimeout(() => finish(reject, new DOMException('Worker timeout.', 'TimeoutError')), 30000);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = worker.onmessageerror = () => finish(reject, Error('Worker unavailable.'));
    worker.onmessage = ({ data }) => {
      if (data?.ok === true) finish(resolve, data.result);
      else finish(reject, Error('Minimization failed.'));
    };
    try { worker.postMessage({ smiles, maxIterations, forceFieldTable }); }
    catch (error) { finish(reject, error); }
  });
}

/** A retained selection is inert. Only explicit study and batch actions start workers. */
export function mountPubChemMMFF94(container) {
  container.innerHTML = `<h3>PubChem MMFF94 study</h3>
    <p>Choose a compatible solver before searching, or search and capture a molecule first. MMFF94 generates its own conformer. Parameterization and accuracy require separate review.</p>
    <label>Compatible solver <select data-part="solver"></select></label>
    <button data-part="find" type="button">Find molecule by name, formula or CID</button>
    <label>Captured CID <select data-part="cid" disabled></select></label>
    <button data-part="prepare" type="button" disabled>Prepare input</button>
    <button data-part="run" type="button" disabled>Run MMFF94</button>
    <button data-part="cancel" type="button" disabled>Cancel study</button>
    <fieldset>
      <legend>Captured molecules</legend>
      <button data-part="eligibility" type="button" disabled>Check captured inputs</button>
      <p data-part="eligibility-status" role="status"></p>
      <ol data-part="eligibility-rows"></ol>
      <p>Run up to 16 captured CIDs in order. Allow 30 seconds per molecule and two minutes overall. Starting a batch clears the displayed study. Results are temporary. Compare each energy with its own starting geometry.</p>
      <button data-part="batch" type="button" disabled>Run captured CIDs</button>
      <button data-part="stop-batch" type="button" disabled>Cancel batch</button>
      <p>When the batch stops, select a converged row to inspect or save it. Saving includes the entire source capture. Check its contents before sharing.</p>
      <p data-part="batch-status" role="status"></p>
      <ol data-part="batch-rows"></ol>
    </fieldset>
    <button id="mmff94-save" type="button" disabled>Save completed study to selected project</button>
    <p>Saving retains the captured provider bodies for all requested CIDs and the result in your project. Review item-specific rights and privacy before saving or exporting.</p>
    <p data-part="status" role="status">Capture a PubChem identity first.</p>
    <pre data-part="input">No prepared input.</pre><pre data-part="result">No result.</pre>
    <h4>Generated geometry distances</h4>
    <p>Select 2–32 zero-based generated XYZ atom indices. These points have no established PubChem atom correspondence.</p>
    <label>Generated indices <input data-part="indices" value="0,1" maxlength="160"></label>
    <button data-part="describe" type="button" disabled>Run distance descriptor</button>
    <button data-part="stop-descriptor" type="button" disabled>Cancel descriptor</button>
    <button id="mmff94-save-descriptor" type="button" disabled>Save completed descriptor and original study</button>
    <p data-part="descriptor-status" role="status">Complete MMFF94 first.</p>
    <pre data-part="descriptor-result">No descriptor.</pre>`;
  const el = part => container.querySelector(`[data-part="${part}"]`);
  let capture = null, selection = null, completed = null, controller = null, generation = 0, available = false;
  let descriptorController = null, descriptorGeneration = 0, completedDescriptor = null;
  const clearDescriptor = () => {
    descriptorGeneration++; descriptorController?.abort(); descriptorController = null;
    completedDescriptor = null; container.querySelector('#mmff94-save-descriptor').disabled = true;
    el('describe').disabled = !completed; el('stop-descriptor').disabled = true;
    el('descriptor-result').textContent = 'No descriptor.';
    el('descriptor-status').textContent = completed ? 'Choose generated indices and run explicitly.' : 'Complete MMFF94 first.';
  };
  const prompt = document.createElement('option'); prompt.value = ''; prompt.textContent = 'Choose solver'; el('solver').append(prompt);
  for (const profile of pubchemSolverProfiles) {
    const option = document.createElement('option'); option.value = profile.id; option.textContent = profile.name; el('solver').append(option);
  }
  const solverSelected = () => el('solver').value === pubchemMmff94Profile.id;
  const status = text => { el('status').textContent = text; };
  let batch = null;
  let previewTicket = 0;
  const clearPreview = () => {
    previewTicket++;
    el('eligibility-rows').replaceChildren();
    el('eligibility-status').textContent = '';
  };
  const syncBatch = () => {
    el('eligibility').disabled = !!batch || !!controller || !solverSelected() || !capture?.cids?.length;
    el('prepare').disabled = !!batch || !solverSelected() || !capture || !el('cid').value;
    el('batch').disabled = !!batch || !!controller || !available || !solverSelected() || !capture?.cids?.length;
    el('stop-batch').disabled = !batch;
  };
  const reset = () => {
    clearPreview();
    batch?.abort(); batch = null;
    el('batch-rows').replaceChildren();
    el('batch-status').textContent = '';
    generation++; controller?.abort(); controller = null; selection = null; completed = null;
    clearDescriptor();
    container.querySelector('#mmff94-save').disabled = true;
    el('input').textContent = 'No prepared input.'; el('result').textContent = 'No result.';
    el('run').disabled = true; el('cancel').disabled = true;
    syncBatch();
  };
  const resource = new URL('../../../assets/solvers/resources.json', import.meta.url);
  fetch(resource, { cache: 'no-store' }).then(async response => {
    available = response.ok && (await response.text()).length > 0;
    syncBatch();
    el('run').disabled = !selection || !available;
    if (selection && !available) status('Input prepared. OpenChemLib runtime is unavailable in this build.');
  }).catch(() => {});
  el('cid').onchange = () => { reset(); status('Selection changed. Prepare the chosen CID.'); };
  el('solver').onchange = () => { reset(); status(solverSelected() ? 'Solver selected. Capture or choose a CID.' : 'Choose a compatible solver.'); };
  el('find').onclick = () => { document.getElementById('molecule-query').focus(); };
  el('indices').oninput = () => clearDescriptor();
  el('stop-descriptor').onclick = () => { clearDescriptor(); el('descriptor-status').textContent = 'Descriptor cancelled.'; };
  el('describe').onclick = async () => {
    if (!completed || descriptorController) return;
    clearDescriptor();
    const study = completed, ticket = descriptorGeneration, abort = new AbortController(); descriptorController = abort;
    const text = el('indices').value;
    el('describe').disabled = true; el('stop-descriptor').disabled = false;
    el('descriptor-status').textContent = 'Running generated-point descriptor.';
    try {
      if (!/^[0-9]+(?:\s*,\s*[0-9]+)+$/.test(text.trim())) throw Error('Invalid indices');
      const indices = text.split(',').map(v => Number(v.trim()));
      const record = await createPubChemMMFF94Study(study.capture, study.cid, study.input, study.result);
      if (abort.signal.aborted) return;
      const chain = await executePubChemMMFF94GeometryChain(record, indices, abort.signal);
      if (ticket !== descriptorGeneration || completed !== study || abort.signal.aborted) return;
      if (!chain.result.results.every(node => node.status === 'succeeded')) throw Error('Descriptor did not complete');
      completedDescriptor = { study: record, indices, execution: chain.result };
      container.querySelector('#mmff94-save-descriptor').disabled = false;
      el('descriptor-result').textContent = JSON.stringify({ cid: study.cid, studySHA256: chain.prepared.studySHA256,
        binding: chain.prepared.binding, geometrySHA256: chain.prepared.geometry.source.sha256, indices,
        labels: indices.map(i => chain.prepared.geometry.siteLabels[i]), scope: chain.prepared.scope,
        result: chain.result.outputs[0].artifact.value }, null, 2);
      el('descriptor-status').textContent = 'Generated-point descriptor completed.';
    } catch (error) {
      if (ticket === descriptorGeneration && !abort.signal.aborted) el('descriptor-status').textContent = 'Descriptor rejected · ' + String(error.message).slice(0, 160);
    } finally {
      if (ticket === descriptorGeneration) { descriptorController = null; el('describe').disabled = !completed; el('stop-descriptor').disabled = true; }
    }
  };
  el('cancel').onclick = () => { reset(); status('Study cancelled.'); };
  el('prepare').onclick = async () => {
    reset(); const current = generation, cid = el('cid').value, source = capture;
    if (!source || !cid || !solverSelected()) return;
    status('Checking retained identity.');
    try {
      const prepared = await preparePubChemMMFF94Input(source, cid, true);
      if (current !== generation || source !== capture || cid !== el('cid').value) return;
      if (prepared.status !== 'input-ready') { status('Input unavailable · ' + prepared.reason); return; }
      selection = prepared;
      el('input').textContent = JSON.stringify({ cid, input: prepared.input, provenance: prepared.provenance }, null, 2);
      el('run').disabled = !available;
      status(available ? 'Input prepared. Run explicitly when ready.' : 'Input prepared. OpenChemLib runtime is unavailable in this build.');
    } catch { if (current === generation) status('Retained identity failed validation.'); }
  };
  function identityWarnings(hints) {
    const notes = [];
    if (hints?.charge == null) notes.push('charge unknown');
    else if (hints.charge !== 0) notes.push('reported charge ' + hints.charge);
    if (hints?.componentSeparator) notes.push('multiple SMILES components');
    if (hints?.sdfDimension == null) notes.push('SDF dimension unknown');
    return notes.length ? ' · ' + notes.join(' · ') : '';
  }
  el('eligibility').onclick = async () => {
    if (el('eligibility').disabled || !capture || batch || controller || !solverSelected()) return;
    clearPreview();
    const ticket = previewTicket, source = capture;
    const items = document.createDocumentFragment();
    let eligible = 0;
    el('eligibility-status').textContent = 'Checking retained inputs without running the solver.';
    try {
      for (const cid of source.cids) {
        const prepared = await preparePubChemMMFF94Input(source, cid, true);
        if (ticket !== previewTicket || source !== capture) return;
        const row = document.createElement('li');
        if (prepared.status === 'input-ready') eligible++;
        row.textContent = 'CID ' + cid + ' · ' + (prepared.status === 'input-ready' ? 'Input ready' : 'Excluded · ' +
          prepared.reason + (prepared.providerReason ? ' · ' + prepared.providerReason : '')) +
          identityWarnings(prepared.identityHints);
        items.append(row);
      }
      el('eligibility-rows').replaceChildren(items);
      el('eligibility-status').textContent = eligible + ' of ' + source.cids.length +
        ' inputs ready. No calculation ran. Parameter coverage and chemical validity still need review.';
    } catch {
      if (ticket === previewTicket) el('eligibility-status').textContent = 'Capture failed integrity checks.';
    }
  };
  el('stop-batch').onclick = () => batch?.abort();
  el('batch').onclick = async () => {
    if (el('batch').disabled || batch || controller || !capture || !available || !solverSelected()) return;
    reset();
    const token = generation, source = capture, owner = new AbortController();
    batch = owner;
    syncBatch();
    const active = () => generation === token && batch === owner && capture === source;
    status('Batch results appear under Captured molecules.');
    const rows = source.cids.map(cid => {
      const item = document.createElement('li');
      item.textContent = 'CID ' + cid + ' · Pending';
      el('batch-rows').append(item);
      return item;
    });
    const buttons = [];
    let worker, workerLease, successes = 0, skipped = 0, failed = 0, index = 0;
    const release = () => {
      if (worker) { worker.terminate(); worker = undefined; }
      workerLease?.release(); workerLease = undefined;
    };
    const deadline = setTimeout(() => owner.abort('deadline'), 120000);
    try {
      for (; index < rows.length; index++) {
        if (!active() || owner.signal.aborted) break;
        const cid = source.cids[index], row = rows[index];
        let warnings = '';
        const label = message => { row.textContent = 'CID ' + cid + ' · ' + message + warnings; };
        el('batch-status').textContent = 'Checking ' + (index + 1) + ' of ' + rows.length + '.';
        try {
          const prepared = await preparePubChemMMFF94Input(source, cid, true);
          if (!active() || owner.signal.aborted) break;
          warnings = identityWarnings(prepared.identityHints);
          if (prepared.status !== 'input-ready') {
            skipped++; label('Excluded · ' + prepared.reason); continue;
          }
          label('Running');
          if (!worker) {
            workerLease = await acquireBrowserWorkerSlot('pubchem-mmff94-batch', owner.signal);
            if (!active() || owner.signal.aborted) { release(); break; }
            try {
              worker = new Worker(new URL('../../../dataviewer/solvers/adapters/openchemlib-worker.mjs', import.meta.url),
                { type: 'module', name: 'openchemlib-mmff94-batch' });
            } catch (error) { release(); throw error; }
          }
          const result = await minimizeOne(worker, prepared.input, owner.signal);
          if (!active() || owner.signal.aborted) break;
          const study = await createPubChemMMFF94Study(source, cid, prepared.input, result);
          if (!active() || owner.signal.aborted) break;
          const energy = study.result.metrics.find(metric => metric.label === 'Minimized MMFF94 total energy');
          if (!Number.isFinite(energy?.value) || energy.units !== 'kcal/mol') throw Error('Invalid energy.');
          const initial = study.result.metrics.find(metric => metric.label === 'Initial MMFF94 total energy');
          if (!Number.isFinite(initial?.value) || initial.units !== energy.units) throw Error('Invalid initial energy.');
          label('Converged · ' + initial.value + ' → ' + energy.value + ' kcal/mol');
          const details = document.createElement('details'), summary = document.createElement('summary');
          const evidence = document.createElement('pre');
          summary.textContent = 'Input, result and source hashes';
          evidence.textContent = JSON.stringify({ cid, input: prepared.input, result: study.result,
            binding: study.binding, trust: study.trust }, null, 2);
          details.append(summary, evidence); row.append(details);
          const use = document.createElement('button');
          use.type = 'button'; use.disabled = true;
          use.textContent = 'Use CID ' + cid + ' for study';
          use.setAttribute('aria-pressed', 'false');
          // Keep only the inspected study fields. The capture is shared by the list.
          const bound = Object.freeze({ capture: source, cid, input: prepared.input, result: study.result });
          use.onclick = () => {
            if (generation !== token || batch || controller || capture !== source || !solverSelected() ||
                !el('batch-rows').contains(use) || completed === bound) return;
            selection = prepared;
            completed = bound;
            clearDescriptor();
            el('cid').value = cid;
            el('input').textContent = JSON.stringify({ cid, input: prepared.input, provenance: prepared.provenance }, null, 2);
            el('result').textContent = JSON.stringify(bound.result, null, 2);
            el('run').disabled = !available;
            container.querySelector('#mmff94-save').disabled = false;
            for (const button of buttons) button.setAttribute('aria-pressed', String(button === use));
            status('Selected completed batch result for CID ' + cid + warnings + '. Save it or run a descriptor explicitly.');
          };
          row.append(use); buttons.push(use);
          successes++;
        } catch (error) {
          release();
          if (!active() || owner.signal.aborted) break;
          failed++;
          label(error?.name === 'TimeoutError' ? 'Timed out' : 'Input, solver or result validation failed');
        }
      }
    } finally {
      clearTimeout(deadline);
      release();
      if (active()) {
        for (let i = index; i < rows.length; i++) rows[i].textContent = 'CID ' + source.cids[i] +
          (i === index ? ' · Cancelled' : ' · Skipped after cancellation');
        const end = owner.signal.aborted ? owner.signal.reason === 'deadline' ? 'Time limit reached.' : 'Batch cancelled.' : 'Batch finished.';
        el('batch-status').textContent = end + ' ' + successes + ' of ' + rows.length + ' converged, ' +
          skipped + ' excluded, ' + failed + ' failed, ' + (rows.length - index) + ' unfinished.';
        batch = null; syncBatch();
        for (const button of buttons) button.disabled = false;
      }
    }
  };
  el('run').onclick = async () => {
    if (!selection || !available || controller || batch) return;
    const current = generation, selected = selection, abort = new AbortController(); controller = abort;
    completed = null; clearDescriptor(); container.querySelector('#mmff94-save').disabled = true; el('result').textContent = 'No result.';
    for (const button of el('batch-rows').querySelectorAll('button')) button.setAttribute('aria-pressed', 'false');
    el('run').disabled = true; el('cancel').disabled = false; status('Running MMFF94.');
    clearPreview();
    syncBatch();
    const timer = setTimeout(() => abort.abort('timeout'), 30000);
    try {
      const result = await runOpenChemLibMMFF94(selected.input, { signal: abort.signal });
      if (current !== generation || abort.signal.aborted || selection !== selected) return;
      const checked = validateSolverResult(result);
      completed = { capture, cid: selected.cid, input: selected.input, result: checked };
      clearDescriptor();
      el('result').textContent = JSON.stringify(checked, null, 2);
      container.querySelector('#mmff94-save').disabled = false;
      status('MMFF94 completed for CID ' + selected.cid + identityWarnings(selected.identityHints) + '.');
    } catch (error) {
      if (current === generation) status(abort.signal.aborted ? 'Solver timeout.' : 'Solver or parameter failure · ' + String(error.message).slice(0, 200));
    } finally {
      clearTimeout(timer);
      if (current === generation) { controller = null; syncBatch(); el('run').disabled = !selection || !available; el('cancel').disabled = true; }
    }
  };
  return Object.freeze({ completed: () => completed, isCurrent: study => !!study && completed === study,
    descriptor: () => completedDescriptor, isDescriptorCurrent: d => !!d && d === completedDescriptor,
    markDescriptorSaved(d) { if (d === completedDescriptor) container.querySelector('#mmff94-save-descriptor').disabled = true; },
    markSaved(study) { if (completed === study) container.querySelector('#mmff94-save').disabled = true; }, setCapture(value) {
    capture = value || null; reset(); el('cid').replaceChildren();
    for (const cid of capture?.cids ?? []) {
      const option = document.createElement('option'); option.value = cid; option.textContent = 'CID ' + cid; el('cid').append(option);
    }
    el('cid').disabled = !capture; el('prepare').disabled = !solverSelected() || !capture || !el('cid').value;
    status(capture ? 'Choose a compatible solver and retained CID.' : 'Capture a PubChem identity first.');
  } });
}
