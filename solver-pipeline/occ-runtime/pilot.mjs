import { runOccGFN2 } from './occ-gfn2-adapter.mjs';
globalThis.runOccGFN2 = runOccGFN2;

const geometryField = document.querySelector('#geometry');
const runButton = document.querySelector('#run');
const cancelButton = document.querySelector('#cancel');
const status = document.querySelector('#status');
const resultView = document.querySelector('#result');
const referenceView = document.querySelector('#reference');
let controller;

runButton.addEventListener('click', async () => {
  controller?.abort();
  controller = new AbortController();
  runButton.disabled = true;
  cancelButton.disabled = false;
  status.textContent = 'Loading the browser-local GFN2 engine…';
  document.documentElement.dataset.calculation = 'running';
  resultView.textContent = 'Running…';
  referenceView.textContent = 'Loading the original packaged fixture…';
  try {
    const input = JSON.parse(geometryField.value);
    const output = await runOccGFN2(input, {
      signal: controller.signal,
      includeReference: true,
      progress: event => { status.textContent = `${event.stage}: ${event.message}`; },
    });
    const { nativeWaterReference, ...visibleResult } = output;
    resultView.textContent = JSON.stringify(visibleResult, null, 2);
    referenceView.textContent = JSON.stringify(nativeWaterReference, null, 2);
    status.textContent = 'Calculation completed in the browser. The geometry and reference were not uploaded.';
    document.documentElement.dataset.calculation = 'passed';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
    resultView.textContent = 'No result.';
    document.documentElement.dataset.calculation = error?.name === 'AbortError' ? 'cancelled' : 'failed';
  } finally {
    runButton.disabled = false;
    cancelButton.disabled = true;
  }
});
cancelButton.addEventListener('click', () => controller?.abort());
