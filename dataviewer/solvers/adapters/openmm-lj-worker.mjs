import { analyticLennardJones, openmmLJBridgeArrays, openmmLJInitializeArguments, validateOpenMMLjInput, validateOpenMMVersion } from './openmm-lj-contract.mjs';

const RUNTIME = '../../../assets/solvers/openmm-molarium-v1.0.0/';
const WASM_SHA256 = '94e0ec3e81b6d26f52e7e42cfc823e4fcf970ebe428f497aa66db6e64d4bd307';
const WRAPPER_SHA256 = 'a6eb81f1839ce85fe04e652bfad9bcf5fa5505eebb0ea7ccda47497b739f7e2e';

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function getModule() {
  const scriptUrl = new URL(`${RUNTIME}runtime/molarium-openmm.js`, self.location.href);
  const wasmUrl = new URL(`${RUNTIME}runtime/molarium-openmm.wasm`, self.location.href);
  if (scriptUrl.origin !== self.location.origin || wasmUrl.origin !== self.location.origin) throw new Error('OpenMM runtime must be same-origin.');
  const [scriptResponse, wasmResponse] = await Promise.all([
    fetch(scriptUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' }),
    fetch(wasmUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' }),
  ]);
  if (!scriptResponse.ok || !wasmResponse.ok) throw new Error(`OpenMM pinned runtime request failed (wrapper ${scriptResponse.status}, WASM ${wasmResponse.status}).`);
  const [scriptBytes, wasmBuffer] = await Promise.all([scriptResponse.arrayBuffer(), wasmResponse.arrayBuffer()]);
  if (scriptBytes.byteLength !== 10827 || await digest(scriptBytes) !== WRAPPER_SHA256) throw new Error('OpenMM wrapper bytes do not match the published 1.0.0 pin.');
  if (wasmBuffer.byteLength !== 905839 || await digest(wasmBuffer) !== WASM_SHA256) throw new Error('OpenMM WASM bytes do not match the published 1.0.0 pin.');
  if (!WebAssembly.validate(wasmBuffer)) throw new Error('Pinned OpenMM WASM failed validation.');
  const factory = await import(scriptUrl.href);
  const compiled = await WebAssembly.compile(wasmBuffer);
  const module = await factory.default({ instantiateWasm(imports, receive) {
    const instance = new WebAssembly.Instance(compiled, imports);
    receive(instance);
    return instance.exports;
  } });
  return module;
}

function allocate(module, value) {
  if (!value.byteLength) return 0;
  const pointer = module._malloc(value.byteLength);
  if (!pointer) throw new Error('OpenMM bridge memory allocation failed.');
  const integer = value instanceof Int32Array;
  module[integer ? 'HEAP32' : 'HEAPF64'].set(value, pointer >> (integer ? 2 : 3));
  return pointer;
}

function readVector(module, name, count) {
  const pointer = module._malloc(count * Float64Array.BYTES_PER_ELEMENT);
  if (!pointer) throw new Error('OpenMM output allocation failed.');
  try {
    if (module[name](pointer, count) !== 1) throw new Error(`OpenMM ${name} failed to return ${count} scalar values.`);
    return module.HEAPF64.slice(pointer >> 3, (pointer >> 3) + count);
  } finally { module._free(pointer); }
}

async function compute(untrusted) {
  const request = validateOpenMMLjInput(untrusted);
  const module = await getModule();
  let pointers = [], initialized = false;
  try {
    const arrays = openmmLJBridgeArrays(request);
    try { for (const array of arrays) pointers.push(allocate(module, array)); }
    catch (error) { pointers.forEach(pointer => { if (pointer) module._free(pointer); }); pointers = []; throw error; }
    if (module._molarium_initialize_sage(...openmmLJInitializeArguments(pointers)) !== 1) {
      const detail = module.UTF8ToString?.(module._molarium_last_error?.()) || 'OpenMM system initialization failed.';
      throw new Error(String(detail).slice(0, 240));
    }
    initialized = true;
    pointers.forEach(pointer => { if (pointer) module._free(pointer); }); pointers = [];
    const energyKjMol = module._molarium_get_potential_energy();
    if (!Number.isFinite(energyKjMol)) throw new Error('OpenMM returned a non-finite potential energy.');
    const positionsAngstrom = Array.from(readVector(module, '_molarium_get_positions', 6));
    const forcesKjMolNm = Array.from(readVector(module, '_molarium_get_forces', 6));
    if (![...positionsAngstrom, ...forcesKjMolNm].every(Number.isFinite)) throw new Error('OpenMM returned a non-finite position or force.');
    const openmmVersion = validateOpenMMVersion(module.UTF8ToString(module._molarium_openmm_version()).slice(0, 40));
    const expected = analyticLennardJones(request);
    const expectedPositions = openmmLJBridgeArrays(request)[1];
    if (positionsAngstrom.some((value, index) => Math.abs(value - expectedPositions[index]) > 1e-8)) throw new Error('OpenMM changed the supplied single-point coordinates.');
    const residual = forcesKjMolNm[0] + forcesKjMolNm[3];
    return {
      summary: `OpenMM ${openmmVersion} Reference platform evaluated the explicit two-site Lennard-Jones system at the supplied geometry. Energy and force are compared with the analytic 12/6 equation; no molecular parameterization or geometry optimization is performed.`,
      metrics: [
        { label: 'OpenMM potential energy', value: energyKjMol, units: 'kJ/mol' },
        { label: 'Analytic LJ energy reference', value: expected.energyKjMol, units: 'kJ/mol' },
        { label: 'Energy residual', value: energyKjMol - expected.energyKjMol, units: 'kJ/mol' },
        { label: 'Force on left site, X', value: forcesKjMolNm[0], units: 'kJ/(mol nm)' },
        { label: 'Force on right site, X', value: forcesKjMolNm[3], units: 'kJ/(mol nm)' },
        { label: 'Analytic right-site X force', value: expected.forceRightXKjMolNm, units: 'kJ/(mol nm)' },
        { label: 'Equal-and-opposite force residual', value: residual, units: 'kJ/(mol nm)' },
        { label: 'Supplied site separation', value: request.separationAngstrom, units: 'angstrom' },
        { label: 'Site count', value: 2, units: 'generic LJ sites' },
      ],
      network: {
        label: 'OpenMM two-site LJ input geometry',
        nodeCoordinatesAngstrom: [[...positionsAngstrom.slice(0, 3)], [...positionsAngstrom.slice(3, 6)]],
        nodeLabels: ['site-1', 'site-2'], edges: [[0, 1]], nodeValues: null,
        edgeMeaning: 'modeled nonbonded LJ pair interaction; the line is not a chemical bond',
      },
      provenance: {
        engine: 'OpenMM', version: openmmVersion, openmmVersion, platform: 'Reference', license: 'OpenMM MIT; Molarium Apache-2.0 notices included',
        source: 'https://github.com/rafwiewiora/molarium/blob/f362735706a3455ab37f2a16d94acf9cbbccdc2e/openmm/molarium_openmm.cpp',
        wrapperSha256: WRAPPER_SHA256, wasmSha256: WASM_SHA256,
        method: 'Custom two-particle nonbonded Lennard-Jones 12/6 single point',
        units: 'potential energy kJ/mol; forces kJ/(mol nm); coordinates angstrom',
        scope: 'Two neutral generic sites with explicitly supplied LJ parameters; no Sage/RDKit parameterization, minimization, or molecular accuracy claim.',
      },
    };
  } finally {
    pointers.forEach(pointer => { if (pointer) module._free(pointer); });
    if (initialized) module._molarium_destroy();
  }
}

self.addEventListener('message', async event => {
  if (event.data?.type !== 'run' || event.data.requestId !== 1) return;
  try { self.postMessage({ type: 'result', requestId: 1, result: await compute(event.data.request) }); }
  catch (error) { self.postMessage({ type: 'error', requestId: 1, message: String(error?.message || error).slice(0, 320) }); }
});
