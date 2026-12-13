import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { calculate, input } from './molstar-cached-view-fixtures.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { selectMolstarTraceView } from '../dataviewer/solvers/adapters/molstar-view-contract.mjs';
import { downloadSolverResultJson } from '../dataviewer/solvers/solver-export.mjs';
import { cloneSolverResult } from '../dataviewer/solvers/solver-result-copy.mjs';

class FakeElement {
  constructor(tag = 'div') { this.tagName = tag; this.dataset = {}; this.listeners = new Map(); this.children = []; this.value = ''; this.textContent = ''; this.hidden = false; this.disabled = false; this.checked = false; this.style = {}; }
  addEventListener(name, fn) { const rows = this.listeners.get(name) || []; rows.push(fn); this.listeners.set(name, rows); }
  async emit(name) { for (const fn of this.listeners.get(name) || []) await fn({ target: this }); }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  click() { this.clicked = true; }
  remove() { this.removed = true; }
  classList = { add() {} };
}

let appSequence = 0;
async function makeApp(result) {
  const appPath = new URL('../dataviewer/solvers/app.mjs', import.meta.url);
  const source = await readFile(appPath, 'utf8');
  const importsRemoved = source.replace(/^import .*?;\r?\n/gmu, '');
  assert.notEqual(importsRemoved, source, 'candidate app imports were replaced by explicit owned stubs');
  const injected = `
    const entry = { id:'molstar-tmalign', name:'Molstar TM-align candidate', description:'Generic C-alpha traces', inputExample:${JSON.stringify(input)}, evidence:[], browserExecution:'fake worker only', outputEvidence:'owned fake fixture' };
    entry.run = (...args) => { globalThis.__candidateRunCount += 1; return globalThis.__candidateRunner(...args); };
    const solverRegistry = [entry];
    const getSolver = id => id === entry.id ? entry : null;
    const getCuratedExample = () => null;
    const publicSolverList = () => [];
    const parseJsonInput = value => JSON.parse(value);
    const selectOpenChemLibConformerView = () => { throw new Error('OCL view path not available in this harness'); };
    const validateAdapter = value => value;
    const validateSolverResult = globalThis.__candidateValidate;
    const selectMolstarTraceView = globalThis.__candidateSelect;
    const collectSphereProjectionDiagnostic = () => null;
    const firstPartyDebyeDecompositionRows = () => [];
    const downloadSolverResultJson = globalThis.__candidateDownload;
    const cloneSolverResult = globalThis.__candidateClone;
    const createOpenMMForceOverlayState = () => ({ setResult(){}, getState(){return {eligible:false,enabled:false};}, setEnabled(enabled){return {enabled};}, clear(){} });
    const drawOpenMMForceArrows = () => {};
    const hasOpenMMForceVectors = () => false;
  `;
  const code = importsRemoved.replace(/\nconst \$ = id =>/u, `\n${injected}\nconst $ = id =>`);
  const ids = [...source.matchAll(/\$\('([^']+)'\)/gu)].map(match => match[1]);
  const elements = new Map(ids.map(id => [id, new FakeElement()]));
  const scheduled = [];
  const viewerCalls = { clear: 0, models: [], styles: [], failModel: false };
  const viewer = { clear(){ viewerCalls.clear += 1; }, addModel(data, format){ if (viewerCalls.failModel) throw new Error('fake render failure'); viewerCalls.models.push({ data, format }); },
    setStyle(...args){ viewerCalls.styles.push(args); }, zoomTo(){}, zoom(){}, render(){}, resize(){} };
  const document = { body: { append(node) { node.appended = true; } }, getElementById: id => elements.get(id) || (elements.set(id, new FakeElement()), elements.get(id)), createElement: tag => new FakeElement(tag) };
  const window = { addEventListener(){} };
  const location = { href: 'https://owned.invalid/dataviewer/solvers/?solver=molstar-tmalign' };
  const oldBlob = globalThis.Blob, oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL;
  class CapturedBlob { constructor(parts){ this.text = parts.join(''); } }
  URL.createObjectURL = blob => { globalThis.__capturedDownload = blob.text; return 'blob:owned-candidate'; };
  URL.revokeObjectURL = () => {};
  const globals = { document, window, location, $3Dmol: { createViewer: () => viewer }, ResizeObserver: class { observe(){} disconnect(){} },
    Blob: CapturedBlob, __candidateValidate: validateSolverResult, __candidateSelect: selectMolstarTraceView,
    __candidateDownload: value => downloadSolverResultJson(value, { BlobConstructor: globalThis.Blob, URLApi: URL,
      documentRef: globalThis.document, schedule: (callback, delay) => scheduled.push({ callback, delay }) }),
    __candidateRunner: async () => result, __candidateRunCount: 0, __candidateClone: cloneSolverResult };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}#candidate-${++appSequence}`;
  await import(moduleUrl);
  await new Promise(resolve => setImmediate(resolve));
  return { api: window.CrystalSolvers, elements, viewerCalls, scheduled, getRunCount(){ return globalThis.__candidateRunCount; }, setRunner(fn){ globalThis.__candidateRunner = fn; }, cleanup(){ for (const [key, value] of Object.entries(previous)) globalThis[key] = value; globalThis.Blob = oldBlob; URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke; delete globalThis.__capturedDownload; } };
}

test('actual candidate app renders and returns each cached view with raw/export/API parity and no worker rerun', async () => {
  const { count, result } = await calculate();
  const app = await makeApp(result);
  try {
    const returned = await app.api.run('molstar-tmalign', input);
    assert.equal(count.calls, 1);
    assert.equal(app.getRunCount(), 1);
    assert.equal(returned.structure.data, result.structure.data);
    assert.equal(returned.molstarTraceViews.selectedViewKey, 'aligned-overlay');
    returned.molstarTraceViews.views[1].structure.data = 'caller mutation';
    assert.notEqual(app.api.getState().result.molstarTraceViews.views[1].structure.data, 'caller mutation');
    assert.deepEqual(app.viewerCalls.styles.slice(0, 3), [
      [{}, { sphere: { scale: 0.42, color: '#45c6e8' } }],
      [{ chain: 'A' }, { sphere: { scale: 0.42, color: '#45c6e8' } }],
      [{ chain: 'B' }, { sphere: { scale: 0.42, color: '#ffad5c' } }],
    ]);
    assert.equal(app.elements.get('geometry-note').textContent, 'CA-only coordinate overlay · cyan = reference · orange = transformed moving · no full-atom structure or bonds are inferred.');
    assert.equal(app.elements.get('viewer-host').dataset.geometryKind, 'molstar-ca-overlay');
    assert.equal(JSON.parse(app.elements.get('raw-output').textContent).structure.data, returned.structure.data);
    assert.equal(app.elements.get('molstar-trace-view-control').hidden, false);
    const selected = app.api.selectResultView('aligned-pairs');
    assert.equal(count.calls, 1);
    assert.equal(app.getRunCount(), 1);
    assert.equal(selected.structure.data, result.molstarTraceViews.views[3].structure.data);
    assert.match(selected.summary, /only the exact TM-align C-alpha pairs/u);
    assert.match(app.elements.get('result-summary').textContent, /only the exact TM-align C-alpha pairs/u);
    assert.match(app.elements.get('run-status').textContent, /cached Molstar aligned pairs view; no new calculation was run/u);
    assert.doesNotMatch(app.elements.get('run-status').textContent, /seed undefined|sampled candidate/u);
    assert.equal(app.api.getState().result.structure.data, selected.structure.data);
    assert.equal(app.api.getState().result.summary, selected.summary);
    assert.equal(JSON.parse(app.elements.get('raw-output').textContent).structure.data, selected.structure.data);
    assert.equal(JSON.parse(app.elements.get('raw-output').textContent).summary, selected.summary);
    await app.elements.get('export-button').emit('click');
    const exported = JSON.parse(globalThis.__capturedDownload);
    assert.equal(exported.structure.data, selected.structure.data);
    assert.equal(exported.molstarTraceViews.selectedViewKey, 'aligned-pairs');
    assert.equal(exported.summary, selected.summary);
    app.elements.get('molstar-trace-view-choice').value = 'original-moving';
    await app.elements.get('molstar-trace-view-choice').emit('change');
    assert.equal(count.calls, 1);
    assert.equal(app.getRunCount(), 1);
    assert.equal(app.viewerCalls.models.at(-1).data, result.molstarTraceViews.views[2].structure.data);
    assert.match(app.elements.get('geometry-note').textContent, /before the returned rigid transform/u);
    assert.equal(app.api.getState().result.molstarTraceViews.selectedViewKey, 'original-moving');
    assert.match(app.api.getState().result.summary, /before the returned rigid transform/u);
    assert.match(app.elements.get('result-summary').textContent, /before the returned rigid transform/u);
    assert.equal(JSON.parse(app.elements.get('raw-output').textContent).molstarTraceViews.selectedViewKey, 'original-moving');
    app.elements.get('clear-button').click(); await app.elements.get('clear-button').emit('click');
    assert.equal(app.api.getState().hasResult, false);
    assert.equal(app.elements.get('molstar-trace-view-control').hidden, true);
    assert.equal(app.elements.get('raw-output').textContent, '{}');
  } finally { app.cleanup(); }
});

test('actual candidate app clears cached views on input change, invalid reselection, cancel, failed run and render failure', async () => {
  const { result } = await calculate();
  const app = await makeApp(result);
  try {
    await app.api.run('molstar-tmalign', input);
    app.elements.get('input-json').value = JSON.stringify(input); await app.elements.get('input-json').emit('input');
    assert.equal(app.api.getState().hasResult, false);
    await app.api.run('molstar-tmalign', input);
    assert.throws(() => app.api.selectResultView('bad-view'), /Unknown Molstar/u);
    assert.equal(app.api.getState().hasResult, false);
    app.setRunner((_input, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError'), { once: true }))));
    const pending = app.api.run('molstar-tmalign', input);
    await app.elements.get('cancel-button').emit('click');
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(app.api.getState().hasResult, false);
    app.setRunner(async () => { throw new Error('fake calculation failure'); });
    await assert.rejects(app.api.run('molstar-tmalign', input), /fake calculation failure/u);
    assert.equal(app.api.getState().hasResult, false);
    app.viewerCalls.failModel = true;
    app.setRunner(async () => result);
    await assert.rejects(app.api.run('molstar-tmalign', input), /fake render failure/u);
    assert.equal(app.api.getState().hasResult, false);
    assert.equal(app.elements.get('molstar-trace-view-control').hidden, true);
  } finally { app.cleanup(); }
});
