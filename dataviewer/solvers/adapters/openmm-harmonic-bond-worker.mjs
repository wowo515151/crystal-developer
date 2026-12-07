import { validateOpenMMHarmonicBondInput, openmmHarmonicBondBridgeArrays,
  openmmHarmonicBondInitializeArguments, buildOpenMMHarmonicBondResult,
  openmmHarmonicBondRuntime as RUNTIME } from './openmm-harmonic-bond-contract.mjs';

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function readExactResponse(response, expectedBytes, label) {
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

async function getModule() {
  const scriptUrl = new URL(`${RUNTIME.directory}runtime/molarium-openmm.js`, self.location.href);
  const wasmUrl = new URL(`${RUNTIME.directory}runtime/molarium-openmm.wasm`, self.location.href);
  if (scriptUrl.origin !== self.location.origin || wasmUrl.origin !== self.location.origin
    || !['http:', 'https:'].includes(self.location.protocol)) throw new Error('OpenMM runtime must use the owned same-origin HTTP(S) assets.');
  const [scriptBytes, wasmBytes] = await Promise.all([
    fetch(scriptUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' })
      .then(response => readExactResponse(response, RUNTIME.wrapperBytes, 'wrapper')),
    fetch(wasmUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' })
      .then(response => readExactResponse(response, RUNTIME.wasmBytes, 'WASM')),
  ]);
  const [scriptHash, wasmHash] = await Promise.all([digest(scriptBytes), digest(wasmBytes)]);
  if (scriptHash !== RUNTIME.wrapperSha256 || wasmHash !== RUNTIME.wasmSha256) throw new Error('OpenMM runtime bytes do not match the unchanged Molarium1.0.0 pins.');
  if (!WebAssembly.validate(wasmBytes)) throw new Error('Pinned OpenMM WASM failed validation.');
  // Same reviewed URL/import pattern as the existing LJ loader. Both bounded
  // response bodies and hashes pass before any import or compilation occurs.
  const factory = await import(scriptUrl.href);
  if (typeof factory.default !== 'function') throw new Error('Pinned OpenMM wrapper has no expected factory.');
  const compiled = await WebAssembly.compile(wasmBytes);
  const module = await factory.default({ instantiateWasm(imports, receive) {
    const instance = new WebAssembly.Instance(compiled, imports);
    receive(instance);
    return instance.exports;
  } });
  for (const name of ['_malloc', '_free', '_molarium_initialize_sage', '_molarium_get_potential_energy',
    '_molarium_get_positions', '_molarium_get_forces', '_molarium_openmm_version', '_molarium_destroy']) {
    if (typeof module?.[name] !== 'function') throw new Error(`Pinned OpenMM module lacks ${name}.`);
  }
  if (!(module.HEAP32 instanceof Int32Array) || !(module.HEAPF64 instanceof Float64Array)
    || module.HEAP32.byteOffset !== 0 || module.HEAPF64.byteOffset !== 0
    || module.HEAP32.buffer !== module.HEAPF64.buffer) throw new Error('Pinned OpenMM module has invalid heap views.');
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

function readVector(module, entryPoint, ownedInputs) {
  const count = 6, bytes = count * Float64Array.BYTES_PER_ELEMENT;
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
    if (module[entryPoint](pointer, count) !== 1) throw new Error(`OpenMM ${entryPoint} did not return six native scalar components.`);
    values = Array.from(module.HEAPF64.slice(pointer / 8, pointer / 8 + count));
    if (values.length !== count || !values.every(Number.isFinite)) throw new Error('OpenMM output vector is incomplete or non-finite.');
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

function errorText(error, maximum = 200) {
  return (typeof error?.message === 'string' ? error.message : 'OpenMM harmonic-bond operation failed.').slice(0, maximum);
}

async function compute(untrusted) {
  const request = validateOpenMMHarmonicBondInput(untrusted);
  const arrays = openmmHarmonicBondBridgeArrays(request);
  const module = await getModule();
  const pointers = [], owned = new Set();
  let initializationAttempted = false, failure = null, result = null;
  try {
    for (const array of arrays) pointers.push(allocate(module, array, owned));
    const args = openmmHarmonicBondInitializeArguments(pointers);
    initializationAttempted = true;
    if (module._molarium_initialize_sage(...args) !== 1) {
      let detail = '';
      try {
        const pointer = module._molarium_last_error?.();
        if (pointer) detail = readCString(module, pointer, 200);
      } catch { detail = 'Native error text unavailable.'; }
      throw new Error(`OpenMM harmonic-bond initialization failed. ${detail}`.trim());
    }
    const energyKjMol = module._molarium_get_potential_energy();
    if (!Number.isFinite(energyKjMol)) throw new Error('OpenMM returned a non-finite harmonic-bond potential energy.');
    const positionsAngstrom = readVector(module, '_molarium_get_positions', owned);
    const forcesKjMolNm = readVector(module, '_molarium_get_forces', owned);
    const openmmVersion = readCString(module, module._molarium_openmm_version(), 40);
    // Only actual getter values enter the result. No reference equation or
    // fallback is evaluated here; position preservation and version are checked
    // by the pure original result contract.
    result = buildOpenMMHarmonicBondResult(request, { energyKjMol, positionsAngstrom, forcesKjMolNm, openmmVersion });
  } catch (error) { failure = error; }
  finally {
    const cleanupFailures = [];
    // Nonzero-bond pointer ownership and partial-initialization behavior remain
    // unproven. Retain every input buffer through the destroy attempt, including
    // an initializer failure. A cleanup error is a failure, never a successful
    // result. The disposable worker closes after sending its bounded outcome.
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
  if (!result) throw new Error('OpenMM harmonic-bond request produced no result.');
  return result;
}

let accepted = false;
self.addEventListener('message', async event => {
  const message = event.data;
  if (accepted || message?.type !== 'run' || message.requestId !== 1) return;
  accepted = true;
  try { self.postMessage({ type: 'result', requestId: 1, result: await compute(message.request) }); }
  catch (error) { self.postMessage({ type: 'error', requestId: 1, message: errorText(error, 320) }); }
  finally { self.close(); }
});
