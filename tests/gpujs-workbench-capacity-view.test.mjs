import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gpuJsWorkbenchCapacityView, mountBrowserComputeCheck } from '../apps/web/owned-workbench/gpujs-workbench-view.mjs';

test('workbench reports held capacity and blocks a replacement until actual retirement', () => {
  const held = gpuJsWorkbenchCapacityView({ running: 1, queued: 1, closed: false,
    capacity: 1, available: 0, held: 1, stopRequested: 1 }, 1);
  assert.equal(held.runDisabled, true);
  assert.match(held.text, /Degraded capacity: 0 of 1 slots usable/);
  assert.match(held.text, /1 slot held after stop request/);
  assert.match(held.text, /1 queued/);

  const retired = gpuJsWorkbenchCapacityView({ running: 0, queued: 0, closed: false,
    capacity: 1, available: 1, held: 0, stopRequested: 0 }, 0);
  assert.equal(retired.runDisabled, false);
  assert.equal(retired.text, 'Capacity: 1 of 1 slots usable.');
});

async function runComputeCheck(adapter) {
  let click, options;
  const button = { disabled: false, addEventListener(_type, handler) { click = handler; } };
  const output = { textContent: '' };
  const root = { querySelector(selector) { return selector.includes('check-compute') ? button : output; } };
  const env = { isSecureContext: true, crossOriginIsolated: false, Worker: function Worker() {},
    SharedArrayBuffer: undefined, WebAssembly: undefined,
    navigator: { gpu: { requestAdapter: async value => { options = value; return adapter; } } } };
  mountBrowserComputeCheck(root, new AbortController().signal, env);
  await click();
  assert.equal(options.powerPreference, 'low-power');
  assert.equal(button.disabled, false);
  return output.textContent;
}

test('browser feature check prefers a clearly reported Intel adapter and keeps the preference advisory', async () => {
  const text = await runComputeCheck({ info: { vendor: 'intel', architecture: 'Xe', isFallbackAdapter: false } });
  assert.match(text, /Low-power preference returned a reported Intel non-fallback adapter/);
  assert.match(text, /preference is advisory/);
});

test('browser feature check refuses RTX, software, fallback, and ambiguous reports as Intel', async () => {
  for (const adapter of [
    { info: { vendor: 'nvidia', architecture: 'RTX', isFallbackAdapter: false } },
    { info: { vendor: 'intel swiftshader', architecture: 'software', isFallbackAdapter: false } },
    { info: { vendor: 'intel', architecture: 'Xe', isFallbackAdapter: true } },
    { info: { vendor: 'intel', architecture: 'Xe' } }
  ]) {
    const text = await runComputeCheck(adapter);
    assert.match(text, /Intel GPU unavailable or unverified/);
    assert.match(text, /No RTX or software fallback is accepted/);
  }
});

test('browser feature check reports a bounded adapter timeout as unknown', async () => {
  const originalSetTimeout = globalThis.setTimeout, originalClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = callback => { callback(); return 1; };
  globalThis.clearTimeout = () => {};
  try {
    let click;
    const button = { disabled: false, addEventListener(_type, handler) { click = handler; } };
    const output = { textContent: '' };
    const root = { querySelector(selector) { return selector.includes('check-compute') ? button : output; } };
    const env = { isSecureContext: true, crossOriginIsolated: false, Worker: undefined, SharedArrayBuffer: undefined,
      WebAssembly: undefined, navigator: { gpu: { requestAdapter: () => new Promise(() => {}) } } };
    mountBrowserComputeCheck(root, new AbortController().signal, env);
    await click();
    assert.match(output.textContent, /Adapter check timed out. Availability is unknown/);
    assert.equal(button.disabled, false);
  } finally {
    globalThis.setTimeout = originalSetTimeout; globalThis.clearTimeout = originalClearTimeout;
  }
});
