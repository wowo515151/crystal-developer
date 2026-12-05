import { analyticLennardJones, validateRequest } from './request-contract.mjs';
import { initializeArguments, ljBridgeArrays } from './bridge-contract.mjs';

const WASM_SHA256 = '94e0ec3e81b6d26f52e7e42cfc823e4fcf970ebe428f497aa66db6e64d4bd307';
const BRIDGE_SOURCE_COMMIT = 'f362735706a3455ab37f2a16d94acf9cbbccdc2e';
const MAX_WASM_BYTES = 1_000_000;
let modulePromise;

function fail(success, module) {
  if (success) return;
  const detail = module?.UTF8ToString?.(module._molarium_last_error?.()) || 'OpenMM bridge operation failed';
  throw new Error(String(detail).slice(0, 240));
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function getModule() {
  if (!modulePromise) {
    modulePromise = (async () => {
      const jsUrl = new URL('./runtime/molarium-openmm.js', self.location.href);
      const wasmUrl = new URL('./runtime/molarium-openmm.wasm', self.location.href);
      if (jsUrl.origin !== self.location.origin || wasmUrl.origin !== self.location.origin) throw new Error('OpenMM runtime must be same-origin.');
      const [factory, response] = await Promise.all([
        import(jsUrl.href),
        fetch(wasmUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' }),
      ]);
      if (!response.ok) throw new Error(`OpenMM WASM request failed with HTTP ${response.status}.`);
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_WASM_BYTES) throw new Error('OpenMM WASM size is outside the pilot bound.');
      if (await sha256(bytes) !== WASM_SHA256) throw new Error('OpenMM WASM SHA-256 did not match the reviewed pin.');
      if (!WebAssembly.validate(bytes)) throw new Error('OpenMM WASM failed validation.');
      const compiled = await WebAssembly.compile(bytes);
      return factory.default({
        instantiateWasm(imports, receiveInstance) {
          const instance = new WebAssembly.Instance(compiled, imports);
          receiveInstance(instance);
          return instance.exports;
        },
      });
    })().catch(error => { modulePromise = null; throw error; });
  }
  return modulePromise;
}

function allocate(module, typedArray) {
  if (!typedArray.byteLength) return 0;
  const pointer = module._malloc(typedArray.byteLength);
  if (!pointer) throw new Error('OpenMM could not allocate bridge memory.');
  const isInt = typedArray instanceof Int32Array;
  module[isInt ? 'HEAP32' : 'HEAPF64'].set(typedArray, pointer >> (isInt ? 2 : 3));
  return pointer;
}

function allocAll(module, arrays) {
  const pointers = [];
  try {
    for (const array of arrays) pointers.push(allocate(module, array));
    return pointers;
  } catch (error) {
    for (const pointer of pointers) if (pointer) module._free(pointer);
    throw error;
  }
}

function freeAll(module, pointers) {
  for (const pointer of pointers) if (pointer) module._free(pointer);
}

function readVector(module, entryPoint, valueCount) {
  const pointer = module._malloc(valueCount * Float64Array.BYTES_PER_ELEMENT);
  if (!pointer) throw new Error('OpenMM could not allocate output memory.');
  try {
    fail(module[entryPoint](pointer, valueCount), module);
    return module.HEAPF64.slice(pointer >> 3, (pointer >> 3) + valueCount);
  } finally {
    module._free(pointer);
  }
}

async function calculate(message) {
  if (!message || message.type !== 'run' || typeof message.id !== 'string' || message.id.length > 48) throw new TypeError('Invalid worker request envelope.');
  const request = validateRequest(message.request);
  const started = performance.now();
  const module = await getModule();
  let initialized = false;
  let pointers = [];
  try {
    const arrays = ljBridgeArrays(request);
    const positionsAngstrom = arrays[1];
    pointers = allocAll(module, arrays);
    // The pointer order is pinned in bridge-contract.mjs and follows the
    // first-party initializeSmirnoffSystem call in Molarium's worker.
    fail(module._molarium_initialize_sage(...initializeArguments(pointers)), module);
    initialized = true;
    freeAll(module, pointers); pointers = [];

    const energyKjMol = module._molarium_get_potential_energy();
    if (!Number.isFinite(energyKjMol)) throw new Error('OpenMM returned a non-finite potential energy.');
    const coordinates = readVector(module, '_molarium_get_positions', 6);
    const forces = readVector(module, '_molarium_get_forces', 6);
    if (![...coordinates, ...forces].every(Number.isFinite)) throw new Error('OpenMM returned a non-finite coordinate or force.');
    const versionPointer = module._molarium_openmm_version();
    const openmmVersion = module.UTF8ToString(versionPointer).slice(0, 40);
    const expected = analyticLennardJones(request);
    return {
      state: 'completed',
      method: 'OpenMM 8.2 nonbonded Lennard-Jones single-point calculation',
      platform: 'Reference',
      units: { energy: 'kJ/mol', force: 'kJ/(mol nm)', positions: 'angstrom' },
      model: 'Two neutral generic LJ sites; supplied geometry; no minimization or molecular parameterization.',
      request,
      openmmVersion,
      energyKjMol,
      expectedEnergyKjMol: expected.energyKjMol,
      energyErrorKjMol: energyKjMol - expected.energyKjMol,
      forcesKjMolNm: Array.from(forces),
      expectedForceRightXKjMolNm: expected.forceRightXKjMolNm,
      forceRightXErrorKjMolNm: forces[3] - expected.forceRightXKjMolNm,
      positionsAngstrom: Array.from(coordinates),
      inputPositionsAngstrom: Array.from(positionsAngstrom),
      elapsedMs: performance.now() - started,
      provenance: {
        runtime: 'Molarium pinned OpenMM 8.2 WebAssembly bridge',
        wasmSha256: WASM_SHA256,
        reviewedBridgeSource: `https://github.com/rafwiewiora/molarium/blob/${BRIDGE_SOURCE_COMMIT}/openmm/molarium_openmm.cpp`,
        bridgeUnits: 'C++ getters return potential energy in kJ/mol and force vectors in kJ/(mol nm); input and output coordinates are angstrom.',
        forceField: 'Explicit two-particle Lennard-Jones parameters; no external force-field data',
        scope: 'single-point energy and forces for exactly two particles',
      },
    };
  } finally {
    freeAll(module, pointers);
    if (initialized) module._molarium_destroy();
  }
}

self.addEventListener('message', event => {
  const message = event.data;
  calculate(message).then(result => {
    self.postMessage({ type: 'result', id: message.id, result });
  }).catch(error => {
    self.postMessage({ type: 'error', id: typeof message?.id === 'string' ? message.id : '', message: String(error?.message || error).slice(0, 320) });
  });
});
