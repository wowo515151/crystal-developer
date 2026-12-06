import { h2ReferenceForGeometry, resultXyz, validateWebgpuQH2Input, webgpuQWorkerRequest } from './webgpu-q-contract.mjs';

const UPSTREAM_COMMIT = 'aad6fc7525488242b0665a7e0c5df019a1810b02';
const BUNDLE = `../../../assets/solvers/webgpu-q-v0.12.0/${UPSTREAM_COMMIT}/cpu-rhf-sto3g.js`;
let enginePromise;

function loadEngine() {
  if (!enginePromise) enginePromise = import(new URL(BUNDLE, self.location.href).href).then(module => {
    if (typeof module.runCpuH2 !== 'function') throw new Error('Pinned CPU RHF bundle does not expose the reviewed runCpuH2 entry point.');
    return module.runCpuH2;
  }).catch(error => { enginePromise = null; throw error; });
  return enginePromise;
}

function buildResult(raw, request) {
  if (!raw || raw.status !== 'ok' || raw.method !== 'RHF' || raw.basis !== 'STO-3G' || raw.charge !== 0 || raw.multiplicity !== 1) {
    throw new Error('CPU RHF calculation did not return a converged neutral singlet H2 result.');
  }
  const total = raw.energyEhTotal, electronic = raw.electronicEnergyEh, nuclear = raw.nuclearRepulsionEh;
  if (![total, electronic, nuclear].every(Number.isFinite) || !Number.isSafeInteger(raw.iterations) || raw.iterations < 1) {
    throw new Error('CPU RHF returned incomplete or non-finite energy fields.');
  }
  const xyz = resultXyz(raw);
  const distance = Math.hypot(...raw.coordinatesAngstrom[1].pos.map((value, index) => value - raw.coordinatesAngstrom[0].pos[index]));
  if (Math.abs(distance - request.distanceAngstrom) > 1e-8) throw new Error('CPU RHF output geometry differs from supplied H2 coordinates.');
  const reference = h2ReferenceForGeometry(distance);
  const metrics = [
    { label: 'RHF/STO-3G total energy (electronic + nuclear)', value: total, units: 'Eh' },
    { label: 'Electronic energy (derived from total − Vnn)', value: electronic, units: 'Eh' },
    { label: 'Nuclear repulsion energy', value: nuclear, units: 'Eh' },
    { label: 'RHF convergence', value: raw.converged ? 1 : 0, units: '1 = converged' },
    { label: 'SCF iterations', value: raw.iterations, units: 'iterations' },
    { label: 'Supplied H-H separation', value: distance, units: 'angstrom' },
  ];
  if (reference) metrics.push(
    { label: `Independent RHF/STO-3G H2 total reference at ${reference.distanceAngstrom} angstrom`, value: reference.totalEnergyEh, units: 'Eh' },
    { label: `Absolute reference residual at matching ${reference.distanceAngstrom} angstrom geometry`, value: Math.abs(total - reference.totalEnergyEh), units: 'Eh' },
  );
  return {
    summary: `webgpu-q v0.12.0 CPU path returned a converged RHF/STO-3G single point for neutral singlet H2 at the supplied geometry in ${raw.iterations} SCF iterations. The reported electronic energy is derived from total energy minus nuclear repulsion; geometry is not optimized.`,
    metrics,
    structure: { format: 'xyz', data: xyz, label: 'Supplied H2 geometry · not optimized', units: 'angstrom' },
    provenance: {
      engine: 'webgpu-q', release: 'v0.12.0', upstreamCommit: UPSTREAM_COMMIT,
      execution: 'CPU-only same-origin worker; WebGPU/GPU not used', method: 'Restricted Hartree–Fock single point', basis: 'STO-3G',
      electronicEnergyProvenance: 'Upstream HFResult.electronicEnergy is defined as total energy minus nuclear repulsion; derived, not an independent decomposition proof.',
      convergence: raw.converged, scfIterations: raw.iterations, coordinateUnits: 'angstrom', energyUnits: 'Eh',
      geometry: 'Supplied input H2 geometry; no optimization.',
      independentReference: reference ? `PySCF RHF/STO-3G H2 total energy at ${reference.distanceAngstrom} angstrom; same input geometry.` : 'No reference comparison reported because the supplied geometry differs from 0.735 angstrom.',
      scope: 'Neutral singlet H2 only at tested CPU RHF/STO-3G scope; no general molecule or GPU claim.',
      licenses: 'MIT application, PySCF-derived Apache-2.0 HF code, EMSL Basis Set Exchange CC-BY-4.0 attribution retained in bundled notices.',
    },
  };
}

self.addEventListener('message', async event => {
  if (event.data?.type !== 'run' || event.data.requestId !== 1) return;
  try {
    const request = validateWebgpuQH2Input(event.data.request);
    const runCpuH2 = await loadEngine();
    const engineRequest = webgpuQWorkerRequest(request);
    const result = buildResult(runCpuH2(engineRequest), request);
    self.postMessage({ type: 'result', requestId: 1, result });
  } catch (error) {
    self.postMessage({ type: 'error', requestId: 1, message: String(error?.message || error).slice(0, 320) });
  }
});
