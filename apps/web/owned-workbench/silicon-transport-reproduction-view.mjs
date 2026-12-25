import {
  dispatchSiliconTransportAgent
} from '../../../packages/sdk/src/silicon-transport-agent.mjs';
import {
  siliconTransportReferenceRecord,
  siliconTransportReferenceSHA256,
  siliconTransportReferenceUrl,
  siliconTransportRetainedPackId,
  siliconTransportRetainedStructureId,
  siliconTransportRetainedStructureShardSHA256,
  siliconTransportRetainedStructureSnapshotSHA256
} from '../../../packages/data/src/silicon-transport-reproduction.ts';

/** Ephemeral same-source comparison using an explicitly selected retained Si record. */
export function mountSiliconTransportReproduction(container) {
  const doc = container.ownerDocument, root = doc.createElement('section');
  root.dataset.siliconTransportPanel = '';
  root.innerHTML = `<fieldset>
    <legend>Silicon Seebeck source comparison</legend>
    <label>Retained record
      <select data-record>
        <option value="">Select a retained record</option>
        <option value="JVASP-1002">JVASP-1002 · Si · two-site structure</option>
      </select>
    </label>
    <p>NIST source reference · n-type · 600 K · 1e20 cm⁻³ · xx/yy/zz · µV/K</p>
    <p>Source response SHA-256 <code data-source-hash>${siliconTransportReferenceSHA256}</code></p>
    <label>Input carrier
      <select data-carrier><option value="n-type">n-type</option><option value="p-type">p-type</option></select>
    </label>
    <label>Temperature (K) <input data-temperature type="number" min="1" max="3000" step="1" value="600"></label>
    <label>Doping (cm⁻³) <input data-doping type="text" value="1e20" inputmode="decimal"></label>
    <label>Independent xx Seebeck (µV/K) <input data-xx type="text" inputmode="decimal"></label>
    <label>Independent yy Seebeck (µV/K) <input data-yy type="text" inputmode="decimal"></label>
    <label>Independent zz Seebeck (µV/K) <input data-zz type="text" inputmode="decimal"></label>
    <button type="button" data-compare disabled>Compare explicit values</button>
  </fieldset>
  <p data-status role="status" aria-live="polite">Select the retained record and enter independent values.</p>
  <pre data-result></pre>`;
  container.replaceChildren(root);
  const el = key => root.querySelector('[data-' + key + ']');
  const listeners = new AbortController();
  let generation = 0, pending, disposed = false;
  const selection = { structureId: siliconTransportRetainedStructureId, originalRecord: siliconTransportReferenceRecord,
    sourceSnapshotSHA256: siliconTransportRetainedStructureSnapshotSHA256, packId: siliconTransportRetainedPackId,
    structureShardSHA256: siliconTransportRetainedStructureShardSHA256, siteCount: 2 };

  function clear(message) {
    ++generation;
    pending?.abort();
    pending = undefined;
    el('result').textContent = '';
    el('status').textContent = message;
  }
  function updateAvailability() {
    const enabled = el('record').value === siliconTransportReferenceRecord;
    el('compare').disabled = !enabled;
    if (!enabled) clear('Selection changed. Select the retained JVASP-1002 record to compare.');
  }
  el('record').addEventListener('change', updateAvailability, { signal: listeners.signal });
  for (const name of ['carrier', 'temperature', 'doping', 'xx', 'yy', 'zz']) {
    el(name).addEventListener('input', () => clear('Input changed. Compare again.'), { signal: listeners.signal });
  }
  el('compare').addEventListener('click', async () => {
    clear('Checking source binding and input conditions.');
    if (el('record').value !== siliconTransportReferenceRecord) return;
    const token = generation, controller = new AbortController();
    pending = controller;
    const requestId = 'si-transport:' + token;
    const input = {
      selectedRetainedRecord: selection,
      sourceBinding: { record: siliconTransportReferenceRecord, sourceURL: siliconTransportReferenceUrl,
        responseBodySHA256: siliconTransportReferenceSHA256 },
      independentInput: {
        record: siliconTransportReferenceRecord,
        carrierType: el('carrier').value,
        temperatureK: Number(el('temperature').value),
        dopingCmMinus3: el('doping').value,
        sourceResponseBodySHA256: siliconTransportReferenceSHA256,
        diagonalMicroVPerK: [el('xx').value, el('yy').value, el('zz').value]
      }
    };
    try {
      const response = JSON.parse(await dispatchSiliconTransportAgent(JSON.stringify({
        protocolVersion: 1, requestId, method: 'materials.siliconTransport.compareSameSource', arguments: [input]
      }), controller.signal));
      if (disposed || token !== generation) return;
      if (!response.ok) {
        el('status').textContent = 'Comparison unavailable. Confirm record, reference binding and exact conditions.';
        return;
      }
      el('result').textContent = JSON.stringify(response.value, null, 2);
      el('status').textContent = 'Signed candidate-minus-source deltas are shown in µV/K. This is a computed same-source comparison with no acceptance threshold or independent validation.';
    } catch {
      if (!disposed && token === generation) el('status').textContent = 'Comparison unavailable.';
    } finally {
      if (!disposed && token === generation) pending = undefined;
    }
  }, { signal: listeners.signal });
  updateAvailability();
  return {
    clear,
    dispose() {
      if (disposed) return;
      disposed = true;
      clear('Disposed.');
      listeners.abort();
      root.remove();
    }
  };
}
