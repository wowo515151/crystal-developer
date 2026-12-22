const check = (ok, code) => { if (!ok) throw Error(code); };
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(predicate) {
  const deadline = Date.now() + 15000;
  while (!predicate()) { check(Date.now() < deadline, 'WAIT'); await tick(); }
}
async function page(query) {
  const frame = document.createElement('iframe');
  frame.src = '/dataviewer/solvers/index.html?' + query;
  document.body.append(frame);
  await until(() => frame.contentWindow?.CrystalSolvers);
  return frame;
}
const id = 'highs-js-bounded-lp';
const model = { objective: [3, 2], rows: [
  { coefficients: [1, 1], upper: 4 }, { coefficients: [1, 0], upper: 2 }, { coefficients: [0, 1], upper: 3 }
] };
// Fixed primal/dual certificate for the existing authored example.
const primal = [2, 2], dual = [2, 1, 0];
async function main() {
  check(model.rows.every(({ coefficients: a, upper }) => a[0]*primal[0]+a[1]*primal[1] <= upper)
    && model.objective.every((c,j) => model.rows.reduce((s,r,i) => s+r.coefficients[j]*dual[i],0) >= c)
    && model.objective[0]*primal[0]+model.objective[1]*primal[1] === 10
    && model.rows.reduce((s,r,i) => s+r.upper*dual[i],0) === 10, 'CERTIFICATE');
  const off = await page('solver=' + id);
  check(off.contentDocument.querySelector('#run-button').disabled
    && !off.contentWindow.CrystalSolvers.list().some(x => x.id === id), 'DEFAULT');
  check(await off.contentWindow.CrystalSolvers.run(id, model).then(() => false, () => true), 'REJECT');
  off.remove();
  const frame = await page('solver=' + id + '&optIn=highs-lp');
  const win = frame.contentWindow, doc = frame.contentDocument;
  const input = doc.querySelector('#input-json'), run = doc.querySelector('#run-button'), cancel = doc.querySelector('#cancel-button');
  const status = doc.querySelector('#run-status');
  check(!run.disabled && JSON.stringify(JSON.parse(input.value)) === JSON.stringify(model), 'OPEN');
  run.click();
  await until(() => status.dataset.kind === 'success' || status.dataset.kind === 'error');
  check(status.dataset.kind === 'success', 'RUN');
  const result = win.CrystalSolvers.getState().result;
  check(result?.provenance?.solver === 'HiGHS-JS' && /^[a-f0-9]{64}$/.test(result.provenance.modelHash)
    && JSON.stringify(result.metrics.map(x => x.value)) === '[10,2,2]', 'RESULT');
  input.value = JSON.stringify({ ...model, script: 'invalid' });
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  run.click();
  await until(() => status.dataset.kind === 'error');
  check(!win.CrystalSolvers.getState().hasResult && !run.disabled, 'INVALID');
  input.value = JSON.stringify(model);
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  const RealWorker = win.Worker;
  let held, worker, gate = true, terminated = false;
  win.Worker = class extends RealWorker {
    constructor(...args) {
      super(...args); worker = this;
      this.addEventListener('message', event => {
        if (gate && event.data?.type === 'result') { event.stopImmediatePropagation(); held = event.data; }
      }, { once: false });
    }
    terminate() { terminated = true; return super.terminate(); }
  };
  run.click();
  await until(() => held);
  check(!cancel.disabled, 'PENDING');
  cancel.click();
  await until(() => !run.disabled);
  check(!win.CrystalSolvers.getState().hasResult && cancel.disabled, 'CANCEL');
  gate = false; worker.dispatchEvent(new win.MessageEvent('message', { data: held }));
  await until(() => terminated);
  win.Worker = RealWorker;
  frame.remove();
}
const nonce = new URL(location.href).searchParams.get('nonce');
try {
  await main();
  await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce }, body: JSON.stringify({ ok: true }) });
} catch (error) {
  const code = /^[A-Z_]{1,32}$/.test(error?.message ?? '') ? error.message : 'UNCLASSIFIED';
  await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce }, body: JSON.stringify({ ok: false, code }) });
}
