import { ChainFController, inspectChainF } from '../../../packages/chains/src/chain-f-controller.ts';

/** Mount the shared conditional-study view with a host-owned Chain F client. */
export function mountChainF(container, client, { prefix = '', saveEvidence } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-f-view';
  root.innerHTML = `
    <p>Declared synthetic studies only. Costs are dated scenario assumptions. They do not establish market prices or qualified manufacturing costs.</p>
    <fieldset><legend>Study and missing declarations</legend>
      <label>Source study <select ${part('study')} disabled></select></label>
      <p>Leave unchecked to use the source scenario. Checked inputs become explicitly unknown.</p>
      <div ${part('unknowns')}></div>
      <button ${part('run')} type="button" disabled>Run native study</button>
      <button ${part('cancel')} type="button" disabled>Cancel pending request</button>
      ${saveEvidence ? `<button ${part('save-evidence')} type="button" disabled>Save evidence to open project</button>` : ''}
    </fieldset>
    <p ${part('status')} role="status" aria-live="polite">Loading source studies.</p>
    <h3>Conditional result</h3><pre ${part('summary')}>No result.</pre>
    <h3>Source and effective inputs</h3><pre ${part('inputs')}>No result.</pre>
    <h3>Route, flow and cost evidence</h3><pre ${part('steps')}>No result.</pre>
    <fieldset><legend>Portable evidence</legend>
      <p>Text export and inspection only. Reopened evidence is integrity checked and remains untrusted. View state is temporary.</p>
      <label>Portable project JSON <textarea ${part('package')} rows="8" spellcheck="false"></textarea></label>
      <button ${part('export')} type="button" disabled>Export retained result to text</button>
      <button ${part('reopen')} type="button" disabled>Inspect portable text</button>
    </fieldset>`;
  container.replaceChildren(root);
  const el = name => root.querySelector(`[data-part="${name}"]`);
  const controller = new ChainFController(client), listeners = new AbortController();
  let disposed = false, generation = 0, saving = false;
  const current = token => !disposed && token === generation;
  const on = (name, handler) => el(name).addEventListener('click', handler, { signal: listeners.signal });
  const status = message => { el('status').textContent = message; };
  const show = (name, data) => { el(name).textContent = JSON.stringify(data, null, 2); };
  function controls() {
    const { busy, choices, presentation } = controller.state;
    for (const id of ['study','run','reopen']) el(id).disabled = busy || saving || !choices.length;
    for (const input of el('unknowns').querySelectorAll('input')) input.disabled = busy || saving;
    el('cancel').disabled = !busy; el('export').disabled = busy || saving || !presentation;
    if (saveEvidence) el('save-evidence').disabled = busy || saving || presentation?.trust !== 'native-produced' ||
      presentation.evidence.result.results.some(node => node.status !== 'succeeded');
  }
  function render() {
    const presentation = controller.state.presentation;
    if (!presentation) return;
    const view = inspectChainF(presentation), cost = presentation.evidence.result.outputs[0]?.artifact?.value?.cost;
    show('summary', { trust: view.trust, study: view.source.studyId, currency: cost?.currency,
      priceDate: cost?.priceDate, completeness: cost?.completeness, financiallyRankable: cost?.financiallyRankable,
      costPerKgAccepted: cost?.costPerKgAccepted, consumedMaterialValue: cost?.consumedMaterialValue,
      purchaseCashOutlay: cost?.purchaseCashOutlay, batchCost: cost?.batchCost,
      categories: cost?.categories, missing: cost?.missing, limitations: cost?.limitations });
    show('inputs', { source: view.source, declaredUnreported: view.case.unreported,
      caseSHA256: view.case.caseSHA256, original: view.sourceStudy, effective: view.effective });
    show('steps', view.steps);
  }
  async function operation(action, working, success, rejected) {
    const token = ++generation, pending = action(); controls(); status(working);
    try { if (await pending && current(token)) { render(); status(success); } }
    catch (error) { if (current(token)) status(rejected + error.message); }
    finally { if (current(token)) controls(); }
  }
  on('run', () => {
    const unknowns = [...el('unknowns').querySelectorAll('input:checked')].map(input => input.value);
    return operation(() => controller.run(el('study').value, unknowns), 'Running the declared native case.',
      'Native case retained. Inspect the conditional evidence.', 'Run rejected: ');
  });
  on('cancel', () => { ++generation; controller.cancel(); controls(); status('Pending request superseded. Previous evidence retained.'); });
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || controller.state.presentation?.trust !== 'native-produced') return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-f', async () => controller.export());
      if (current(token)) status(message);
    } catch (error) { if (current(token)) status('Evidence save rejected: ' + error.message); }
    finally { if (current(token)) { saving = false; controls(); } }
  });
  on('export', () => {
    try { el('package').value = controller.export(); status('Portable JSON ready in the text field.'); }
    catch (error) { status('Export rejected: ' + error.message); }
  });
  on('reopen', () => operation(() => controller.reopen(el('package').value), 'Inspecting portable evidence.',
    'Integrity checked. Imported evidence remains untrusted.', 'Package rejected: '));
  const token = ++generation, loading = controller.load(); controls();
  void (async () => {
    try {
      if (!await loading || !current(token)) return;
      const choices = controller.state.choices;
      for (const choice of choices) {
        const option = document.createElement('option'); option.value = choice.source.studyId;
        option.textContent = choice.source.studyId; el('study').append(option);
      }
      for (const key of choices[0]?.unknowns ?? []) {
        const label = document.createElement('label'), input = document.createElement('input');
        input.type = 'checkbox'; input.value = key; label.append(input, document.createTextNode(' ' + key + ' '));
        el('unknowns').append(label);
      }
      status('Source studies loaded.');
    } catch (error) { if (current(token)) status('Source studies unavailable: ' + error.message); }
    finally { if (current(token)) controls(); }
  })();
  return { dispose() {
    if (disposed) return;
    disposed = true; ++generation; controller.cancel(); listeners.abort(); root.remove();
  } };
}
