import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyCoulombMatrixSpectrum } from '../dataviewer/solvers/adapters/first-party-coulomb-matrix-spectrum-core.mjs';
import { validateFirstPartyCoulombMatrixSpectrumInput } from '../dataviewer/solvers/adapters/first-party-coulomb-matrix-spectrum-contract.mjs';
import { runFirstPartyCoulombMatrixSpectrum } from '../dataviewer/solvers/adapters/first-party-coulomb-matrix-spectrum-adapter.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-coulomb-matrix-spectrum-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), 'fa55020b365649a3967bb5bf55f8f65d2979eb775663002ad398be85f5e39f00');
const fixture = JSON.parse(fixtureBytes.toString('utf8'));
const tolerance = fixture.tolerance;

function close(actual, expected, absoluteTolerance) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= absoluteTolerance,
    `expected ${actual} to be within ${absoluteTolerance} of ${expected}`);
}

function eigenvalues(result) {
  return result.metrics.filter(item => item.label.startsWith('Sorted eigenvalue ')).map(item => item.value);
}

function metric(result, label) {
  const found = result.metrics.find(item => item.label === label);
  assert.ok(found, `metric exists: ${label}`);
  return found;
}

test('frozen diatomic and degenerate trimer references reproduce matrix spectrum and output bounds', () => {
  assert.equal(fixture.canonicalTechniqueId, 'first-party-coulomb-matrix-spectrum');
  assert.deepEqual(fixture.inputProtocol.exactFields, ['name', 'atomicNumbers', 'coordinatesBohr', 'siteLabels']);
  for (const reference of fixture.cases) {
    const result = calculateFirstPartyCoulombMatrixSpectrum(reference.input);
    eigenvalues(result).forEach((value, index) =>
      close(value, reference.expectedEigenvaluesAscending[index], tolerance.eigenvalueAbsolute));
    close(metric(result, 'Coulomb-matrix trace').value, reference.expectedTrace, tolerance.eigenvalueAbsolute);
    close(metric(result, 'Coulomb-matrix Frobenius norm').value, reference.expectedFrobeniusNorm, tolerance.eigenvalueAbsolute);
    assert.equal(result.metrics.length, reference.input.atomicNumbers.length + 3);
    const checked = validateSolverResult(result);
    assert.deepEqual(checked, validateSolverResult(checked), 'shared result validation remains idempotent');
    assert.equal(checked.structure.format, 'xyz');
    assert.equal(checked.structure.units, 'Å');
    assert.match(checked.structure.data, /^\d+\n/u);
    assert.match(checked.structure.data, /no bonds encoded/u);
    assert.match(result.provenance.limits, /not an energy/u);
  }
});

test('two-atom heteronuclear spectrum matches an independently evaluated closed form', () => {
  const input = { name: 'hydrogen-helium-pair', atomicNumbers: [1, 2],
    coordinatesBohr: [[0, 0, 0], [1, 0, 0]], siteLabels: ['H', 'He'] };
  const diagonalA = 0.5;
  const diagonalB = 0.5 * 2 ** 2.4;
  const offDiagonal = 2;
  const root = Math.sqrt((diagonalA - diagonalB) ** 2 + 4 * offDiagonal ** 2);
  const expected = [(diagonalA + diagonalB - root) / 2, (diagonalA + diagonalB + root) / 2];
  eigenvalues(calculateFirstPartyCoulombMatrixSpectrum(input)).forEach((value, index) =>
    close(value, expected[index], tolerance.eigenvalueAbsolute));
});

test('spectrum is invariant to simultaneous permutation and rigid coordinate transforms', () => {
  const source = fixture.cases[1].input;
  const baseline = eigenvalues(calculateFirstPartyCoulombMatrixSpectrum(source));
  const permutation = [2, 0, 1];
  const permuted = { ...source,
    atomicNumbers: permutation.map(index => source.atomicNumbers[index]),
    coordinatesBohr: permutation.map(index => source.coordinatesBohr[index]),
    siteLabels: permutation.map(index => source.siteLabels[index]),
  };
  const rotatedTranslated = { ...source, coordinatesBohr: source.coordinatesBohr.map(([x, y, z]) => [4 - y, -3 + x, 2 + z]) };
  for (const transformed of [permuted, rotatedTranslated]) {
    eigenvalues(calculateFirstPartyCoulombMatrixSpectrum(transformed)).forEach((value, index) =>
      close(value, baseline[index], tolerance.rigidTransformAbsolute));
  }
});

test('asymmetric mixed-element geometry remains invariant under nontrivial permutation and rotation', () => {
  const source = { name: 'asymmetric-mixed-number-points', atomicNumbers: [1, 6, 8, 7],
    coordinatesBohr: [[0, 0, 0], [1.4, 0.2, 0], [0.3, 1.1, 0.4], [-0.4, -0.2, 1.6]],
    siteLabels: ['H', 'C', 'O', 'N'] };
  const baseline = eigenvalues(calculateFirstPartyCoulombMatrixSpectrum(source));
  const permutation = [2, 0, 3, 1];
  const permuted = { ...source,
    atomicNumbers: permutation.map(index => source.atomicNumbers[index]),
    coordinatesBohr: permutation.map(index => source.coordinatesBohr[index]),
    siteLabels: permutation.map(index => source.siteLabels[index]),
  };
  const rotatedTranslated = { ...source,
    coordinatesBohr: source.coordinatesBohr.map(([x, y, z]) => [10 - y, -4 + x, 2 + z]),
  };
  for (const transformed of [permuted, rotatedTranslated]) {
    eigenvalues(calculateFirstPartyCoulombMatrixSpectrum(transformed)).forEach((value, index) =>
      close(value, baseline[index], tolerance.rigidTransformAbsolute));
  }
});

test('all 24-atom inputs at coordinate limits remain displayable within the derived 106 Å bound', () => {
  const cluster = [];
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) {
    cluster.push([-100 + x * 0.25, -100 + y * 0.25, -100 + z * 0.25]);
  }
  const input = { name: 'maximum-span-24-sites', atomicNumbers: Array(24).fill(1),
    coordinatesBohr: [...cluster.slice(0, 23), [100, 100, 100]],
    siteLabels: Array.from({ length: 24 }, (_, index) => `P${index + 1}`) };
  const result = calculateFirstPartyCoulombMatrixSpectrum(input);
  const coordinates = result.structure.data.split('\n').slice(2, 26)
    .map(line => line.trim().split(/\s+/u).slice(1).map(Number));
  const extent = Math.max(...coordinates.flat().map(Math.abs));
  assert.ok(extent > 100 && extent <= 106, `expected worst centered extent ≤106 Å, got ${extent} Å`);
});

test('coordinate scaling changes only off-diagonal terms as defined', () => {
  const input = fixture.cases[0].input;
  const scaled = { ...input, coordinatesBohr: input.coordinatesBohr.map(point => point.map(value => value * 2)) };
  const result = calculateFirstPartyCoulombMatrixSpectrum(scaled);
  eigenvalues(result).forEach((value, index) => close(value, [0.25, 0.75][index], tolerance.eigenvalueAbsolute));
});

test('exact input fields, dense arrays, atomic-number limits, coordinate bounds and pair separation are enforced', () => {
  const base = fixture.cases[0].input;
  assert.deepEqual(validateFirstPartyCoulombMatrixSpectrumInput(base), base);
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput({ ...base, extra: 1 }), /exactly/u);
  const { siteLabels, ...withoutLabels } = base;
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput(withoutLabels), /exactly/u);
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput({ ...base, atomicNumbers: [1, 19] }), /\[1, 18\]/u);
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput({ ...base, coordinatesBohr: [[0, 0, 0], [0.1, 0, 0]] }), /separated/u);
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput({ ...base, coordinatesBohr: [[0, 0, 0], [101, 0, 0]] }), /±100/u);
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput({ ...base, coordinatesBohr: [[0, 0, 0], [Infinity, 0, 0]] }), /finite/u);
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput({ ...base, siteLabels: ['H1', 'H1'] }), /unique/u);
  const sparse = { ...base, atomicNumbers: base.atomicNumbers.slice() };
  delete sparse.atomicNumbers[0];
  assert.throws(() => validateFirstPartyCoulombMatrixSpectrumInput(sparse), /dense/u);
});

test('module-worker adapter validates results and terminates on success and cancellation', async () => {
  const previousWorker = globalThis.Worker;
  const workers = [];
  class MockWorker {
    constructor() { this.listeners = new Map(); this.terminated = false; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) {
      queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'result', requestId: 1, result: calculateFirstPartyCoulombMatrixSpectrum(message.input),
      } }));
    }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = MockWorker;
  try {
    const result = await runFirstPartyCoulombMatrixSpectrum(fixture.cases[0].input);
    assert.equal(result.schema, 1);
    assert.equal(workers[0].terminated, true);
    const controller = new AbortController();
    const pending = runFirstPartyCoulombMatrixSpectrum(fixture.cases[0].input, { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    assert.equal(workers[1].terminated, true);
  } finally {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
  }
});
