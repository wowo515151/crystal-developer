import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// First-party worker protocol only. No GPU implementation is loaded here.
const source = readFileSync('dataviewer/solvers/adapters/gpujs-matmul-worker.js', 'utf8');
async function scenario(failDestroy) {
  let release, entered = false;
  const barrier = new Promise(resolve => { release = resolve; });
  const messages = [];
  class Pass { dispatchWorkgroups() {} } class Queue { submit() {} } class Buffer { mapAsync() {} }
  class GPU {
    createKernel() {
      const k = () => { new Pass().dispatchWorkgroups(); new Queue().submit(); new Buffer().mapAsync(); return [[19,22],[43,50]]; };
      k.setOutput = () => k; k.kernel = { constructor: { mode: 'webgpu' } }; return k;
    }
    async destroy() { entered = true; await barrier; if (failDestroy) throw Error('fixture'); }
  }
  const self = { GPU, location: { href: 'https://example.invalid/worker.js' }, postMessage: x => messages.push(x) };
  runInNewContext(source, { self, navigator: { gpu: { requestAdapter: async ({ powerPreference }) => {
    assert.equal(powerPreference, 'low-power');
    return { info: { vendor: 'intel', isFallbackAdapter: false } };
  } } },
    GPUComputePassEncoder: Pass, GPUQueue: Queue, GPUBuffer: Buffer, URL, importScripts() {} });
  const done = self.onmessage({ data: { n: 2, a: [[1,2],[3,4]], b: [[5,6],[7,8]] } });
  for (let i = 0; i < 10 && !entered; i++) await Promise.resolve();
  assert.equal(entered, true); assert.equal(messages.length, 0);
  release(); await done; assert.equal(messages.length, 1);
  assert.equal(messages[0].ok, !failDestroy);
  if (failDestroy) assert.equal(messages[0].code, 'GPUJS_CLEANUP');
  else assert.equal(messages[0].cleanup, 'completed');
}
await scenario(false); await scenario(true);
