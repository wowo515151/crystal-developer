import { ChainDController, inspectChainD } from '../../../packages/chains/src/chain-d-controller.ts';
const el = id => document.getElementById(id);
const controller = new ChainDController();
function controls() {
  const state = controller.state;
  for (const id of ['fixture','sites','cutoff','modes','path','complete','split','disconnected','overlap','run','reopen']) el(id).disabled = state.busy;
  el('cancel').disabled = !state.busy; el('export').disabled = state.busy || !state.result;
}
function render() {
  const { result, imported } = controller.state;
  if (!result) { controls(); return; }
  const view = inspectChainD(result);
  el('identity').textContent = (imported ? 'Imported, untrusted' : 'Native result') + ' · ' + view.source.id + ' · ' + view.source.sha256;
  el('source').textContent = JSON.stringify({ source: view.source, sites: view.sites, parameters: view.parameters }, null, 2);
  el('mapping').textContent = JSON.stringify({ mapping: view.mapping, edges: view.edges }, null, 2);
  el('metrics').textContent = view.model ? JSON.stringify(view.model.metrics, null, 2) : 'Model withheld. Inspect step outcomes.';
  const steps = el('steps'); steps.replaceChildren();
  for (const step of view.steps) {
    const item = document.createElement('li'), title = document.createElement('p'), detail = document.createElement('pre');
    title.textContent = step.id + ' · ' + step.status + (step.code ? ' · ' + step.code : '');
    detail.textContent = JSON.stringify({ artifactSHA256: step.artifactSHA256, receipt: step.receipt }, null, 2);
    item.append(title, detail); steps.append(item);
  }
  controls();
}
const presets = { path: ['line',2,2], complete: ['line',2.01,2], split: ['line',2.01,1],
  disconnected: ['line',1,2], overlap: ['coincident',3,2] };
for (const [name, [fixture, cutoff, modes]] of Object.entries(presets)) el(name).addEventListener('click', () => {
  el('fixture').value = fixture; el('sites').value = 'C,B,A'; el('cutoff').value = cutoff; el('modes').value = modes;
});
async function operation(action, success) {
  const pending = action(); controls(); el('status').textContent = 'Working locally.';
  try { if (await pending) { render(); el('status').textContent = success; } }
  catch (error) { el('status').textContent = 'Operation rejected: ' + error.message; }
  finally { controls(); }
}
el('run').addEventListener('click', () => operation(() => controller.run(el('fixture').value,
  el('sites').value.split(',').map(id => id.trim()), el('cutoff').valueAsNumber, el('modes').valueAsNumber), 'Result retained. Inspect step outcomes.'));
el('cancel').addEventListener('click', () => { controller.cancel(); controls(); el('status').textContent = 'Cancelled. Prior result retained.'; });
el('reopen').addEventListener('click', () => operation(() => controller.reopen(el('project').value), 'Imported evidence inspected. It remains untrusted.'));
el('export').addEventListener('click', async () => {
  try { const text = await controller.export(); if (text !== null) { el('project').value = text; el('status').textContent = 'Project JSON ready to copy.'; } }
  catch (error) { el('status').textContent = 'Export rejected: ' + error.message; }
});
controls();
