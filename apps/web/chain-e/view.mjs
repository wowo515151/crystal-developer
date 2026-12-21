import { ChainEController, inspectChainE, inspectChainEComparison } from '../../../packages/chains/src/chain-e-controller.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';

/** Mount an independent declared-fixture view. Each caller supplies a unique ID prefix. */
export function mountChainE(container, { prefix = '', saveEvidence, saveNativeE, externalSource,
  loadReplaySource, isReplayCurrent, prepareReplay, compareReplay, saveReplayEvidence } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-e-view';
  root.innerHTML = `
    <p>Plane geometry uses declared source cells and sites. It does not establish diffraction intensity or material identity. Reciprocal vectors use inverse angstroms without 2π.</p>
    ${externalSource ? `<fieldset><legend>Retained NOMAD source</legend>
      <p>Search and load are explicit. Only matching source-declared CC BY 4.0 public-entry representations can be retained. Rights are not independently verified. Retention stores normalized XYZ and metadata, not the original provider response. The adapter uses six decimals where exact and otherwise preserves the parsed number.</p>
      <label>Exact formula or entry ID <input ${part('nomad-query')} maxlength="120" value="ZnO"></label>
      <button ${part('nomad-search')} type="button">Search NOMAD</button>
      <label>Search result <select ${part('nomad-results')}></select></label>
      <button ${part('nomad-load')} type="button" disabled>Load selected entry</button>
      <button ${part('nomad-save')} type="button" disabled>Retain source in project</button>
      <pre ${part('nomad-preview')}></pre>
      <button ${part('nomad-refresh')} type="button">List saved sources</button>
      <label>Saved source <select ${part('nomad-saved')}></select></label>
      <button ${part('nomad-run')} type="button" disabled>Run selected saved source</button>
      <p ${part('nomad-status')} role="status" aria-live="polite">No provider request has been made.</p>
    </fieldset>` : ''}
    ${loadReplaySource ? `<fieldset><legend>New study from saved E source</legend>
      <p>Inspect saved evidence in the project panel and select a retained external E record. The source and rights remain unverified.</p>
      <button ${part('load-replay')} type="button">Select saved E source</button>
      <button ${part('prepare-replay')} type="button" disabled>Prepare selected E source</button>
      <button ${part('run-replay')} type="button" disabled>Run new study with original definition</button>
      <p ${part('replay-status')} role="status">No saved source selected.</p>
      <pre ${part('replay-comparison')}>No new calculation compared.</pre>
    </fieldset>` : ''}
    <fieldset><legend>Chain inputs</legend>
      <label>Declared cell <select ${part('fixture')}>
        <option value="cubic">Cubic · 4 Å</option><option value="orthorhombic">Orthorhombic · 2 × 3 × 6 Å</option>
      </select></label>
      <div class="indices">
        <label>h <input ${part('h')} type="number" min="-20" max="20" step="1" value="1"></label>
        <label>k <input ${part('k')} type="number" min="-20" max="20" step="1" value="0"></label>
        <label>l <input ${part('l')} type="number" min="-20" max="20" step="1" value="0"></label>
      </div>
      <p>Use primitive integer Miller indices. The retained result remains unchanged until you run again.</p>
      <button ${part('run')} type="button">Run native chain</button>
      <button ${part('cancel')} type="button" disabled>Cancel pending run</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Ready for a declared fixture.</p>
    <h3>Retained result</h3><p ${part('identity')}>No result yet.</p>
    <h4>Original source and lattice</h4><pre ${part('source')}></pre>
    <h4>Fractional site mapping</h4><pre ${part('mapping')}></pre>
    <h4>Plane geometry</h4><pre ${part('plane')}></pre>
    <h4>Ordered steps and receipts</h4><ol ${part('steps')}></ol>
    <fieldset><legend>Compare retained planes</legend>
      <p>Run a different HKL from the inputs above against the first retained source. Up to two alternatives are kept in memory. Select one to inspect, save or export its individual project. No physical ranking is implied.</p>
      <button ${part('compare')} type="button" disabled>Compare entered HKL</button>
      <label>Selected alternative <select ${part('alternative')} disabled></select></label>
      <pre ${part('comparison')}>No native alternatives retained.</pre>
    </fieldset>
    <h3>Portable evidence</h3>
    <p>Results live in memory. Copy the JSON to retain it. Reopening checks content and lineage without running the chain or granting native authority.</p>
    <label>Project JSON <textarea ${part('package')} rows="8" spellcheck="false"></textarea></label><span data-feedback-for="package"></span>
    <button ${part('export')} type="button" disabled>Export to text</button>
    <button ${part('reopen')} type="button">Inspect pasted project</button>`;
  container.replaceChildren(root);
  const element = name => root.querySelector(`[data-part="${name}"]`);
  const controller = new ChainEController(), listeners = new AbortController();
  let disposed = false, generation = 0, saving = false, inspecting = null;
  let replayGeneration = 0, replaySource = null, replayHandle = null, replayActive = null;
  let replayResult = null, replayResultSource = null;
  let sourceGeneration = 0, sourceBusy = false, sourceOperation = null, searchId = '', captureId = '', sourceContext = '', requestAbort, savedSources = [];
  const current = token => !disposed && token === generation;
  const status = message => { element('status').textContent = message; };
  const feedback = Object.fromEntries(["package"].map(field => [field,
    bindProjectFeedback(element(field), root.querySelector('[data-feedback-for="' + field + '"]'), listeners.signal, () => {
      if (inspecting !== field) return;
      ++generation; inspecting = null; controller.cancel(); controls();
      status('Project text changed. Pending inspection cancelled. Prior result retained.');
    })]));
  const on = (name, handler) => element(name).addEventListener('click', handler, { signal: listeners.signal });
  function controls() {
    const { busy, result, imported, canCompare, alternatives } = controller.state;
    for (const id of ['fixture','h','k','l','run','reopen']) element(id).disabled = busy || saving || sourceBusy;
    element('cancel').disabled = !busy && !['search','load','run'].includes(sourceOperation);
    element('export').disabled = busy || saving || sourceBusy || !result;
    element('compare').disabled = busy || saving || sourceBusy || !canCompare;
    element('alternative').disabled = busy || saving || sourceBusy || alternatives.length < 2;
    if (saveEvidence) element('save-evidence').disabled = busy || saving || sourceBusy || !result || imported;
    if (loadReplaySource) {
      const valid = replaySource && isReplayCurrent(replaySource);
      element('load-replay').disabled = busy || saving || sourceBusy;
      element('prepare-replay').disabled = busy || saving || sourceBusy || !valid;
      element('run-replay').disabled = busy || saving || sourceBusy || !valid || !replayHandle;
      if (saveEvidence && result === replayResult && !isReplayCurrent(replayResultSource)) element('save-evidence').disabled = true;
    }
    if (externalSource) {
      for (const id of ['nomad-query','nomad-search','nomad-results','nomad-refresh','nomad-saved']) element(id).disabled = sourceBusy || busy || saving;
      element('nomad-load').disabled = sourceBusy || busy || saving || !searchId || !element('nomad-results').value;
      element('nomad-save').disabled = sourceBusy || busy || saving || !captureId;
      element('nomad-run').disabled = sourceBusy || busy || saving || !savedSources.some(row => row.id === element('nomad-saved').value && !row.unavailableReason);
    }
  }
  function render() {
    const { result, imported, alternatives, selection } = controller.state;
    const select = element('alternative'); select.replaceChildren();
    alternatives.forEach((_, index) => {
      const option = document.createElement('option'); option.value = String(index); option.textContent = 'Alternative ' + (index + 1); select.append(option);
    });
    select.value = String(selection);
    element('comparison').textContent = alternatives.length ? JSON.stringify(inspectChainEComparison(alternatives), null, 2)
      : 'No native alternatives retained.';
    if (!result) { controls(); return; }
    const view = inspectChainE(result);
    element('identity').textContent = (imported ? 'Imported, integrity checked only' : 'Native result') +
      ' · ' + view.source.id + ' · source SHA-256 ' + view.source.sha256;
    element('source').textContent = JSON.stringify({ source: view.source, frame: view.frame, record: view.original,
      ...(view.externalReference ? { retainedSource: view.externalReference } : {}) }, null, 2);
    element('mapping').textContent = view.geometry ? JSON.stringify({ periodicAxes: view.geometry.periodicAxes,
      units: view.geometry.lengthUnits, lattice: view.geometry.latticeVectorsAngstrom,
      sites: view.geometry.fractionalSites, mapping: view.geometry.siteMapping }, null, 2) : 'Geometry unavailable.';
    element('plane').textContent = view.plane ? JSON.stringify(view.plane, null, 2) : 'Plane unavailable.';
    const steps = element('steps'); steps.replaceChildren();
    for (const step of view.steps) {
      const li = document.createElement('li'), title = document.createElement('p'), detail = document.createElement('pre');
      title.textContent = step.id + ' · ' + step.operator + ' · ' + step.status;
      detail.textContent = JSON.stringify({ binding: step.binding, parameters: step.parameters, receipt: step.receipt,
        artifactSHA256: step.artifactSHA256, code: step.code }, null, 2);
      li.append(title, detail); steps.append(li);
    }
    controls();
  }
  on('run', async () => {
    const indices = ['h','k','l'].map(id => element(id).valueAsNumber);
    if (!indices.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 20)) { status('Enter integer indices within ±20.'); return; }
    const token = ++generation, pending = controller.run(element('fixture').value, indices);
    controls(); status('Running native chain.');
    try { if (await pending && current(token)) { render(); status('Native chain completed. Inspect retained step statuses.'); } }
    catch (error) { if (current(token)) status('Run rejected: ' + error.message); }
    finally { if (current(token)) controls(); }
  });
  on('compare', async () => {
    const indices = ['h','k','l'].map(id => element(id).valueAsNumber);
    if (!indices.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 20)) { status('Enter integer indices within ±20.'); return; }
    const token = ++generation;
    try {
      const pending = controller.compare(indices); controls(); status('Comparing retained source.');
      if (await pending && current(token)) { render(); status('Comparison completed. Inspect each retained outcome.'); }
    } catch (error) { if (current(token)) status('Comparison rejected: ' + error.message); }
    finally { if (current(token)) controls(); }
  });
  element('alternative').addEventListener('change', () => {
    try { controller.selectAlternative(Number(element('alternative').value)); render(); status('Selected retained alternative.'); }
    catch (error) { status('Selection rejected: ' + error.message); }
  }, { signal: listeners.signal });
  on('cancel', () => {
    inspecting = null; ++generation;
    if (['search','load','run'].includes(sourceOperation)) {
      ++sourceGeneration; requestAbort?.abort(); requestAbort = undefined;
      if (sourceOperation === 'search') { searchId = ''; element('nomad-results').replaceChildren(); }
      if (sourceOperation !== 'run') { captureId = ''; element('nomad-preview').textContent = ''; }
      sourceBusy = false; sourceOperation = null;
      element('nomad-status').textContent = 'Pending source operation superseded. Prior result retained.';
    }
    controller.cancel(); controls(); status('Pending operation superseded. Prior result retained.');
  });
  function resetSources() {
    // A project append may already have committed. Retain ownership until its readback settles.
    const savingSource = sourceOperation === 'save';
    if (!savingSource) {
      if (sourceBusy && controller.state.busy) controller.cancel();
      ++sourceGeneration; requestAbort?.abort(); requestAbort = undefined;
      sourceBusy = false; sourceOperation = null;
    }
    searchId = ''; captureId = ''; savedSources = []; element('nomad-preview').textContent = '';
    element('nomad-results').replaceChildren(); element('nomad-saved').replaceChildren();
    element('nomad-status').textContent = savingSource
      ? 'A source save is still settling for the previous project. Inspect its saved references after completion.'
      : 'Project source selection cleared. List saved sources or search explicitly.';
    controls();
  }
  function refreshExternal() {
    if (!externalSource || disposed) return;
    const next = externalSource.context();
    if (next !== sourceContext) { sourceContext = next; resetSources(); }
  }
  if (externalSource) {
    sourceContext = externalSource.context();
    const sourceStatus = message => { element('nomad-status').textContent = message; };
    const setOptions = (name, values, label) => {
      const select = element(name); select.replaceChildren();
      for (const value of values) { const option = document.createElement('option'); option.value = value.id; option.textContent = label(value); select.append(option); }
    };
    const setSaved = values => {
      savedSources = values;
      setOptions('nomad-saved', values, row => row.providerRecordId + ' · ' + row.recordSHA256 + (row.unavailableReason ? ' · unavailable for E' : ''));
    };
    async function sourceAction(operation, action, { allowRevisionChange = false } = {}) {
      if (sourceBusy || controller.state.busy || saving) return;
      const token = ++sourceGeneration, context = externalSource.context();
      requestAbort?.abort(); requestAbort = new AbortController(); sourceBusy = true; sourceOperation = operation; controls();
      const valid = () => !disposed && token === sourceGeneration && (allowRevisionChange || externalSource.context() === context);
      try { await action(requestAbort.signal, valid); }
      catch (error) { if (valid()) sourceStatus('Source operation rejected: ' + error.message); }
      finally { if (token === sourceGeneration && !disposed) { sourceBusy = false; sourceOperation = null; requestAbort = undefined; controls(); } }
    }
    on('nomad-search', () => void sourceAction('search', async (signal, valid) => {
      searchId = ''; captureId = ''; element('nomad-preview').textContent = ''; setOptions('nomad-results', [], () => '');
      sourceStatus('Searching NOMAD.');
      const found = await externalSource.search(element('nomad-query').value, signal);
      if (!valid()) return;
      searchId = found.searchId; setOptions('nomad-results', found.results, row => row.id + ' · ' + row.title);
      sourceStatus(found.results.length + ' source entries returned. Select and load an entry.');
    }));
    on('nomad-load', () => void sourceAction('load', async (signal, valid) => {
      captureId = ''; element('nomad-preview').textContent = ''; sourceStatus('Loading selected public entry.');
      const loaded = await externalSource.load(searchId, element('nomad-results').value, signal);
      if (!valid()) return;
      if (loaded.licenseEligible === true) captureId = loaded.captureId;
      element('nomad-preview').textContent = JSON.stringify(loaded.record, null, 2);
      sourceStatus(loaded.rightsMessage);
    }));
    element('nomad-results').addEventListener('change', () => { captureId = ''; element('nomad-preview').textContent = ''; sourceStatus('Load the selected entry before retaining it.'); controls(); }, { signal: listeners.signal });
    element('nomad-saved').addEventListener('change', () => {
      const selected = savedSources.find(row => row.id === element('nomad-saved').value);
      sourceStatus(selected?.unavailableReason || 'Saved source selected. Run explicitly to use it.'); controls();
    }, { signal: listeners.signal });
    on('nomad-save', () => void sourceAction('save', async (_signal, valid) => {
      const saved = await externalSource.save(captureId);
      if (!valid() || externalSource.context() !== saved.context) throw new Error('Project changed during retention. Inspect the saved references.');
      sourceContext = externalSource.context(); searchId = ''; captureId = ''; setOptions('nomad-results', [], () => '');
      const read = await externalSource.list();
      if (!valid() || externalSource.context() !== saved.context) throw new Error('Project changed during readback. Inspect the saved references.');
      setSaved(read.references);
      element('nomad-saved').value = saved.id;
      sourceStatus('Source ' + (saved.created ? 'retained' : 'confirmed') + '. Select Run selected saved source explicitly.');
    }, { allowRevisionChange: true }));
    on('nomad-refresh', () => void sourceAction('list', async (_signal, valid) => {
      const read = await externalSource.list(); if (!valid()) return;
      setSaved(read.references);
      sourceStatus(read.references.length + ' validated saved references; ' + read.issues + ' invalid references preserved. ' + (read.references[0]?.unavailableReason || ''));
    }));
    on('nomad-run', () => void sourceAction('run', async (_signal, valid) => {
      const indices = ['h','k','l'].map(id => element(id).valueAsNumber);
      if (!indices.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 20)) throw new Error('Enter integer indices within ±20.');
      const selected = await externalSource.select(element('nomad-saved').value); if (!valid()) return;
      sourceStatus('Running selected retained source.');
      const pending = controller.runExternal(selected.record, selected.projectId, indices); controls();
      if (await pending && valid()) {
        render(); status('Native chain completed. Inspect retained step statuses.'); sourceStatus('Selected retained source used without a provider request.');
      }
    }));
  }
  function invalidateReplaySource() {
    if (!loadReplaySource || disposed) return;
    ++replayGeneration; replaySource = null; replayHandle = null;
    if (replayActive !== null) {
      replayActive = null; ++generation; controller.cancel();
      status('Saved-source operation superseded. Prior result retained.');
    }
    element('replay-status').textContent = 'No saved source selected.';
    element('replay-comparison').textContent = 'No new calculation compared.';
    controls();
  }
  if (loadReplaySource) {
    on('load-replay', async () => {
      invalidateReplaySource();
      const token = replayGeneration;
      element('replay-status').textContent = 'Checking selected saved E evidence.';
      try {
        const source = await loadReplaySource();
        if (disposed || token !== replayGeneration || !isReplayCurrent(source)) return;
        replaySource = source;
        element('replay-status').textContent = 'Saved source ' + source.old.source.id + ' · reference SHA-256 ' +
          source.old.referenceSHA256 + ' · HKL ' + JSON.stringify(source.old.hkl) + ' · source and rights unverified. Prepare explicitly.';
      } catch (error) {
        if (!disposed && token === replayGeneration) element('replay-status').textContent = 'Selection rejected: ' + error.message;
      } finally { if (!disposed && token === replayGeneration) controls(); }
    });
    on('prepare-replay', async () => {
      const source = replaySource, token = ++replayGeneration;
      replayHandle = null; controls();
      try {
        if (!source || !isReplayCurrent(source)) throw new Error('Saved source changed.');
        element('replay-status').textContent = 'Validating the project-owned source.';
        const handle = await prepareReplay(source);
        if (disposed || token !== replayGeneration || !isReplayCurrent(source)) return;
        replayHandle = handle;
        element('replay-status').textContent = 'Fresh native input prepared. Run separately with the saved definition.';
      } catch (error) {
        if (!disposed && token === replayGeneration) element('replay-status').textContent = 'Preparation rejected: ' + error.message;
      } finally { if (!disposed && token === replayGeneration) controls(); }
    });
    on('run-replay', async () => {
      const source = replaySource, handle = replayHandle;
      if (!source || !handle || !isReplayCurrent(source)) return;
      const token = ++generation; replayActive = token;
      let comparison;
      const pending = controller.runPreparedExternal(handle, source.definition,
        () => !disposed && replaySource === source && isReplayCurrent(source),
        async result => { comparison = await compareReplay(source, result); });
      controls(); status('Running new study from the retained source.');
      try {
        if (await pending && current(token) && replaySource === source && isReplayCurrent(source)) {
          replayResult = controller.state.result; replayResultSource = source;
          element('replay-comparison').textContent = JSON.stringify(comparison, null, 2);
          render(); status('New native result compared. Save explicitly.');
        }
      } catch (error) { if (current(token)) status('Recalculation rejected: ' + error.message); }
      finally { if (replayActive === token) replayActive = null; if (current(token)) controls(); }
    });
  }
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || !controller.state.result || controller.state.imported || saving) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const getPortable = async () => {
        const text = await controller.export();
        if (!text || !current(token)) throw new Error('Study changed before save.');
        return text;
      };
      const getNative = () => {
        if (!current(token) || controller.state.imported || !controller.state.result)
          throw new Error('Study changed before save.');
        return controller.state.result;
      };
      const message = controller.state.result === replayResult
        ? await saveReplayEvidence(replayResultSource, () => {
          if (!current(token) || controller.state.imported || controller.state.result !== replayResult)
            throw new Error('Study changed before save.');
          return replayResult;
        }) : saveNativeE && controller.state.result.inputs.record.source.representation === 'retained-nomad-normalized-xyz@1'
          ? await saveNativeE(getNative) : await saveEvidence('chain-e', getPortable);
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('export', async () => {
    const token = ++generation;
    try { const text = await controller.export(); if (text !== null && current(token)) {
      element('package').value = text; status('Portable JSON ready in the text field.'); } }
    catch (error) { if (current(token)) status('Export rejected: ' + error.message); }
  });
  on('reopen', async () => {
    invalidateReplaySource();
    inspecting = 'package'; feedback.package.clear();
    const token = ++generation, pending = controller.reopen(element('package').value);
    controls(); status('Inspecting portable evidence.');
    try { if (await pending && current(token)) { render(); status('Integrity checked. Imported evidence remains unverified.'); } }
    catch (error) { if (current(token)) { feedback.package.show(error); status('Package rejected: ' + error.message); } }
    finally { if (current(token)) { inspecting = null; controls(); } }
  });
  return { refreshExternal, invalidateReplaySource, dispose() {
    if (disposed) return;
    disposed = true; ++generation; ++sourceGeneration; requestAbort?.abort(); controller.cancel(); listeners.abort(); externalSource?.dispose(); root.remove();
  } };
}
