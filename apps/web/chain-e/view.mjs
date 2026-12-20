import { ChainEController, inspectChainE } from '../../../packages/chains/src/chain-e-controller.ts';

/** Mount an independent declared-fixture view. Each caller supplies a unique ID prefix. */
export function mountChainE(container, { prefix = '', saveEvidence } = {}) {
  if (typeof prefix !== 'string' || (prefix && !/^[A-Za-z][A-Za-z0-9_-]*-$/.test(prefix)))
    throw new Error('Invalid view ID prefix.');
  const document = container.ownerDocument, root = document.createElement('div');
  const part = name => `id="${prefix}${name}" data-part="${name}"`;
  root.className = 'chain-e-view';
  root.innerHTML = `
    <p>Declared synthetic cells only. This view shows mathematical plane geometry, not diffraction intensity or material identification. Reciprocal vectors use inverse angstroms without 2π.</p>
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
    <h3>Portable evidence</h3>
    <p>Results live in memory. Copy the JSON to retain it. Reopening checks content and lineage without running the chain or granting native authority.</p>
    <label>Project JSON <textarea ${part('package')} rows="8" spellcheck="false"></textarea></label>
    <button ${part('export')} type="button" disabled>Export to text</button>
    <button ${part('reopen')} type="button">Inspect pasted project</button>`;
  container.replaceChildren(root);
  const element = name => root.querySelector(`[data-part="${name}"]`);
  const controller = new ChainEController(), listeners = new AbortController();
  let disposed = false, generation = 0, saving = false;
  const current = token => !disposed && token === generation;
  const status = message => { element('status').textContent = message; };
  const on = (name, handler) => element(name).addEventListener('click', handler, { signal: listeners.signal });
  function controls() {
    const { busy, result, imported } = controller.state;
    for (const id of ['fixture','h','k','l','run','reopen']) element(id).disabled = busy || saving;
    element('cancel').disabled = !busy;
    element('export').disabled = busy || saving || !result;
    if (saveEvidence) element('save-evidence').disabled = busy || saving || !result || imported;
  }
  function render() {
    const { result, imported } = controller.state;
    if (!result) { controls(); return; }
    const view = inspectChainE(result);
    element('identity').textContent = (imported ? 'Imported, integrity checked only' : 'Native result') +
      ' · ' + view.source.id + ' · source SHA-256 ' + view.source.sha256;
    element('source').textContent = JSON.stringify({ source: view.source, frame: view.frame, record: view.original }, null, 2);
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
  on('cancel', () => {
    ++generation; controller.cancel(); controls(); status('Pending operation superseded. Prior result retained.');
  });
  if (saveEvidence) on('save-evidence', async () => {
    if (controller.state.busy || !controller.state.result || controller.state.imported || saving) return;
    const token = ++generation; saving = true; controls(); status('Saving retained evidence.');
    try {
      const message = await saveEvidence('chain-e', async () => {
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
      element('package').value = text; status('Portable JSON ready in the text field.'); } }
    catch (error) { if (current(token)) status('Export rejected: ' + error.message); }
  });
  on('reopen', async () => {
    const token = ++generation, pending = controller.reopen(element('package').value);
    controls(); status('Inspecting portable evidence.');
    try { if (await pending && current(token)) { render(); status('Integrity checked. Imported evidence remains unverified.'); } }
    catch (error) { if (current(token)) status('Package rejected: ' + error.message); }
    finally { if (current(token)) controls(); }
  });
  return { dispose() {
    if (disposed) return;
    disposed = true; ++generation; controller.cancel(); listeners.abort(); root.remove();
  } };
}
