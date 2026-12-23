import { bindProjectFeedback } from '../project-feedback.mjs';
import { diagnoseCapturedChainBPreflight, snapshotCapturedChainBRequest, inspectCapturedChainBProject,
  selectCapturedChainBCandidate, withCapturedChainBChoice } from '../../../packages/chains/src/chain-b-study.ts';
import { probeBrowserCapturedChainB, inspectBrowserCapturedChainBSmiles } from '../../../dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs';
import { readCapturedChainBReplay } from '../../../packages/chains/src/chain-b-replay.ts';
import { runBrowserCapturedChainB, runBrowserChainBReplay } from './issued.mjs';

/** Shared standalone/workbench view. Provisioning the fixed worker is a host decision. */
export function mountCapturedChainB(container, { prefix = '', getCapture, loadReplaySource, isReplayCurrent,
  saveNativeEvidence, saveReplayEvidence } = {}) {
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
    <p data-part="capture-feedback"></p>
    <label>Force field <select ${part('table')}><option>MMFF94</option><option>MMFF94s</option><option>MMFF94s+</option></select></label>
    <label>Iterations <input ${part('iterations')} type="number" min="50" max="1000" value="1000"></label>
    <label>Seeds <input ${part('count')} type="number" min="2" max="4" value="2"></label>
    <button type="button" ${part('prepare')}>Inspect source</button>
    <button type="button" ${part('run')} disabled>Run prepared capture</button>
    <button type="button" ${part('cancel')} disabled>Cancel publication</button>
    <p ${part('status')} role="status">No source prepared.</p>
    <p ${part('source-summary')}>No source inspected.</p>
    <details><summary>Advanced source bindings</summary><pre ${part('preflight')}></pre></details>
    <button type="button" ${part('inspect-smiles')} disabled>Inspect mapped SMILES roundtrip</button>
    <details><summary>Mapped SMILES inspection</summary><pre ${part('smiles-receipt')}></pre></details>
    <h3>Ensemble attempts</h3><p ${part('result-summary')}>No retained result source.</p><p ${part('outcome')}>No retained attempts.</p>
    <table><thead><tr><th>Seed</th><th>Outcome</th><th>Initial energy</th><th>Minimized energy</th><th>Reason</th></tr></thead><tbody ${part('attempts')}></tbody></table>
    <label>Successful candidate <select ${part('candidate')} disabled></select></label>
    <p ${part('choice-status')} role="status">No explicit candidate preference.</p>
    <details><summary>Advanced evidence and hashes</summary><pre ${part('result')}></pre></details>
    <button type="button" ${part('export-project')} disabled>Show portable project</button>
    <button type="button" ${part('export-candidate')} disabled>Show selected candidate</button>
    <label>Portable project for inert inspection <textarea ${part('project')} rows="8" maxlength="8388608" spellcheck="false"></textarea></label>
    <p data-part="project-feedback"></p>
    <button type="button" ${part('inspect')}>Inspect project</button>
    ${loadReplaySource ? `<button type="button" ${part('inspect-saved')}>Inspect selected saved B evidence</button>` : ''}
    <fieldset><legend>Explicit retained-source recalculation</legend>
      <p>Inspect the retained source and parameters first. A fresh run uses the fixed host runtime, without fetching the source.
      Imported results and runtime declarations grant no execution authority.</p>
      <button type="button" ${part('load-replay')}>${loadReplaySource ? 'Select saved workbench evidence' : 'Select pasted project'}</button>
      <p ${part('replay-status')} role="status">No replay source selected.</p>
      <pre ${part('replay-preview')}></pre>
      <button type="button" ${part('prepare-replay')} disabled>Prepare retained source</button>
      <button type="button" ${part('run-replay')} disabled>Recalculate explicitly</button>
      <pre ${part('replay-comparison')}></pre>
    </fieldset>
    ${saveNativeEvidence ? `<button type="button" ${part('save-evidence')} disabled>Save fresh evidence to project</button>` : ''}
    <details><summary>Selected candidate export</summary><label>Candidate JSON <textarea ${part('selection')} rows="6" readonly></textarea></label></details>`;
  container.replaceChildren(root);
  const el = name => root.querySelector('[data-part="' + name + '"]');
  const on = (name, type, fn) => el(name).addEventListener(type, fn, { signal: listeners.signal });
  let generation = 0, selectionRevision = 0, exportSequence = 0, abort = null, prepared = null, inspected = null, disposed = false, available = false, inspecting = false;
  let choiceSeed = null;
  let replayGeneration = 0, replaySource = null, replayPrepared = false, replayActive = false, replayResult = null, replayResultSource = null, saving = false;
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
    el('inspect-smiles').disabled = !available || !prepared || !!abort || saving;
    el('export-project').disabled = !inspected;
    el('export-candidate').disabled = !inspected || !el('candidate').value;
    el('candidate').disabled = !el('candidate').options.length || saving;
    if (loadReplaySource) el('inspect-saved').disabled = !!abort || saving;
    const validReplay = replaySource && (!isReplayCurrent || isReplayCurrent(replaySource));
    el('prepare-replay').disabled = !validReplay || !!abort || saving;
    el('run-replay').disabled = !available || !validReplay || !replayPrepared || !!abort || saving;
    el('load-replay').disabled = !!abort || saving;
    if (saveNativeEvidence) el('save-evidence').disabled = !inspected || inspected.trust !== 'native-produced' || !!abort || saving ||
      (inspected === replayResult && !isReplayCurrent(replayResultSource));
  }
  function invalidate() {
    ++generation; ++selectionRevision; abort?.abort(); abort = null; prepared = null; replayActive = false; inspecting = false;
    el('smiles-receipt').textContent = '';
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
    choiceSeed = value.choice?.status === 'valid' ? value.choice.seed : null;
    if (value.choice?.status === 'invalid' || value.choice?.status === 'unavailable') {
      const placeholder = doc.createElement('option'); placeholder.value = ''; placeholder.textContent = 'Preference unavailable';
      select.prepend(placeholder); select.value = '';
    } else if (choiceSeed !== null) select.value = String(choiceSeed);
    else if (v.selectedSeed !== null) select.value = String(v.selectedSeed);
    el('choice-status').textContent = value.choice?.status === 'invalid' || value.choice?.status === 'unavailable'
      ? 'Imported candidate preference ' + value.choice.status + '. Choose an available candidate explicitly.'
      : choiceSeed !== null ? 'Explicit candidate preference: seed ' + choiceSeed + '.' : 'No explicit candidate preference.';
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
  class SourceDiagnosticError extends Error {}
  const inspectSource = async request => {
    const diagnostic = await diagnoseCapturedChainBPreflight(request);
    if (diagnostic.status !== 'ready') throw new SourceDiagnosticError(diagnostic.stage + ': ' + diagnostic.reason);
    return diagnostic.receipt;
  };
  const request = () => snapshotCapturedChainBRequest({ version: 1, capture: JSON.parse(el('capture').value),
    options: { forceFieldTable: el('table').value, maxIterations: el('iterations').valueAsNumber,
      conformerCount: el('count').valueAsNumber } });
  const captureFeedback = bindProjectFeedback(el('capture'), root.querySelector('[data-part="capture-feedback"]'), listeners.signal, () => {});
  const projectFeedback = bindProjectFeedback(el('project'), root.querySelector('[data-part="project-feedback"]'), listeners.signal, () => {
    if (!inspecting) return;
    invalidate(); status('Inspection superseded. Prior result retained.');
  });
  const inputError = error => error instanceof SyntaxError ? { code: 'VALIDATION_FAILED' } : error;
  for (const name of ['capture','table','iterations','count']) on(name, 'input', invalidate);
  if (getCapture) on('use', 'click', () => {
    invalidate(); captureFeedback.clear();
    try { el('capture').value = JSON.stringify(getCapture(el('cid').value), null, 2); status('Capture copied. Inspect separately.'); }
    catch (e) { status('Capture unavailable: ' + e.message); }
  });
  on('prepare', 'click', async () => {
    invalidate(); captureFeedback.clear(); const token = generation; let validInput = false;
    try {
      const r = request(); validInput = true;
      const receipt = await inspectSource(r);
      if (disposed || token !== generation) return;
      prepared = r; el('preflight').textContent = JSON.stringify(receipt, null, 2);
      el('source-summary').textContent = 'CID ' + r.capture.cid + ' · ' + r.capture.retrievedAt + ' · ' +
        r.capture.rights + ' · ' + r.options.forceFieldTable + ' · ' + r.options.maxIterations +
        ' iterations · ' + r.options.conformerCount + ' seeds';
      status('Source inspected. Run separately to issue a native calculation.');
    } catch (e) { if (!disposed && token === generation) {
      if (!validInput) captureFeedback.show(inputError(e));
      status(e instanceof SourceDiagnosticError ? 'Source ' + e.message
        : validInput ? 'Source inspection unavailable.' : 'Capture rejected: check the capture JSON.');
    } }
    controls();
  });
  on('inspect-smiles', 'click', async () => {
    if (!available || !prepared || abort || saving) return;
    const token = ++generation, controller = new AbortController(); abort = controller; controls();
    el('smiles-receipt').textContent = ''; status('Inspecting mapped SMILES.');
    try {
      const task = inspectBrowserCapturedChainBSmiles(prepared, controller.signal);
      const receipt = await task.result;
      if (disposed || token !== generation) return;
      el('smiles-receipt').textContent = JSON.stringify(receipt, null, 2);
      status('Mapped SMILES roundtrip inspected. Coordinates are not carried.');
    } catch (e) {
      if (!disposed && token === generation) status('Mapped SMILES roundtrip unavailable or rejected. ' + e.message);
    } finally { if (token === generation) { abort = null; controls(); } }
  });
  on('run', 'click', async () => {
    if (!available || !prepared || abort) return;
    const token = ++generation, controller = new AbortController(); abort = controller; controls();
    status('Running bounded ensemble.');
    try {
      const result = await runBrowserCapturedChainB(prepared, controller.signal);
      if (disposed || token !== generation) return;
      display(result); status('Ensemble retained. Inspect attempt outcomes.');
    } catch (e) { if (!disposed && token === generation) status('Run unavailable: ' + e.message); }
    finally { if (token === generation) { abort = null; controls(); } }
  });
  on('cancel', 'click', () => { invalidate(); status('Publication cancelled. Worker lease remains held until settlement.'); });
  on('inspect', 'click', async () => {
    invalidate(); projectFeedback.clear(); const token = generation; inspecting = true;
    status('Inspecting project.');
    try {
      const result = await inspectCapturedChainBProject(el('project').value);
      if (disposed || token !== generation) return;
      display(result); status('Imported evidence inspected. No native handle or execution authority.');
    } catch (e) { if (!disposed && token === generation) {
      const invalid = projectFeedback.show(inputError(e));
      status(invalid ? 'Project rejected: check the portable project text.' : 'Project inspection unavailable.');
    } } finally { if (token === generation) inspecting = false; }
  });
  const replayCurrent = source => Boolean(source && (!isReplayCurrent || isReplayCurrent(source)));
  if (loadReplaySource) on('inspect-saved', 'click', async () => {
    invalidate(); const token = generation;
    status('Inspecting saved B evidence as inert data.');
    try {
      const source = await loadReplaySource();
      const result = await inspectCapturedChainBProject(source.project);
      if (disposed || token !== generation || !replayCurrent(source)) return;
      display(result); status('Saved B evidence inspected. No native execution authority.');
    } catch (e) { if (!disposed && token === generation) status('Saved B inspection rejected: ' + e.message); }
  });
  function invalidateReplaySource() {
    ++replayGeneration; replaySource = null; replayPrepared = false;
    if (replayActive) {
      replayActive = false; invalidate();
      status('Replay superseded. Prior result retained.');
    }
    el('replay-status').textContent = 'No replay source selected.';
    el('replay-preview').textContent = ''; el('replay-comparison').textContent = ''; controls();
  }
  on('load-replay', 'click', async () => {
    invalidateReplaySource(); const token = replayGeneration;
    try {
      const selected = loadReplaySource ? await loadReplaySource() : { project: el('project').value };
      const preview = await readCapturedChainBReplay(selected.project);
      if (disposed || token !== replayGeneration || !replayCurrent(selected)) return;
      replaySource = { ...selected, preview };
      if (!replayCurrent(replaySource)) { replaySource = null; return; }
      el('replay-preview').textContent = JSON.stringify({ projectSHA256: preview.projectSHA256,
        recordSHA256: preview.recordSHA256, sourceCaptureTrust: preview.sourceCaptureTrust,
        dependencies: preview.dependencies, ...preview.summary }, null, 2);
      el('replay-status').textContent = 'Source and parameters checked as untrusted data. Prepare separately.';
    } catch (e) { if (!disposed && token === replayGeneration) el('replay-status').textContent = 'Selection rejected: ' + e.message; }
    finally { controls(); }
  });
  on('prepare-replay', 'click', async () => {
    const source = replaySource, token = ++replayGeneration; replayPrepared = false; controls();
    try {
      if (!replayCurrent(source)) throw Error('Saved source changed.');
      const preview = await readCapturedChainBReplay(source.project);
      await inspectSource(preview.request);
      if (disposed || token !== replayGeneration || !replayCurrent(source) ||
        JSON.stringify(preview) !== JSON.stringify(source.preview)) return;
      replayPrepared = true;
      el('replay-status').textContent = 'Fresh request prepared. Run separately to issue a native calculation.';
    } catch (e) { if (!disposed && token === replayGeneration) el('replay-status').textContent = 'Preparation rejected: ' + e.message; }
    finally { controls(); }
  });
  on('run-replay', 'click', async () => {
    const source = replaySource;
    if (!replayPrepared || !replayCurrent(source) || abort || !available) return;
    const token = ++generation, controller = new AbortController(); abort = controller; replayActive = true; controls();
    status('Recalculating retained source.');
    try {
      const { result, comparison } = await runBrowserChainBReplay(source.project, source.preview, controller.signal);
      if (disposed || token !== generation || replaySource !== source || !replayCurrent(source)) return;
      display(result); replayResult = result; replayResultSource = source;
      el('replay-comparison').textContent = JSON.stringify(comparison, null, 2);
      status('Fresh result retained. Compare bindings and save explicitly.');
    } catch (e) { if (!disposed && token === generation) status('Replay unavailable: ' + e.message); }
    finally { if (token === generation) { abort = null; replayActive = false; controls(); } }
  });
  if (!loadReplaySource) el('project').addEventListener('input', invalidateReplaySource, { signal: listeners.signal });
  if (saveNativeEvidence) on('save-evidence', 'click', async () => {
    const result = inspected;
    if (!result || result.trust !== 'native-produced' || saving || abort) return;
    const revision = selectionRevision, seed = choiceSeed;
    saving = true; controls();
    try {
      const message = result === replayResult
        ? await saveReplayEvidence(replayResultSource, () => {
          if (disposed || inspected !== result || revision !== selectionRevision || !replayCurrent(replayResultSource)) throw Error('Replay changed.');
          return result;
        }, seed)
        : await saveNativeEvidence(() => { if (disposed || inspected !== result || revision !== selectionRevision) throw Error('Result changed.'); return result; }, seed);
      if (!disposed) status(message);
    } catch (e) { if (!disposed) status('Save rejected: ' + e.message); }
    finally { saving = false; controls(); }
  });
  on('candidate', 'change', () => {
    ++selectionRevision; el('selection').value = '';
    choiceSeed = el('candidate').value === '' ? null : Number(el('candidate').value);
    el('choice-status').textContent = choiceSeed === null ? 'No explicit candidate preference.' : 'Explicit candidate preference: seed ' + choiceSeed + '.';
    controls();
  });
  on('export-project', 'click', async () => {
    const previous = inspected, revision = selectionRevision, seed = choiceSeed;
    if (!previous) return;
    if (!loadReplaySource) invalidateReplaySource();
    try {
      const project = seed === null ? previous.project : await withCapturedChainBChoice(previous.project, seed);
      if (disposed || inspected !== previous || revision !== selectionRevision) return;
      el('project').value = project; projectFeedback.clear();
    } catch (e) { if (!disposed && inspected === previous && revision === selectionRevision) status('Preference export rejected: ' + e.message); }
  });
  on('export-candidate', 'click', async () => {
    const previous = inspected, seed = Number(el('candidate').value), revision = selectionRevision, sequence = ++exportSequence;
    if (!previous || !el('candidate').value) return;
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
  return Object.freeze({ setCaptureOptions, invalidateReplaySource, dispose() { disposed = true; invalidate(); listeners.abort(); } });
}
