import { ChainAController } from '../../../packages/chains/src/chain-a-controller.ts';
import { inspectChainASelection } from '../../../packages/chains/src/chain-a-study.ts';

const element = id => document.getElementById(id);
const status = message => { element('status').textContent = message; };
const controller = new ChainAController();
let capture;
let saving = false;
function controls() {
  const { busy, study } = controller.state;
  element('run').disabled = busy || saving || !capture;
  element('cancel').disabled = !busy;
  element('export').disabled = busy || saving || !study;
  element('reopen').disabled = busy || saving || !element('package-file').files[0];
  element('package-file').disabled = busy || saving;
  element('selection').disabled = busy || saving || !study;
}
function render() {
  const { study } = controller.state;
  if (!study) { controls(); return; }
  element('cohort').textContent = 'Retained ordered cohort: ' + study.rows.map(row => row.cid).join(', ');
  const select = element('selection'); select.replaceChildren();
  for (const row of study.rows) {
    const option = document.createElement('option');
    option.value = row.cid; option.textContent = 'CID ' + row.cid + ' · ' + row.status; select.append(option);
  }
  select.value = study.selection.cid; showSelection(); controls();
}
function showSelection() {
  const { study, imported } = controller.state;
  if (!study) return;
  const row = study.rows.find(item => item.cid === study.selection.cid);
  const source = study.capture.records.find(item => item.cid === row?.cid);
  element('source').textContent = source?.sdf
    ? source.representation + ' · ' + source.retrievedAt + ' · ' + source.rights + ' · SHA-256 ' + source.sha256
    : 'Source unavailable.';
  const output = row?.result?.outputs[0];
  element('identity').textContent = output?.artifact
    ? (imported ? 'Imported result, integrity checked only · SHA-256 ' : 'Native result SHA-256 ') + output.artifact.sha256 + ' · source ' + source.sourceUrl
    : 'No retained histogram · ' + (row?.reason ?? row?.status ?? 'unknown');
  const body = element('metrics'); body.replaceChildren();
  const metrics = output?.artifact?.value?.metrics;
  for (const metric of Array.isArray(metrics) ? metrics : []) {
    if (!metric || typeof metric !== 'object') continue;
    const tr = document.createElement('tr');
    for (const value of [metric.label, metric.value, metric.units]) {
      const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
    }
    body.append(tr);
  }
  const inspection = inspectChainASelection(study);
  const sites = element('sites'); sites.replaceChildren();
  for (const site of inspection.siteMapping) {
    const tr = document.createElement('tr');
    for (const value of [site.projectedIndex, site.sourceIndex, site.label, site.coordinatesAngstrom?.join(', ') ?? 'Unknown']) {
      const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
    }
    sites.append(tr);
  }
  const steps = element('steps'); steps.replaceChildren();
  for (const step of inspection.steps) {
    const li = document.createElement('li'), title = document.createElement('p'), detail = document.createElement('pre');
    title.textContent = step.id + ' · ' + (step.operator ?? 'Unknown operator') + ' · ' + step.status;
    detail.textContent = JSON.stringify({ binding: step.binding, parameters: step.parameters, receipt: step.receipt,
      artifact: step.artifact, code: step.code }, null, 2);
    li.append(title, detail); steps.append(li);
  }
}
element('selection').addEventListener('change', () => { controller.select(element('selection').value); showSelection(); });
element('run').addEventListener('click', async () => {
  const pending = controller.run(capture); controls(); status('Running retained cohort.');
  try {
    if (await pending) {
      render(); const counts = controller.state.study.counts;
      status('Completed ' + counts.completed + ' of ' + counts.requested + ' requested records. Scientific qualification: 0.');
    }
  } catch (error) { status(error.message); }
  finally { controls(); }
});
element('cancel').addEventListener('click', () => { controller.cancel(); controls(); });
element('export').addEventListener('click', async () => {
  saving = true; controls();
  try {
    const result = await controller.export();
    if (result) {
      const url = URL.createObjectURL(new Blob([result.text], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a'); link.href = url; link.download = 'chain-a-cid-' + controller.state.study.selection.cid + '.json';
      document.body.append(link);
      try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
      status('Package file prepared from the retained study and selection.');
    }
  } catch (error) { status(error.message); }
  finally { saving = false; controls(); }
});
element('reopen').addEventListener('click', async () => {
  const file = element('package-file').files[0];
  if (!file) return;
  const pending = controller.reopenFile(file); controls();
  try { if (await pending) { render(); status('Package integrity checked. Imported evidence remains unverified.'); } }
  catch (error) { status('Package rejected: ' + error.message); }
  finally { controls(); }
});
element('package-file').addEventListener('change', controls);
try {
  const response = await fetch('/retained-cohort.json');
  if (!response.ok) throw Error('Retained cohort unavailable');
  capture = await response.json();
  element('cohort').textContent = 'Requested CIDs in order: ' + capture.records.map(record => record.cid).join(', ');
  controls(); status(capture.records.length + ' retained outcomes ready.');
} catch (error) { status(error.message); }
