import { PickerController } from '../pubchem-picker/controller.mjs';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
const el = id => document.getElementById(id);
const controller = new PickerController();
let selection = null, worker = null, timer = null, generation = 0, provisioned = false;
const status = text => { el('status').textContent = text; };
fetch('/runtime-status').then(r => r.json()).then(value => {
  provisioned = value.provisioned === true;
  el('run').disabled = !selection || !provisioned;
}).catch(() => {});
function reset() {
  generation++; controller.cancel(); clearTimeout(timer); timer = null; worker?.terminate(); worker = null; selection = null;
  el('input').value = ''; el('result').textContent = ''; el('run').disabled = true;
}
async function request(route, body, signal) {
  const response = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'Provider request failed');
  return data;
}
function perform(operation, publish) {
  status('Request in progress.');
  controller.run(operation, outcome => {
    if (outcome.error) status('Provider or preparation failure · ' + outcome.error);
    else publish(outcome.result);
  });
}
el('search').onclick = () => {
  reset(); el('matches').replaceChildren(); el('prepare').disabled = true;
  perform(signal => request('/search', { query: el('query').value }, signal), rows => {
    for (const row of rows) {
      const option = document.createElement('option'); option.value = row.id;
      option.textContent = 'CID ' + row.id + ' · ' + row.title; el('matches').append(option);
    }
    el('prepare').disabled = !rows.length; status(rows.length + ' matches. Select a CID.');
  });
};
el('prepare').onclick = () => {
  const cid = el('matches').value; reset();
  if (!cid) return;
  perform(signal => request('/prepare', { cid }, signal), result => {
    if (result.status !== 'input-ready') {
      status((result.reason === 'PROVIDER_PROPERTIES_UNAVAILABLE' ? 'Provider failure · ' : 'Input ineligible · ')
        + result.reason + (result.providerReason ? ' · ' + result.providerReason : '')); return;
    }
    selection = result; el('input').value = JSON.stringify(result.input, null, 2);
    el('run').disabled = !provisioned; status('CID ' + cid + (provisioned
      ? ' prepared. Run explicitly when ready.' : ' prepared. Solver runtime is not provisioned.'));
  });
};
el('query').oninput = () => { reset(); el('matches').replaceChildren(); el('prepare').disabled = true; status('Query changed.'); };
el('matches').onchange = () => { reset(); status('Selection changed. Prepare the selected CID.'); };
el('cancel').onclick = () => { reset(); status('Cancelled.'); };
el('run').onclick = () => {
  if (!selection || worker) return;
  const current = generation;
  el('run').disabled = true; status('Running MMFF94.');
  const finish = (message, result) => {
    if (current !== generation) return;
    clearTimeout(timer); timer = null; worker?.terminate(); worker = null;
    el('run').disabled = !selection || !provisioned; status(message);
    if (result) el('result').textContent = JSON.stringify(result, null, 2);
  };
  timer = setTimeout(() => finish('Solver timeout.'), 30000);
  try {
    worker = new Worker('/dataviewer/solvers/adapters/openchemlib-worker.mjs', { type: 'module' });
    worker.onmessage = event => {
      if (!event.data?.ok) {
        finish('Solver or parameter failure · ' + String(event.data?.error || 'Unknown error').slice(0, 240)); return;
      }
      try { finish('MMFF94 completed.', validateSolverResult(event.data.result)); }
      catch { finish('Solver result failed validation.'); }
    };
    worker.onerror = () => finish('Solver runtime unavailable or failed to load.');
    worker.postMessage(selection.input);
  } catch { finish('Solver runtime unavailable.'); }
};
