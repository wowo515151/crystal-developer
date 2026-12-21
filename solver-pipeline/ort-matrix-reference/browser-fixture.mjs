import { getSolver, publicSolverList } from '../../dataviewer/solvers/registry.mjs';
import { ORT_CODES } from '../../dataviewer/solvers/adapters/ort-matrix-contract.mjs';
const nonce = new URL(location.href).searchParams.get('nonce');
const check = ok => { if (!ok) throw Error('ORT_FIXTURE'); };
const id = 'onnx-runtime-web-matrix';
const input = [1, 2, 3, 4];
const report = { wasm: 'ORT_FIXTURE', webgpu: 'ORT_FIXTURE', registry: false, invalid: false };
try {
  check(!getSolver(id) && !publicSolverList().some(e => e.id === id));
  const entry = getSolver(id, { enableOrtMatrix: true });
  check(entry && publicSolverList({ enableOrtMatrix: true }).filter(e => e.id === id).length === 1);
  report.registry = true;
  try { await entry.run({ provider: 'wasm', matrix: [1, 2, 3, Infinity] }); }
  catch { report.invalid = true; }
  check(report.invalid);
  for (const provider of ['wasm', 'webgpu']) {
    try {
      const result = await entry.run({ provider, matrix: input });
      check(result.metrics.length === 4 && result.metrics.every((m, i) => m.value === input[i])
        && result.provenance.provider === provider && /^[a-f0-9]{64}$/.test(result.provenance.requestHash)
        && (provider === 'wasm' ? result.provenance.nestedWorkers > 0 && result.provenance.workerMessages > 0
          : result.provenance.gpuDispatches > 0));
      report[provider] = 'PASS';
      report[provider + 'Evidence'] = { workers: result.provenance.nestedWorkers,
        messages: result.provenance.workerMessages, dispatches: result.provenance.gpuDispatches };
    } catch (e) {
      report[provider] = ORT_CODES.includes(e?.message) ? e.message : 'ORT_FIXTURE';
    }
  }
} catch {}
await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce }, body: JSON.stringify(report) });
