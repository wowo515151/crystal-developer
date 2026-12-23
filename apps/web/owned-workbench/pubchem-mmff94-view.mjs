import { preparePubChemMMFF94Input } from '../../../packages/chains/src/pubchem-mmff94-selection.ts';
import { runOpenChemLibMMFF94 } from '../../../dataviewer/solvers/adapters/openchemlib-adapter.mjs';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
import { pubchemSolverProfiles, pubchemMmff94Profile } from '../../../dataviewer/solvers/pubchem-profiles.mjs';

/** A retained selection is inert. Only the Run button starts the fixed worker. */
export function mountPubChemMMFF94(container) {
  container.innerHTML = `<h3>PubChem MMFF94 study</h3>
    <p>Choose a compatible solver before searching, or search and capture a molecule first. MMFF94 generates its own conformer. Parameterization and accuracy require separate review.</p>
    <label>Compatible solver <select data-part="solver"></select></label>
    <button data-part="find" type="button">Find molecule by name, formula or CID</button>
    <label>Captured CID <select data-part="cid" disabled></select></label>
    <button data-part="prepare" type="button" disabled>Prepare input</button>
    <button data-part="run" type="button" disabled>Run MMFF94</button>
    <button data-part="cancel" type="button" disabled>Cancel study</button>
    <button id="mmff94-save" type="button" disabled>Save completed study to selected project</button>
    <p>Saving retains the captured provider bodies for all requested CIDs and the result in your project. Review item-specific rights and privacy before saving or exporting.</p>
    <p data-part="status" role="status">Capture a PubChem identity first.</p>
    <pre data-part="input">No prepared input.</pre><pre data-part="result">No result.</pre>`;
  const el = part => container.querySelector(`[data-part="${part}"]`);
  let capture = null, selection = null, completed = null, controller = null, generation = 0, available = false;
  const prompt = document.createElement('option'); prompt.value = ''; prompt.textContent = 'Choose solver'; el('solver').append(prompt);
  for (const profile of pubchemSolverProfiles) {
    const option = document.createElement('option'); option.value = profile.id; option.textContent = profile.name; el('solver').append(option);
  }
  const solverSelected = () => el('solver').value === pubchemMmff94Profile.id;
  const status = text => { el('status').textContent = text; };
  const reset = () => {
    generation++; controller?.abort(); controller = null; selection = null; completed = null;
    container.querySelector('#mmff94-save').disabled = true;
    el('input').textContent = 'No prepared input.'; el('result').textContent = 'No result.';
    el('run').disabled = true; el('cancel').disabled = true;
    el('prepare').disabled = !solverSelected() || !capture || !el('cid').value;
  };
  const resource = new URL('../../../assets/solvers/resources.json', import.meta.url);
  fetch(resource, { cache: 'no-store' }).then(async response => {
    available = response.ok && (await response.text()).length > 0;
    el('run').disabled = !selection || !available;
    if (selection && !available) status('Input prepared. OpenChemLib runtime is unavailable in this build.');
  }).catch(() => {});
  el('cid').onchange = () => { reset(); status('Selection changed. Prepare the chosen CID.'); };
  el('solver').onchange = () => { reset(); status(solverSelected() ? 'Solver selected. Capture or choose a CID.' : 'Choose a compatible solver.'); };
  el('find').onclick = () => { document.getElementById('molecule-query').focus(); };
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
  el('run').onclick = async () => {
    if (!selection || !available || controller) return;
    const current = generation, selected = selection, abort = new AbortController(); controller = abort;
    completed = null; container.querySelector('#mmff94-save').disabled = true; el('result').textContent = 'No result.';
    el('run').disabled = true; el('cancel').disabled = false; status('Running MMFF94.');
    const timer = setTimeout(() => abort.abort('timeout'), 30000);
    try {
      const result = await runOpenChemLibMMFF94(selected.input, { signal: abort.signal });
      if (current !== generation || abort.signal.aborted || selection !== selected) return;
      const checked = validateSolverResult(result);
      completed = { capture, cid: selected.cid, input: selected.input, result: checked };
      el('result').textContent = JSON.stringify(checked, null, 2);
      container.querySelector('#mmff94-save').disabled = false;
      status('MMFF94 completed for CID ' + selected.cid + '.');
    } catch (error) {
      if (current === generation) status(abort.signal.aborted ? 'Solver timeout.' : 'Solver or parameter failure · ' + String(error.message).slice(0, 200));
    } finally {
      clearTimeout(timer);
      if (current === generation) { controller = null; el('run').disabled = !selection || !available; el('cancel').disabled = true; }
    }
  };
  return Object.freeze({ completed: () => completed, isCurrent: study => !!study && completed === study,
    markSaved(study) { if (completed === study) container.querySelector('#mmff94-save').disabled = true; }, setCapture(value) {
    capture = value || null; reset(); el('cid').replaceChildren();
    for (const cid of capture?.cids ?? []) {
      const option = document.createElement('option'); option.value = cid; option.textContent = 'CID ' + cid; el('cid').append(option);
    }
    el('cid').disabled = !capture; el('prepare').disabled = !solverSelected() || !capture || !el('cid').value;
    status(capture ? 'Choose a compatible solver and retained CID.' : 'Capture a PubChem identity first.');
  } });
}
