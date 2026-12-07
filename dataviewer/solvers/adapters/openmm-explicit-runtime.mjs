import { openmmHarmonicBondRuntime as RUNTIME } from './openmm-harmonic-bond-contract.mjs';

// Importing this original helper does not fetch, import a runtime, compile WASM,
// create a Worker or access self. Only a real disposable worker calls the fixed
// pinned loader. Internal callbacks/layouts below come from reviewed contracts,
// never UI/request data. Only the two fixed six/nine-component systems exist.
const INTEGER_SLOTS = Object.freeze([2, 3, 5, 6, 9, 10, 11, 14, 15, 16, 17, 18, 24, 25]);
const LENGTHS = Object.freeze({
  'harmonic-bond': Object.freeze({ 0: 2, 1: 6, 5: 1, 6: 1, 7: 1, 8: 1, 21: 2, 22: 2, 23: 2 }),
  'harmonic-angle': Object.freeze({ 0: 3, 1: 9, 9: 1, 10: 1, 11: 1, 12: 1, 13: 1, 21: 3, 22: 3, 23: 3 }),
});

function errorText(error, maximum = 200) {
  return (typeof error?.message === 'string' ? error.message : 'OpenMM explicit operation failed.').slice(0, maximum);
}

function assertModule(module) {
  for (const name of ['_malloc', '_free', '_molarium_initialize_sage', '_molarium_get_potential_energy',
    '_molarium_get_positions', '_molarium_get_forces', '_molarium_openmm_version', '_molarium_destroy']) {
    if (typeof module?.[name] !== 'function') throw new Error(`Pinned OpenMM module lacks ${name}.`);
  }
  if (!(module.HEAP32 instanceof Int32Array) || !(module.HEAPF64 instanceof Float64Array)
    || module.HEAP32.byteOffset !== 0 || module.HEAPF64.byteOffset !== 0
    || module.HEAP32.buffer !== module.HEAPF64.buffer) throw new Error('Pinned OpenMM module has invalid heap views.');
}

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
}

export async function readExactOpenMMResponse(response, expectedBytes, label) {
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0 || expectedBytes > RUNTIME.wasmBytes) {
    throw new TypeError('OpenMM response bound must be a trusted positive pinned byte limit.');
  }
  if (response.status !== 200) throw new Error(`OpenMM ${label} request returned HTTP ${response.status}.`);
  const declared = response.headers.get('content-length');
  if (declared != null && (!/^\d{1,12}$/u.test(declared.trim()) || Number(declared) > expectedBytes)) {
    throw new Error(`OpenMM ${label} declared length exceeds its exact pinned bound.`);
  }
  if (!response.body || typeof response.body.getReader !== 'function') throw new Error(`OpenMM ${label} response has no bounded readable body.`);
  const reader = response.body.getReader(), chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || length + value.byteLength > expectedBytes) {
        await reader.cancel();
        throw new Error(`OpenMM ${label} body exceeds its exact pinned bound.`);
      }
      length += value.byteLength;
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (length !== expectedBytes) throw new Error(`OpenMM ${label} body length does not match its exact pin.`);
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export async function loadPinnedOpenMMExplicitRuntime() {
  const scriptUrl = new URL(`${RUNTIME.directory}runtime/molarium-openmm.js`, self.location.href);
  const wasmUrl = new URL(`${RUNTIME.directory}runtime/molarium-openmm.wasm`, self.location.href);
  if (scriptUrl.origin !== self.location.origin || wasmUrl.origin !== self.location.origin
    || !['http:', 'https:'].includes(self.location.protocol)) throw new Error('OpenMM runtime must use the owned same-origin HTTP(S) assets.');
  const [scriptBytes, wasmBytes] = await Promise.all([
    fetch(scriptUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' })
      .then(response => readExactOpenMMResponse(response, RUNTIME.wrapperBytes, 'wrapper')),
    fetch(wasmUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' })
      .then(response => readExactOpenMMResponse(response, RUNTIME.wasmBytes, 'WASM')),
  ]);
  const [scriptHash, wasmHash] = await Promise.all([digest(scriptBytes), digest(wasmBytes)]);
  if (scriptHash !== RUNTIME.wrapperSha256 || wasmHash !== RUNTIME.wasmSha256) throw new Error('OpenMM runtime bytes do not match the unchanged Molarium1.0.0 pins.');
  if (!WebAssembly.validate(wasmBytes)) throw new Error('Pinned OpenMM WASM failed validation.');
  // Preserve the existing reviewed URL/import pattern: hashes and exact bounds
  // pass first. The URL import may refetch; this does not attest later imported
  // wrapper bytes or establish source-to-asset correspondence.
  const factory = await import(scriptUrl.href);
  if (typeof factory.default !== 'function') throw new Error('Pinned OpenMM wrapper has no expected factory.');
  const compiled = await WebAssembly.compile(wasmBytes);
  const module = await factory.default({ instantiateWasm(imports, receive) {
    const instance = new WebAssembly.Instance(compiled, imports);
    receive(instance);
    return instance.exports;
  } });
  assertModule(module);
  return module;
}

function validPointer(pointer, bytes, heapBytes, alignment) {
  return Number.isSafeInteger(pointer) && pointer > 0 && pointer <= 0x7fffffff
    && pointer % alignment === 0 && pointer + bytes <= heapBytes;
}

function allocate(module, array, owned) {
  if (!array.byteLength) return 0;
  const pointer = module._malloc(array.byteLength);
  if (owned.has(pointer)) throw new Error('OpenMM allocator reused an owned input pointer.');
  try {
    const integer = array instanceof Int32Array;
    const heap = module[integer ? 'HEAP32' : 'HEAPF64'];
    if (!validPointer(pointer, array.byteLength, heap.byteLength, integer ? 4 : 8)) throw new Error('OpenMM input allocation returned an invalid pointer.');
    heap.set(array, pointer / (integer ? 4 : 8));
    owned.add(pointer);
    return pointer;
  } catch (error) {
    if (Number.isSafeInteger(pointer) && pointer > 0 && pointer <= 0x7fffffff) {
      try { module._free(pointer); }
      catch (cleanup) { throw new Error(`Primary failure: ${errorText(error, 160)}; allocation cleanup failed: ${errorText(cleanup, 80)}`); }
    }
    throw error;
  }
}

function readVector(module, entryPoint, scalarCount, ownedInputs) {
  const bytes = scalarCount * Float64Array.BYTES_PER_ELEMENT;
  const pointer = module._malloc(bytes);
  if (ownedInputs.has(pointer)) throw new Error('OpenMM allocator aliased an owned input while allocating output.');
  if (!validPointer(pointer, bytes, module.HEAPF64.byteLength, 8)) {
    if (Number.isSafeInteger(pointer) && pointer > 0 && pointer <= 0x7fffffff) {
      try { module._free(pointer); }
      catch (cleanup) { throw new Error(`Primary failure: invalid output pointer; cleanup failed: ${errorText(cleanup, 80)}`); }
    }
    throw new Error('OpenMM output allocation returned an invalid pointer.');
  }
  let values = null, failure = null;
  try {
    // Poison scratch output before the getter: a success flag with a partial
    // write must fail rather than accidentally transport finite stale memory.
    module.HEAPF64.fill(Number.NaN, pointer / 8, pointer / 8 + scalarCount);
    if (module[entryPoint](pointer, scalarCount) !== 1) throw new Error(`OpenMM ${entryPoint} did not return ${scalarCount} native scalar components.`);
    values = Array.from(module.HEAPF64.slice(pointer / 8, pointer / 8 + scalarCount));
    if (values.length !== scalarCount || !values.every(Number.isFinite)) throw new Error('OpenMM output vector is incomplete or non-finite.');
  } catch (error) { failure = error; }
  finally {
    try { module._free(pointer); }
    catch (cleanup) {
      failure = new Error(`${failure ? `Primary failure: ${errorText(failure, 160)}; ` : ''}output cleanup failed: ${errorText(cleanup, 80)}`);
    }
  }
  if (failure) throw failure;
  return values;
}

function readCString(module, pointer, maximumBytes) {
  const heap = new Uint8Array(module.HEAP32.buffer);
  if (!Number.isSafeInteger(pointer) || pointer <= 0 || pointer >= heap.byteLength) throw new Error('OpenMM returned an invalid text pointer.');
  const limit = Math.min(heap.byteLength, pointer + maximumBytes);
  let end = pointer;
  while (end < limit && heap[end] !== 0) end += 1;
  if (end === limit) throw new Error('OpenMM native text exceeds its bounded field.');
  return new TextDecoder('utf-8', { fatal: true }).decode(heap.subarray(pointer, end));
}

function validateTrustedLayout(arrays, kind, scalarCount) {
  const expectedCount = kind === 'harmonic-bond' ? 6 : kind === 'harmonic-angle' ? 9 : 0;
  if (!expectedCount || scalarCount !== expectedCount || !Array.isArray(arrays)
    || arrays.length !== 31 || Reflect.ownKeys(arrays).length !== 32) {
    throw new TypeError('OpenMM explicit helper requires a trusted six/nine-component layout.');
  }
  const lengths = LENGTHS[kind];
  for (let index = 0; index < 31; index += 1) {
    const item = Object.getOwnPropertyDescriptor(arrays, String(index));
    if (!item || !Object.hasOwn(item, 'value')) throw new TypeError('OpenMM explicit array slots must be own data.');
    const array = item.value, constructor = INTEGER_SLOTS.includes(index) ? Int32Array : Float64Array;
    if (!(array instanceof constructor) || Object.getPrototypeOf(array) !== constructor.prototype
      || array.length !== (lengths[index] ?? 0) || array.byteOffset !== 0
      || !(array.buffer instanceof ArrayBuffer) || array.byteLength !== array.buffer.byteLength
      || !array.every(Number.isFinite)) throw new TypeError('OpenMM explicit typed arrays do not match the trusted fixed layout.');
  }
}

export function evaluateOpenMMExplicit(module, { kind, scalarCount, arrays, initializeArguments, acceptNative }) {
  // This is an internal worker API, not the UI contract. Workers supply these
  // static functions and typed arrays after their scalar-only input validation.
  validateTrustedLayout(arrays, kind, scalarCount);
  if (typeof initializeArguments !== 'function' || typeof acceptNative !== 'function') throw new TypeError('OpenMM explicit helper requires trusted contract callbacks.');
  assertModule(module);
  const pointers = [], owned = new Set();
  let initializationAttempted = false, failure = null, result = null;
  try {
    for (const array of arrays) pointers.push(allocate(module, array, owned));
    const args = initializeArguments(pointers);
    if (!Array.isArray(args) || args.length !== 40 || !args.every(Number.isFinite)
      || args[0] !== scalarCount / 3) throw new TypeError('OpenMM explicit initializer arguments do not match the fixed system.');
    initializationAttempted = true;
    if (module._molarium_initialize_sage(...args) !== 1) {
      let detail = '';
      try {
        const pointer = module._molarium_last_error?.();
        if (pointer) detail = readCString(module, pointer, 200);
      } catch { detail = 'Native error text unavailable.'; }
      throw new Error(`OpenMM ${kind} initialization failed. ${detail}`.trim());
    }
    const energyKjMol = module._molarium_get_potential_energy();
    if (!Number.isFinite(energyKjMol)) throw new Error(`OpenMM returned a non-finite ${kind} potential energy.`);
    const positionsAngstrom = readVector(module, '_molarium_get_positions', scalarCount, owned);
    const forcesKjMolNm = readVector(module, '_molarium_get_forces', scalarCount, owned);
    const openmmVersion = readCString(module, module._molarium_openmm_version(), 40);
    result = acceptNative({ energyKjMol, positionsAngstrom, forcesKjMolNm, openmmVersion });
  } catch (error) { failure = error; }
  finally {
    const cleanupFailures = [];
    // Native partial-initialization and nonzero-angle behavior are unproven.
    // Retain every input through the destroy attempt, including failure paths.
    if (initializationAttempted) {
      try { module._molarium_destroy(); }
      catch (error) { cleanupFailures.push(`context: ${errorText(error, 60)}`); }
    }
    for (const pointer of owned) {
      try { module._free(pointer); }
      catch (error) { cleanupFailures.push(`buffer: ${errorText(error, 40)}`); }
    }
    owned.clear();
    if (cleanupFailures.length) {
      const primary = failure ? `Primary failure: ${errorText(failure, 160)}; ` : '';
      failure = new Error(`${primary}cleanup failed: ${cleanupFailures.slice(0, 2).join('; ')}`);
    }
  }
  if (failure) throw failure;
  if (result == null) throw new Error(`OpenMM ${kind} request produced no result.`);
  return result;
}
