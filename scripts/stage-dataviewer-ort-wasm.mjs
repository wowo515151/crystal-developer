import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readOrtRuntime } from './ort-web-runtime-assets.mjs';

/** Publish only the qualified WASM lane, with notices from the same pinned archive. */
export async function stageDataViewerOrtWasm(siteRoot, { publisher = false } = {}) {
  let assets;
  try { assets = await readOrtRuntime({ wasmOnly: true, notices: true, publisher }); }
  catch { throw Error('ORT_STAGE_ARCHIVE'); }
  try {
    const directory = path.join(siteRoot, 'dataviewer/solvers/adapters/ort-runtime');
    mkdirSync(directory, { recursive: false });
    const inventory = [];
    for (const [name, bytes] of assets) {
      // The legacy reader also verifies the WebGPU entry in its WASM subset.
      // That unqualified provider must never be published by this stage.
      if (name === 'ort.webgpu.min.mjs') continue;
      assert.ok(['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm',
        'LICENSE', 'ThirdPartyNotices.txt'].includes(name));
      writeFileSync(path.join(directory, name), bytes, { flag: 'wx' });
      inventory.push({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    assert.equal(inventory.length, 5);
    return { version: '1.31.1', provider: 'wasm', inventory };
  } catch { throw Error('ORT_STAGE_WRITE'); }
}
