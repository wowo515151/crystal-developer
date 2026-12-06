import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseJsonInput, validateAdapter, validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

const LF = String.fromCharCode(10);
const appSource = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');

class FakeElement {
  constructor() {
    this.children = []; this.dataset = {}; this.style = {}; this.classList = { add() {} };
    this.textContent = ''; this._innerHTML = ''; this.value = ''; this.disabled = false; this.hidden = false; this.open = false;
    this.listeners = new Map();
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) { this._innerHTML = value; this.children = []; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  addEventListener(name, handler) { this.listeners.set(name, handler); }
  async click() { return await this.listeners.get('click')?.(); }
}

function makeAppHarness(source = appSource) {
  const elements = new Map();
  const document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, new FakeElement()); return elements.get(id); },
    createElement() { return new FakeElement(); },
  };
  const viewer = { clearCount: 0, clear() { this.clearCount++; }, addModel() {}, setStyle() {}, zoomTo() {}, zoom() {}, render() {} };
  const entry = {
    lateSettled: false,
    id: 'fixture', name: 'Lifecycle fixture', description: 'first-party behavior test',
    inputExample: { mode: 'ok' }, evidence: [{ title: 'Fixture evidence', url: 'https://example.test/source' }], limits: [], browserExecution: 'test', outputEvidence: 'test',
    run(input, { signal } = {}) {
      if (input.mode === 'reject') return Promise.reject(new TypeError('Adapter input contract rejected.'));
      if (input.mode === 'invalidResult') return Promise.resolve({ summary: 'invalid numeric result', metrics: [{ label: 'Invalid', value: NaN }] });
      if (input.mode === 'late') return new Promise(resolve => setTimeout(() => { entry.lateSettled = true; resolve({
        summary: 'late old result', metrics: [{ label: 'Marker', value: 11, units: 'fixture units' }],
        structure: { format: 'xyz', label: 'Late geometry', units: 'angstrom', data: ['2', 'H2', 'H 0 0 0', 'H 1 0 0'].join(LF) },
      }); }, 15));
      if (input.mode === 'pending') return new Promise((resolve, reject) => {
        const abort = () => reject(new DOMException('Run cancelled.', 'AbortError'));
        if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
      });
      const latest = input.mode === 'new';
      return Promise.resolve({
        summary: latest ? 'new successful result' : 'prior successful result',
        metrics: [{ label: 'Marker', value: latest ? 43 : 42, units: 'fixture units' }],
        structure: { format: 'xyz', label: latest ? 'New geometry' : 'Prior geometry', units: 'angstrom', data: ['2', 'H2', 'H 0 0 0', 'H 1 0 0'].join(LF) },
      });
    },
  };
  const prelude = [
    'const solverRegistry = [__entry];',
    'const getSolver = id => id === __entry.id ? __entry : null;',
    'const getCuratedExample = () => null;',
    'const publicSolverList = () => [{ ...__entry, examples: [] }];',
    'const parseJsonInput = __parseJsonInput;',
    'const validateAdapter = __validateAdapter;',
    'const validateSolverResult = __validateSolverResult;',
  ].join(LF);
  const withoutImports = source.split(LF).filter(line => !line.startsWith('import ')).join(LF)
    .replaceAll('import.meta.url', "'https://example.test/dataviewer/solvers/app.mjs'");
  const sandbox = {
    __entry: entry, __parseJsonInput: parseJsonInput, __validateAdapter: validateAdapter, __validateSolverResult: validateSolverResult, document, location: { href: 'https://example.test/dataviewer/solvers/?solver=fixture' },
    window: { addEventListener() {} }, URL, AbortController, DOMException,
    ResizeObserver: class { observe() {} disconnect() {} },
    fetch: async () => { throw new Error('catalogue fetch is disabled in the local mock harness'); },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;
  sandbox.$3Dmol = { createViewer: () => viewer };
  runInNewContext(prelude + LF + withoutImports, sandbox, { filename: 'owned-app-harness.mjs' });
  return { api: sandbox.window.CrystalSolvers, elements, entry, viewer };
}

function visibleState(harness) {
  const get = id => harness.elements.get(id);
  return {
    result: harness.api.getState().result,
    raw: get('raw-output').textContent,
    exportDisabled: get('export-button').disabled,
    metricText: get('metric-body').children.map(row => row.children?.map(cell => cell.textContent).join('|')).join(LF),
    metricsHtml: get('metric-body').innerHTML,
    viewerStatus: get('viewer-status').textContent,
    geometryNote: get('geometry-note').textContent,
    runStatus: get('run-status').textContent,
    runKind: get('run-status').dataset.kind,
  };
}

test('new malformed JSON clears a previous successful result, export, metrics, and geometry', async () => {
  const harness = makeAppHarness();
  await harness.api.run('fixture', JSON.stringify({ mode: 'ok' }));
  const before = visibleState(harness);
  assert.equal(before.result.summary, 'prior successful result');
  assert.equal(before.exportDisabled, false);
  assert.equal(before.viewerStatus, 'XYZ · INTERACTIVE 3D');
  await assert.rejects(harness.api.run('fixture', '{malformed'), /valid JSON/u);
  const after = visibleState(harness);
  assert.equal(after.result, null);
  assert.equal(after.raw, '{}');
  assert.equal(after.exportDisabled, true);
  assert.match(after.metricsHtml, /No numeric results yet/u);
  assert.equal(after.viewerStatus, 'NO MODEL');
  assert.match(after.geometryNote, /A structure appears only when the selected adapter returns geometry/u);
  assert.equal(after.runKind, 'error');
});

test('new adapter contract rejection clears old output without a prior clear action', async () => {
  const harness = makeAppHarness();
  await harness.api.run('fixture', JSON.stringify({ mode: 'ok' }));
  await assert.rejects(harness.api.run('fixture', JSON.stringify({ mode: 'reject' })), /Adapter input contract rejected/u);
  const state = visibleState(harness);
  assert.equal(state.result, null);
  assert.equal(state.raw, '{}');
  assert.equal(state.exportDisabled, true);
  assert.match(state.metricsHtml, /No numeric results yet/u);
  assert.equal(state.viewerStatus, 'NO MODEL');
  assert.equal(state.runKind, 'error');
});

test('a successful result followed by invalid numeric output is rejected by the real result validator and stays cleared', async () => {
  const harness = makeAppHarness();
  await harness.api.run('fixture', JSON.stringify({ mode: 'ok' }));
  await assert.rejects(harness.api.run('fixture', JSON.stringify({ mode: 'invalidResult' })), /Metric 1 must include a finite numeric value/u);
  const state = visibleState(harness);
  assert.equal(state.result, null);
  assert.equal(state.raw, '{}');
  assert.equal(state.exportDisabled, true);
  assert.match(state.metricsHtml, /No numeric results yet/u);
  assert.equal(state.viewerStatus, 'NO MODEL');
  assert.equal(state.runKind, 'error');
});

test('a newer rejected request aborts pending work and cannot restore its old output', async () => {
  const harness = makeAppHarness();
  await harness.api.run('fixture', JSON.stringify({ mode: 'ok' }));
  const pending = harness.api.run('fixture', JSON.stringify({ mode: 'pending' }));
  const rejected = harness.api.run('fixture', JSON.stringify({ mode: 'reject' }));
  const [oldResult, newResult] = await Promise.allSettled([pending, rejected]);
  assert.equal(oldResult.status, 'rejected');
  assert.equal(oldResult.reason.name, 'AbortError');
  assert.equal(newResult.status, 'rejected');
  assert.match(newResult.reason.message, /Adapter input contract rejected/u);
  const state = visibleState(harness);
  assert.equal(state.result, null);
  assert.equal(state.raw, '{}');
  assert.equal(state.exportDisabled, true);
  assert.equal(state.viewerStatus, 'NO MODEL');
  assert.equal(state.runKind, 'error');
});

test('an old request that ignores abort and resolves late cannot replace the newer success', async () => {
  const harness = makeAppHarness();
  const lateOld = harness.api.run('fixture', JSON.stringify({ mode: 'late' }));
  const latest = harness.api.run('fixture', JSON.stringify({ mode: 'new' }));
  const [oldResult, newResult] = await Promise.allSettled([lateOld, latest]);
  assert.equal(harness.entry.lateSettled, true, 'the older adapter promise must resolve after the newer run completes');
  assert.equal(oldResult.status, 'rejected');
  assert.equal(oldResult.reason.name, 'AbortError');
  assert.equal(newResult.status, 'fulfilled');
  assert.equal(newResult.value.summary, 'new successful result');
  const state = visibleState(harness);
  assert.equal(state.result.summary, 'new successful result');
  assert.match(state.raw, /new successful result/u);
  assert.doesNotMatch(state.raw, /late old result/u);
  assert.equal(state.exportDisabled, false);
  assert.equal(state.viewerStatus, 'XYZ · INTERACTIVE 3D');
  assert.equal(state.runStatus, 'Run completed.');
});

test('a newer success wins over an aborted older request and explicit clear still works', async () => {
  const harness = makeAppHarness();
  const pending = harness.api.run('fixture', JSON.stringify({ mode: 'pending' }));
  const latest = harness.api.run('fixture', JSON.stringify({ mode: 'new' }));
  const [oldResult, newResult] = await Promise.allSettled([pending, latest]);
  assert.equal(oldResult.status, 'rejected');
  assert.equal(oldResult.reason.name, 'AbortError');
  assert.equal(newResult.status, 'fulfilled');
  assert.equal(newResult.value.summary, 'new successful result');
  assert.equal(harness.api.getState().result.summary, 'new successful result');
  assert.equal(harness.elements.get('export-button').disabled, false);
  await harness.elements.get('clear-button').click();
  const cleared = visibleState(harness);
  assert.equal(cleared.result, null);
  assert.equal(cleared.raw, '{}');
  assert.equal(cleared.exportDisabled, true);
  assert.equal(cleared.viewerStatus, 'NO MODEL');
});
