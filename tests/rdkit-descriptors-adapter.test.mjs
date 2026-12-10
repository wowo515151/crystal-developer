import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { bindRDKitWorkerVersion, createRDKitDescriptorRunner } from '../dataviewer/solvers/adapters/rdkit-descriptors-adapter.mjs';
import { createRDKitWorkerHandler } from '../dataviewer/solvers/adapters/rdkit-descriptors-worker-handler.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/rdkit-descriptors-reference.json', import.meta.url), 'utf8'));
const input = fixture.cases[1].input;

function fakeRuntime() {
  let seen = null;
  const molecule = {
    deleted: 0,
    is_valid: () => true,
    get_num_atoms: includeHydrogens => { assert.equal(includeHydrogens, false); return 5; },
    get_num_bonds: () => 4,
    get_descriptors: () => '{"amw":16.043}',
    delete() { this.deleted++; },
  };
  return { molecule, get seen() { return seen; }, runtime: { get_mol(block) { seen = block; return molecule; } } };
}

class HandlerWorker {
  static instances = [];
  constructor(url, options) {
    this.url = url; this.options = options; this.listeners = new Map(); this.terminated = 0; this.request = null;
    HandlerWorker.instances.push(this);
  }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? []; list.push(listener); this.listeners.set(type, list);
  }
  removeEventListener(type, listener) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item !== listener)); }
  emit(type, event) { for (const listener of this.listeners.get(type) ?? []) listener(event); }
  postMessage(message) {
    this.request = message;
    const bound = fakeRuntime();
    const handler = createRDKitWorkerHandler({ runtimeFactory: async () => bound.runtime, postMessage: data => this.emit('message', { data }) });
    void handler({ data: message });
    this.bound = bound;
  }
  terminate() { this.terminated++; }
}

test('adapter to injected worker producer to shared result checker preserves input and cleans up the worker', async () => {
  HandlerWorker.instances.length = 0;
  const run = createRDKitDescriptorRunner({ WorkerConstructor: HandlerWorker, timeoutMs: 200 });
  const raw = await run(input);
  const result = validateSolverResult(raw);
  const worker = HandlerWorker.instances[0];
  assert.equal(HandlerWorker.instances.length, 1);
  assert.equal(worker.options.type, undefined, 'documented classic Emscripten wrapper runs in a classic bootstrap worker');
  assert.equal(worker.options.name, 'rdkitjs-structural-descriptors');
  assert.equal(new URL(worker.url).pathname.endsWith('/rdkit-descriptors-worker.js'), true);
  assert.equal(new URL(worker.url).searchParams.get('engine'), '2026.9.3', 'the adapter must bind the worker to the exact staged package version');
  assert.equal(worker.request.type, 'calculate');
  assert.deepEqual(worker.request.input, input);
  assert.equal(worker.bound.seen, input.molBlock);
  assert.equal(worker.bound.molecule.deleted, 1);
  assert.equal(result.metrics[0].value, 5);
  assert.equal(result.metrics[1].value, 4);
  assert.equal(result.metrics[2].value, 16.043);
  assert.equal(result.structure.data, input.molBlock);
  assert.equal(worker.terminated, 1);
});

test('invalid and pre-cancelled requests fail before a worker is created', async () => {
  let created = 0;
  class CountingWorker { constructor() { created++; } }
  const run = createRDKitDescriptorRunner({ WorkerConstructor: CountingWorker, timeoutMs: 100 });
  await assert.rejects(run({ molBlock: input.molBlock, extra: true }), /exactly one field/u);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(run(input, { signal: controller.signal }), error => error.name === 'AbortError');
  assert.equal(created, 0);
});

test('abort, worker error, postMessage exception, timeout, and concurrent call all terminate and release the single-request lock', async () => {
  const instances = [];
  class ControlledWorker {
    static nextThrowOnPost = false;
    constructor(_url, options) { this.options = options; this.listeners = new Map(); this.terminated = 0; this.throwOnPost = ControlledWorker.nextThrowOnPost; ControlledWorker.nextThrowOnPost = false; instances.push(this); }
    addEventListener(type, listener) { const list = this.listeners.get(type) ?? []; list.push(listener); this.listeners.set(type, list); }
    removeEventListener(type, listener) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item !== listener)); }
    emit(type, event = {}) { for (const listener of this.listeners.get(type) ?? []) listener(event); }
    postMessage() { if (this.throwOnPost) throw new Error('synthetic post failure'); }
    terminate() { this.terminated++; }
  }
  const run = createRDKitDescriptorRunner({ WorkerConstructor: ControlledWorker, timeoutMs: 25 });

  const aborter = new AbortController(); const abortPromise = run(input, { signal: aborter.signal });
  const abortWorker = instances.at(-1); aborter.abort();
  await assert.rejects(abortPromise, error => error.name === 'AbortError');
  assert.equal(abortWorker.terminated, 1);

  const errorPromise = run(input); const errorWorker = instances.at(-1);
  errorWorker.emit('error', { message: 'synthetic worker load failure' });
  await assert.rejects(errorPromise, /synthetic worker load failure/u);
  assert.equal(errorWorker.terminated, 1);

  ControlledWorker.nextThrowOnPost = true;
  const postPromise = run(input); const postWorker = instances.at(-1);
  await assert.rejects(postPromise, /synthetic post failure/u);
  assert.equal(postWorker.terminated, 1);

  const timeoutPromise = run(input); const timeoutWorker = instances.at(-1);
  await assert.rejects(timeoutPromise, error => error.name === 'TimeoutError');
  assert.equal(timeoutWorker.terminated, 1);

  const concurrentController = new AbortController(); const first = run(input, { signal: concurrentController.signal });
  const beforeSecond = instances.length;
  await assert.rejects(run(input), error => error.name === 'InvalidStateError');
  assert.equal(instances.length, beforeSecond);
  concurrentController.abort(); await assert.rejects(first, error => error.name === 'AbortError');
  assert.equal(instances.at(-1).terminated, 1);
});

test('adapter source requests only its owned same-origin worker module and never fetches package assets itself', () => {
  const versionedWorkerUrl = bindRDKitWorkerVersion(new URL('https://example.invalid/rdkit-descriptors-worker.js?v=' + 'a'.repeat(40)));
  assert.equal(versionedWorkerUrl.searchParams.get('v'), 'a'.repeat(40), 'source commit query must be preserved');
  assert.equal(versionedWorkerUrl.searchParams.get('engine'), '2026.9.3', 'the package version has its own query token');
  const source = readFileSync(new URL('../dataviewer/solvers/adapters/rdkit-descriptors-adapter.mjs', import.meta.url), 'utf8');
  assert.match(source, /bindRDKitWorkerVersion\(new URL\('\.\/rdkit-descriptors-worker\.js', import\.meta\.url\)\)/u);
  assert.match(source, /worker\?\.terminate\(\)/u);
  assert.match(source, /TimeoutError/u);
  assert.doesNotMatch(source, /\bfetch\s*\(/u);
  assert.doesNotMatch(source, /registry\.npmjs\.org|github\.com|http:/u);
});
