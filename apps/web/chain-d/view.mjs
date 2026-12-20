import { ChainDController, inspectChainD, inspectChainDComparison } from '../../../packages/chains/src/chain-d-controller.ts';

/** Mount an independent view of the declared synthetic relative-network chain. */
export function mountChainD(container, { prefix = '', saveEvidence } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-d-view';
  root.innerHTML = `
    <p>Declared synthetic sites only. Contacts use distance strictly below the cutoff and represent model edges, not chemical bonds. Eigenvalues and fluctuations are relative, uncalibrated model quantities. They do not describe physical frequencies, trajectories or transport.</p>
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
    <label>Project JSON <textarea ${part('project')} rows="8" maxlength="8388608" spellcheck="false"></textarea></label>
    <button ${part('export')} type="button" disabled>Export to text</button><button ${part('reopen')} type="button">Inspect pasted project</button>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`);
  const controller = new ChainDController(), listeners = new AbortController();
  let disposed = false, generation = 0, saving = false;
  const current = token => !disposed && token === generation;
  const on = (name, handler) => el(name).addEventListener('click', handler, { signal: listeners.signal });
  const status = message => { el('status').textContent = message; };
  function controls() {
    const state = controller.state;
    for (const id of ['fixture','sites','cutoff','modes','path','complete','split','disconnected','overlap','run','reopen']) el(id).disabled = state.busy || saving;
    el('cancel').disabled = !state.busy; el('export').disabled = state.busy || saving || !state.result;
    el('compare').disabled = state.busy || saving || !state.canCompare;
    el('alternative').disabled = state.busy || saving || state.alternatives.length < 2;
    if (saveEvidence) el('save-evidence').disabled = state.busy || saving || !state.result || state.imported;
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
    el('source').textContent = JSON.stringify({ source: view.source, sites: view.sites, parameters: view.parameters }, null, 2);
    el('mapping').textContent = JSON.stringify({ mapping: view.mapping, edges: view.edges }, null, 2);
    el('metrics').textContent = view.model ? JSON.stringify(view.model.metrics, null, 2) : 'Model withheld. Inspect step outcomes.';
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
  async function operation(action, success) {
    const token = ++generation, pending = action(); controls(); status('Working locally.');
    try { if (await pending && current(token)) { render(); status(success); } }
    catch (error) { if (current(token)) status('Operation rejected: ' + error.message); }
    finally { if (current(token)) controls(); }
  }
  on('run', () => operation(() => controller.run(el('fixture').value,
    el('sites').value.split(',').map(id => id.trim()), el('cutoff').valueAsNumber, el('modes').valueAsNumber), 'Result retained. Inspect step outcomes.'));
  on('compare', () => operation(() => controller.compare(el('cutoff').valueAsNumber, el('modes').valueAsNumber),
    'Comparison completed. Inspect retained outcomes.'));
  el('alternative').addEventListener('change', () => {
    try { controller.selectAlternative(Number(el('alternative').value)); render(); status('Selected retained alternative.'); }
    catch (error) { status('Selection rejected: ' + error.message); }
  }, { signal: listeners.signal });
  on('cancel', () => { ++generation; controller.cancel(); controls(); status('Pending operation superseded. Prior result retained.'); });
  on('reopen', () => operation(() => controller.reopen(el('project').value), 'Imported evidence inspected. It remains untrusted.'));
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || !controller.state.result || controller.state.imported || saving) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-d', async () => {
        const text = await controller.export();
        if (!text || !current(token)) throw new Error('Study changed before save.');
        return text;
      });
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
  return { dispose() {
    if (disposed) return;
    disposed = true; ++generation; controller.cancel(); listeners.abort(); root.remove();
  } };
}
