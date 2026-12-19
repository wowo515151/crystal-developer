import { PickerController, validateCids } from './controller.mjs';
const el = id => document.getElementById(id);
const controller = new PickerController();
let canStage = false;
fetch('/picker-capabilities').then(r => r.json()).then(c => {
  canStage = c.stageChainA === true;
  el('stage').hidden = !canStage;
  el('stage').disabled = !canStage || !el('json').value;
}).catch(() => {});
function clear() {
  el('rows').replaceChildren(); el('json').value = '';
  el('stage').disabled = true; el('chain-a').hidden = true;
}
function status(text) { el('status').textContent = text; }
async function request(route, body, signal) {
  const response = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Request failed');
  return result;
}
function showCohort(cohort) {
  clear();
  for (const record of cohort.records) {
    const li = document.createElement('li');
    li.textContent = record.unavailable
      ? 'CID ' + record.cid + ' · ' + record.unavailable.code + ' · ' + record.unavailable.message
      : ['CID ' + record.cid, record.dimension + 'D', record.identityCheck, record.retrievedAt,
        record.sourceUrl, record.retrievalUrl, record.rights, 'SHA256 ' + record.sha256].join(' · ');
    el('rows').append(li);
  }
  el('json').value = JSON.stringify(cohort);
  el('stage').disabled = !canStage;
  status('Retained ' + cohort.records.length + ' ordered outcomes. Review rights and unavailable records.');
}
function run(operation, publish) {
  clear(); status('Request in progress.');
  return controller.run(operation, outcome => {
    if (outcome.error) status(outcome.error); else publish(outcome.result);
  });
}
el('search').onclick = () => {
  el('matches').replaceChildren();
  run(signal => request('/search', { query: el('query').value }, signal), rows => {
    for (const row of rows) { const option = document.createElement('option'); option.value = row.id;
      option.textContent = 'CID ' + row.id + ' · ' + row.title; el('matches').append(option); }
    status(rows.length + ' candidates returned.');
  });
};
el('add').onclick = () => {
  try {
    const old = el('cids').value.trim();
    const cids = validateCids([...(old ? old.split(',').map(x => x.trim()) : []), el('matches').value]);
    controller.cancel(); clear(); el('cids').value = cids.join(','); status('Selection updated.');
  } catch (error) { status(error.message); }
};
el('capture').onclick = () => {
  try {
    const cids = validateCids(el('cids').value.split(',').map(x => x.trim()));
    run(signal => request('/capture', { cids }, signal), showCohort);
  } catch (error) { controller.cancel(); clear(); status(error.message); }
};
el('retained').onclick = () => run(signal => request('/retained', {}, signal), showCohort);
el('stage').onclick = () => {
  if (!canStage || !el('json').value) return;
  const capture = JSON.parse(el('json').value);
  status('Checking capture for handoff.');
  controller.run(signal => request('/stage-chain-a', capture, signal), outcome => {
    if (outcome.error) status(outcome.error);
    else { status('Capture staged in hub memory. No calculation started.'); el('chain-a').hidden = false; }
  });
};
el('cancel').onclick = () => { controller.cancel(); clear(); status('Cancelled.'); };
el('query').oninput = () => { controller.cancel(); el('matches').replaceChildren(); clear(); status('Query changed.'); };
el('cids').oninput = () => { controller.cancel(); clear(); status('Selection changed.'); };
