// Evaluate only the first-party adapter selector. Never load a solver or a device.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Classic workers, isolated module workers and the linked MD entry have separate
// pinned import closures. Check the same selection policy in every one.
const files = [
  'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js',
  'dataviewer/solvers/adapters/gpujs-matmul-worker.js',
  'dataviewer/solvers/adapters/jax-webgpu-worker.mjs',
  'dataviewer/solvers/adapters/ort-matrix-worker.mjs',
  'solver-pipeline/webgpu-md-runtime/entry.mjs',
];

for (const path of files) {
  test(path + ' checks every request, including runtime overrides', async () => {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    const guard = source.match(/async function requestIntelAdapter\(options = \{\}\) \{[\s\S]*?\n +\}/u);
    assert.ok(guard);
    assert.ok(source.includes("Object.defineProperty(navigator.gpu, 'requestAdapter'"));
    assert.match(source, /value: requestIntelAdapter|await requestIntelAdapter\(options\)/u);
    const location = { hostname: 'example.github.io' };
    let adapter;
    const select = runInNewContext('(' + guard[0] + ')', {
      self: { location },
      requestNativeAdapter: async options => {
        assert.equal(options.powerPreference, 'low-power');
        assert.equal(options.featureLevel, 'core');
        return adapter;
      }
    });
    const request = () => select({ powerPreference: 'high-performance', featureLevel: 'core' });
    for (const [vendor, isFallbackAdapter, description, accepted] of [
      ['intel', false, 'UHD Graphics', true],
      ['Intel Corporation', false, '', true],
      ['0x8086', false, '', true],
      ['nvidia', false, 'RTX', false],
      ['intel', true, '', false],
      ['intel', undefined, '', false],
      ['intel', false, 'NVIDIA RTX', false],
      ['', false, '', false],
      ['intel', false, 'software', false],
      ['google', true, 'SwiftShader', false],
      ['amd', false, '', false]
    ]) {
      adapter = { info: { vendor, isFallbackAdapter, description } };
      assert.equal(await request(), accepted ? adapter : null);
    }
    adapter = null;
    assert.equal(await request(), null);
    location.hostname = '127.0.0.1';
    adapter = { info: { vendor: 'Google', architecture: 'swiftshader', isFallbackAdapter: true } };
    assert.equal(await request(), adapter);
    adapter = { info: { vendor: 'nvidia', isFallbackAdapter: false } };
    assert.equal(await request(), null);
  });
}
