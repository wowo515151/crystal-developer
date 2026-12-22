import { ChainDController, inspectChainD, inspectChainDComparison } from '../../../packages/chains/src/chain-d-controller.ts';
import { prepareChainDAcquisition } from '../../../packages/chains/src/chain-d-acquired.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';

/** Mount an independent view of the declared synthetic relative-network chain. */
export function mountChainD(container, { prefix = '', saveEvidence, saveNativeEvidence, getCapture,
  loadReplaySource, isReplayCurrent, prepareReplay, compareReplay, saveReplayEvidence, exactCommand } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-d-view';
  root.innerHTML = `
    <p>Contacts use distance strictly below the cutoff and represent model edges, not chemical bonds. Eigenvalues and fluctuations are relative, uncalibrated model quantities. They do not describe physical frequencies, trajectories or transport.</p>
    ${getCapture ? `<fieldset><legend>Retained PubChem capture</legend>
      <p>Choose a retained 3D SDF capture, then prepare it explicitly. Source identity and rights are caller/provider claims. The retained text is not the original HTTP body.</p>
      <label>Retained CID <select ${part('capture-cid')}></select></label>
      <button ${part('prepare-capture')} type="button" disabled>Prepare selected capture</button>
      <button ${part('run-capture')} type="button" disabled>Run prepared capture</button>
      <p ${part('capture-status')} role="status">No retained capture selected.</p>
    </fieldset>` : ''}
    ${loadReplaySource ? `<fieldset><legend>New study from saved D capture</legend>
      <p>Inspect saved evidence in the project panel and select an acquired D record. Its capture remains an unverified caller claim.</p>
      <button ${part('load-replay')} type="button">Select saved D capture</button>
      <button ${part('prepare-replay')} type="button" disabled>Prepare selected saved capture</button>
      <button ${part('run-replay')} type="button" disabled>Run new study with original parameters</button>
      <p ${part('replay-status')} role="status">No saved capture selected.</p>
      <pre ${part('replay-comparison')}>No new calculation compared.</pre>
    </fieldset>` : ''}
    <fieldset><legend>Network inputs</legend>
      <label>Declared source <select ${part('fixture')}><option value="line">Line · A, B, C and Unused</option><option value="coincident">Coincident A and B</option></select></label>
      <label>Site IDs in model order <input ${part('sites')} value="C,B,A" maxlength="256"></label>
      <label>Cutoff (Å) <input ${part('cutoff')} type="number" min="0.001" max="100" step="any" value="2"></label>
      <label>Positive modes <input ${part('modes')} type="number" min="1" max="63" step="1" value="2"></label>
      <p>Set an example, then run. The line at cutoff 2 excludes the A–C contact. Cutoff 2.01 produces a complete graph with a degenerate positive-mode pair.</p>
      <button ${part('path')} type="button">Path</button><button ${part('complete')} type="button">Complete</button>
      <button ${part('split')} type="button">Split group</button><button ${part('disconnected')} type="button">Disconnected</button>
      <button ${part('overlap')} type="button">Coincident</button>
      <button ${part('run')} type="button">Run native chain</button><button ${part('cancel')} type="button" disabled>Cancel pending run</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Ready.</p>
    <h3>Retained result</h3><p ${part('identity')}>No result yet.</p>
    <h4>Source sites and selection</h4><pre ${part('source')}></pre>
    <h4>Source-to-model mapping and strict-cutoff contacts</h4><pre ${part('mapping')}></pre>
    <h4>Relative model metrics</h4><pre ${part('metrics')}></pre>
    <h4>Ordered steps and receipts</h4><ol ${part('steps')}></ol>
    <fieldset><legend>Compare retained networks</legend>
      <p>Compare the entered cutoff and mode count against the first native result's exact source and site order. The baseline and latest completed alternative remain in memory, including failed outcomes. Values are relative and uncalibrated.</p>
      <button ${part('compare')} type="button" disabled>Compare cutoff and modes</button>
      <label>Selected alternative <select ${part('alternative')} disabled></select></label>
      <pre ${part('comparison')}>No native alternatives retained.</pre>
    </fieldset>
    <h3>Portable project text</h3><p>Copy the JSON to retain it. Pasted projects remain untrusted and do not execute.</p>
    <label>Project JSON <textarea ${part('project')} rows="8" maxlength="8388608" spellcheck="false"></textarea></label><span data-feedback-for="project"></span>
    <button ${part('export')} type="button" disabled>Export to text</button><button ${part('reopen')} type="button">Inspect pasted project</button>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`);
  let disposeExact = null;
  if (exactCommand) {
    const section = document.createElement('fieldset');
    section.innerHTML = `<legend>Exact native model replay</legend>
      <p>Only declared synthetic sites are supported. Acquired records cannot issue runs.</p>
      <button type="button" data-create>Create native model capsule</button>
      <label>Model capsule JSON <textarea data-capsule rows="6" spellcheck="false"></textarea></label>
      <button type="button" data-prepare>Prepare exact model replay</button>
      <button type="button" data-run disabled>Recalculate model explicitly</button>
      <p data-status role="status">No exact model prepared.</p><pre data-comparison>No comparison.</pre>
      <label>Fresh model capsule <textarea data-fresh rows="6" readonly></textarea></label>`;
    root.append(section);
    const find = key => section.querySelector('[data-' + key + ']');
    const listeners = new AbortController(); let generation = 0, pending = null, prepared = null;
    const invalidate = () => { ++generation; pending?.abort(); pending = null; prepared = null; find('run').disabled = true; };
    const on = (node, event, fn) => node.addEventListener(event, fn, { signal: listeners.signal });
    async function operation(command, publish) {
      invalidate(); const token = generation, controller = new AbortController(); pending = controller;
      find('status').textContent = 'Checking native model request.';
      try { const result = await exactCommand(command, controller.signal); if (token === generation) publish(result); }
      catch { if (token === generation) find('status').textContent = 'Model replay unavailable or rejected. Prior output retained.'; }
      finally { if (token === generation) pending = null; }
    }
    on(find('capsule'), 'input', invalidate);
    for (const name of ['fixture','sites','cutoff','modes']) on(el(name), 'input', invalidate);
    on(find('create'), 'click', () => { void operation({ method: 'create-model', request: {
      fixture: el('fixture').value, siteIds: el('sites').value.split(',').map(id => id.trim()),
      cutoffAngstrom: el('cutoff').valueAsNumber, modeCount: el('modes').valueAsNumber } }, result => {
      find('capsule').value = result.capsule; find('status').textContent = 'Native model capsule created. Prepare separately.';
    }); });
    on(find('prepare'), 'click', () => { const capsule = find('capsule').value;
      void operation({ method: 'prepare-model', capsule }, preview => {
        if (find('capsule').value !== capsule) return;
        prepared = { capsule, preview }; find('run').disabled = false; find('status').textContent = 'Model versions match. Recalculate separately.';
      }); });
    on(find('run'), 'click', () => { const selected = prepared;
      if (!selected || selected.capsule !== find('capsule').value) return;
      void operation({ method: 'recalculate-model', ...selected }, result => {
        find('comparison').textContent = JSON.stringify(result.comparison, null, 2); find('fresh').value = result.capsule;
        find('status').textContent = 'Fresh model compared. Original capsule unchanged.';
      }); });
    disposeExact = () => { invalidate(); listeners.abort(); };
  }
  const controller = new ChainDController(), listeners = new AbortController();
  let disposed = false, generation = 0, saving = false, sourceGeneration = 0, prepared = null, activeAcquired = null, inspecting = null;
  let replayGeneration = 0, replaySource = null, replayHandle = null, replayActive = null;
  let replayResult = null, replayResultSource = null;
  const current = token => !disposed && token === generation;
  const on = (name, handler) => el(name).addEventListener('click', handler, { signal: listeners.signal });
  const status = message => { el('status').textContent = message; };
  const feedback = Object.fromEntries(["project"].map(field => [field,
    bindProjectFeedback(el(field), root.querySelector('[data-feedback-for="' + field + '"]'), listeners.signal, () => {
      if (inspecting !== field) return;
      ++generation; inspecting = null; controller.cancel(); controls();
      status('Project text changed. Pending inspection cancelled. Prior result retained.');
    })]));
  function controls() {
    const state = controller.state;
    for (const id of ['fixture','sites','cutoff','modes','path','complete','split','disconnected','overlap','run','reopen']) el(id).disabled = state.busy || saving;
    el('cancel').disabled = !state.busy; el('export').disabled = state.busy || saving || !state.result;
    el('compare').disabled = state.busy || saving || !state.canCompare;
    el('alternative').disabled = state.busy || saving || state.alternatives.length < 2;
    if (getCapture) {
      el('prepare-capture').disabled = state.busy || saving || !el('capture-cid').value;
      el('run-capture').disabled = state.busy || saving || !prepared;
      el('capture-cid').disabled = saving;
    }
    if (loadReplaySource) {
      const valid = replaySource && isReplayCurrent(replaySource);
      el('load-replay').disabled = state.busy || saving;
      el('prepare-replay').disabled = state.busy || saving || !valid;
      el('run-replay').disabled = state.busy || saving || !valid || !replayHandle;
    }
    if (saveEvidence) el('save-evidence').disabled = state.busy || saving || !state.result || state.imported ||
      (state.result === replayResult && !isReplayCurrent(replayResultSource));
  }
  function render() {
    const { result, imported, alternatives, selection } = controller.state;
    const select = el('alternative'); select.replaceChildren();
    alternatives.forEach((_, index) => {
      const option = document.createElement('option'); option.value = String(index);
      option.textContent = index === 0 ? 'Baseline' : 'Latest comparison'; select.append(option);
    });
    select.value = String(selection);
    el('comparison').textContent = alternatives.length ? JSON.stringify(inspectChainDComparison(alternatives), null, 2)
      : 'No native alternatives retained.';
    if (!result) { controls(); return; }
    const view = inspectChainD(result);
    el('identity').textContent = (imported ? 'Imported, untrusted' : 'Native result') + ' · ' + view.source.id + ' · ' + view.source.sha256;
    el('source').textContent = JSON.stringify({ source: view.source, sites: view.sites, parameters: view.parameters,
      ...(view.capture ? { capture: view.capture, geometry: view.geometry } : {}) }, null, 2);
    el('mapping').textContent = JSON.stringify({ mapping: view.mapping, edges: view.edges }, null, 2);
    const modelStep = view.steps.find(step => step.id === 'gnm');
    el('metrics').textContent = view.model ? JSON.stringify(view.model.metrics, null, 2)
      : modelStep?.code === 'GNM_DEGENERATE_MODE_BOUNDARY'
        ? 'Model withheld. The selected modes would split a degenerate eigenvalue group. Choose a complete group.'
        : 'Model withheld. Inspect step outcomes.';
    const steps = el('steps'); steps.replaceChildren();
    for (const step of view.steps) {
      const item = document.createElement('li'), title = document.createElement('p'), detail = document.createElement('pre');
      title.textContent = step.id + ' · ' + step.status + (step.code ? ' · ' + step.code : '');
      detail.textContent = JSON.stringify({ artifactSHA256: step.artifactSHA256, receipt: step.receipt }, null, 2);
      item.append(title, detail); steps.append(item);
    }
    controls();
  }
  const presets = { path: ['line',2,2], complete: ['line',2.01,2], split: ['line',2.01,1],
    disconnected: ['line',1,2], overlap: ['coincident',3,2] };
  for (const [name, [fixture, cutoff, modes]] of Object.entries(presets)) on(name, () => {
    el('fixture').value = fixture; el('sites').value = 'C,B,A'; el('cutoff').value = cutoff; el('modes').value = modes;
  });
  async function operation(action, success, acquired = false, replay = false, field = null) {
    const token = ++generation;
    inspecting = field; if (field) feedback[field].clear();
    if (acquired) activeAcquired = token;
    if (replay) replayActive = token;
    const pending = action(); controls(); status('Working locally.');
    try { if (await pending && current(token)) { render(); status(success); } }
    catch (error) { if (current(token)) {
      if (field) feedback[field].show(error instanceof SyntaxError ? { code: 'VALIDATION_FAILED' } : error);
      status('Operation rejected: ' + error.message);
    } }
    finally { if (activeAcquired === token) activeAcquired = null;
      if (replayActive === token) replayActive = null; if (current(token)) { inspecting = null; controls(); } }
  }
  on('run', () => operation(() => controller.run(el('fixture').value,
    el('sites').value.split(',').map(id => id.trim()), el('cutoff').valueAsNumber, el('modes').valueAsNumber), 'Result retained. Inspect step outcomes.'));
  on('compare', () => operation(() => controller.compare(el('cutoff').valueAsNumber, el('modes').valueAsNumber),
    'Comparison completed. Inspect retained outcomes.', controller.state.result?.inputs.record.source.representation === 'retained-pubchem-sdf@1'));
  el('alternative').addEventListener('change', () => {
    try { controller.selectAlternative(Number(el('alternative').value)); render(); status('Selected retained alternative.'); }
    catch (error) { status('Selection rejected: ' + error.message); }
  }, { signal: listeners.signal });
  on('cancel', () => { inspecting = null; ++generation; activeAcquired = null; controller.cancel(); controls(); status('Pending operation superseded. Prior result retained.'); });
  function invalidateCapture() {
    ++sourceGeneration; prepared = null;
    if (activeAcquired !== null) {
      activeAcquired = null; ++generation; controller.cancel();
      status('Acquired operation superseded. Prior result retained.');
    }
    if (getCapture) el('capture-status').textContent = 'No retained capture prepared.';
    controls();
  }
  function setCaptureOptions(cids) {
    if (!getCapture || disposed) return;
    invalidateCapture();
    const select = el('capture-cid'); select.replaceChildren();
    for (const cid of cids) {
      const option = document.createElement('option'); option.value = cid; option.textContent = 'CID ' + cid; select.append(option);
    }
    controls();
  }
  if (getCapture) {
    el('capture-cid').addEventListener('change', invalidateCapture, { signal: listeners.signal });
    on('prepare-capture', async () => {
      invalidateCapture();
      const token = sourceGeneration, cid = el('capture-cid').value;
      el('capture-status').textContent = 'Preparing selected CID ' + cid + '.';
      try {
        const handle = await prepareChainDAcquisition(getCapture(cid));
        if (disposed || token !== sourceGeneration || el('capture-cid').value !== cid) return;
        prepared = handle;
        el('sites').value = handle.record.sites.map(site => site.id).join(',');
        el('modes').value = Math.min(2, handle.record.sites.length - 1);
        el('capture-status').textContent = 'Prepared CID ' + cid + ' · SDF text SHA-256 ' + handle.record.capture.sha256 +
          ' · geometry SHA-256 ' + handle.record.geometry.source.sha256;
      } catch (error) {
        if (!disposed && token === sourceGeneration) el('capture-status').textContent = 'Preparation rejected: ' + error.message;
      } finally { if (!disposed && token === sourceGeneration) controls(); }
    });
    on('run-capture', () => {
      if (!prepared) return;
      const handle = prepared;
      return operation(() => controller.runAcquired(handle, el('sites').value.split(',').map(id => id.trim()),
        el('cutoff').valueAsNumber, el('modes').valueAsNumber), 'Result retained. Inspect step outcomes.', true);
    });
  }
  function invalidateReplaySource() {
    if (!loadReplaySource || disposed) return;
    ++replayGeneration; replaySource = null; replayHandle = null;
    if (replayActive !== null) {
      replayActive = null; activeAcquired = null; ++generation; controller.cancel();
      status('Saved-source operation superseded. Prior result retained.');
    }
    el('replay-status').textContent = 'No saved capture selected.';
    el('replay-comparison').textContent = 'No new calculation compared.';
    controls();
  }
  if (loadReplaySource) {
    on('load-replay', async () => {
      invalidateReplaySource();
      const token = replayGeneration;
      el('replay-status').textContent = 'Checking selected saved evidence.';
      try {
        const source = await loadReplaySource();
        if (disposed || token !== replayGeneration || !isReplayCurrent(source)) return;
        replaySource = source;
        el('replay-status').textContent = 'Saved CID ' + source.capture.cid + ' · SDF SHA-256 ' + source.capture.sha256 +
          ' · claimed retrieval ' + source.capture.retrievedAt + ' · claimed rights ' + source.capture.rights +
          ' · ' + source.capture.sourceUrl + ' · original selection ' + JSON.stringify(source.old.selection) +
          ' · source and rights unverified. Prepare explicitly.';
      } catch (error) {
        if (!disposed && token === replayGeneration) el('replay-status').textContent = 'Selection rejected: ' + error.message;
      } finally { if (!disposed && token === replayGeneration) controls(); }
    });
    on('prepare-replay', async () => {
      const source = replaySource, token = ++replayGeneration;
      replayHandle = null;
      try {
        if (!source || !isReplayCurrent(source)) throw new Error('Saved source changed.');
        el('replay-status').textContent = 'Preparing copied capture data.';
        const handle = await prepareReplay(source);
        if (disposed || token !== replayGeneration || !isReplayCurrent(source)) return;
        replayHandle = handle;
        el('replay-status').textContent = 'Fresh capture prepared for CID ' + source.capture.cid + '. Run separately.';
      } catch (error) {
        if (!disposed && token === replayGeneration) el('replay-status').textContent = 'Preparation rejected: ' + error.message;
      } finally { if (!disposed && token === replayGeneration) controls(); }
    });
    on('run-replay', () => {
      const source = replaySource, handle = replayHandle;
      if (!source || !handle || !isReplayCurrent(source)) return;
      const p = source.old.selection;
      return operation(async () => {
        let comparison;
        const accepted = await controller.runAcquired(handle, p.siteIds, p.cutoffAngstrom, p.modeCount,
          () => !disposed && replaySource === source && isReplayCurrent(source),
          async result => { comparison = await compareReplay(source, result); });
        if (!accepted) return false;
        replayResult = controller.state.result; replayResultSource = source;
        el('replay-comparison').textContent = JSON.stringify(comparison, null, 2);
        return true;
      }, 'New native result retained. Inspect comparison and save explicitly.', true, true);
    });
  }
  on('reopen', () => operation(async () => {
    const accepted = await controller.reopen(el('project').value);
    if (accepted && !disposed) invalidateCapture();
    return accepted;
  }, 'Imported evidence inspected. It remains untrusted.', false, false, 'project'));
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || !controller.state.result || controller.state.imported || saving) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const getPortable = async () => {
        const text = await controller.export();
        if (!text || !current(token)) throw new Error('Study changed before save.');
        return text;
      };
      const message = controller.state.result === replayResult
        ? await saveReplayEvidence(replayResultSource, () => {
          if (!current(token) || controller.state.imported || controller.state.result !== replayResult)
            throw new Error('Study changed before save.');
          return replayResult;
        })
        : saveNativeEvidence && controller.state.result.inputs.record.source.representation === 'retained-pubchem-sdf@1'
          ? await saveNativeEvidence(() => {
            if (!current(token) || controller.state.imported) throw new Error('Study changed before save.');
            return controller.state.result;
          })
          : await saveEvidence('chain-d', getPortable);
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('export', async () => {
    const token = ++generation;
    try { const text = await controller.export(); if (text !== null && current(token)) {
      el('project').value = text; status('Project JSON ready to copy.'); } }
    catch (error) { if (current(token)) status('Export rejected: ' + error.message); }
  });
  controls();
  return { setCaptureOptions, invalidateReplaySource, dispose() {
    if (disposed) return;
    disposed = true; ++generation; ++sourceGeneration; disposeExact?.(); controller.cancel(); listeners.abort(); root.remove();
  } };
}
