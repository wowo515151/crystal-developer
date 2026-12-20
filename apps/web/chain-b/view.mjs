import { preflightCapturedChainB, snapshotCapturedChainBRequest, inspectCapturedChainBProject,
  selectCapturedChainBCandidate } from '../../../packages/chains/src/chain-b-study.ts';
import { startBrowserCapturedChainB, probeBrowserCapturedChainB } from '../../../dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs';

/** Shared standalone/workbench view. Provisioning the fixed worker is a host decision. */
export function mountCapturedChainB(container, { prefix = '', getCapture } = {}) {
  if (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)) throw Error('Invalid prefix.');
  const doc = container.ownerDocument, root = doc.createElement('div'), listeners = new AbortController();
  const part = name => 'id="' + prefix + name + '" data-part="' + name + '"';
  root.innerHTML = `
    <p ${part('runtime')} role="status">Checking fixed runtime availability.</p>
    <p>Caller-supplied SDF and rights remain unverified. Only reduced explicit-atom V2000 chemistry is supported.
      Energies are sample-relative under inherited conventions, without physical qualification.</p>
    <p>Chain B uses its own two-lease host pool, separate from Chain A. Cancelled work retains its lease until settlement.</p>
    ${getCapture ? `<label>Retained CID <select ${part('cid')}></select></label>
      <button type="button" ${part('use')}>Use retained capture</button>` : ''}
    <label>Import capture JSON <textarea ${part('capture')} rows="8" maxlength="73728" spellcheck="false"></textarea></label>
    <label>Force field <select ${part('table')}><option>MMFF94</option><option>MMFF94s</option><option>MMFF94s+</option></select></label>
    <label>Iterations <input ${part('iterations')} type="number" min="50" max="1000" value="1000"></label>
    <label>Seeds <input ${part('count')} type="number" min="2" max="4" value="2"></label>
    <button type="button" ${part('prepare')}>Inspect source</button>
    <button type="button" ${part('run')} disabled>Run prepared capture</button>
    <button type="button" ${part('cancel')} disabled>Cancel publication</button>
    <p ${part('status')} role="status">No source prepared.</p>
    <p ${part('source-summary')}>No source inspected.</p>
    <details><summary>Advanced source bindings</summary><pre ${part('preflight')}></pre></details>
    <h3>Ensemble attempts</h3><p ${part('result-summary')}>No retained result source.</p><p ${part('outcome')}>No retained attempts.</p>
    <table><thead><tr><th>Seed</th><th>Outcome</th><th>Initial energy</th><th>Minimized energy</th><th>Reason</th></tr></thead><tbody ${part('attempts')}></tbody></table>
    <label>Successful candidate <select ${part('candidate')} disabled></select></label>
    <details><summary>Advanced evidence and hashes</summary><pre ${part('result')}></pre></details>
    <button type="button" ${part('export-project')} disabled>Show portable project</button>
    <button type="button" ${part('export-candidate')} disabled>Show selected candidate</button>
    <label>Portable project for inert inspection <textarea ${part('project')} rows="8" maxlength="8388608" spellcheck="false"></textarea></label>
    <button type="button" ${part('inspect')}>Inspect project</button>
    <details><summary>Selected candidate export</summary><label>Candidate JSON <textarea ${part('selection')} rows="6" readonly></textarea></label></details>`;
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-part="' + name + '"]');
  const on = (name, type, fn) => el(name).addEventListener(type, fn, { signal: listeners.signal });
  let generation = 0, selectionRevision = 0, exportSequence = 0, abort = null, prepared = null, inspected = null, disposed = false, available = false;
  void probeBrowserCapturedChainB().then(ok => {
    if (disposed) return;
    available = ok;
    el('runtime').textContent = ok ? 'Fixed OpenChemLib 9.26.0 host provisioned. The worker verifies runtime bytes before use.'
      : 'Run unavailable: the host has not provisioned the pinned OpenChemLib module and resources.';
    controls();
  });
  const status = text => { el('status').textContent = text; };
  function controls() {
    el('run').disabled = !available || !prepared || !!abort;
    el('cancel').disabled = !abort;
    el('export-project').disabled = !inspected;
    el('export-candidate').disabled = !inspected || !el('candidate').value;
  }
  function invalidate() {
    ++generation; ++selectionRevision; abort?.abort(); abort = null; prepared = null;
    el('preflight').textContent = ''; el('source-summary').textContent = 'No source inspected.';
    el('selection').value = ''; controls();
  }
  function display(value) {
    inspected = value;
    const v = value.evidence.result.outputs[0].artifact.value;
    const select = el('candidate'); select.replaceChildren();
    for (const a of v.attempts.filter(a => a.status === 'success')) {
      const option = doc.createElement('option'); option.value = String(a.seed);
      option.textContent = 'Seed ' + a.seed + (a.seed === v.selectedSeed ? ' · lowest sampled energy' : ''); select.append(option);
    }
    select.disabled = !select.options.length;
    if (v.selectedSeed !== null) select.value = String(v.selectedSeed);
    el('result').textContent = JSON.stringify({ trust: value.trust, sourceCaptureTrust: value.sourceCaptureTrust,
      scientificQualification: false, ensembleSHA256: value.evidence.result.outputs[0].artifact.sha256, ...v }, null, 2);
    el('outcome').textContent = v.outcome + ' · ' + v.parameters.forceFieldTable + ' · ' +
      v.parameters.maxIterations + ' iterations · ' + v.parameters.conformerCount + ' seeds · energies ' + v.energyUnits +
      (v.selectedSeed === null ? ' · no selected candidate' : ' · selected seed ' + v.selectedSeed);
    const attempts = el('attempts'); attempts.replaceChildren();
    for (const a of v.attempts) {
      const tr = doc.createElement('tr');
      for (const item of [a.seed, a.status, a.initialEnergy ?? 'Unavailable', a.minimizedEnergy ?? 'Unavailable', a.mappingRejection ?? '—']) {
        const td = doc.createElement('td'); td.textContent = String(item); tr.append(td);
      }
      attempts.append(tr);
    }
    const c = value.evidence.result.inputs.source.capture;
    el('result-summary').textContent = 'Retained result: CID ' + c.cid + ' · ' + c.retrievedAt + ' · ' + c.rights +
      ' · ' + c.sourceUrl + ' · ' + v.parameters.forceFieldTable + ' · ' + v.parameters.maxIterations + ' iterations';
    el('selection').value = ''; controls();
  }
  const request = () => snapshotCapturedChainBRequest({ version: 1, capture: JSON.parse(el('capture').value),
    options: { forceFieldTable: el('table').value, maxIterations: el('iterations').valueAsNumber,
      conformerCount: el('count').valueAsNumber } });
  for (const name of ['capture','table','iterations','count']) on(name, 'input', invalidate);
  if (getCapture) on('use', 'click', () => {
    invalidate();
    try { el('capture').value = JSON.stringify(getCapture(el('cid').value), null, 2); status('Capture copied. Inspect separately.'); }
    catch (e) { status('Capture unavailable: ' + e.message); }
  });
  on('prepare', 'click', async () => {
    invalidate(); const token = generation;
    try {
      const r = request(), receipt = await preflightCapturedChainB(r);
      if (disposed || token !== generation) return;
      prepared = r; el('preflight').textContent = JSON.stringify(receipt, null, 2);
      el('source-summary').textContent = 'CID ' + r.capture.cid + ' · ' + r.capture.retrievedAt + ' · ' +
        r.capture.rights + ' · ' + r.options.forceFieldTable + ' · ' + r.options.maxIterations +
        ' iterations · ' + r.options.conformerCount + ' seeds';
      status('Source inspected. Run separately to issue a native calculation.');
    } catch (e) { if (!disposed && token === generation) status('Source rejected: ' + e.message); }
    controls();
  });
  on('run', 'click', async () => {
    if (!available || !prepared || abort) return;
    const token = ++generation, controller = new AbortController(); abort = controller; controls();
    status('Running bounded ensemble.');
    try {
      const task = startBrowserCapturedChainB(prepared, controller.signal);
      const project = await task.result;
      const result = await inspectCapturedChainBProject(project, controller.signal);
      if (disposed || token !== generation) return;
      display({ ...result, trust: 'native-produced' }); status('Ensemble retained. Inspect attempt outcomes.');
    } catch (e) { if (!disposed && token === generation) status('Run unavailable: ' + e.message); }
    finally { if (token === generation) { abort = null; controls(); } }
  });
  on('cancel', 'click', () => { invalidate(); status('Publication cancelled. Worker lease remains held until settlement.'); });
  on('inspect', 'click', async () => {
    invalidate(); const token = generation;
    try {
      const result = await inspectCapturedChainBProject(el('project').value);
      if (disposed || token !== generation) return;
      display(result); status('Imported evidence inspected. No native handle or execution authority.');
    } catch (e) { if (!disposed && token === generation) status('Project rejected: ' + e.message); }
  });
  on('candidate', 'change', () => { ++selectionRevision; el('selection').value = ''; controls(); });
  on('export-project', 'click', () => { if (inspected) el('project').value = inspected.project; });
  on('export-candidate', 'click', async () => {
    const previous = inspected, seed = Number(el('candidate').value), revision = selectionRevision, sequence = ++exportSequence;
    if (!previous) return;
    el('export-candidate').setAttribute('aria-busy', 'true');
    try {
      const selected = await selectCapturedChainBCandidate(previous.project, seed);
      if (!disposed && inspected === previous && exportSequence === sequence && selectionRevision === revision && Number(el('candidate').value) === seed)
        el('selection').value = JSON.stringify(selected, null, 2);
    } catch (e) { if (!disposed && inspected === previous && selectionRevision === revision && exportSequence === sequence)
      status('Candidate rejected: ' + e.message); }
    finally { if (sequence === exportSequence) el('export-candidate').setAttribute('aria-busy', 'false'); }
  });
  function setCaptureOptions(cids) {
    if (!getCapture || disposed) return;
    invalidate(); const select = el('cid'); select.replaceChildren();
    for (const cid of cids) { const option = doc.createElement('option'); option.value = cid; option.textContent = 'CID ' + cid; select.append(option); }
  }
  return Object.freeze({ setCaptureOptions, dispose() { disposed = true; invalidate(); listeners.abort(); } });
}
