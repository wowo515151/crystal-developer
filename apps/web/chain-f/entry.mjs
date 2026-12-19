import { ChainFController, inspectChainF } from '../../../packages/chains/src/chain-f-controller.ts';

const element = id => document.getElementById(id);
async function request(path, signal, value) {
  const response = await fetch(path, value === undefined ? { signal } : {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? 'Local request failed.');
  return body;
}
const controller = new ChainFController({
  choices: signal => request('/chain-f/cases', signal),
  run: (studyId, unknowns, signal) => request('/chain-f/run', signal, { studyId, unknowns }),
  inspect: (project, signal) => request('/chain-f/inspect', signal, { project })
});
const status = message => { element('status').textContent = message; };
const show = (id, data) => { element(id).textContent = JSON.stringify(data, null, 2); };
function controls() {
  const { busy, choices, presentation } = controller.state;
  for (const id of ['study','run','reopen']) element(id).disabled = busy || !choices.length;
  for (const input of element('unknowns').querySelectorAll('input')) input.disabled = busy;
  element('cancel').disabled = !busy;
  element('export').disabled = busy || !presentation;
}
function render() {
  const presentation = controller.state.presentation;
  if (!presentation) return;
  const view = inspectChainF(presentation);
  const cost = presentation.evidence.result.outputs[0]?.artifact?.value?.cost;
  show('summary', { trust: view.trust, study: view.source.studyId, currency: cost?.currency,
    priceDate: cost?.priceDate, completeness: cost?.completeness, financiallyRankable: cost?.financiallyRankable,
    costPerKgAccepted: cost?.costPerKgAccepted, consumedMaterialValue: cost?.consumedMaterialValue,
    purchaseCashOutlay: cost?.purchaseCashOutlay, batchCost: cost?.batchCost,
    categories: cost?.categories, missing: cost?.missing, limitations: cost?.limitations });
  show('inputs', { source: view.source, declaredUnreported: view.case.unreported,
    caseSHA256: view.case.caseSHA256, original: view.sourceStudy, effective: view.effective });
  show('steps', view.steps);
}
element('run').addEventListener('click', async () => {
  const unknowns = [...element('unknowns').querySelectorAll('input:checked')].map(input => input.value);
  const pending = controller.run(element('study').value, unknowns);
  controls(); status('Running the declared native case.');
  try { if (await pending) { render(); status('Native case retained. Inspect the conditional evidence.'); } }
  catch (error) { status('Run rejected: ' + error.message); }
  finally { controls(); }
});
element('cancel').addEventListener('click', () => {
  controller.cancel(); controls(); status('Pending request superseded. Previous evidence retained.');
});
element('export').addEventListener('click', () => {
  try { element('package').value = controller.export(); status('Portable JSON ready in the text field.'); }
  catch (error) { status('Export rejected: ' + error.message); }
});
element('reopen').addEventListener('click', async () => {
  const pending = controller.reopen(element('package').value);
  controls(); status('Inspecting portable evidence.');
  try { if (await pending) { render(); status('Integrity checked. Imported evidence remains untrusted.'); } }
  catch (error) { status('Package rejected: ' + error.message); }
  finally { controls(); }
});
try {
  await controller.load();
  const choices = controller.state.choices;
  for (const choice of choices) {
    const option = document.createElement('option');
    option.value = choice.source.studyId; option.textContent = choice.source.studyId;
    element('study').append(option);
  }
  for (const key of choices[0]?.unknowns ?? []) {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'checkbox'; input.value = key;
    label.append(input, document.createTextNode(' ' + key + ' '));
    element('unknowns').append(label);
  }
  status('Source studies loaded.');
} catch (error) { status('Source studies unavailable: ' + error.message); }
finally { controls(); }
