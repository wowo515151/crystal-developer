import test from 'node:test';
import assert from 'node:assert/strict';
import { runOpenChemLibMMFF94 } from '../dataviewer/solvers/adapters/openchemlib-adapter.mjs';

function installFakeWorker(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const instances = [];
  class FakeWorker {
    constructor(url, options) { this.url = url; this.options = options; this.listeners = new Map(); this.terminated = false; instances.push(this); }
    addEventListener(type, listener, options = {}) {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push({ listener, once: Boolean(options.once) }); this.listeners.set(type, listeners);
    }
    removeEventListener(type, listener) {
      this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item.listener !== listener));
    }
    postMessage(message) { this.message = message; }
    terminate() { this.terminated = true; }
    dispatch(type, data) {
      const listeners = [...(this.listeners.get(type) ?? [])];
      for (const item of listeners) {
        if (item.once) this.removeEventListener(type, item.listener);
        item.listener({ data });
      }
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, writable: true, value: FakeWorker });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original);
    else delete globalThis.Worker;
  });
  return instances;
}

test('MMFF94 table selection is validated and transported without starting a worker runtime', async t => {
  const workers = installFakeWorker(t);
  const resolveWith = async (input, result) => {
    const beforeAdmission = workers.length;
    const pending = runOpenChemLibMMFF94(input);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(workers.length, beforeAdmission + 1, 'shared admission created one new worker');
    const worker = workers.at(-1);
    assert.ok(worker.message, 'request was posted before simulating completion');
    assert.ok(worker, 'a valid request creates one fake worker');
    assert.equal(worker.options.type, 'module');
    assert.equal(worker.options.name, 'openchemlib-mmff94');
    worker.dispatch('message', { ok: true, result });
    assert.equal(await pending, result);
    assert.equal(worker.terminated, true, 'settled requests terminate their worker');
    return worker.message;
  };

  const defaultMessage = await resolveWith({ smiles: 'CCO' }, { marker: 'omitted-default' });
  const explicitDefaultMessage = await resolveWith({ smiles: 'CCO', forceFieldTable: 'MMFF94' }, { marker: 'explicit-default' });
  assert.deepEqual(defaultMessage, { smiles: 'CCO', maxIterations: 1000, forceFieldTable: 'MMFF94' });
  assert.deepEqual(explicitDefaultMessage, defaultMessage, 'omitted and explicit MMFF94 send the same worker input');

  for (const forceFieldTable of ['MMFF94s', 'MMFF94s+']) {
    const message = await resolveWith({ smiles: 'C', forceFieldTable }, { marker: forceFieldTable });
    assert.deepEqual(message, { smiles: 'C', maxIterations: 1000, forceFieldTable });
  }

  const workersBeforeInvalid = workers.length;
  for (const forceFieldTable of [null, 2, 'unsupported']) {
    await assert.rejects(runOpenChemLibMMFF94({ smiles: 'O', forceFieldTable }), { name: 'TypeError' });
    assert.equal(workers.length, workersBeforeInvalid, 'invalid supplied values reject before Worker construction');
  }

  const alreadyAborted = new AbortController(); alreadyAborted.abort();
  await assert.rejects(runOpenChemLibMMFF94({ smiles: 'O' }, { signal: alreadyAborted.signal }), { name: 'AbortError' });
  assert.equal(workers.length, workersBeforeInvalid, 'a pre-aborted request creates no worker');

  const controller = new AbortController();
  const beforeAdmission = workers.length;
  const cancelled = runOpenChemLibMMFF94({ smiles: 'O', forceFieldTable: 'MMFF94s+' }, { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(workers.length, beforeAdmission + 1, 'shared admission created one new worker');
  const activeWorker = workers.at(-1);
  assert.ok(workers.at(-1).message, 'request was posted before simulating completion');
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(activeWorker.terminated, true, 'mid-run cancellation terminates the fake worker');
});
