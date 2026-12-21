import { SyntheticThermalController } from '../../../packages/chains/src/chain-thermal-controller.ts';
import { syntheticThermalCases } from '../../../packages/chains/src/chain-thermal-screen.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';

/** One isolated controller per mount. Imported evidence remains inert. */
export function mountSyntheticThermal(container, { prefix = '', saveEvidence } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix))) throw Error('Invalid view prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-thermal-view';
  root.innerHTML = `
    <p>Fixed synthetic declarations only. Thermal and insulation results are conditional screens. Resistance is nominal one-dimensional steady conduction without propagated uncertainty. No strength, material, device or manufacturing qualification follows.</p>
    <fieldset><legend>Synthetic thermal screen</legend>
      <label>Declared fixture <select ${part('fixture')}>
        <option value="reference">Matched reference</option>
        <option value="strength-required">Required strength</option>
        <option value="elastic-not-thermal">Elastic property instead of conductivity</option>
        <option value="wrong-form">Mismatched form</option>
        <option value="bounds-required">Required uncertainty bounds</option>
        <option value="missing-thermal">Missing thermal evidence</option>
      </select></label>
      <button ${part('run')} type="button">Run synthetic screen</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
      <button ${part('cancel')} type="button" disabled>Cancel pending operation</button>
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Ready for a declared synthetic fixture.</p>
    <h3>Retained outcome</h3><p ${part('identity')}>No result yet.</p>
    <h4>Source, phase, specimen and conditions</h4><pre ${part('source')}></pre>
    <h4>Conditional gates and nominal resistance</h4><pre ${part('outcome')}></pre>
    <h4>Definition and method receipts</h4><pre ${part('binding')}></pre>
    <h3>Portable project</h3><p>Inspection checks declarations and output bindings without rerunning the screen or granting native authority.</p>
    <label>Project JSON <textarea ${part('project')} rows="8" maxlength="8388608" spellcheck="false"></textarea></label><span data-project-error></span>
    <button ${part('export')} type="button" disabled>Export to text</button>
    <button ${part('reopen')} type="button">Inspect pasted project</button>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`), controller = new SyntheticThermalController();
  const listeners = new AbortController();
  let disposed = false, generation = 0, saving = false, inspecting = false;
  const current = token => !disposed && token === generation;
  const status = message => { el('status').textContent = message; };
  const on = (name, handler) => el(name).addEventListener('click', handler, { signal: listeners.signal });
  const feedback = bindProjectFeedback(el('project'), root.querySelector('[data-project-error]'), listeners.signal, () => {
    if (!inspecting) return;
    ++generation; inspecting = false; controller.cancel(); controls();
    status('Project text changed. Pending inspection cancelled. Prior result retained.');
  });
  function controls() {
    const { busy, result } = controller.state;
    for (const name of ['fixture','run','reopen']) el(name).disabled = busy || saving;
    if (saveEvidence) el('save-evidence').disabled = busy || saving || !result || controller.state.imported;
    el('cancel').disabled = !busy; el('export').disabled = busy || saving || !result;
  }
  function render() {
    const { result, imported } = controller.state;
    if (!result) { controls(); return; }
    const node = result.results[0], value = node.artifact?.value;
    el('identity').textContent = (imported ? 'Imported, integrity checked only' : 'Native synthetic result') +
      ' · ' + result.inputs.bundle.fixture + ' · ' + node.status;
    el('source').textContent = JSON.stringify({ bundle: result.inputs.bundle, inputsSHA256: result.inputsSHA256 }, null, 2);
    el('outcome').textContent = JSON.stringify(value ? { status: value.status, thermal: value.thermal,
      insulation: value.insulation, additional: value.additional, resistance: value.resistance,
      qualifications: value.qualifications, limitations: value.limitations } : { code: node.code ?? null }, null, 2);
    el('binding').textContent = JSON.stringify({ definition: result.definition, definitionSHA256: result.definitionSHA256,
      status: node.status, receipt: node.receipt ?? null, outputSHA256: node.artifact?.sha256 ?? null }, null, 2);
    controls();
  }
  async function operation(action, success, reopen = false) {
    const token = ++generation;
    inspecting = reopen;
    if (reopen) feedback.clear();
    try {
      const pending = action(); controls(); status('Working locally.');
      if (await pending && current(token)) { render(); status(success); }
    } catch (error) { if (current(token)) { if (reopen) feedback.show(error); status('Operation rejected: ' + (error.code ?? error.message)); } }
    finally { if (current(token)) { inspecting = false; controls(); } }
  }
  on('run', () => {
    const name = el('fixture').value;
    if (!syntheticThermalCases.includes(name)) { status('Choose a declared synthetic fixture.'); return; }
    void operation(() => controller.run(name), 'Synthetic screen retained. Inspect conditional status.');
  });
  on('reopen', () => { const text = el('project').value; void operation(() => controller.reopen(text), 'Imported evidence inspected. It remains untrusted.', true); });
  on('cancel', () => { ++generation; inspecting = false; controller.cancel(); controls(); status('Pending operation superseded. Prior result retained.'); });
  on('export', async () => {
    const token = ++generation;
    try { const text = await controller.export(); if (text && current(token)) { el('project').value = text; status('Project JSON ready to copy.'); } }
    catch (error) { if (current(token)) status('Export rejected: ' + error.message); }
  });
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || !controller.state.result || controller.state.imported || saving) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-thermal', async () => {
        const text = await controller.export();
        if (!text || !current(token)) throw Error('Study changed before save.');
        return text;
      });
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  controls();
  return { dispose() { if (disposed) return; disposed = true; ++generation; controller.cancel(); listeners.abort(); root.remove(); } };
}
