import { getSolver, publicSolverList } from '../../dataviewer/solvers/registry.mjs';
import { ORT_CODES } from '../../dataviewer/solvers/adapters/ort-matrix-contract.mjs';
const nonce = new URL(location.href).searchParams.get('nonce');
const check = ok => { if (!ok) throw Error('ORT_FIXTURE'); };
const id = 'onnx-runtime-web-matrix';
const RealWorker = globalThis.Worker;
let created = 0;
globalThis.Worker = class extends RealWorker {
  constructor(...args) { super(...args); created++; }
};
let report = { code: 'ORT_FIXTURE', checked: 0, workers: 0, messages: 0 };
try {
  check(!getSolver(id) && !publicSolverList().some(e => e.id === id));
  const entry = getSolver(id, { enableOrtMatrix: true });
  check(entry && publicSolverList({ enableOrtMatrix: true }).filter(e => e.id === id).length === 1);
  let denied = false;
  try { await entry.run({ provider: 'webgpu', matrix: [1, 2, 3, 4] }); }
  catch (e) { denied = e?.message === 'ORT_PROVIDER_UNQUALIFIED'; }
  check(denied && created === 0);
  denied = false;
  try { await entry.run({ provider: 'wasm', matrix: [1, 2, 3, Infinity] }); }
  catch (e) { denied = e?.message === 'ORT_INPUT'; }
  check(denied && created === 0);
  for (const matrix of [[1, 2, 3, 4], [-16, 16, 0, 1]]) {
    const result = await entry.run({ provider: 'wasm', matrix });
    const p = result.provenance;
    check(result.metrics.length === 4 && result.metrics.every((m, i) => m.value === matrix[i])
      && p.provider === 'wasm' && p.requestedThreads === 2 && p.nestedWorkers > 0 && p.workerMessages > 0
      && p.gpuDispatches === 0 && /^[a-f0-9]{64}$/.test(p.requestHash));
    report.checked++; report.workers += p.nestedWorkers; report.messages += p.workerMessages;
  }
  check(created === 2);
  report.code = 'PASS';
} catch (e) {
  if (ORT_CODES.includes(e?.message)) report.code = e.message;
}
await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce }, body: JSON.stringify(report) });
