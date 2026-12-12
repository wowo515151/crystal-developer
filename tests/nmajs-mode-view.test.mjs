import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { validateNmaInput } from '../dataviewer/solvers/adapters/nmajs-contract.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/nmajs-gnm-mode-profile-reference.json', import.meta.url), 'utf8'));
const worker = readFileSync(new URL('../dataviewer/solvers/adapters/nmajs-worker.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');
const html = readFileSync(new URL('../dataviewer/solvers/index.html', import.meta.url), 'utf8');
const core = globalThis.CrystalDeveloperNmaJsModeViewCore;
const baseInput = { name: 'four-node-path', coordinatesAngstrom: fixture.coordinatesAngstrom, cutoffAngstrom: fixture.cutoffAngstrom, modeCount: fixture.modeCount };

test('omitted selection keeps the original contract fields and aggregate behavior', () => {
  const input = validateNmaInput(baseInput);
  assert.deepEqual(Object.keys(input), ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount']);
  const fluctuations = [0.875, 0.375, 0.375, 0.875];
  const view = core.createModeView(input, fixture.returnedModeProfiles.map(row => row.eigenvalue), [], fluctuations);
  assert.equal(view.nodeValues, fluctuations);
  assert.equal(view.nodeValueMeaning, 'relative, uncalibrated mean-square fluctuation; marker size and color show the score');
  assert.deepEqual(view.metrics, []);
  assert.equal(view.summary, '');
});

test('each selected P4 profile is the frozen absolute component vector', () => {
  const eigenvalues = fixture.returnedModeProfiles.map(row => row.eigenvalue);
  const vectors = [
    [0.6532814824381883, 0.27059805007309856, -0.2705980500730985, -0.6532814824381883],
    [0.5000000000000001, -0.5, -0.5000000000000001, 0.4999999999999999],
    [0.27059805007309856, -0.6532814824381884, 0.6532814824381882, -0.2705980500730986],
  ].flat();
  for (const row of fixture.returnedModeProfiles) {
    const input = validateNmaInput({ ...baseInput, selectedPositiveModeIndex: row.returnedPositiveModeIndex });
    const view = core.createModeView(input, eigenvalues, vectors, [0.875, 0.375, 0.375, 0.875]);
    assert.equal(view.nodeValues.length, fixture.coordinatesAngstrom.length);
    assert.deepEqual(view.nodeValues.map(value => Number(value.toFixed(12))), row.absoluteComponents.map(value => Number(value.toFixed(12))));
    assert.equal(view.metrics.length, 4);
    assert.deepEqual(view.metrics.map(metric => metric.value), row.absoluteComponents);
    assert.ok(view.metrics.every(metric => metric.label.includes(`returned positive mode ${row.returnedPositiveModeIndex}`)));
    assert.ok(view.metrics.every(metric => metric.units === 'dimensionless normalized eigenvector component'));
    assert.match(view.summary, /absolute components of returned positive mode/u);
    assert.match(view.summary, /not displacement vectors/u);
  }
});

test('mode index bounds, type, finiteness, and eigenvector shape fail closed', () => {
  for (const selectedPositiveModeIndex of [0, 4, 1.5, '1', NaN, Infinity, null]) {
    assert.throws(() => validateNmaInput({ ...baseInput, selectedPositiveModeIndex }));
  }
  assert.throws(() => core.absoluteModeComponents([1, 2, 3], 4, 1, 1), /dimensions/u);
  assert.throws(() => core.absoluteModeComponents([1, 2, NaN, 4], 4, 1, 1), /finite/u);
  assert.deepEqual(core.absoluteModeComponents(Float32Array.from([-1, 2, -3, 4]), 4, 1, 1), [1, 2, 3, 4]);
});

test('selected view preserves original caller geometry and graph', () => {
  const input = validateNmaInput({ ...baseInput, selectedPositiveModeIndex: 1 });
  const originalCoordinates = structuredClone(input.coordinatesAngstrom);
  const originalEdges = structuredClone(fixture.edges);
  const view = core.createModeView(input, fixture.returnedModeProfiles.map(row => row.eigenvalue), [0.6532814824381883, 0.27059805007309856, -0.2705980500730985, -0.6532814824381883, 0,0,0,0,0,0,0,0], [0.875,0.375,0.375,0.875]);
  assert.deepEqual(input.coordinatesAngstrom, originalCoordinates);
  assert.deepEqual(fixture.edges, originalEdges);
  assert.deepEqual(view.nodeValues.map(value => Number(value.toFixed(12))), fixture.returnedModeProfiles[0].absoluteComponents.map(value => Number(value.toFixed(12))));
  assert.match(worker, /nodeCoordinatesAngstrom: input\.coordinatesAngstrom/u);
  assert.match(worker, /edges: contacts/u);
});

test('script contract and human selector expose the same optional JSON field', () => {
  assert.match(html, /id="nmajs-mode-choice"/u);
  assert.match(html, /absolute eigenvector components, not movements/u);
  assert.match(app, /selectedPositiveModeIndex/u);
  assert.match(app, /setNmaModeChoice/u);
  assert.match(app, /if \(solverId === 'nmajs-gnm'\) updateNmaModeControl\(input\)/u);
  assert.match(worker, /absoluteModeComponents|createModeView/u);
  assert.match(worker, /selectedPositiveModeIndex/u);
  assert.match(worker, /nodeCoordinatesAngstrom: input\.coordinatesAngstrom/u);
  assert.match(worker, /edges: contacts, nodeValues: modeView\.nodeValues/u);
  assert.match(worker, /GNM relative fluctuation node/u);
  assert.match(fixture.warning, /Repeated or near eigenvalues/u);
  assert.equal(fixture.runtimeObserved, false);
  assert.equal(fixture.solverQualifiedByFixture, false);
});


test('actual classic worker bootstrap preserves only a valid release identity', () => {
  const release = '0123456789abcdef0123456789abcdef01234567';
  const base = 'https://example.test/crystal-developer/dataviewer/solvers/adapters/nmajs-worker.js';
  const bootstrap = worker.slice(0, worker.indexOf('let resolveWasmReady'));
  const invoke = href => {
    const imports = [];
    runInNewContext(bootstrap, { self: { location: { href } }, URL,
      importScripts(value) { imports.push(String(value)); } });
    return imports;
  };
  assert.deepEqual(invoke(`${base}?v=${release}&trace=discard#unrelated`),
    [`https://example.test/crystal-developer/dataviewer/solvers/adapters/nmajs-mode-view-core.js?v=${release}`]);
  assert.deepEqual(invoke(base),
    ['https://example.test/crystal-developer/dataviewer/solvers/adapters/nmajs-mode-view-core.js']);
  for (const href of [`${base}?v=${release}&v=${release}`, `${base}?v=bad`, `${base}?v=${release.toUpperCase()}`]) {
    const imports = [];
    assert.throws(() => runInNewContext(bootstrap, { self: { location: { href } }, URL,
      importScripts(value) { imports.push(String(value)); } }), /release query/u);
    assert.deepEqual(imports, [], 'invalid worker version is rejected before helper import');
  }
  assert.match(worker, /modeViewScriptUrl\.searchParams\.set\('v', workerVersions\[0\]\)/u);
  assert.match(worker, /modeViewScriptUrl\.hash = ''/u);
});
