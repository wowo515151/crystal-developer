import { ChainEController, inspectChainE } from '../../../packages/chains/src/chain-e-controller.ts';
const element = id => document.getElementById(id);
const controller = new ChainEController();
const status = message => { element('status').textContent = message; };
function controls() {
  const { busy, result } = controller.state;
  for (const id of ['fixture','h','k','l','run','reopen']) element(id).disabled = busy;
  element('cancel').disabled = !busy;
  element('export').disabled = busy || !result;
}
function render() {
  const { result, imported } = controller.state;
  if (!result) { controls(); return; }
  const view = inspectChainE(result);
  element('identity').textContent = (imported ? 'Imported, integrity checked only' : 'Native result') +
    ' · ' + view.source.id + ' · source SHA-256 ' + view.source.sha256;
  element('source').textContent = JSON.stringify({ source: view.source, frame: view.frame, record: view.original }, null, 2);
  element('mapping').textContent = view.geometry ? JSON.stringify({ periodicAxes: view.geometry.periodicAxes,
    units: view.geometry.lengthUnits, lattice: view.geometry.latticeVectorsAngstrom,
    sites: view.geometry.fractionalSites, mapping: view.geometry.siteMapping }, null, 2) : 'Geometry unavailable.';
  element('plane').textContent = view.plane ? JSON.stringify(view.plane, null, 2) : 'Plane unavailable.';
  const steps = element('steps'); steps.replaceChildren();
  for (const step of view.steps) {
    const li = document.createElement('li'), title = document.createElement('p'), detail = document.createElement('pre');
    title.textContent = step.id + ' · ' + step.operator + ' · ' + step.status;
    detail.textContent = JSON.stringify({ binding: step.binding, parameters: step.parameters, receipt: step.receipt,
      artifactSHA256: step.artifactSHA256, code: step.code }, null, 2);
    li.append(title, detail); steps.append(li);
  }
  controls();
}
element('run').addEventListener('click', async () => {
  const indices = ['h','k','l'].map(id => element(id).valueAsNumber);
  if (!indices.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 20)) { status('Enter integer indices within ±20.'); return; }
  const pending = controller.run(element('fixture').value, indices); controls(); status('Running native chain.');
  try { if (await pending) { render(); status('Native chain completed. Inspect retained step statuses.'); } }
  catch (error) { status('Run rejected: ' + error.message); }
  finally { controls(); }
});
element('cancel').addEventListener('click', () => { controller.cancel(); controls(); status('Pending operation superseded. Prior result retained.'); });
element('export').addEventListener('click', async () => {
  try { const text = await controller.export(); if (text !== null) { element('package').value = text; status('Portable JSON ready in the text field.'); } }
  catch (error) { status('Export rejected: ' + error.message); }
});
element('reopen').addEventListener('click', async () => {
  const pending = controller.reopen(element('package').value); controls(); status('Inspecting portable evidence.');
  try { if (await pending) { render(); status('Integrity checked. Imported evidence remains unverified.'); } }
  catch (error) { status('Package rejected: ' + error.message); }
  finally { controls(); }
});
