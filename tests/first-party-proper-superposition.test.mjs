import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyProperSuperposition, fitFirstPartyProperSuperposition } from '../dataviewer/solvers/adapters/first-party-proper-superposition-core.mjs';
import { validateFirstPartyProperSuperpositionInput } from '../dataviewer/solvers/adapters/first-party-proper-superposition-contract.mjs';
import { runFirstPartyProperSuperposition } from '../dataviewer/solvers/adapters/first-party-proper-superposition-adapter.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-proper-rigid-superposition-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), 'c706f4716327ab14b288fc20dd0bd218f9fab213ec33a01d6261504630b52acd');
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const FIT_TOLERANCE = Number(fixture.frozenTolerances.rotationMatrixAbsolute);

function numberFromExact(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') throw new TypeError('Expected exact fixture number.');
  const rational = /^(-?\d+)\/(\d+)$/u.exec(value);
  if (rational) return Number(rational[1]) / Number(rational[2]);
  const integer = /^-?\d+$/u.exec(value);
  if (integer) return Number(value);
  throw new TypeError(`Unsupported exact fixture number: ${value}`);
}

function expectArrayClose(actual, expected, tolerance = FIT_TOLERANCE, path = 'array') {
  assert.equal(Array.isArray(actual), true, `${path} is an array`);
  assert.equal(actual.length, expected.length, `${path} length`);
  expected.forEach((value, index) => {
    if (Array.isArray(value)) expectArrayClose(actual[index], value, tolerance, `${path}[${index}]`);
    else assert.ok(Math.abs(actual[index] - numberFromExact(value)) <= tolerance, `${path}[${index}]`);
  });
}

function metric(result, label) {
  const found = result.metrics.find(item => item.label === label);
  assert.ok(found, `metric exists: ${label}`);
  return found.value;
}

test('frozen exact proper-fit references verify H/N witnesses, transform, residuals, score, and result contract', () => {
  assert.equal(fixture.status, 'frozen-independent-analytic-development-reference-before-target-comparison');
  assert.deepEqual(fixture.inputProtocol.exactFields, [
    'name', 'sourceCoordinatesAngstrom', 'targetCoordinatesAngstrom', 'siteLabels',
  ]);
  for (const reference of fixture.cases) {
    const fit = fitFirstPartyProperSuperposition(reference.input);
    const result = calculateFirstPartyProperSuperposition(reference.input);
    assert.equal(result.network.nodeLabels.join(','), reference.input.siteLabels.join(','));
    assert.deepEqual(result.network.edges, []);
    expectArrayClose(result.network.nodeCoordinatesAngstrom, reference.alignedSourceCoordinatesAngstrom);
    expectArrayClose(fit.crossSum, reference.crossSumH_sourceRow_targetColumn);
    expectArrayClose(fit.hornMatrix, reference.hornMatrix);
    expectArrayClose(fit.rotation, reference.rotationSourceToTarget);
    expectArrayClose(fit.translation.map(value => [value]), reference.translationAngstrom.map(value => [value]));
    expectArrayClose(fit.residualVectors, reference.residualVectorsTargetMinusAlignedAngstrom);
    assert.equal(fit.rotationDeterminant, 1);
    assert.ok(fit.rotationOrthogonalityError <= 1e-9);
    assert.ok(Math.abs(fit.maximumEigenvalue - numberFromExact(reference.largestEigenvalue)) <= 1e-8);
    assert.equal(fit.sumSquaredResiduals.toFixed(8), numberFromExact(reference.sumSquaredResidualAngstrom2_direct).toFixed(8));
    assert.ok(fit.maximumEigenpairResidual <= 1e-8 * Math.max(1, fit.hornMatrixInfinityNorm));
    const expectedGap = reference.name === 'tetra-proper-rotation-translation' ? 16
      : reference.name === 'tetra-scale-fixed-at-one' ? 32
        : reference.name === 'anisotropic-tetra-reflection-proper-only' ? 24
          : (10 - 2 * Math.sqrt(13)) / 3;
    assert.ok(Math.abs(fit.largestEigenvalueGap - expectedGap) <= 1e-8);

    const perPairDistances = reference.perPairResidualSquaredAngstrom2.map(value => Math.sqrt(numberFromExact(value)));
    perPairDistances.forEach((expected, index) => {
      assert.ok(Math.abs(metric(result, `Fit residual ${reference.input.siteLabels[index]}`) - expected) <= FIT_TOLERANCE);
    });
    const expectedRmsd = Math.sqrt(numberFromExact(reference.rmsdSquaredAngstrom2));
    assert.ok(Math.abs(metric(result, 'RMSD') - expectedRmsd) <= FIT_TOLERANCE);
    assert.ok(Math.abs(metric(result, 'RMSD') * metric(result, 'RMSD') * reference.input.siteLabels.length
      - numberFromExact(reference.sumSquaredResidualAngstrom2_direct)) <= FIT_TOLERANCE);
    const validated = validateSolverResult(result);
    assert.equal(validated.network.nodeValues, null);
    assert.equal(validated.metrics.length, 1 + reference.input.siteLabels.length);
    assert.match(validated.network.coordinatesMeaning, /same-index target set/u);
    assert.match(validated.network.edgeMeaning, /No graph edges/u);
  }
});

test('fixed-scale reflection case never admits a mirror and planar noncollinear fit remains accepted', () => {
  const scaled = fixture.cases.find(item => item.name === 'tetra-scale-fixed-at-one');
  const reflected = fixture.cases.find(item => item.name === 'anisotropic-tetra-reflection-proper-only');
  const planar = fixture.cases.find(item => item.name === 'planar-noncollinear-triangle');
  assert.equal(scaled.rmsdSquaredAngstrom2, 3);
  assert.equal(reflected.rmsdSquaredAngstrom2, 4);
  assert.equal(planar.rmsdSquaredAngstrom2, 0);
  const reflectionResult = calculateFirstPartyProperSuperposition(reflected.input);
  const reflectionFit = fitFirstPartyProperSuperposition(reflected.input);
  assert.deepEqual(reflectionResult.network.nodeCoordinatesAngstrom, reflected.alignedSourceCoordinatesAngstrom);
  assert.ok(Math.abs(metric(reflectionResult, 'RMSD') - 2) <= FIT_TOLERANCE);
  assert.deepEqual(reflectionFit.rotation, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  assert.ok((10 - 2 * Math.sqrt(13)) / 3 > 5 / 6);
});

test('collinear reference rejects its repeated largest Horn eigenvalue without returning a fit', () => {
  const reference = fixture.negativeCases.find(item => item.name === 'collinear-nonunique');
  assert.equal(reference.expectedDisposition, 'reject-nonunique-orientation');
  assert.throws(() => calculateFirstPartyProperSuperposition(reference.input), /nonunique orientation/u);
});

test('input schema, coordinate bounds, compact unique labels, and dense arrays are enforced', () => {
  const base = fixture.cases[0].input;
  assert.deepEqual(validateFirstPartyProperSuperpositionInput(base), base);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, extra: true }), /exactly/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, siteLabels: ['S1', 'S2', 'S3'] }), /compact/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, name: ' bad' }), /Name/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, sourceCoordinatesAngstrom: base.sourceCoordinatesAngstrom.slice(0, 2), targetCoordinatesAngstrom: base.targetCoordinatesAngstrom.slice(0, 2), siteLabels: ['S1', 'S2'] }), /3–64/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, targetCoordinatesAngstrom: base.targetCoordinatesAngstrom.slice(0, 3) }), /paired/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, sourceCoordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, Infinity]] }), /finite/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, targetCoordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [201, 0, 0]] }), /±200/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, siteLabels: ['S1', 'S2', 'S3', 'S3'] }), /unique/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, siteLabels: ['site one', 'S2', 'S3', 'S4'] }), /compact/u);
  assert.throws(() => validateFirstPartyProperSuperpositionInput({ ...base, siteLabels: ['123456789012345678901', 'S2', 'S3', 'S4'] }), /compact/u);
  const sparse = { ...base, sourceCoordinatesAngstrom: base.sourceCoordinatesAngstrom.slice() };
  delete sparse.sourceCoordinatesAngstrom[2];
  assert.throws(() => validateFirstPartyProperSuperpositionInput(sparse), /paired/u);
  const symbol = Symbol('extra');
  const withSymbol = { ...base, [symbol]: 1 };
  assert.throws(() => validateFirstPartyProperSuperpositionInput(withSymbol), /exactly/u);
});

test('64-site deterministic translated point cloud fits within metric and viewer limits', () => {
  const source = Array.from({ length: 64 }, (_, index) => [
    index - 32,
    (index * index) % 31 - 15,
    (index * index * index) % 37 - 18,
  ]);
  const target = source.map(([x, y, z]) => [x + 3, y - 2, z + 5]);
  const labels = source.map((_, index) => `P${index + 1}`);
  const result = validateSolverResult(calculateFirstPartyProperSuperposition({
    name: 'translated-cloud-64', sourceCoordinatesAngstrom: source,
    targetCoordinatesAngstrom: target, siteLabels: labels,
  }));
  assert.equal(result.network.nodeCoordinatesAngstrom.length, 64);
  assert.deepEqual(result.network.nodeLabels, labels);
  assert.equal(result.network.edges.length, 0);
  assert.equal(result.metrics.length, 65);
  assert.ok(metric(result, 'RMSD') <= FIT_TOLERANCE);
  const fit = fitFirstPartyProperSuperposition({ name: 'translated-cloud-64', sourceCoordinatesAngstrom: source,
    targetCoordinatesAngstrom: target, siteLabels: labels });
  expectArrayClose(fit.translation.map(value => [value]), [[3], [-2], [5]]);
  assert.ok(result.network.nodeCoordinatesAngstrom.flat().every(value => Math.abs(value) <= 1000));
});

test('module-worker adapter validates completion and terminates worker on success, rejection, abort, and timeout', async () => {
  const oldWorker = globalThis.Worker;
  const oldSetTimeout = globalThis.setTimeout;
  const oldClearTimeout = globalThis.clearTimeout;
  const workers = [];
  let mode = 'success';
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) {
      if (mode === 'success') queueMicrotask(() => this.listeners.get('message')?.({
        data: { type: 'result', requestId: 1, result: calculateFirstPartyProperSuperposition(message.input) },
      }));
      else if (mode === 'error') queueMicrotask(() => this.listeners.get('message')?.({
        data: { type: 'error', requestId: 1, code: 'FIRST_PARTY_PROPER_SUPERPOSITION_INPUT_OR_MODEL_REJECTED', message: 'mock rejection' },
      }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const input = fixture.cases[0].input;
    const good = await runFirstPartyProperSuperposition(input);
    assert.equal(good.schema, 1);
    assert.equal(workers[0].terminated, true);
    mode = 'error';
    await assert.rejects(runFirstPartyProperSuperposition(input), /INPUT_OR_MODEL_REJECTED/u);
    assert.equal(workers[1].terminated, true);
    mode = 'never';
    const abort = new AbortController();
    const pending = runFirstPartyProperSuperposition(input, { signal: abort.signal });
    abort.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[2].terminated, true);
    globalThis.setTimeout = callback => { queueMicrotask(callback); return 47; };
    globalThis.clearTimeout = () => {};
    await assert.rejects(runFirstPartyProperSuperposition(input), error => error.name === 'TimeoutError');
    assert.equal(workers[3].terminated, true);
  } finally {
    globalThis.Worker = oldWorker;
    globalThis.setTimeout = oldSetTimeout;
    globalThis.clearTimeout = oldClearTimeout;
  }
});
