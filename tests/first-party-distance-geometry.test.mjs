import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyDistanceGeometry } from '../dataviewer/solvers/adapters/first-party-distance-geometry-core.mjs';
import { validateFirstPartyDistanceGeometryInput } from '../dataviewer/solvers/adapters/first-party-distance-geometry-contract.mjs';
import { runFirstPartyDistanceGeometry } from '../dataviewer/solvers/adapters/first-party-distance-geometry-adapter.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-distance-geometry-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), '8a36548a096718208f1e391cec4910e740bf1ab132091f75bd963d9a4c33ffe4');
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const metric = (result, label) => result.metrics.find(item => item.label === label)?.value;

test('four frozen complete-distance cases recover exact Gram spectra and every pairwise distance', () => {
  assert.deepEqual(fixture.fields, ['name', 'squaredDistancesAngstrom2', 'siteLabels']);
  for (const item of fixture.positiveCases) {
    const result = validateSolverResult(calculateFirstPartyDistanceGeometry(item.input));
    assert.equal(result.network.nodeValues, null);
    assert.equal(result.network.nodeValueMeaning, '');
    assert.deepEqual(validateSolverResult(result), result,
      'adapter-normalized output must remain valid when the UI validates it again');
    for (const invalidMeaning of [' ', 'x'.repeat(241), 5]) {
      assert.throws(() => validateSolverResult({ ...result, network: { ...result.network, nodeValueMeaning: invalidMeaning } }),
        /Network node-value meaning/u);
    }
    const expected = item.expected;
    assert.equal(metric(result, 'Embedding rank'), expected.rank, item.input.name);
    const spectrum = result.metrics.filter(entry => entry.label.startsWith('Positive Gram eigenvalue ')).map(entry => entry.value);
    assert.equal(spectrum.length, expected.positiveGramEigenvaluesAngstrom2.length, item.input.name);
    spectrum.forEach((value, index) => assert.ok(
      Math.abs(value - expected.positiveGramEigenvaluesAngstrom2[index]) <= fixture.tolerances.positiveEigenvaluesAbsoluteAngstrom2,
      item.input.name + ' Gram eigenvalue ' + (index + 1)));
    const points = result.network.nodeCoordinatesAngstrom;
    assert.deepEqual(result.network.nodeLabels, item.input.siteLabels);
    assert.deepEqual(JSON.parse(result.provenance.siteLabelsJson), item.input.siteLabels);
    assert.equal(result.network.edges.length, item.input.siteLabels.length * (item.input.siteLabels.length - 1) / 2);
    assert.match(result.network.edgeMeaning, /distance constraint.*not a chemical bond/u);
    let maximumNormalizedResidual = 0;
    const denominator = Math.max(1, ...item.input.squaredDistancesAngstrom2.flat());
    for (let left = 0; left < points.length; left++) {
      for (let right = left + 1; right < points.length; right++) {
        const a = points[left], b = points[right];
        const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
        const reconstructed = dx * dx + dy * dy + dz * dz;
        const expectedDistance = item.input.squaredDistancesAngstrom2[left][right];
        assert.ok(Math.abs(reconstructed - expectedDistance) / denominator
          <= fixture.tolerances.normalizedSquaredDistanceReconstructionMaximum, item.input.name + ' pair ' + left + '/' + right);
        maximumNormalizedResidual = Math.max(maximumNormalizedResidual, Math.abs(reconstructed - expectedDistance) / denominator);
      }
    }
    assert.ok(Math.hypot(...[0, 1, 2].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length))
      <= fixture.tolerances.centroidAbsoluteAngstrom, item.input.name + ' centroid');
    assert.ok(Math.abs(metric(result, 'Maximum normalized squared-distance residual') - maximumNormalizedResidual) < 1e-15);
    assert.ok(metric(result, 'Coordinate centroid norm') <= fixture.tolerances.centroidAbsoluteAngstrom);
    assert.equal(result.network.nodeValues, null);
  }
});

test('frozen non-Euclidean triangle and rank-four simplex are rejected', () => {
  assert.throws(() => calculateFirstPartyDistanceGeometry(fixture.negativeCases[0].input), /not Euclidean.*negative eigenvalue/u);
  assert.throws(() => calculateFirstPartyDistanceGeometry(fixture.negativeCases[1].input), /embedding rank 4/u);
});

test('input contract enforces exact fields, dimensions, finite symmetric matrix, distance bounds, and unique labels', () => {
  const base = fixture.positiveCases[0].input;
  assert.deepEqual(validateFirstPartyDistanceGeometryInput(base), base);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, extra: true }), /exactly/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, name: ' bad' }), /Name/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, squaredDistancesAngstrom2: [[0, 1], [1, 0]] }), /site label/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, squaredDistancesAngstrom2: [[0, 8], [7, 0]] }), /exactly symmetric/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, squaredDistancesAngstrom2: base.squaredDistancesAngstrom2.map((row, i) => row.map((value, j) => i === j ? 1 : value)) }), /diagonal/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, squaredDistancesAngstrom2: base.squaredDistancesAngstrom2.map((row, i) => row.map((value, j) => i === j ? value : i === 0 && j === 1 ? Number.NaN : value)) }), /finite/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, squaredDistancesAngstrom2: base.squaredDistancesAngstrom2.map((row, i) => row.map((value, j) => i !== j ? 0 : value)) }), /Off-diagonal/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, squaredDistancesAngstrom2: base.squaredDistancesAngstrom2.map((row, i) => row.map((value, j) => i !== j ? 1_000_001 : value)) }), /Off-diagonal/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, siteLabels: ['S1', 'S1', 'S3', 'S4'] }), /unique/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, siteLabels: ['S1', 'S2', 'S3', 'non-ASCII-λ'] }), /site label/u);
  const compactLabels = { ...base, siteLabels: ['A_1', 'B.2', 'C-3', 'D4'] };
  assert.deepEqual(validateFirstPartyDistanceGeometryInput(compactLabels).siteLabels, compactLabels.siteLabels);
  const labeledResult = calculateFirstPartyDistanceGeometry(compactLabels);
  assert.deepEqual(labeledResult.network.nodeLabels, compactLabels.siteLabels);
  assert.equal(JSON.stringify(labeledResult.network.nodeLabels), JSON.stringify(compactLabels.siteLabels),
    'caller site labels must be returned byte-for-byte to the viewer');
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, siteLabels: ['Site A', 'Site B', 'Site C', 'Site D'] }), /site label/u);
  assert.throws(() => validateFirstPartyDistanceGeometryInput({ ...base, siteLabels: ['A'.repeat(21), 'B2', 'C3', 'D4'] }), /site label/u);
});

test('module-worker adapter terminates on success, error, abort, and timeout', async () => {
  const previousWorker = globalThis.Worker;
  const previousSetTimeout = globalThis.setTimeout;
  const previousClearTimeout = globalThis.clearTimeout;
  let responseMode = 'success';
  const workers = [];
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type, listener) { if (this.listeners.get(type) === listener) this.listeners.delete(type); }
    postMessage(message) {
      if (responseMode === 'success') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'result', requestId: 1, result: calculateFirstPartyDistanceGeometry(message.input),
      } }));
      else if (responseMode === 'error') queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'error', requestId: 1, code: 'FIRST_PARTY_DISTANCE_GEOMETRY_CALCULATION_FAILED', message: 'Mock distance-geometry error.',
      } }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const input = fixture.positiveCases[0].input;
    const result = await runFirstPartyDistanceGeometry(input);
    assert.equal(result.network.edges.length, 6);
    assert.equal(workers[0].terminated, true);

    responseMode = 'error';
    await assert.rejects(runFirstPartyDistanceGeometry(input), /FIRST_PARTY_DISTANCE_GEOMETRY_CALCULATION_FAILED/u);
    assert.equal(workers[1].terminated, true);

    responseMode = 'never';
    const controller = new AbortController();
    const pending = runFirstPartyDistanceGeometry(input, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[2].terminated, true);

    globalThis.setTimeout = callback => { queueMicrotask(callback); return 321; };
    globalThis.clearTimeout = () => {};
    await assert.rejects(runFirstPartyDistanceGeometry(input), error => error.name === 'TimeoutError');
    assert.equal(workers[3].terminated, true);
  } finally {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
    globalThis.setTimeout = previousSetTimeout;
    globalThis.clearTimeout = previousClearTimeout;
  }
});
