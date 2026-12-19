import { CampaignController, inspectCampaign } from '../../../packages/chains/src/chain-campaign-controller.ts';
const el = id => document.getElementById(id);
const controller = new CampaignController(undefined, render);
function render() {
  const state = controller.state;
  el('run').disabled = state.busy; el('cancel').disabled = state.operation !== 'run';
  el('resume').disabled = !state.canResume; el('reopen').disabled = state.busy;
  el('export').disabled = state.busy || !state.evidence;
  if (state.busy) el('status').textContent = state.progress ? 'Settled ' + state.progress.id + ' · ' + state.progress.status : 'Working locally.';
  if (!state.evidence) return;
  const view = inspectCampaign(state.evidence);
  el('coverage').textContent = (state.imported ? 'Imported, untrusted' : 'Local campaign') + ' · ' + view.denominator + ' requested · ' +
    Object.entries(view.counts).map(([key, count]) => key + ': ' + count).join(' · ');
  el('identity').textContent = JSON.stringify({ scope: view.scope, manifestSHA256: view.manifestSHA256, method: view.method,
    methodBundleSHA256: view.methodBundleSHA256, policy: view.policy }, null, 2);
  const list = el('rows'); list.replaceChildren();
  for (const row of view.rows) {
    const li = document.createElement('li'), title = document.createElement('p'), details = document.createElement('details');
    title.textContent = row.id + ' · ' + row.status + (row.duplicateOf ? ' · owner ' + row.duplicateOf : '') + (row.code ? ' · ' + row.code : '');
    const summary = document.createElement('summary'), detail = document.createElement('pre');
    summary.textContent = 'Source, method inputs and retained artifacts';
    detail.textContent = JSON.stringify(row, null, 2); details.append(summary, detail); li.append(title, details); list.append(li);
  }
}
async function execute(action) {
  try { if (await action()) el('status').textContent = 'Campaign retained. Inspect coverage and row outcomes.'; }
  catch (error) { el('status').textContent = 'Operation rejected: ' + error.message; }
}
el('run').addEventListener('click', () => execute(() => controller.run()));
el('resume').addEventListener('click', () => execute(() => controller.resume()));
el('cancel').addEventListener('click', () => { controller.cancel(); el('status').textContent = 'Cancellation requested. Retaining completed work.'; });
el('export').addEventListener('click', async () => {
  try { const text = await controller.export(); if (text !== null) { el('project').value = text; el('status').textContent = 'Project JSON ready to copy.'; } }
  catch (error) { el('status').textContent = 'Export rejected: ' + error.message; }
});
el('reopen').addEventListener('click', async () => {
  try { if (await controller.reopen(el('project').value)) el('status').textContent = 'Imported evidence checked for consistency. Restart unavailable.'; }
  catch (error) { el('status').textContent = 'Project rejected: ' + error.message; }
});
render();
