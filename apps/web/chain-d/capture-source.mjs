import { acquireSelectedChainACohort, validateDataCids } from '../../../packages/chains/src/chain-a-data.ts';

/** Standalone owner for the same retained PubChem cohort consumed by the workbench. */
export function mountChainDCaptureSource(container, { onCaptureChange } = {}) {
  const document = container.ownerDocument, root = document.createElement('fieldset');
  root.innerHTML = `<legend>Acquire a retained PubChem cohort</legend>
    <p>Enter 1–16 distinct numeric CIDs. Acquisition retains returned SDF text and caller/provider metadata in page memory. Select and prepare a capture separately below.</p>
    <label>PubChem CIDs <input data-source-part="cids" maxlength="192" placeholder="962,241"></label>
    <button data-source-part="acquire" type="button">Acquire CIDs</button>
    <button data-source-part="cancel" type="button" disabled>Cancel acquisition</button>
    <button data-source-part="clear" type="button">Clear retained captures</button>
    <p data-source-part="status" role="status" aria-live="polite">No retained captures.</p>
    <p data-source-part="retained">Selectable retained cohort: none.</p>
    <h3>Latest acquisition outcomes</h3>
    <pre data-source-part="outcomes">No acquisition outcomes.</pre>`;
  container.replaceChildren(root);
  const part = name => root.querySelector(`[data-source-part="${name}"]`);
  const listeners = new AbortController();
  let generation = 0, pending = null, capture = null, disposed = false;
  const copy = value => JSON.parse(JSON.stringify(value));
  const status = message => { part('status').textContent = message; };
  function showRetained() {
    part('retained').textContent = capture ? 'Selectable retained cohort: ' + capture.records
      .filter(record => !('unavailable' in record)).map(record => 'CID ' + record.cid + ' · ' + record.retrievedAt).join(' / ')
      : 'Selectable retained cohort: none.';
  }
  function supersede() {
    ++generation; pending?.abort(); pending = null; part('cancel').disabled = true;
  }
  function on(name, event, callback) { part(name).addEventListener(event, callback, { signal: listeners.signal }); }
  on('cids', 'input', () => {
    if (pending) { supersede(); status('Request changed. Prior retained captures are unchanged.'); }
  });
  on('cancel', 'click', () => {
    if (!pending) return;
    pending.abort(); part('cancel').disabled = true;
    status('Cancellation requested. Waiting for current outcomes. Prior retained captures are unchanged.');
  });
  on('clear', 'click', () => {
    supersede(); capture = null; onCaptureChange?.([]);
    showRetained();
    part('outcomes').textContent = 'No acquisition outcomes.'; status('Retained captures cleared. Prior network results remain.');
  });
  on('acquire', 'click', async () => {
    supersede();
    let ids;
    try { ids = validateDataCids(part('cids').value.split(',').map(value => value.trim())); }
    catch (error) { status('Request rejected: ' + error.message); return; }
    const token = generation, controller = new AbortController(); pending = controller;
    part('cancel').disabled = false; status('Acquiring ' + ids.length + ' public records.');
    try {
      const next = await acquireSelectedChainACohort(ids, controller.signal);
      if (disposed || token !== generation) return;
      const outcomes = next.records.map(record => 'unavailable' in record
        ? { cid: record.cid, outcome: record.unavailable.code, message: record.unavailable.message }
        : { cid: record.cid, outcome: record.dimension + 'D capture', identityCheck: record.identityCheck });
      part('outcomes').textContent = JSON.stringify(outcomes, null, 2);
      if (controller.signal.aborted) { status('Acquisition cancelled. Prior retained captures are unchanged.'); return; }
      const eligible = next.records.some(record => !('unavailable' in record) && record.dimension === 3 &&
        record.identityCheck === 'Embedded CID matches the requested CID.');
      if (!eligible) { status('No eligible 3D capture returned. Prior retained captures are unchanged.'); return; }
      capture = copy(next); onCaptureChange?.(capture.records.map(record => record.cid));
      showRetained();
      status('Retained ' + capture.records.length + ' requested outcomes. Prepare a selected capture in Chain D.');
    } catch (error) {
      if (!disposed && token === generation) status('Acquisition rejected: ' + error.message);
    } finally {
      if (!disposed && token === generation) { pending = null; part('cancel').disabled = true; }
    }
  });
  return {
    getCapture(cid) {
      if (disposed || !capture) throw new Error('No retained capture is available.');
      const record = capture.records.find(item => item.cid === cid);
      if (!record || 'unavailable' in record) throw new Error('The selected capture is unavailable.');
      return copy(record);
    },
    snapshot() { return !disposed && capture ? copy(capture) : null; },
    dispose() {
      if (disposed) return;
      disposed = true; supersede(); capture = null; listeners.abort(); onCaptureChange?.([]); root.remove();
    }
  };
}
