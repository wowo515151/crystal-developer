import { prepareChainFReplay, runChainFReplay } from './replay.mjs';

async function request(path, signal, value) {
  const response = await fetch(path, value === undefined ? { signal } : {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value)
  });
  const body = await response.json();
  if (!response.ok) throw Error('Native request rejected or unavailable.');
  return body;
}
const client = {
  prepareReplay: (project, signal) => request('/chain-f/prepare-replay', signal, { project }),
  choices: signal => request('/chain-f/cases', signal),
  inspect: (project, signal) => request('/chain-f/inspect', signal, { project }),
  run: (studyId, unknowns, signal) => request('/chain-f/run', signal, { studyId, unknowns })
};
const el = id => document.getElementById(id);
let generation = 0, pending = null, prepared = null, choices = [];
const status = text => { el('status').textContent = text; };
function invalidate() {
  ++generation; pending?.abort(); pending = null; prepared = null;
  el('recalculate').disabled = true; el('cancel').disabled = true;
  el('preview').textContent = 'No source prepared.';
}
async function operation(fn, working, done) {
  invalidate(); const token = generation, controller = new AbortController(); pending = controller;
  el('cancel').disabled = false; status(working);
  try {
    const publish = await fn(controller.signal);
    if (token === generation) { publish(); status(done); }
  } catch { if (token === generation) status('Request rejected or unavailable. Prior output retained.'); }
  finally { if (token === generation) { pending = null; el('cancel').disabled = true; } }
}
el('project').addEventListener('input', () => { invalidate(); status('Project text changed. Inspect again.'); });
el('cancel').addEventListener('click', () => { invalidate(); status('Request cancelled. Prior output retained.'); });
el('create').addEventListener('click', () => {
  const id = el('study').value;
  const unknowns = [...el('unknowns').querySelectorAll('input:checked')].map(input => input.value);
  void operation(async signal => {
    if (!choices.some(row => row.source.studyId === id)) throw Error('No study.');
    const result = await client.run(id, unknowns, signal);
    if (result.trust !== 'native-produced') throw Error('No native result.');
    return () => { el('project').value = result.project; };
  }, 'Running declared study.', 'Native project ready. Inspect separately.');
});
el('prepare').addEventListener('click', () => {
  const project = el('project').value;
  void operation(async signal => {
    const preview = await prepareChainFReplay(client, project, signal);
    return () => { prepared = { project, preview }; el('preview').textContent = JSON.stringify(preview, null, 2);
      el('recalculate').disabled = false; };
  }, 'Inspecting project without execution.', 'Source checked. Recalculation requires a separate action.');
});
el('recalculate').addEventListener('click', () => {
  const selected = prepared;
  if (!selected || selected.project !== el('project').value) return;
  void operation(async signal => {
    const result = await runChainFReplay(client, selected.project, selected.preview, signal);
    return () => { el('comparison').textContent = JSON.stringify(result.comparison, null, 2); el('fresh').value = result.project; };
  }, 'Recalculating the current declared study.', 'Fresh project and comparison retained.');
});
try {
  choices = await client.choices();
  for (const choice of choices) {
    const option = document.createElement('option'); option.value = choice.source.studyId;
    option.textContent = choice.source.studyId; el('study').append(option);
  }
  for (const key of choices[0]?.unknowns ?? []) {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'checkbox'; input.value = key; label.append(input, document.createTextNode(' ' + key + ' '));
    el('unknowns').append(label);
  }
  status('Declared studies loaded.');
} catch { status('Declared studies unavailable.'); }
