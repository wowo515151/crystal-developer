import { ChainAController } from '../../../packages/chains/src/chain-a-controller.ts';

const element = id => document.getElementById(id);
const status = message => { element('status').textContent = message; };
const controller = new ChainAController();
let capture;
function controls() {
  const { busy, study } = controller.state;
  element('run').disabled = busy || !capture;
  element('cancel').disabled = !busy;
  element('export').disabled = busy || !study;
  element('reopen').disabled = busy || !element('package').value;
  element('selection').disabled = busy || !study;
}
function render() {
  const { study } = controller.state;
  if (!study) { controls(); return; }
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
  for (const metric of output?.artifact?.value.metrics ?? []) {
    const tr = document.createElement('tr');
    for (const value of [metric.label, metric.value, metric.units]) {
      const td = document.createElement('td'); td.textContent = String(value); tr.append(td);
    }
    body.append(tr);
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
  try {
    const result = await controller.export();
    if (result) { element('package').value = result.text; controls(); status('Package exported from the retained study and selection.'); }
  } catch (error) { status(error.message); }
});
element('reopen').addEventListener('click', async () => {
  const pending = controller.reopen(element('package').value); controls();
  try { if (await pending) { render(); status('Package integrity checked. Imported evidence remains unverified.'); } }
  catch (error) { status('Package rejected: ' + error.message); }
  finally { controls(); }
});
element('package').addEventListener('input', controls);
try {
  const response = await fetch('/retained-cohort.json');
  if (!response.ok) throw Error('Retained cohort unavailable');
  capture = await response.json(); controls(); status('Two retained records ready.');
} catch (error) { status(error.message); }
