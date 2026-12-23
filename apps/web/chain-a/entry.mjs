import { mountChainA } from './view.mjs';
import { acquireSelectedChainACohort, validateDataCids } from '../../../packages/chains/src/chain-a-data.ts';

export const view = mountChainA(document.getElementById('chain-a-root'), { portable: 'file' });
const el = id => document.getElementById(id);
let generation = 0, request;
const status = message => { el('acquire-status').textContent = message; };
function supersede() {
  ++generation; request?.abort(); request = undefined; el('acquire-cancel').disabled = true;
}
el('acquire-cids').addEventListener('input', () => {
  if (request) { supersede(); status('Request changed. Prior view retained.'); }
});
el('acquire-cancel').addEventListener('click', () => {
  if (request) { request.abort(); el('acquire-cancel').disabled = true; status('Cancellation requested.'); }
});
el('acquire').addEventListener('click', async () => {
  supersede(); const token = generation;
  try {
    const cids = validateDataCids(el('acquire-cids').value.split(',').map(value => value.trim()));
    const controller = new AbortController(); request = controller;
    el('acquire-cancel').disabled = false; status('Acquiring ' + cids.length + ' public records.');
    const capture = await acquireSelectedChainACohort(cids, controller.signal);
    if (token !== generation) return;
    if (controller.signal.aborted) {
      const completed = capture.records.filter(record => !('unavailable' in record) || record.unavailable.code !== 'CANCELLED').length;
      if (completed) view.setCapture(capture);
      status(completed ? 'Acquisition cancelled. Retained ' + completed + ' of ' + capture.records.length + ' requested outcomes.'
        : 'Acquisition cancelled. Prior view retained.');
    } else {
      view.setCapture(capture); status('Retained ' + capture.records.length + ' requested outcomes. Run Chain A explicitly.');
    }
  } catch (error) { if (token === generation) status('Acquisition rejected: ' + error.message); }
  finally { if (token === generation) { request = undefined; el('acquire-cancel').disabled = true; } }
});
// An optional host-provided capture must never replace a newer explicit request.
const initialGeneration = generation;
void (async () => {
  try {
    const response = await fetch('/retained-cohort.json');
    if (!response.ok) throw Error('Retained cohort unavailable');
    const capture = await response.json();
    if (generation === initialGeneration) view.setCapture(capture);
  } catch (error) { if (generation === initialGeneration) view.setCapture(null, error.message); }
})();
