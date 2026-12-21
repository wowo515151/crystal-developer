import { SyntheticSLMEController, syntheticSLMECases } from '../../../packages/chains/src/chain-slme-controller.ts';
import { bindProjectFeedback } from '../project-feedback.mjs';

/** Independent, fixed-input synthetic SLME view. No workbench material is inferred. */
export function mountSyntheticSLME(container, { prefix = '', saveEvidence } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix))) throw Error('Invalid view prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-slme-view';
  root.innerHTML = `
    <p>Fixed synthetic flat-spectrum screening only. The full reference supplies the denominator. The fixture is not LASP data or authenticated rights. No material, model, device, or cost is qualified. This study is independent of the selected workbench material.</p>
    <fieldset><legend>Declared synthetic case</legend>
      <label>Case <select ${part('fixture')}>
        <option value="complete">Complete coverage</option>
        <option value="missing-coverage">Missing absorption coverage</option>
        <option value="context-mismatch">Temperature context mismatch</option>
      </select></label>
      <button ${part('run')} type="button">Run synthetic screening</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
      <button ${part('cancel')} type="button" disabled>Cancel pending request</button>
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Ready for a declared synthetic case.</p>
    <h3>Screening outcome</h3><p ${part('identity')}>No result yet.</p>
    <pre ${part('outcome')}></pre>
    <h3>Source, scenario and illumination declarations</h3><pre ${part('source')}></pre>
    <h3>Method and receipt</h3><pre ${part('binding')}></pre>
    <fieldset><legend>Portable evidence</legend>
      <p>Inspection is inert and untrusted. Approval metadata omits the full source bundle and grants no replay authority.</p>
      <label>Evidence JSON <textarea ${part('project')} rows="8" maxlength="140000" spellcheck="false"></textarea></label><span data-project-error></span>
      <button ${part('export')} type="button" disabled>Export to text</button>
      <button ${part('reopen')} type="button">Inspect pasted evidence</button>
    </fieldset>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`), controller = new SyntheticSLMEController();
  const listeners = new AbortController();
  let disposed = false, generation = 0, saving = false, inspecting = false;
  const current = token => !disposed && token === generation;
  const status = message => { el('status').textContent = message; };
  const on = (name, handler) => el(name).addEventListener('click', handler, { signal:listeners.signal });
  const feedback = bindProjectFeedback(el('project'), root.querySelector('[data-project-error]'), listeners.signal, () => {
    if (!inspecting) return;
    ++generation; inspecting = false; controller.cancel(); controls();
    status('Evidence text changed. Pending inspection cancelled. Prior result retained.');
  });
  const show = (name, value) => { el(name).textContent = JSON.stringify(value, null, 2); };
  function controls() {
    const { busy, result } = controller.state;
    for (const name of ['fixture','run','reopen']) el(name).disabled = busy || saving;
    if (saveEvidence) el('save-evidence').disabled = busy || saving || !result || controller.state.imported;
    el('cancel').disabled = !busy; el('export').disabled = busy || saving || !result;
  }
  function render() {
    const { result, imported } = controller.state;
    if (!result) return;
    const node = result.results[0], input = result.inputs.bundle, value = node.artifact?.value;
    el('identity').textContent = (imported ? 'Imported, integrity checked only' : 'Native synthetic result') +
      ' · ' + input.preset + ' · ' + node.status;
    show('outcome', value ? { status:value.status, reason:value.reason ?? null, component:value.component ?? null,
      efficiencyFractionFiniteEstimate:value.efficiencyFractionFiniteEstimate, shortCircuitCurrentAPerM2:value.shortCircuitCurrentAPerM2 ?? null,
      finiteRadiativeCurrentAPerM2:value.finiteRadiativeCurrentAPerM2 ?? null, illumination:value.illumination,
      assumptions:value.assumptions, scientificAdmission:value.scientificAdmission,
      achievedDeviceEfficiency:value.achievedDeviceEfficiency, experimentalUncertainty:value.experimentalUncertainty } :
      { status:node.status, code:node.code });
    show('source', { input, inputsSHA256:result.inputsSHA256 });
    show('binding', { definition:result.definition, definitionSHA256:result.definitionSHA256,
      status:node.status, receipt:node.receipt ?? null, outputSHA256:node.artifact?.sha256 ?? null });
  }
  async function operation(action, success, reopen = false) {
    const token = ++generation;
    inspecting = reopen;
    if (reopen) feedback.clear();
    try {
      const pending = action(); controls(); status('Working locally.');
      if (await pending && current(token)) { render(); status(success); }
    } catch (error) {
      if (current(token)) {
        if (reopen) feedback.show(error?.message === 'Invalid synthetic SLME evidence.' ? { code: 'VALIDATION_FAILED' } : error);
        status('Operation rejected: ' + error.message);
      }
    }
    finally { if (current(token)) { inspecting = false; controls(); } }
  }
  on('run', () => {
    const name = el('fixture').value;
    if (!syntheticSLMECases.includes(name)) { status('Choose a declared synthetic case.'); return; }
    void operation(() => controller.run(name), 'Synthetic screening retained. Inspect its status.');
  });
  on('reopen', () => { const text = el('project').value;
    void operation(() => controller.reopen(text), 'Imported evidence inspected. It remains untrusted.', true); });
  on('cancel', () => { ++generation; inspecting = false; controller.cancel(); controls(); status('Pending request superseded. Prior evidence retained.'); });
  on('export', async () => {
    const token = ++generation;
    try { const text = await controller.export(); if (text && current(token)) { el('project').value = text; status('Evidence JSON ready to copy.'); } }
    catch (error) { if (current(token)) status('Export rejected: ' + error.message); }
  });
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || !controller.state.result || controller.state.imported || saving) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-slme', async () => {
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
