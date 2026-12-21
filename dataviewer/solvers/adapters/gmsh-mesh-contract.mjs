import { validateSolverResult } from '../adapter-contract.mjs';

const invalid = () => { throw new TypeError('Invalid bounded Gmsh cube mesh request or result.'); };
export const GMSH_FAILURE_CODES = Object.freeze(['GMSH_BINDING', 'GMSH_MESH', 'GMSH_RESULT',
  ...['GMSH_IMPORT', 'GMSH_INIT', 'GMSH_OPTIONS', 'GMSH_GEOMETRY'].flatMap(phase =>
    [phase, ...['EVAL', 'WASM', 'WORKER', 'CONNECT', 'OTHER'].map(kind => phase + '_' + kind)])]);
export function prepareGmshMesh(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  const keys = ['schema', 'geometry', 'size', 'threads'];
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some(k => !keys.includes(k))) invalid();
  const fields = keys.map(k => {
    const d = Object.getOwnPropertyDescriptor(value, k);
    if (!d?.enumerable || !Object.hasOwn(d, 'value')) invalid();
    return d.value;
  });
  const [schema, geometry, size, threads] = fields;
  if (schema !== 1 || geometry !== 'unit-cube' || ![0.25, 0.5].includes(size) || ![1, 2].includes(threads)) invalid();
  return Object.freeze({ schema, geometry, size, threads });
}
export async function gmshRequestHash(input) {
  const bytes = new TextEncoder().encode(JSON.stringify(prepareGmshMesh(input)));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(x => x.toString(16).padStart(2, '0')).join('');
}
export function validateGmshMeshResult(raw, input, hash) {
  const request = prepareGmshMesh(input);
  if (!raw || raw.hash !== hash || !/^[0-9a-f]{64}$/.test(hash)
    || !Number.isSafeInteger(raw.nodes) || raw.nodes < 4 || raw.nodes > 200000
    || !Number.isSafeInteger(raw.tetrahedra) || raw.tetrahedra < 1 || raw.tetrahedra > 200000
    || !Number.isFinite(raw.volume) || Math.abs(raw.volume - 1) > 1e-6
    || !Number.isSafeInteger(raw.runtimeWorkers) || raw.runtimeWorkers < 0 || raw.runtimeWorkers > 32
    || raw.sharedMemory !== true || raw.isolated !== true || raw.threads !== request.threads) invalid();
  return validateSolverResult({ summary: 'Gmsh unit-cube tetrahedral mesh; bounded preprocessing only.',
    metrics: [{ label: 'Mesh nodes', value: raw.nodes, units: 'nodes' },
      { label: 'Tetrahedra', value: raw.tetrahedra, units: 'elements' },
      { label: 'Mesh volume', value: raw.volume, units: 'coordinate units cubed' }],
    provenance: { solver: 'Gmsh', version: '0.4.0 gmsh-wasm', modelHash: hash, geometry: request.geometry,
      requestedThreads: request.threads, observedRuntimeWorkers: raw.runtimeWorkers,
      sharedMemory: raw.sharedMemory, isolated: raw.isolated,
      evidence: 'mesh generation; worker allocation does not prove concurrent kernel work' } });
}
