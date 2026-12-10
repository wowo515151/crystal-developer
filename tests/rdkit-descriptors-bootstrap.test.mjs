import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

const bootstrapSource = readFileSync(new URL('../dataviewer/solvers/adapters/rdkit-descriptors-worker.js', import.meta.url), 'utf8');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/rdkit-descriptors-reference.json', import.meta.url), 'utf8'));
const syntheticUmdSource = readFileSync(new URL('./fixtures/rdkit-worker-umd-fixture.js', import.meta.url), 'utf8');
const payload = { type: 'calculate', input: fixture.cases[1].input };
const commit = 'a'.repeat(40);
const workerUrl = `https://site.invalid/dataviewer/solvers/adapters/rdkit-descriptors-worker.js?v=${commit}&engine=2026.9.3`;
let moduleLoadSequence = 0;

function fakeMolecule() {
  return {
    deleted: 0,
    is_valid: () => true,
    get_num_atoms: () => 5,
    get_descriptors: () => '{"amw":16.043}',
    delete() { this.deleted++; },
  };
}

function preserveGlobal(name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  return () => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  };
}

async function spin() { await Promise.resolve(); await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)); }

function makeBootstrap({ url = workerUrl, scriptFailure = null, handlerLoadFailure = null, waitForHandler = false } = {}) {
  const replies = [], urls = [];
  const releases = [];
  const molecule = fakeMolecule();
  const runtimeOptions = [], resolvedWasm = [];
  const listeners = [];
  let sandbox;
  let loadedHandler = 0;
  const runtime = { get_mol(block, parseOptions) {
      assert.equal(block, payload.input.molBlock);
      assert.equal(parseOptions, JSON.stringify({ removeHs: false }));
      return molecule;
    } };
  const restoreLocation = preserveGlobal('location', new URL(url));
  const restoreInitializer = preserveGlobal('initRDKitModule', undefined);
  const restoreRuntime = preserveGlobal('__rdkitUmdFixtureRuntime', runtime);
  const restoreOptions = preserveGlobal('__rdkitUmdFixtureOptions', runtimeOptions);
  const restoreResolvedWasm = preserveGlobal('__rdkitUmdFixtureResolvedWasm', resolvedWasm);
  const self = {
    location: { href: url },
    addEventListener(type, callback) { assert.equal(type, 'message'); listeners.push(callback); },
    postMessage(message) { replies.push(message); },
  };
  const restoreSelf = preserveGlobal('self', self);
  sandbox = {
    self, URL,
    importScripts(raw) {
      urls.push(raw);
      const parsed = new URL(raw);
      assert.equal(parsed.origin, new URL(url).origin);
      assert.equal(parsed.pathname, '/assets/solvers/rdkit-2026.9.3-minimal.js');
      assert.equal(parsed.searchParams.get('v'), commit);
      assert.equal(parsed.searchParams.get('engine'), '2026.9.3');
      if (scriptFailure) throw scriptFailure;
      sandbox.__rdkitUmdFixtureRuntime = runtime;
      sandbox.__rdkitUmdFixtureOptions = runtimeOptions;
      sandbox.__rdkitUmdFixtureResolvedWasm = resolvedWasm;
      runInNewContext(syntheticUmdSource, sandbox, { timeout: 1000 });
      runInNewContext(syntheticUmdSource, globalThis, { timeout: 1000 });
    },
    loadHandler(raw) {
      urls.push(raw);
      const parsed = new URL(raw);
      assert.equal(parsed.origin, new URL(url).origin);
      assert.equal(parsed.pathname, '/dataviewer/solvers/adapters/rdkit-descriptors-worker-handler.mjs');
      assert.equal(parsed.searchParams.get('v'), commit);
      assert.equal(parsed.searchParams.get('engine'), '2026.9.3');
      if (handlerLoadFailure) return Promise.reject(handlerLoadFailure);
      const loadOwnedModule = () => {
        loadedHandler++;
        const ownedHandlerUrl = new URL('../dataviewer/solvers/adapters/rdkit-descriptors-worker-handler.mjs', import.meta.url);
        ownedHandlerUrl.searchParams.set('syntheticContext', String(moduleLoadSequence++));
        return import(ownedHandlerUrl.href);
      };
      return waitForHandler ? new Promise((resolve, reject) => releases.push({ resolve: () => resolve(loadOwnedModule()), reject })) : loadOwnedModule();
    },
  };
  const source = bootstrapSource.replace('await import(handlerUrl.href)', 'await loadHandler(handlerUrl.href)');
  assert.notEqual(source, bootstrapSource, 'test seam changes only the native ESM import dispatcher');
  assert.equal(bootstrapSource.split('await import(handlerUrl.href)').length - 1, 1);
  runInNewContext(source, sandbox, { timeout: 1000 });
  return {
    replies, urls, molecule, runtimeOptions, resolvedWasm,
    get loadedHandler() { return loadedHandler; },
    get listenerCount() { return listeners.length; },
    receive(event = { data: payload }) { assert.ok(listeners.length > 0); for (const listener of [...listeners]) listener(event); },
    release() { releases[0]?.resolve(); },
    restore() { restoreSelf(); restoreResolvedWasm(); restoreOptions(); restoreRuntime(); restoreInitializer(); restoreLocation(); },
  };
}

test('classic bootstrap queues an immediate request, imports the synthetic UMD global, then runs the owned handler once', async () => {
  const run = makeBootstrap({ waitForHandler: true });
  try {
    run.receive();
    assert.equal(run.replies.length, 0, 'immediate request waits in the one-slot bootstrap queue');
    run.release();
    await spin();
    assert.equal(run.loadedHandler, 1);
    assert.equal(run.listenerCount, 1, 'the classic bootstrap is the only message listener');
    assert.equal(run.replies.length, 1);
    assert.equal(run.replies[0].ok, true);
    const checked = validateSolverResult(run.replies[0].result);
    assert.deepEqual(checked.metrics.map(item => item.value), [5, 4, 16.043]);
    assert.equal(checked.structure.data, payload.input.molBlock);
    assert.equal(run.molecule.deleted, 1);
    assert.equal(run.runtimeOptions.length, 1);
    assert.equal(typeof run.runtimeOptions[0].locateFile, 'function');
    const wasm = new URL(run.resolvedWasm[0]);
    assert.equal(wasm.origin, new URL(workerUrl).origin);
    assert.equal(wasm.pathname, '/assets/solvers/rdkit-2026.9.3-minimal.wasm');
    assert.equal(wasm.searchParams.get('v'), commit);
    assert.equal(wasm.searchParams.get('engine'), '2026.9.3');
    assert.equal(run.urls.length, 2);
  } finally { run.restore(); }
});

test('bootstrap rejects duplicate early messages and malformed source/package tokens without network or unbounded queuing', async () => {
  const duplicate = makeBootstrap({ waitForHandler: true });
  try {
    duplicate.receive(); duplicate.receive();
    assert.equal(duplicate.replies.length, 1);
    assert.equal(duplicate.replies[0].ok, false);
    assert.match(duplicate.replies[0].error, /one request only/u);
    duplicate.release(); await spin();
    assert.equal(duplicate.replies.length, 1);
    assert.equal(duplicate.molecule.deleted, 0);
  } finally { duplicate.restore(); }

  for (const invalidUrl of [
    `https://site.invalid/dataviewer/solvers/adapters/rdkit-descriptors-worker.js?v=short&engine=2026.9.3`,
    `https://site.invalid/dataviewer/solvers/adapters/rdkit-descriptors-worker.js?v=${commit}&engine=2026.9.4`,
  ]) {
    const invalid = makeBootstrap({ url: invalidUrl });
    try {
      await spin();
      assert.equal(invalid.urls.length, 0);
      assert.equal(invalid.replies.length, 1);
      assert.equal(invalid.replies[0].ok, false);
      assert.match(invalid.replies[0].error, /token is invalid/u);
    } finally { invalid.restore(); }
  }
});

test('bootstrap script and ESM-handler failures produce one bounded data-only error', async () => {
  for (const options of [
    { scriptFailure: new Error('synthetic UMD script failure') },
    { handlerLoadFailure: new Error('synthetic handler import failure') },
  ]) {
    const run = makeBootstrap(options);
    try {
      run.receive(); await spin();
      assert.equal(run.replies.length, 1);
      assert.equal(run.replies[0].ok, false);
      assert.match(run.replies[0].error, /synthetic/u);
      assert.ok(run.replies[0].error.length <= 320);
    } finally { run.restore(); }
  }
});

test('a ready bootstrap owns exactly one runtime and reports post-ready duplicates once', async () => {
  const run = makeBootstrap();
  try {
    await spin();
    assert.equal(run.loadedHandler, 1);
    assert.equal(run.listenerCount, 1, 'the imported handler factory must not register a second listener');
    run.receive(); await spin();
    assert.equal(run.listenerCount, 1);
    assert.equal(run.replies.length, 1);
    assert.equal(run.replies[0].ok, true);
    assert.equal(run.molecule.deleted, 1);
    assert.equal(run.runtimeOptions.length, 1, 'one input creates exactly one runtime initialization');
    run.receive(); run.receive(); run.receive(); await spin();
    assert.equal(run.replies.length, 2, 'all later duplicates are bounded to one error response');
    assert.equal(run.replies.filter(item => item.ok === true).length, 1);
    assert.equal(run.replies.filter(item => item.ok === false).length, 1);
    assert.equal(run.runtimeOptions.length, 1);
  } finally { run.restore(); }
});
