import { bindProjectFeedback } from '../project-feedback.mjs';
import { ChainAGraphController } from '../../../packages/chains/src/chain-a-graph-controller.ts';
import { executeBrowserChainAGraph } from '../../../packages/runner/src/browser-histogram-host.mjs';
import { graphInspectionLines } from '../../../packages/chains/src/graph-study-observation.ts';

/** Shared view of the fixed two-branch graph. Each mount owns its controller. */
export function mountChainAGraph(container, { prefix = '', saveEvidence } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid graph view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-a-graph-view';
  root.innerHTML = `
    <p>Two declared synthetic finite-point branches collect histogram references. No aggregate score or ranking is produced. Scientific qualification is zero.</p>
    <label>Declared fixture <select ${part('preset')}>
      <option value="triangles">Two valid triangles</option>
      <option value="range-failure">Right branch outside operator range</option>
      <option value="invalid-port">Duplicate join port</option>
    </select></label>
    <button ${part('run')} type="button">Run graph</button>
    <button ${part('cancel')} type="button" disabled>Cancel</button>
    ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
    <p ${part('status')} role="status" aria-live="polite">Ready.</p>
    <section ${part('progress')} hidden>
      <h3>Node outcomes in graph order</h3>
      <ol ${part('rows')}></ol>
      <details><summary>Inspect this attempt</summary>
        <p>Checked locally for this attempt. These hashes record identity only and grant no restart or reuse permission.</p>
        <pre ${part('receipt')}></pre>
      </details>
    </section>
    <h3>Graph and source bindings</h3><pre ${part('identity')}>No graph retained.</pre>
    <label>Inspect retained node <select ${part('selection')} disabled></select></label>
    <pre ${part('selected')}></pre>
    <h3>Reference collection</h3><pre ${part('collection')}>No collection retained.</pre>
    <fieldset><legend>Portable graph evidence</legend>
      <p>Inspection checks bindings without executing operators. Imported evidence remains untrusted.</p>
      <label>Package JSON <textarea ${part('package')} rows="8" maxlength="8388608" spellcheck="false"></textarea></label>
      <p data-part="package-feedback"></p>
      <button ${part('export')} type="button" disabled>Export to text</button>
      <button ${part('reopen')} type="button">Inspect package</button>
    </fieldset>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`);
  const listeners = new AbortController();
  const controller = new ChainAGraphController((definition, inputs, signal) =>
    executeBrowserChainAGraph(definition, inputs, signal, true));
  let disposed = false, generation = 0, saving = false, reopening = false;
  const current = token => !disposed && token === generation;
  const status = message => { el('status').textContent = message; };
  const on = (name, event, handler) => el(name).addEventListener(event, handler, { signal: listeners.signal });
  function controls() {
    const { busy, evidence } = controller.state;
    el('run').disabled = busy || saving; el('preset').disabled = busy || saving;
    el('cancel').disabled = !busy; el('selection').disabled = busy || saving || !evidence;
    el('export').disabled = busy || saving || !evidence; el('reopen').disabled = busy || saving;
    el('package').disabled = (busy && !reopening) || saving;
    if (saveEvidence) el('save-evidence').disabled = busy || saving || !evidence || evidence.imported;
  }
  function showSelection() {
    const evidence = controller.state.evidence;
    if (!evidence) return;
    const node = evidence.result.results.find(item => item.id === evidence.selection.node);
    const definition = evidence.result.definition.nodes.find(item => item.id === node.id);
    el('selected').textContent = JSON.stringify({ trust: evidence.imported ? 'integrity-checked-untrusted' : 'native',
      selection: evidence.selection, definition, outcome: node }, null, 2);
  }
  function render() {
    const { evidence, inspection } = controller.state;
    el('progress').hidden = !inspection;
    el('rows').replaceChildren();
    el('receipt').textContent = '';
    if (inspection) {
      const summary = graphInspectionLines(inspection);
      el('receipt').textContent = summary.details;
      for (const line of summary.rows) {
        const item = document.createElement('li');
        item.textContent = line;
        el('rows').append(item);
      }
    }
    if (!evidence) {
      el('selection').replaceChildren(); el('selected').textContent = '';
      el('identity').textContent = 'No graph available for export.';
      el('collection').textContent = 'Collection withheld.';
      controls(); return;
    }
    const result = evidence.result;
    el('identity').textContent = JSON.stringify({ trust: evidence.imported ? 'integrity-checked-untrusted' : 'native',
      definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256,
      definition: result.definition, inputs: result.inputs,
      outcomes: result.results.map(({ id, status, code, artifact, receipt }) =>
        ({ id, status, code, artifactSHA256: artifact?.sha256, receipt })) }, null, 2);
    const select = el('selection'); select.replaceChildren();
    for (const node of result.results) {
      const option = document.createElement('option'); option.value = node.id;
      option.textContent = node.id + ' · ' + node.status; select.append(option);
    }
    select.value = evidence.selection.node; showSelection();
    const collection = result.results.find(node =>
      result.definition.nodes.find(def => def.id === node.id)?.operator === 'collect-pair-distance-references@1');
    el('collection').textContent = collection?.artifact ? JSON.stringify(collection.artifact.value, null, 2)
      : 'Collection withheld · ' + (collection?.code ?? 'unavailable');
    controls();
  }
  const feedback = bindProjectFeedback(el('package'), el('package-feedback'), listeners.signal, () => {
    if (!reopening) return;
    ++generation; reopening = false; controller.cancel(); controls();
    status('Inspection superseded. Prior evidence is unchanged.');
  });
  on('selection', 'change', () => { controller.select(el('selection').value); showSelection(); });
  on('run', 'click', async () => {
    const token = ++generation, pending = controller.run(el('preset').value);
    controls(); status('Running declared graph.');
    try {
      if (await pending && current(token)) {
        render();
        status(controller.state.evidence ? 'Graph outcomes retained.' : 'Cancelled. Completed rows remain visible. Outputs withheld.');
      }
    } catch (error) { if (current(token)) status('Graph rejected: ' + error.message); }
    finally { if (current(token)) controls(); }
  });
  on('cancel', 'click', () => {
    if (reopening) { ++generation; reopening = false; }
    controller.cancel(); controls();
    status(controller.state.busy ? 'Cancellation requested. Waiting for bounded outcomes.'
      : 'Inspection superseded. Prior evidence is unchanged.');
  });
  on('export', 'click', async () => {
    const token = ++generation; saving = true; controls();
    try {
      const text = await controller.export();
      if (text !== null && current(token)) { el('package').value = text; feedback.clear(); status('Graph package ready in text.'); }
    } catch (error) { if (current(token)) status('Export rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('reopen', 'click', async () => {
    const token = ++generation; reopening = true; feedback.clear();
    const pending = controller.reopen(el('package').value);
    controls(); status('Inspecting graph package.');
    try {
      if (await pending && current(token)) { render(); status('Graph package checked. Imported evidence remains untrusted.'); }
    } catch (error) {
      if (current(token)) {
        const invalid = error instanceof SyntaxError || ['Invalid graph package.', 'Graph package hash mismatch.',
          'Graph selection binding mismatch.', 'Graph package exceeds the byte limit.'].includes(error?.message);
        const code = error?.message === 'Graph package exceeds the byte limit.' ? 'RESOURCE_LIMIT'
          : error?.message === 'Graph package hash mismatch.' || error?.message === 'Graph selection binding mismatch.'
            ? 'DATA_CORRUPT' : 'VALIDATION_FAILED';
        if (invalid) feedback.show({ code });
        status(invalid ? 'Package rejected: check the graph package text.' : 'Package inspection unavailable.');
      }
    } finally { if (current(token)) { reopening = false; controls(); } }
  });
  if (saveEvidence) on('save-evidence', 'click', async () => {
    const { busy, evidence } = controller.state;
    if (busy || saving || !evidence || evidence.imported) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-a-graph', async () => {
        const text = await controller.export();
        if (!text || !current(token)) throw Error('Graph changed before save.');
        return text;
      });
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  controls();
  return { dispose() {
    if (disposed) return;
    disposed = true; ++generation; controller.dispose(); listeners.abort(); root.remove();
  } };
}
