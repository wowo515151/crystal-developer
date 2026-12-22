import { getSolver, publicSolverList } from '../../dataviewer/solvers/registry.mjs';
const id = 'highs-wasm-mt-lp', nonce = new URL(location.href).searchParams.get('nonce');
let code = 'REGISTRY', checked = 0, workers = 0, messages = 0;
const check = ok => { if (!ok) throw Error(code); };
try {
  check(crossOriginIsolated && typeof SharedArrayBuffer === 'function' && !getSolver(id));
  check(!publicSolverList().some(e => e.id === id));
  const entry = getSolver(id, { enableHighsWasmMT: true });
  check(entry && publicSolverList({ enableHighsWasmMT: true }).filter(e => e.id === id).length === 1);
  const fixtures = [
    { objective: [3,2], rows: [{coefficients:[1,1],upper:4},{coefficients:[1,0],upper:2},{coefficients:[0,1],upper:3}], x:[2,2], dual:[2,1,0], value:10 },
    { objective: [4,3], rows: [{coefficients:[1,1],upper:5},{coefficients:[1,0],upper:2},{coefficients:[0,1],upper:4}], x:[2,3], dual:[3,1,0], value:17 },
  ];
  code = 'CERTIFICATE';
  for (const f of fixtures) {
    check(f.rows.every(r => r.coefficients.reduce((s, a, i) => s + a * f.x[i], 0) <= r.upper));
    check(f.objective.every((c, j) => f.rows.reduce((s, r, i) => s + r.coefficients[j] * f.dual[i], 0) >= c));
    check(f.objective.reduce((s, c, i) => s + c * f.x[i], 0) === f.value
      && f.rows.reduce((s, r, i) => s + r.upper * f.dual[i], 0) === f.value);
    code = 'SOLVE';
    const result = await entry.run({ objective: f.objective, rows: f.rows });
    code = 'RESULT';
    check(result.metrics.map(m => m.value).every((n, i) => n === [f.value, ...f.x][i])
      && result.metrics.length === 3 && result.provenance.variant === 'mt'
      && result.provenance.requestedThreads === 2 && result.provenance.sharedMemoryObserved === true
      && /^[a-f0-9]{64}$/.test(result.provenance.modelHash));
    checked++; workers += result.provenance.nestedWorkers; messages += result.provenance.workerMessages;
  }
  code = 'INVALID';
  let rejected = false;
  try { await entry.run({ objective: [1, 2], rows: [], extra: true }); } catch { rejected = true; }
  check(rejected);
  code = 'PASS';
} catch (e) {
  if (/^HMT_(BIND|ISOLATION|ASSET|IMPORT|INIT|SOLVE|RESULT|RELEASE|HOST_UNAVAILABLE)$/.test(e?.message ?? '')) code = e.message;
}
await fetch('/result', { method:'POST', headers:{ 'x-probe-nonce':nonce }, body:JSON.stringify({ code, checked, workers, messages }) });
