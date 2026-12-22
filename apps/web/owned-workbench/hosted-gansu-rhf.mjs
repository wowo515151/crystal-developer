import { getSolver, publicSolverList } from '../../../dataviewer/solvers/registry.mjs';
import { gansuRHFWorkerSnapshot } from '../../../dataviewer/solvers/adapters/gansu-rhf-host.mjs';

// Independent PySCF RHF/STO-3G reference, H2 at 1.4 bohr, total energy in Eh.
// https://mochizuki-tus.github.io/QM_Textbook_EN/ch37_scf_roothaan_hall.html
const reference = -1.11671432506, tolerance = 1e-5;
const check = (ok, code) => { if (!ok) throw Error(code); };
const allowed = new Set(['REGISTRY', 'REFERENCE', 'BINDING', 'INVALID', 'CANCEL',
  'GANSU_HOST', 'GANSU_WORKER', 'GANSU_PROTOCOL', 'GANSU_FALLBACK', 'GANSU_SOLVE', 'GANSU_RESULT', 'OTHER']);
let code = 'OTHER', workers = 0, terminated = 0;
const RealWorker = globalThis.Worker;
globalThis.Worker = class extends RealWorker {
  constructor(...args) { super(...args); workers++; }
  terminate() { terminated++; return super.terminate(); }
};
try {
  const id = 'gansu-lite-h2-rhf';
  const entry = getSolver(id, { enableGansuRHF: true });
  check(getSolver(id) === null && entry && publicSolverList({ enableGansuRHF: true }).some(x => x.id === id), 'REGISTRY');
  const rejected = await entry.run({ bondBohr: NaN }).then(() => false, () => true);
  check(rejected, 'INVALID');
  const first = entry.run({ bondBohr: 1.4 }), second = entry.run({ bondBohr: 1.4 });
  const results = await Promise.all([first, second]);
  for (const result of results) {
    check(result.provenance.commit === '58237bc616e9795f393b3d5272805ecef6d377ad'
      && result.provenance.backend === 'WASM' && result.provenance.bondBohr === 1.4, 'BINDING');
    check(Math.abs(result.metrics[0].value - reference) <= tolerance, 'REFERENCE');
  }
  const controller = new AbortController();
  const cancelled = entry.run({ bondBohr: 1.4 }, { signal: controller.signal })
    .then(() => false, error => error.code === 'CANCELLED');
  controller.abort();
  check(await cancelled, 'CANCEL');
  await new Promise(done => setTimeout(done, 0));
  check(workers === 2 && terminated === 2 && gansuRHFWorkerSnapshot().running === 0, 'CANCEL');
  code = 'PASS';
} catch (error) {
  const candidate = error?.code ?? error?.message;
  code = allowed.has(candidate) ? candidate : 'OTHER';
}
await fetch('/__gansu_result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-probe-nonce': new URL(location.href).searchParams.get('nonce') },
  body: JSON.stringify({ code, workers, terminated }) });
