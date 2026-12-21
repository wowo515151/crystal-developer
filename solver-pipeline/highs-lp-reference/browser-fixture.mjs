import { highsLPAdapter, highsLPWorkerSnapshot } from '../../dataviewer/solvers/adapters/highs-lp-host.mjs';
import { prepareHighsLP, validateHighsLPResult } from '../../dataviewer/solvers/adapters/highs-lp-contract.mjs';

// Authored continuous LPs. Primal and dual certificates are fixed before execution.
const fixtures = [
  { model: { objective: [3, 2], rows: [
    { coefficients: [1, 1], upper: 4 }, { coefficients: [1, 0], upper: 2 }, { coefficients: [0, 1], upper: 3 }] },
    primal: [2, 2], dual: [2, 1, 0], objective: 10 },
  { model: { objective: [4, 3], rows: [
    { coefficients: [1, 1], upper: 5 }, { coefficients: [1, 0], upper: 2 }, { coefficients: [0, 1], upper: 4 }] },
    primal: [2, 3], dual: [3, 1, 0], objective: 17 },
];
const check = (condition, code) => { if (!condition) throw Error(code); };
const runHighsLP = (...args) => highsLPAdapter.run(...args);
const tick = () => new Promise(done => setTimeout(done, 20));
let workerFailure;
async function until(predicate) {
  const deadline = Date.now() + 15000;
  while (!predicate()) { if (workerFailure) throw workerFailure; check(Date.now() < deadline, 'WAIT'); await tick(); }
}
const track = promise => {
  void promise.catch(error => { workerFailure = error; });
  return promise;
};
function certificate({ model, primal: x, dual: y, objective }) {
  check(x.every(v => v >= 0) && y.every(v => v >= 0), 'SIGN');
  check(model.rows.every(({ coefficients: a, upper }) => a[0] * x[0] + a[1] * x[1] <= upper), 'PRIMAL');
  check(model.objective.every((c, j) => model.rows.reduce((s, r, i) => s + r.coefficients[j] * y[i], 0) >= c), 'DUAL');
  check(model.objective[0] * x[0] + model.objective[1] * x[1] === objective
    && model.rows.reduce((s, r, i) => s + r.upper * y[i], 0) === objective, 'CERTIFICATE');
}
function checkResult(result, fixture) {
  check(result.provenance.solver === 'HiGHS-JS' && result.provenance.kernel === 'single-threaded'
    && /^[a-f0-9]{64}$/.test(result.provenance.modelHash), 'BINDING');
  const values = result.metrics.map(m => m.value);
  check(values[0] === fixture.objective && values[1] === fixture.primal[0]
    && values[2] === fixture.primal[1], 'OPTIMUM');
}
let created = 0, started = 0, held = [], gate = true;
const RealWorker = globalThis.Worker;
// Test-only delivery gate. It never replaces worker computation or its messages.
globalThis.Worker = class extends RealWorker {
  constructor(...args) {
    super(...args); created++;
    this.addEventListener('message', event => {
      if (event.data?.type === 'started') started++;
      if (event.data?.type === 'result' && gate) {
        event.stopImmediatePropagation(); held.push([this, event.data]);
      }
    });
  }
};
function release() {
  gate = false;
  for (const [worker, data] of held.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
}
async function main() {
  fixtures.forEach(certificate);
  const first = fixtures.map(f => track(runHighsLP(f.model)));
  await until(() => held.length === 2);
  check(created === 2 && started === 2 && highsLPWorkerSnapshot().running === 2, 'TWO_WORKERS');
  release();
  const results = await Promise.all(first);
  results.forEach((r, i) => checkResult(r, fixtures[i]));
  check(results[0].provenance.modelHash !== results[1].provenance.modelHash, 'DISTINCT_BINDING');
  let rejected = false;
  try { validateHighsLPResult({ status: 'Optimal', modelHash: results[1].provenance.modelHash,
    objective: 10, x1: 2, x2: 2 }, fixtures[0].model, results[0].provenance.modelHash); } catch { rejected = true; }
  check(rejected, 'SWAP_REJECT');
  rejected = false;
  try { prepareHighsLP({ ...fixtures[0].model, script: 'rejected' }); } catch { rejected = true; }
  check(rejected, 'INVALID_REJECT');
  gate = true;
  const active = new AbortController(), queued = new AbortController();
  const cancelled = runHighsLP(fixtures[0].model, { signal: active.signal }).then(() => false, e => e.code === 'CANCELLED');
  const survivor = track(runHighsLP(fixtures[1].model));
  const neverStarted = runHighsLP(fixtures[0].model, { signal: queued.signal }).then(() => false, e => e.code === 'CANCELLED');
  queued.abort();
  await until(() => held.length === 2);
  active.abort();
  check(await cancelled && await neverStarted, 'CANCEL_RESPONSE');
  check(highsLPWorkerSnapshot().running === 2 && created === 4 && started === 4, 'LEASE_HELD');
  release();
  checkResult(await survivor, fixtures[1]);
  await until(() => highsLPWorkerSnapshot().running === 0);
  checkResult(await runHighsLP(fixtures[0].model), fixtures[0]);
  await until(() => highsLPWorkerSnapshot().running === 0);
  check(created === 5 && started === 5, 'REUSE');
  return { ok: true, created, started, certified: 2, cancelled: 2, reused: true, bound: true, invalid: true, leasesHeld: true };
}
const nonce = new URL(location.href).searchParams.get('nonce');
try {
  const report = await main();
  await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce }, body: JSON.stringify(report) });
} catch (error) {
  const code = /^[A-Z_]{1,32}$/.test(error?.message ?? '') ? error.message : 'UNCLASSIFIED';
  await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce }, body: JSON.stringify({ ok: false, code }) });
}
