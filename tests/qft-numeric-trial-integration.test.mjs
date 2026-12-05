import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');
const workerTemplate = read('../scripts/qft-numeric-trial-page/qft-worker.js');
const pageModule = read('../scripts/qft-numeric-trial-page/trial.mjs');
const sample = { xyzText: '2\nH2 at 0.735 angstrom\nH 0 0 0\nH 0 0 0.735', charge: 0, multiplicity: 1, basis: 'STO-3G' };

test('classic worker bootstraps pinned modules and UI transports exactly four validated fields', async () => {
  const loaded = [], workerPosts = [];
  const workerContext = { postMessage: message => workerPosts.push(message) };
  workerContext.self = workerContext;
  workerContext.importScripts = (...paths) => {
    assert.ok(workerContext.App, 'the App namespace must exist before core imports execute');
    loaded.push(...paths);
    workerContext.App.engine = { compute: async (...args) => {
      assert.equal(args.length, 5);
      assert.equal(args[0], sample.xyzText);
      assert.equal(args[1], 0); assert.equal(args[2], 1); assert.equal(args[3], 'STO-3G');
      return { atoms: [{ element: 'H' }, { element: 'H' }], props: {}, scf: { total_energy: -1.116999, converged: true, iterations: 2 } };
    } };
  };
  const importBlock = 'self.App = self.App || {};\nimportScripts("./qft/basis.js", "./qft/engine.js");';
  const runnableWorker = workerTemplate.replace('/* QFT_CORE_IMPORTS */', importBlock);
  assert.ok(!runnableWorker.includes('/* QFT_CORE_IMPORTS */'));
  vm.runInNewContext(runnableWorker, workerContext, { timeout: 1000 });
  assert.deepEqual(loaded, ['./qft/basis.js', './qft/engine.js']);
  await workerContext.onmessage({ data: { type: 'run', id: 1, request: sample } });
  assert.equal(workerPosts.at(-1).type, 'result');
  assert.deepEqual(Array.from(workerPosts.at(-1).result.scfKeys), ['total_energy', 'converged', 'iterations']);
  assert.deepEqual(Array.from(workerPosts.at(-1).result.scfScalars, item => item.path), ['scf.total_energy', 'scf.converged', 'scf.iterations']);

  const elements = new Map();
  class Element {
    constructor(tag = 'div') { this.tagName = tag; this.listeners = new Map(); this.dataset = {}; this.disabled = false; this.value = ''; this.textContent = ''; this.children = []; }
    addEventListener(type, callback) { this.listeners.set(type, callback); }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
  }
  const document = {
    querySelector(selector) { if (!elements.has(selector)) elements.set(selector, new Element()); return elements.get(selector); },
    createElement(tag) { return new Element(tag); },
  };
  const workers = [];
  class MockWorker {
    constructor(url) { this.url = url; this.sent = null; this.terminated = false; workers.push(this); }
    postMessage(message) { this.sent = message; }
    terminate() { this.terminated = true; }
  }
  const viewer = { clear() {}, addModel() {}, setStyle() {}, zoomTo() {}, zoom() {}, render() {} };
  const window = { addEventListener() {} };
  const pageContext = { document, window, Worker: MockWorker, $3Dmol: { createViewer: () => viewer }, setTimeout, clearTimeout, DOMException };
  window.document = document;
  vm.runInNewContext(pageModule, pageContext, { timeout: 1000 });

  const input = document.querySelector('#input'); input.value = JSON.stringify(sample);
  document.querySelector('#run').listeners.get('click')();
  const humanWorker = workers.at(-1);
  assert.equal(humanWorker.url, './qft-worker.js');
  assert.deepEqual(Object.keys(humanWorker.sent.request).sort(), ['basis', 'charge', 'multiplicity', 'xyzText']);
  assert.equal(humanWorker.sent.request.xyzText, sample.xyzText);
  humanWorker.onmessage({ data: { type: 'result', id: humanWorker.sent.id, result: {
    inputGeometry: sample.xyzText, scfScalars: [{ path: 'scf.total_energy', value: -1.116999, valueType: 'number' }], identifiedTotalEnergy: null,
  } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.querySelector('#status').dataset.kind, 'success');
  assert.match(document.querySelector('#output').textContent, /scf\.total_energy/u);

  const scriptPromise = window.QFTTrial.run(sample);
  const scriptWorker = workers.at(-1);
  assert.deepEqual(Object.keys(scriptWorker.sent.request).sort(), ['basis', 'charge', 'multiplicity', 'xyzText']);
  scriptWorker.onmessage({ data: { type: 'result', id: scriptWorker.sent.id, result: {
    inputGeometry: sample.xyzText, scfScalars: [{ path: 'scf.total_energy', value: -1.116999, valueType: 'number' }], identifiedTotalEnergy: null,
  } } });
  const scriptedResult = await scriptPromise;
  assert.equal(scriptedResult.scfScalars[0].value, -1.116999);
});
