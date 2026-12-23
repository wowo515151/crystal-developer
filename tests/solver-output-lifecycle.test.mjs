import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseJsonInput, selectOpenChemLibConformerView, validateAdapter, validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyLinearRigidRotor } from '../dataviewer/solvers/adapters/first-party-linear-rigid-rotor-core.mjs';
import { calculateFirstPartyPairDistanceHistogram } from '../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';
import { getCuratedExample as registryGetCuratedExample, getSolver as registryGetSolver, publicSolverList as registryPublicSolverList } from '../dataviewer/solvers/registry.mjs';
import { createOpenMMForceOverlayState, drawOpenMMForceArrows, hasOpenMMForceVectors } from '../dataviewer/solvers/adapters/openmm-force-view.mjs';
import { WITHHELD_PUBLIC_SOLVERS } from '../dataviewer/solvers/public-runtime-availability.mjs';
import { collectSphereProjectionDiagnostic } from '../dataviewer/solvers/adapters/sphere-viewer-projection-diagnostic.mjs';
import { firstPartyDebyeDecompositionRows } from '../dataviewer/solvers/adapters/first-party-debye-point-scattering-adapter.mjs';
import { selectMolstarTraceView } from '../dataviewer/solvers/adapters/molstar-view-contract.mjs';
import { cloneSolverResult } from '../dataviewer/solvers/solver-result-copy.mjs';
import { buildOpenMMHarmonicBondResult, openmmHarmonicBondPositionsAngstrom } from '../dataviewer/solvers/adapters/openmm-harmonic-bond-contract.mjs';
import { downloadSolverResultJson } from '../dataviewer/solvers/solver-export.mjs';

const rotorFixture = JSON.parse(readFileSync(new URL('./fixtures/first-party-linear-rigid-rotor-reference.json', import.meta.url), 'utf8'));
const pairMeasurementInput = { name: 'pair UI', coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0]],
  siteLabels: ['A','B','C'], binEdgesAngstrom: [0,2,3.5,5] };
const coincidentPairMeasurementInput = { ...pairMeasurementInput, name: 'coincident UI',
  coordinatesAngstrom: [[0,0,0],[0,0,0],[0,0,0]] };

const LF = String.fromCharCode(10);
const appSource = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');

class FakeElement {
  constructor(tagName = '') {
    this.tagName = tagName;
    this.children = []; this.dataset = {}; this.style = {}; this.classList = { add() {} };
    this.textContent = ''; this._innerHTML = ''; this._value = ''; this.disabled = false; this.hidden = false; this.open = false;
    this.listeners = new Map();
  }
  get value() { return this._value; }
  set value(value) {
    this._value = String(value);
    if (this.tagName === 'select') for (const option of this.children) option.selected = option.value === this._value;
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) { this._innerHTML = value; this.children = []; }
  append(...items) { this.children.push(...items); }
  remove() { this.removed = true; }
  replaceChildren(...items) {
    this.children = items;
    if (this.tagName === 'select' && items.length) this.value = (items.find(item => item.selected) ?? items[0]).value;
  }
  addEventListener(name, handler) { this.listeners.set(name, handler); }
    async click() { const listener = this.listeners.get('click'); if (listener) return await listener(); this.clicked = true; }
}

function makeAppHarness(source = appSource, options = {}) {
  const elements = new Map();
  const downloads = [], blobs = [];
  const scheduled = [];
  const document = {
    body: { append(node) { node.appended = true; } },
    getElementById(id) { if (!elements.has(id)) elements.set(id, new FakeElement(['curated-example', 'openchemlib-view-choice'].includes(id) ? 'select' : '')); return elements.get(id); },
    createElement(tagName) { const element = new FakeElement(tagName); if (tagName === 'a') downloads.push(element); return element; },
  };
  const viewer = { clearCount: 0, spheres: [], labels: [], lines: [], arrows: [], models: [], zoomToCount: 0, zoomCalls: [], renderCount: 0, failNextArrow: false,
    clear() { this.clearCount++; this.spheres.length = 0; this.labels.length = 0; this.lines.length = 0; this.arrows.length = 0; },
    addSphere(value) { this.spheres.push(value); }, addLabel(label, value) { this.labels.push({ label, value }); }, addLine(value) { this.lines.push(value); },
    addArrow(value) { if (this.failNextArrow) { this.failNextArrow = false; throw new Error('Mock addArrow renderer failure.'); } this.arrows.push(value); },
    addModel(data, format) { this.models.push({ data, format }); }, setStyle() {}, zoomTo() { this.zoomToCount++; }, zoom(value) { this.zoomCalls.push(value); }, render() { this.renderCount++; } };
  const entry = options.entry ?? {
    lateSettled: false,
    id: 'fixture', name: 'Lifecycle fixture', description: 'first-party behavior test',
    inputExample: { mode: 'ok' }, evidence: [{ title: 'Fixture evidence', url: 'https://example.test/source' }], limits: [], browserExecution: 'test', outputEvidence: 'test',
    run(input, { signal } = {}) {
      if (input.mode === 'reject') return Promise.reject(new TypeError('Adapter input contract rejected.'));
      if (input.mode === 'rotor') return Promise.resolve(calculateFirstPartyLinearRigidRotor(rotorFixture.cases[0].input));
      if (input.mode === 'pairMeasurement') return Promise.resolve(calculateFirstPartyPairDistanceHistogram(pairMeasurementInput));
      if (input.mode === 'coincidentPairMeasurement') return Promise.resolve(calculateFirstPartyPairDistanceHistogram(coincidentPairMeasurementInput));
      if (input.mode === 'invalidResult') return Promise.resolve({ summary: 'invalid numeric result', metrics: [{ label: 'Invalid', value: NaN }] });
      if (input.mode === 'sphere') return Promise.resolve({
        summary: 'single sphere geometry', metrics: [{ label: 'Total estimated exposed area', value: 4 * Math.PI * 1.25 * 1.25, units: 'Å²' }],
        sphereGeometry: { kind: 'sampled-expanded-spheres', centersAngstrom: [[0,0,0]], siteLabels: ['A'],
          expandedRadiiAngstrom: [1.25], samplesPerSphere: 256, exposedSampleCounts: [256], estimatedAreasAngstrom2: [4 * Math.PI * 1.25 * 1.25] },
      });
      if (input.mode === 'sphereOverlap') return Promise.resolve({
        summary: 'two overlapping sphere geometry', metrics: [{ label: 'Total estimated exposed area', value: 4 * Math.PI, units: 'Å²' }],
        sphereGeometry: { kind: 'sampled-expanded-spheres', centersAngstrom: [[0,0,0],[1,0,0]], siteLabels: ['A','B'],
          expandedRadiiAngstrom: [1,1], samplesPerSphere: 256, exposedSampleCounts: [128,128], estimatedAreasAngstrom2: [2 * Math.PI,2 * Math.PI] },
      });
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
    'const lookupSolver = __getSolver;',
    'const WITHHELD_PUBLIC_SOLVERS = __withheld;',
    'const collectSphereProjectionDiagnostic = __sphereDiagnostic;',
    'const firstPartyDebyeDecompositionRows = __debyeRows;',
    'const selectMolstarTraceView = __selectMolstarTraceView;',
    'const getCuratedExample = __getCuratedExample;',
    'const publicSolverList = __publicSolverList;',
    'const parseJsonInput = __parseJsonInput;',
    'const selectOpenChemLibConformerView = __selectOpenChemLibConformerView;',
    'const validateAdapter = __validateAdapter;',
    'const validateSolverResult = __validateSolverResult;',
    'const cloneSolverResult = __cloneSolverResult;',
    'const createOpenMMForceOverlayState = __createOpenMMForceOverlayState;',
    'const drawOpenMMForceArrows = __drawOpenMMForceArrows;',
    'const hasOpenMMForceVectors = __hasOpenMMForceVectors;',
    'const downloadSolverResultJson = __downloadSolverResultJson;',
  ].join(LF);
  const withoutImports = source.split(LF).filter(line => !line.startsWith('import ')).join(LF)
    .replaceAll('import.meta.url', "'https://example.test/dataviewer/solvers/app.mjs'");
  const sandbox = {
    __entry: entry, __withheld: WITHHELD_PUBLIC_SOLVERS, __sphereDiagnostic: collectSphereProjectionDiagnostic,
    __debyeRows: firstPartyDebyeDecompositionRows, __selectMolstarTraceView: selectMolstarTraceView,
    __getSolver: options.getSolver ?? (id => id === entry.id ? entry : null),
    __getCuratedExample: options.getCuratedExample ?? (() => null),
    __publicSolverList: options.publicSolverList ?? (() => [{ ...entry, examples: [] }]),
    __parseJsonInput: parseJsonInput, __selectOpenChemLibConformerView: selectOpenChemLibConformerView,
    __validateAdapter: validateAdapter, __validateSolverResult: validateSolverResult, document,
    __cloneSolverResult: cloneSolverResult, __createOpenMMForceOverlayState: createOpenMMForceOverlayState,
    __drawOpenMMForceArrows: drawOpenMMForceArrows, __hasOpenMMForceVectors: hasOpenMMForceVectors,
    location: { href: `https://example.test/dataviewer/solvers/?solver=${encodeURIComponent(entry.id)}` },
    window: { addEventListener() {} }, URL: class TestURL extends URL {
      static createObjectURL(blob) { blobs.push(blob); return 'blob:fixture'; }
      static revokeObjectURL() {}
    },
    Blob: class TestBlob { constructor(parts, options) { this.parts = parts; this.type = options.type; } }, AbortController, DOMException,
    ResizeObserver: class { observe() {} disconnect() {} },
    fetch: async () => { throw new Error('catalogue fetch is disabled in the local mock harness'); },
    globalThis: null,
  };
  sandbox.__downloadSolverResultJson = result => downloadSolverResultJson(result, {
    BlobConstructor: sandbox.Blob, URLApi: sandbox.URL, documentRef: sandbox.document,
    schedule: (callback, delay) => scheduled.push({ callback, delay }),
  });
  sandbox.globalThis = sandbox;
  sandbox.$3Dmol = { createViewer: () => viewer };
  runInNewContext(prelude + LF + withoutImports, sandbox, { filename: 'owned-app-harness.mjs' });
  return { api: sandbox.window.CrystalSolvers, elements, entry, viewer, downloads, blobs, scheduled };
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
    rotorHidden: get('rotor-output').hidden,
    rotorLevelText: get('rotor-level-body').children.map(row => row.children?.map(cell => cell.textContent).join('|')).join(LF),
    rotorGapText: get('rotor-gap-body').children.map(row => row.children?.map(cell => cell.textContent).join('|')).join(LF),
    runStatus: get('run-status').textContent,
    runKind: get('run-status').dataset.kind,
  };
}

function mockOclEnsembleResult() {
  const geometry = (x, label) => ({ format: 'xyz', label, units: 'angstrom', data: ['2', 'mock sample', `C ${x} 0 0`, 'H 1 0 0'].join(LF) });
  const views = [
    { key: 'seed-1', seed: 1, initialEnergy: 3, minimizedEnergy: -1, energyChange: -4, minimizerReturnCode: 0, explicitAtomCount: 2,
      structure: geometry(0, 'Successful generated candidate (seed 1; sampled set only)') },
    { key: 'seed-2', seed: 2, initialEnergy: 4, minimizedEnergy: -2, energyChange: -6, minimizerReturnCode: 0, explicitAtomCount: 2,
      structure: geometry(2, 'Successful generated candidate (seed 2; sampled set only)') },
  ];
  const metrics = [
    ['Conformer attempts', 2], ['Successful minimizations', 2], ['Selected conformer seed', 2],
    ['Selected initial total energy', 4], ['Selected minimized total energy', -2], ['Selected energy change', -6],
    ['Selected minimizer return code', 0], ['Explicit atom count', 2],
    ['Candidate seed 1 status code', 1], ['Candidate seed 1 initial energy', 3], ['Candidate seed 1 minimized energy', -1],
    ['Candidate seed 1 energy change', -4], ['Candidate seed 1 minimizer return code', 0],
    ['Candidate seed 2 status code', 1], ['Candidate seed 2 initial energy', 4], ['Candidate seed 2 minimized energy', -2],
    ['Candidate seed 2 energy change', -6], ['Candidate seed 2 minimizer return code', 0],
  ].map(([label, value]) => ({ label, value, units: label.includes('energy') || label.includes('Energy') ? 'kcal/mol' : 'mock units' }));
  return { summary: 'Bounded sample; duplicate candidates possible; default is lowest within sample only.', metrics,
    structure: { ...views[1].structure, label: 'Lowest minimized-energy generated candidate (seed 2; sampled set only)' },
    conformerViews: views, selectedConformerKey: 'seed-2',
    provenance: { candidateStatuses: '1:success;2:success', conformerSeeds: '1,2', conformerCount: 2, successfulCandidateCount: 2,
      selectedSeed: 2, selectedMinimizerReturnCode: 0 } };
}

test('OpenChemLib cached view selection keeps human, script, raw, export, and scene in sync without rerunning', async () => {
  let runCount = 0;
  const entry = { id: 'openchemlib-mmff94', name: 'OpenChemLib fixture', description: 'mock only', inputExample: { smiles: 'CCO' },
    evidence: [{ title: 'Owned mock', url: 'https://example.test/owned-mock' }], limits: [], browserExecution: 'mock', outputEvidence: 'mock',
    run: async () => { runCount++; return mockOclEnsembleResult(); } };
  const harness = makeAppHarness(appSource, { entry });
  const first = await harness.api.run(entry.id, { smiles: 'CCO', conformerCount: 2 });
  assert.equal(runCount, 1);
  assert.equal(first.selectedConformerKey, 'seed-2');
  assert.equal(harness.elements.get('openchemlib-view-control').hidden, false);
  assert.equal(harness.viewer.models.at(-1).data, first.structure.data);

  const choice = harness.elements.get('openchemlib-view-choice');
  choice.value = 'seed-1';
  await choice.listeners.get('change')();
  assert.equal(runCount, 1, 'human selection uses the cached view and never calls the adapter again');
  const humanState = harness.api.getState().result;
  assert.equal(humanState.selectedConformerKey, 'seed-1');
  assert.equal(humanState.metrics.find(item => item.label === 'Selected minimized total energy').value, -1);
  assert.equal(harness.viewer.models.at(-1).data, humanState.structure.data);
  assert.equal(JSON.parse(harness.elements.get('raw-output').textContent).structure.data, humanState.structure.data);

  const scripted = harness.api.selectResultView('seed-2');
  assert.equal(runCount, 1, 'script selection also avoids a worker/adapter rerun');
  assert.equal(scripted.structure.data, harness.api.getState().result.structure.data);
  scripted.structure.data = 'caller mutation';
  scripted.conformerViews[0].structure.data = 'caller mutation';
  assert.notEqual(harness.api.getState().result.structure.data, 'caller mutation', 'returned objects cannot mutate the cached view');
  await harness.elements.get('export-button').click();
  assert.equal(JSON.stringify(JSON.parse(harness.blobs.at(-1).parts[0])), JSON.stringify(harness.api.getState().result),
    'export matches the selected script state');

  assert.throws(() => harness.api.selectResultView('seed-3'), /not a returned successful candidate/u);
  let state = visibleState(harness);
  assert.equal(state.result, null); assert.equal(state.raw, '{}'); assert.equal(state.exportDisabled, true); assert.equal(state.viewerStatus, 'NO MODEL');

  await harness.api.run(entry.id, { smiles: 'CCO', conformerCount: 2 });
  harness.elements.get('input-json').value = '{"smiles":"changed"}';
  harness.elements.get('input-json').listeners.get('input')();
  state = visibleState(harness);
  assert.equal(state.result, null); assert.equal(state.raw, '{}'); assert.equal(state.exportDisabled, true); assert.equal(state.viewerStatus, 'NO MODEL');
  assert.equal(harness.elements.get('openchemlib-view-control').hidden, true);
});

test('input edits invalidate current outputs and cancel pending work for registered OCL, QFT, and OpenMM routes', async () => {
  for (const id of ['openchemlib-mmff94', 'qft-rhf-sto3g', 'openmm-lj-pair']) {
    const registered = registryGetSolver(id);
    assert.ok(registered, `${id} must be a current registered route`);
    let pendingSignal = null;
    let runCount = 0;
    const entry = {
      ...registered,
      run(input, { signal } = {}) {
        runCount++;
        if (input?.pending === true) return new Promise((resolve, reject) => {
          pendingSignal = signal;
          const abort = () => reject(new DOMException('Fake route cancelled on edited input.', 'AbortError'));
          if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
        });
        if (id === 'openchemlib-mmff94') return Promise.resolve(mockOclEnsembleResult());
        return Promise.resolve({
          summary: `${id} owned fake result`,
          metrics: [{ label: 'Fake route metric', value: 42, units: 'fixture units' }],
          structure: { format: 'xyz', label: `${id} fake geometry`, units: 'angstrom', data: ['2', 'route fixture', 'H 0 0 0', 'H 1 0 0'].join(LF) },
          provenance: { engine: 'owned injected fake', method: 'lifecycle-only fixture' },
        });
      },
    };
    const harness = makeAppHarness(appSource, { entry });
    const result = await harness.api.run(id, { mode: 'success' });
    assert.equal(runCount, 1);
    assert.equal(harness.api.getState().result.summary, result.summary);
    assert.match(harness.elements.get('raw-output').textContent, /owned fake result|Bounded sample/u);
    assert.match(visibleState(harness).metricText, /42|Selected minimized total energy/u);
    assert.equal(harness.viewer.models.at(-1).data, result.structure.data);
    assert.equal(harness.elements.get('export-button').disabled, false);
    await harness.elements.get('export-button').click();
    assert.deepEqual(JSON.parse(harness.blobs.at(-1).parts[0]), harness.api.getState().result);

    const clearCount = harness.viewer.clearCount;
    harness.elements.get('input-json').value = '{"mode":"edited"}';
    harness.elements.get('input-json').listeners.get('input')();
    let state = visibleState(harness);
    assert.equal(state.result, null, `${id}: edited input must not leave the prior API result current`);
    assert.equal(state.raw, '{}', `${id}: raw output must be cleared`);
    assert.equal(state.exportDisabled, true, `${id}: export must be disabled`);
    assert.match(state.metricsHtml, /No numeric results yet/u, `${id}: numeric output must be cleared`);
    assert.equal(state.viewerStatus, 'NO MODEL', `${id}: prior 3D result must be cleared`);
    assert.equal(harness.viewer.clearCount, clearCount + 1, `${id}: the viewer scene must be cleared`);

    const pending = harness.api.run(id, { pending: true });
    assert.equal(pendingSignal?.aborted, false, `${id}: fake run should be pending`);
    harness.elements.get('input-json').value = '{"mode":"edited-again"}';
    harness.elements.get('input-json').listeners.get('input')();
    assert.equal(pendingSignal.aborted, true, `${id}: editing must abort work for the prior input`);
    await assert.rejects(pending, { name: 'AbortError' });
    state = visibleState(harness);
    assert.equal(state.result, null);
    assert.equal(state.raw, '{}');
    assert.equal(state.exportDisabled, true);
    assert.equal(state.viewerStatus, 'NO MODEL');
  }
});

test('QFT opens with its Route default option selected; curated Water changes input only after Load, and reopen restores the default', async () => {
  const qft = registryGetSolver('qft-rhf-sto3g');
  const publicList = registryPublicSolverList();
  const makeQftHarness = () => makeAppHarness(appSource, {
    entry: qft,
    getSolver: registryGetSolver,
    getCuratedExample: registryGetCuratedExample,
    publicSolverList: () => publicList,
  });

  const first = makeQftHarness();
  const select = first.elements.get('curated-example');
  const selectedOptions = () => select.children.filter(option => option.selected);
  assert.equal(first.elements.get('curated-example-picker').hidden, false);
  assert.equal(select.children[0].textContent, 'Route default');
  assert.equal(selectedOptions().length, 1);
  assert.equal(selectedOptions()[0].value, '');
  assert.equal(selectedOptions()[0].textContent, 'Route default');
  assert.equal(select.value, '');
  assert.deepEqual(JSON.parse(first.elements.get('input-json').value), qft.inputExample);
  assert.equal(select.children[1].value, 'qft-water-bent-single-point');

  select.value = 'qft-water-bent-single-point';
  assert.equal(selectedOptions().length, 1);
  assert.equal(selectedOptions()[0].value, 'qft-water-bent-single-point');
  assert.deepEqual(JSON.parse(first.elements.get('input-json').value), qft.inputExample,
    'changing the selection alone leaves the current request untouched');
  await first.elements.get('sample-button').click();
  const water = registryGetCuratedExample('qft-rhf-sto3g', 'qft-water-bent-single-point');
  assert.deepEqual(JSON.parse(first.elements.get('input-json').value), water.input,
    'Load selected example copies the selected curated input');

  select.value = '';
  assert.equal(selectedOptions().length, 1);
  assert.equal(selectedOptions()[0].textContent, 'Route default');
  await first.elements.get('sample-button').click();
  assert.deepEqual(JSON.parse(first.elements.get('input-json').value), qft.inputExample,
    'loading the selected route default restores its inputExample');

  const reopened = makeQftHarness();
  assert.equal(reopened.elements.get('curated-example').value, '');
  assert.equal(reopened.elements.get('curated-example').children.filter(option => option.selected).length, 1);
  assert.equal(reopened.elements.get('curated-example').children.find(option => option.selected).textContent, 'Route default');
  assert.deepEqual(JSON.parse(reopened.elements.get('input-json').value), qft.inputExample,
    'opening a fresh route page restores its explicit default');

  const otherRoute = makeAppHarness();
  const result = await otherRoute.api.run('fixture', JSON.stringify({ mode: 'new' }));
  assert.equal(result.summary, 'new successful result', 'an unrelated route remains usable');
});

test('QFT API result and getState copies cannot mutate the visible numeric or 3D result', async () => {
  const adapterResult = {
    summary: 'Owned fake QFT H2 RHF/STO-3G single-point result.',
    metrics: [
      { label: 'RHF total energy (electronic + nuclear)', value: -1.1169989968520073, units: 'Eh' },
      { label: 'Electronic energy', value: -1.8369679912778576, units: 'Eh' },
      { label: 'Nuclear repulsion energy', value: 0.7199689944258503, units: 'Eh' },
      { label: 'SCF iterations', value: 2, units: 'iterations' },
    ],
    structure: { format: 'xyz', data: '2\nH2 fixture\nH 0 0 0\nH 0.735 0 0', label: 'Supplied input geometry', units: 'angstrom' },
    provenance: { engine: 'QFT fake fixture', method: 'mock-only', energyUnits: 'Eh', coordinateUnits: 'angstrom' },
  };
  const inputExample = { xyzText: '2\nH2 fixture\nH 0 0 0\nH 0.735 0 0', charge: 0, multiplicity: 1, basis: 'STO-3G' };
  let runCount = 0;
  const entry = { id: 'qft-rhf-sto3g', name: 'QFT lifecycle fixture', description: 'Owned fake result only', inputExample,
    evidence: [{ title: 'Owned fixture', url: 'https://example.test/qft-result-fixture' }], limits: [], browserExecution: 'injected fake only', outputEvidence: 'fake',
    run: async () => { runCount++; return adapterResult; } };
  const harness = makeAppHarness(appSource, { entry });
  const returned = await harness.api.run(entry.id, inputExample);
  assert.equal(runCount, 1);
  assert.notStrictEqual(returned, harness.api.getState().result);
  const stateBefore = harness.api.getState().result;
  const rawBefore = harness.elements.get('raw-output').textContent;
  const metricsBefore = visibleState(harness).metricText;
  const viewerBefore = harness.viewer.models.at(-1).data;
  assert.equal(stateBefore.metrics[0].value, -1.1169989968520073);
  assert.equal(viewerBefore, stateBefore.structure.data);

  // Validation already separates adapter-owned data from the retained normalized result.
  adapterResult.metrics[0].value = 77;
  adapterResult.structure.data = 'adapter mutation';
  assert.equal(harness.api.getState().result.metrics[0].value, -1.1169989968520073);
  assert.equal(harness.api.getState().result.structure.data, viewerBefore);

  // These two objects are caller-owned copies; neither may mutate the active result.
  returned.metrics[0].value = 88;
  returned.structure.data = 'run caller mutation';
  returned.provenance.method = 'run caller mutation';
  const callerState = harness.api.getState().result;
  callerState.metrics[0].value = 99;
  callerState.structure.data = 'getState caller mutation';
  callerState.summary = 'getState caller mutation';

  const laterState = harness.api.getState().result;
  assert.equal(laterState.metrics[0].value, -1.1169989968520073);
  assert.equal(laterState.structure.data, viewerBefore);
  assert.equal(laterState.provenance.method, 'mock-only');
  assert.equal(harness.elements.get('raw-output').textContent, rawBefore);
  assert.equal(visibleState(harness).metricText, metricsBefore);
  assert.equal(harness.viewer.models.at(-1).data, viewerBefore);
  await harness.elements.get('export-button').click();
  assert.deepEqual(JSON.parse(harness.blobs.at(-1).parts[0]), laterState);
  assert.equal(JSON.parse(harness.blobs.at(-1).parts[0]).metrics[0].value, -1.1169989968520073);
  assert.equal(JSON.parse(harness.blobs.at(-1).parts[0]).structure.data, viewerBefore);
});

test('rotor human JSON and script object share validated result, tables, centered point scene, raw output, and export', async () => {
  const human = makeAppHarness();
  const scripted = makeAppHarness();
  const humanResult = await human.api.run('fixture', JSON.stringify({ mode: 'rotor' }));
  const scriptResult = await scripted.api.run('fixture', { mode: 'rotor' });
  assert.deepEqual(scriptResult, humanResult);
  assert.deepEqual(human.api.getState().result, humanResult);
  assert.deepEqual(JSON.parse(human.elements.get('raw-output').textContent), humanResult);
  assert.deepEqual(humanResult.network.nodeCoordinatesAngstrom, rotorFixture.cases[0].input.coordinatesAngstrom,
    'already-centered supplied geometry is preserved without rotation');
  const state = visibleState(human);
  assert.equal(state.rotorHidden, false);
  assert.equal(state.rotorLevelText.split(LF).length, humanResult.rotor.levels.length);
  assert.equal(state.rotorGapText.split(LF).length, humanResult.rotor.adjacentLevelGaps.length);
  assert.match(humanResult.provenance.tableMeaning, /not allowed or observable spectral lines/u);
  assert.deepEqual(human.viewer.lines, [], 'the point scene does not draw inferred bonds or axes');
  assert.equal(human.viewer.spheres.length, 2);
  assert.equal(human.viewer.labels.length, 2);
  assert.equal(state.viewerStatus, 'GRAPH · INTERACTIVE 3D');
  assert.match(state.geometryNote, /translated by the supplied-mass center of mass only/u);
  assert.deepEqual(visibleState(scripted), state, 'human and script-visible tables/scene/status match');
  await human.elements.get('export-button').click();
  assert.deepEqual(JSON.parse(human.blobs[0].parts[0]), humanResult, 'downloaded JSON is the complete validated result');
  await assert.rejects(human.api.run('fixture', JSON.stringify({ mode: 'reject' })), /Adapter input contract rejected/u);
  const cleared = visibleState(human);
  assert.equal(cleared.rotorHidden, true);
  assert.equal(cleared.rotorLevelText, '');
  assert.equal(cleared.rotorGapText, '');
  assert.equal(cleared.raw, '{}');
  assert.equal(cleared.exportDisabled, true);
  assert.equal(cleared.viewerStatus, 'NO MODEL');
});

test('pair measurement human JSON, script result, state, raw JSON, and export agree with a separate actual-endpoint line', async () => {
  const human = makeAppHarness();
  const scripted = makeAppHarness();
  const humanResult = await human.api.run('fixture', JSON.stringify({ mode: 'pairMeasurement' }));
  const scriptResult = await scripted.api.run('fixture', { mode: 'pairMeasurement' });
  assert.deepEqual(scriptResult, humanResult);
  assert.deepEqual(humanResult.network.edges, []);
  assert.equal(humanResult.pairMeasurement.kind, 'geometric-point-pair-distance');
  assert.equal(humanResult.pairMeasurement.meaning, 'Geometric point-pair measurement; not a chemical bond.');
  assert.equal(human.api.getState().result.pairMeasurement.distanceAngstrom, humanResult.metrics.at(-1).value);
  assert.equal(human.viewer.lines.length, 1, 'measurement draws one separate line even though network.edges is empty');
  const rendered = human.viewer.lines[0];
  const first = humanResult.network.nodeCoordinatesAngstrom[humanResult.pairMeasurement.firstIndex];
  const second = humanResult.network.nodeCoordinatesAngstrom[humanResult.pairMeasurement.secondIndex];
  assert.deepEqual([rendered.start.x, rendered.start.y, rendered.start.z], first);
  assert.deepEqual([rendered.end.x, rendered.end.y, rendered.end.z], second);
  assert.equal(rendered.color, '#ffd166');
  assert.match(human.elements.get('geometry-note').textContent, /Maximum point-pair measurement.*B–C.*not a bond/u);
  assert.deepEqual(JSON.parse(human.elements.get('raw-output').textContent).pairMeasurement, humanResult.pairMeasurement);
  await human.elements.get('export-button').click();
  assert.deepEqual(JSON.parse(human.blobs[0].parts[0]).pairMeasurement, humanResult.pairMeasurement);

  const zero = await human.api.run('fixture', JSON.stringify({ mode: 'coincidentPairMeasurement' }));
  assert.equal(zero.pairMeasurement.distanceAngstrom, 0);
  assert.equal(human.viewer.lines.length, 0, 'coincident points render no invented-length segment');
  assert.match(human.elements.get('geometry-note').textContent, /caller points coincide; no line is shown/u);
  await human.elements.get('clear-button').click();
  assert.equal(human.viewer.lines.length, 0);
  assert.equal(human.api.getState().result, null);
  assert.equal(human.elements.get('export-button').disabled, true);
  assert.match(human.elements.get('geometry-note').textContent, /A structure appears only/u);

  await human.api.run('fixture', JSON.stringify({ mode: 'pairMeasurement' }));
  assert.equal(human.viewer.lines.length, 1);
  const pending = human.api.run('fixture', JSON.stringify({ mode: 'pending' }));
  assert.equal(human.viewer.lines.length, 0, 'replacement clears the previous geometric measurement immediately');
  await human.elements.get('cancel-button').click();
  await assert.rejects(pending, error => error.name === 'AbortError');
  assert.equal(human.viewer.lines.length, 0, 'cancelled replacement leaves no stale measurement line');
  assert.equal(human.api.getState().result, null);
});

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

test('OpenMM force overlay shares cached human/script state, fails closed on renderer error, and resets on clear, failure, and cancellation', async () => {
  const bondInput = { mode: 'harmonic-bond', separationAngstrom: 2.4, equilibriumDistanceNm: 0.23, forceConstantKjMolNm2: 210 };
  const result = buildOpenMMHarmonicBondResult(bondInput, { energyKjMol: 0.5, forcesKjMolNm: [1, 2, 3, -1, -2, -3],
    positionsAngstrom: openmmHarmonicBondPositionsAngstrom(bondInput), openmmVersion: '8.2' });
  let entryRuns = 0;
  const entry = { id: 'openmm-lj-pair', name: 'OpenMM force-view harness', description: 'owned fake result',
    inputExample: {}, evidence: [{ title: 'Owned force fixture', url: 'https://example.test/openmm-force-fixture' }], limits: [], browserExecution: 'test', outputEvidence: 'test',
    run(input, { signal } = {}) {
      entryRuns++;
      if (input?.mode === 'fail') return Promise.reject(new Error('Mock adapter failure.'));
      if (input?.mode === 'pending') return new Promise((resolve, reject) => {
        const abort = () => reject(new DOMException('Run cancelled.', 'AbortError'));
        if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
      });
      return Promise.resolve(result);
    },
  };
  const harness = makeAppHarness(appSource, { entry });
  const { api, elements, viewer } = harness;
  const checkbox = elements.get('openmm-force-choice');
  const control = elements.get('openmm-force-control');
  await api.run(entry.id, {});
  assert.equal(entryRuns, 1);
  assert.equal(api.getState().forceOverlayEnabled, false);
  assert.equal(checkbox.checked, false);
  assert.equal(control.hidden, false);
  assert.equal(viewer.arrows.length, 0);

  viewer.failNextArrow = true;
  checkbox.checked = true;
  checkbox.listeners.get('change')();
  assert.equal(api.getState().forceOverlayEnabled, false, 'a throwing arrow render rolls the private preference back');
  assert.equal(checkbox.checked, false);
  assert.equal(viewer.arrows.length, 0, 'the ordinary scene is redrawn without a partial arrow');
  assert.equal(viewer.renderCount, 2, 'failed overlay redraw is followed by one clean redraw');
  assert.equal(entryRuns, 1, 'a human toggle never reruns the adapter');

  checkbox.checked = true;
  checkbox.listeners.get('change')();
  assert.equal(api.getState().forceOverlayEnabled, true);
  assert.equal(viewer.arrows.length, 2);
  assert.equal(api.setForceOverlay(false).enabled, false);
  assert.equal(viewer.arrows.length, 0);
  assert.equal(api.setForceOverlay(true).enabled, true);
  assert.equal(viewer.arrows.length, 2);
  assert.equal(entryRuns, 1, 'human and script toggles reuse the retained result');

  elements.get('clear-button').listeners.get('click')();
  assert.equal(api.getState().hasResult, false);
  assert.equal(api.getState().forceOverlayEnabled, false);
  assert.equal(checkbox.checked, false);
  assert.equal(control.hidden, true);
  assert.equal(viewer.arrows.length, 0);
  await api.run(entry.id, {});
  api.setForceOverlay(true);
  await assert.rejects(api.run(entry.id, { mode: 'fail' }), /Mock adapter failure/u);
  assert.equal(api.getState().hasResult, false);
  assert.equal(api.getState().forceOverlayEnabled, false);
  assert.equal(checkbox.checked, false);
  assert.equal(control.hidden, true);

  await api.run(entry.id, {});
  api.setForceOverlay(true);
  const pending = api.run(entry.id, { mode: 'pending' });
  elements.get('cancel-button').listeners.get('click')();
  await assert.rejects(pending, /Run cancelled/u);
  assert.equal(api.getState().hasResult, false);
  assert.equal(api.getState().forceOverlayEnabled, false);
  assert.equal(checkbox.checked, false);
  assert.equal(control.hidden, true);
  assert.equal(viewer.arrows.length, 0);
  assert.equal(entryRuns, 5, 'only five explicit run calls reached the adapter; toggles started no work');
});

test('sphere geometry renders one full sphere and overlapping caller radii, and export retains the validated shape', async () => {
  const harness = makeAppHarness();
  const single = await harness.api.run('fixture', JSON.stringify({ mode: 'sphere' }));
  assert.equal(single.sphereGeometry.centersAngstrom.length, 1);
  assert.equal(harness.viewer.spheres.length, 1);
  assert.equal(harness.viewer.spheres[0].radius, 1.25);
  assert.equal(harness.viewer.spheres[0].center.x, 0);
  assert.equal(harness.viewer.spheres[0].center.y, 0);
  assert.equal(harness.viewer.spheres[0].center.z, 0);
  assert.deepEqual(harness.viewer.labels.map(item => item.label), ['A']);
  assert.equal(harness.viewer.zoomCalls.length, 0, 'sphere rendering must not apply the network small-node zoom-in');

  const overlap = await harness.api.run('fixture', JSON.stringify({ mode: 'sphereOverlap' }));
  assert.deepEqual(harness.viewer.spheres.map(item => item.radius), [1, 1]);
  assert.deepEqual(harness.viewer.spheres.map(item => [item.center.x, item.center.y, item.center.z]), [[0,0,0],[1,0,0]]);
  assert.deepEqual(harness.viewer.labels.map(item => item.label), ['A','B']);
  assert.equal(harness.viewer.lines.length, 0);
  assert.match(harness.elements.get('geometry-note').textContent, /not an exposed union-surface mesh/u);
  assert.equal(harness.elements.get('export-button').disabled, false);
  assert.deepEqual(JSON.parse(harness.elements.get('raw-output').textContent).sphereGeometry, overlap.sphereGeometry);
  const downloadsBeforeExport = harness.downloads.length;
  await harness.elements.get('export-button').click();
  assert.equal(harness.downloads.length, downloadsBeforeExport + 1);
  const exportLink = harness.downloads.at(-1);
  assert.equal(exportLink.download, 'solver-result.json');
  assert.equal(exportLink.clicked, true);
  assert.equal(exportLink.appended, true, 'the temporary anchor is attached for a browser download handoff');
  assert.equal(exportLink.removed, true, 'the temporary anchor is removed after click');
  assert.deepEqual(harness.scheduled.map(item => item.delay), [1000], 'object URL cleanup is deferred for the download handoff');
  assert.deepEqual(JSON.parse(harness.blobs[0].parts[0]).sphereGeometry, overlap.sphereGeometry);
  const clearedCount = harness.viewer.clearCount;
  await harness.elements.get('clear-button').click();
  assert.equal(harness.viewer.clearCount, clearedCount + 1);
  assert.deepEqual(harness.viewer.spheres, [], 'clearing a successful geometry result removes rendered spheres');
  assert.deepEqual(harness.viewer.labels, [], 'clearing a successful geometry result removes site labels');
  assert.deepEqual(harness.viewer.lines, []);
  assert.equal(harness.api.getState().result, null);
  assert.equal(harness.elements.get('raw-output').textContent, '{}');
  assert.equal(harness.elements.get('export-button').disabled, true);
});
