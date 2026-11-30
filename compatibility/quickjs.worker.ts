import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import releaseSync from '@jitl/quickjs-wasmfile-release-sync';
import wasmURL from '@jitl/quickjs-wasmfile-release-sync/wasm?url';

// Official variant API: separate WASM file, emitted under the same project base.
// No guest-supplied program or host object is accepted in this integration probe.
self.onmessage = async event => {
  if (event.data?.operation !== 'probe') return;
  try {
    const variant = newVariant(releaseSync, { wasmLocation: new URL(wasmURL, self.location.href).href });
    const module = await newQuickJSWASMModuleFromVariant(variant);
    const runtime = module.newRuntime();
    runtime.setMemoryLimit(8 * 1024 * 1024);
    runtime.setMaxStackSize(256 * 1024);
    const deadline = Date.now() + 3000;
    runtime.setInterruptHandler(() => Date.now() > deadline);
    const context = runtime.newContext();
    try {
      const result = context.unwrapResult(context.evalCode('6 * 7', 'compatibility-probe.js'));
      try {
        const value = context.dump(result);
        if (value !== 42) throw new Error('Unexpected guest result');
        self.postMessage({ value, variant: '@jitl/quickjs-wasmfile-release-sync' });
      } finally { result.dispose(); }
    } finally { context.dispose(); runtime.dispose(); }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
