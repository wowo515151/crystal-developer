import { getSolver, publicSolverList } from '../../dataviewer/solvers/registry.mjs';
import { gmshMeshSnapshot } from '../../dataviewer/solvers/adapters/gmsh-mesh-host.mjs';
import { GMSH_FAILURE_CODES } from '../../dataviewer/solvers/adapters/gmsh-mesh-contract.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const id = 'gmsh-unit-cube-mesh';
const nonce = new URL(location.href).searchParams.get('nonce');
const entry = getSolver(id, { enableGmshMesh: true });
const model = threads => ({ schema: 1, geometry: 'unit-cube', size: 0.5, threads });
const RealWorker = globalThis.Worker;
let created = 0, started = 0, hold = false, held = [];
globalThis.Worker = class extends RealWorker {
  constructor(...args) {
    super(...args); created++;
    this.addEventListener('message', event => {
      if (event.data?.type === 'started') started++;
      if (event.data?.type === 'result' && hold) {
        event.stopImmediatePropagation(); held.push([this, event.data]);
      }
    });
  }
};
async function until(condition) {
  const end = performance.now() + 75000;
  while (!condition()) {
    check(performance.now() < end, 'WAIT');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
function checkResult(result, threads) {
  const [nodes, tetrahedra, volume] = result.metrics;
  check(nodes.label === 'Mesh nodes' && nodes.value >= 8 && tetrahedra.label === 'Tetrahedra'
    && tetrahedra.value >= 5 && volume.label === 'Mesh volume' && Math.abs(volume.value - 1) <= 1e-6, 'MESH');
  const p = result.provenance;
  check(p.solver === 'Gmsh' && p.requestedThreads === threads && p.sharedMemory && p.isolated
    && p.observedRuntimeWorkers > 0 && /^[0-9a-f]{64}$/.test(p.modelHash), 'RUNTIME');
}
try {
  check(crossOriginIsolated && typeof SharedArrayBuffer === 'function', 'ISOLATION');
  check(!getSolver(id) && !publicSolverList().some(e => e.id === id) && entry
    && publicSolverList({ enableGmshMesh: true }).filter(e => e.id === id).length === 1, 'REGISTRY');
  let invalid = false;
  try { await entry.run({ ...model(2), script: 'rejected' }); } catch { invalid = true; }
  check(invalid && created === 0, 'INVALID');
  const first = await entry.run(model(1)); checkResult(first, 1);
  const second = await entry.run(model(2)); checkResult(second, 2);
  check(first.provenance.modelHash !== second.provenance.modelHash, 'BINDING');
  hold = true;
  const controller = new AbortController();
  const cancelled = entry.run(model(2), { signal: controller.signal }).then(() => false, e => e.code === 'CANCELLED');
  const survivor = entry.run(model(1));
  await until(() => held.length === 1);
  controller.abort();
  check(await cancelled && gmshMeshSnapshot().running === 1 && gmshMeshSnapshot().queued === 1
    && created === 3 && started === 3, 'LEASE');
  hold = false;
  for (const [worker, data] of held.splice(0)) worker.dispatchEvent(new MessageEvent('message', { data }));
  checkResult(await survivor, 1);
  await until(() => gmshMeshSnapshot().running === 0);
  check(created === 4 && started === 4, 'REUSE');
  await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce },
    body: JSON.stringify({ ok: true, created, started, checked: 3, cancelled: 1, shared: true, allocated: true }) });
} catch (error) {
  const code = GMSH_FAILURE_CODES.includes(error?.message) || /^(WAIT|MESH|RUNTIME|ISOLATION|REGISTRY|INVALID|BINDING|LEASE|REUSE|GMSH_HOST_UNAVAILABLE)$/.test(error?.message ?? '')
    ? error.message : 'UNCLASSIFIED';
  await fetch('/result', { method: 'POST', headers: { 'x-probe-nonce': nonce }, body: JSON.stringify({ ok: false, code }) });
}
