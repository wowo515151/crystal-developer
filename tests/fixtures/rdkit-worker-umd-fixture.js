'use strict';

// Owned synthetic Emscripten-style classic global fixture. No RDKit code or
// package bytes are copied here; the runtime is supplied by the test harness.
globalThis.initRDKitModule = async function initRDKitModule(options) {
  globalThis.__rdkitUmdFixtureOptions.push(options);
  if (!options || typeof options.locateFile !== 'function') throw new Error('synthetic locateFile missing');
  globalThis.__rdkitUmdFixtureResolvedWasm.push(options.locateFile('RDKit_minimal.wasm'));
  return globalThis.__rdkitUmdFixtureRuntime;
};
