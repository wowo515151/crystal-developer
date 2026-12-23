const check = (v, code) => { if (!v) throw Error(code); };
const until = async test => {
  const deadline = Date.now() + 20000;
  while (!test()) { check(Date.now() < deadline, 'WAIT'); await new Promise(r => setTimeout(r, 20)); }
};
const models = [
  { objective: [3,2], rows: [{ coefficients:[1,1], upper:4 }, { coefficients:[1,0], upper:2 }, { coefficients:[0,1], upper:3 }] },
  { objective: [4,3], rows: [{ coefficients:[1,1], upper:5 }, { coefficients:[1,0], upper:2 }, { coefficients:[0,1], upper:4 }] }
];
function optimum(result, expected) {
  check(result?.provenance?.solver === 'HiGHS-JS' && result.provenance.version === '1.16.1' &&
    /^[a-f0-9]{64}$/.test(result.provenance.modelHash) &&
    JSON.stringify(result.metrics.map(x => x.value)) === JSON.stringify(expected), 'OPTIMUM');
}
async function main() {
  // The fixed primal and dual certificates are checked before any solver invocation.
  for (const [i, [x,y,dual,value]] of [[2,2,[2,1,0],10],[2,3,[3,1,0],17]].entries()) {
    const m = models[i];
    check(m.rows.every(r => r.coefficients[0]*x+r.coefficients[1]*y <= r.upper) &&
      m.objective.every((c,j) => m.rows.reduce((s,r,k) => s+r.coefficients[j]*dual[k],0) >= c) &&
      m.objective[0]*x+m.objective[1]*y === value && m.rows.reduce((s,r,k) => s+r.upper*dual[k],0) === value, 'CERTIFICATE');
  }
  const frame = document.createElement('iframe');
  frame.src = '/dataviewer/solvers/index.html?solver=highs-js-bounded-lp&optIn=highs-lp';
  document.body.append(frame);
  await until(() => frame.contentWindow?.CrystalSolvers);
  const win = frame.contentWindow, doc = frame.contentDocument;
  const script = doc.createElement('script'); script.type = 'module';
  script.src = '/solver-pipeline/highs-lp-packaged-concurrent-reference/bridge.mjs'; doc.head.append(script);
  await until(() => win.highsConcurrencyProbe);
  const api = win.highsConcurrencyProbe, RealWorker = win.Worker;
  const localModel = i => win.JSON.parse(JSON.stringify(models[i]));
  let created = 0, started = 0, terminated = 0, gate = true;
  const held = [];
  // Delay delivery of real results only. Worker computation and protocol stay intact.
  win.Worker = class extends RealWorker {
    constructor(...args) {
      super(...args); created++;
      this.addEventListener('message', event => {
        if (event.data?.type === 'started') started++;
        if (gate && event.data?.type === 'result') {
          event.stopImmediatePropagation(); held.push([this, event.data]);
        }
      });
    }
    terminate() { terminated++; return super.terminate(); }
  };
  const run = doc.querySelector('#run-button'), status = doc.querySelector('#run-status');
  check(!run.disabled && JSON.stringify(JSON.parse(doc.querySelector('#input-json').value)) === JSON.stringify(models[0]), 'SELECTED');
  run.click(); await until(() => started === 1);
  const abort = new win.AbortController();
  const cancelled = api.run(localModel(1), { signal: abort.signal }).then(() => false, e => e.code === 'CANCELLED');
  await until(() => held.length === 2);
  check(created === 2 && started === 2 && api.snapshot().running === 2 && !win.CrystalSolvers.getState().hasResult, 'CONCURRENT');
  const queued = api.run(localModel(1));
  check(api.snapshot().queued === 1, 'QUEUE');
  abort.abort(); check(await cancelled, 'CANCEL');
  check(api.snapshot().running === 2 && api.snapshot().queued === 1 && created === 2, 'LEASE');
  gate = false;
  for (const [worker, data] of held.splice(0)) worker.dispatchEvent(new win.MessageEvent('message', { data }));
  const continuation = await queued;
  await until(() => status.dataset.kind === 'success' && api.snapshot().running === 0);
  const selected = win.CrystalSolvers.getState().result;
  optimum(selected, [10,2,2]); optimum(continuation, [17,2,3]);
  check(selected.provenance.modelHash !== continuation.provenance.modelHash && !doc.querySelector('#export-button').disabled &&
    doc.querySelector('#result-summary').textContent.includes('HiGHS') && created === 3 && started === 3 && terminated === 3 &&
    api.snapshot().queued === 0 && !api.snapshot().closed, 'DRAIN');
  win.Worker = RealWorker; frame.remove();
  return { ok:true, created, started, terminated, selected: selected.provenance.modelHash,
    continuation: continuation.provenance.modelHash, cancelled:1, queuedContinued:true, drained:true };
}
const nonce = new URL(location.href).searchParams.get('nonce');
try {
  const report = await main();
  await fetch('/result', { method:'POST', headers:{'x-probe-nonce':nonce}, body:JSON.stringify(report) });
} catch (error) {
  const code = /^[A-Z_]{1,32}$/.test(error?.message ?? '') ? error.message : 'UNCLASSIFIED';
  await fetch('/result', { method:'POST', headers:{'x-probe-nonce':nonce}, body:JSON.stringify({ok:false,code}) });
}
