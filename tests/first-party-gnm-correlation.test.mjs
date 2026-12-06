import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { calculateFirstPartyGNM } from '../dataviewer/solvers/adapters/first-party-gnm-core.mjs';
import { validateFirstPartyGNMInput } from '../dataviewer/solvers/adapters/first-party-gnm-contract.mjs';
import { runFirstPartyGNM } from '../dataviewer/solvers/adapters/first-party-gnm-adapter.mjs';

const correlationTolerance = 1e-9;
const covarianceTolerance = 1e-9;
const readJSON = url => JSON.parse(readFileSync(url, 'utf8'));
function metric(result, label) { return result.metrics.find(item => item.label === label)?.value; }
function parseRational(value) {
  const [numerator, denominator = '1'] = value.split('/');
  return Number(numerator) / Number(denominator);
}

test('frozen reference fixture is byte-pinned and four-field calls preserve exact pre-edit outputs', () => {
  const refBytes = readFileSync(new URL('./fixtures/first-party-gnm-correlation-reference-v2.json', import.meta.url));
  assert.equal(createHash('sha256').update(refBytes).digest('hex'), '31d2fd78c30b4639d5a385d7c4290e006000d4cea3eb954da47d7133afaa259b');
  const goldens = readJSON(new URL('./fixtures/first-party-gnm-correlation-absent-goldens.json', import.meta.url));
  for (const item of goldens.cases) assert.deepEqual(calculateFirstPartyGNM(item.input), item.result);
});

test('all five frozen cube references match every requested correlation row and reconstructed covariance', () => {
  const fixture = readJSON(new URL('./fixtures/first-party-gnm-correlation-reference-v2.json', import.meta.url));
  assert.equal(fixture.tolerances.absoluteCovariance, covarianceTolerance);
  assert.equal(fixture.tolerances.absoluteNormalizedCorrelation, correlationTolerance);
  let testedRows = 0, testedValues = 0, maxCorrelationError = 0, maxCovarianceError = 0;
  for (const referenceCase of fixture.cases) {
    const baseline = calculateFirstPartyGNM(referenceCase.input);
    assert.deepEqual(baseline.network.edges, referenceCase.contacts);
    for (let ref = 0; ref < referenceCase.input.coordinatesAngstrom.length; ref++) {
      const input = { ...referenceCase.input, correlationReferenceSite: ref + 1 };
      const result = validateSolverResult(calculateFirstPartyGNM(input));
      assert.deepEqual(result.network.nodeValues, baseline.network.nodeValues, 'correlation must not replace fluctuation display values');
      assert.equal(metric(result, 'GNM correlation reference site'), ref + 1);
      for (let site = 0; site < input.coordinatesAngstrom.length; site++) {
        const label = `GNM normalized correlation site ${ref + 1} to site ${site + 1}`;
        const actualR = metric(result, label);
        const expectedR = parseRational(referenceCase.normalizedCorrelationExact[ref][site]);
        const rError = Math.abs(actualR - expectedR);
        maxCorrelationError = Math.max(maxCorrelationError, rError);
        assert.ok(rError <= correlationTolerance, `${referenceCase.input.name} ${label}: ${rError}`);
        const reconstructedC = actualR * Math.sqrt(baseline.network.nodeValues[ref] * baseline.network.nodeValues[site]);
        const expectedC = parseRational(referenceCase.covarianceExact[ref][site]);
        const cError = Math.abs(reconstructedC - expectedC);
        maxCovarianceError = Math.max(maxCovarianceError, cError);
        assert.ok(cError <= covarianceTolerance, `${referenceCase.input.name} covariance(${ref},${site}): ${cError}`);
        testedValues++;
      }
      testedRows++;
      assert.equal(result.metrics.length, baseline.metrics.length + 1 + input.coordinatesAngstrom.length);
      assert.equal(result.provenance.correlationReferenceSite, ref + 1);
      assert.match(result.provenance.correlationInterpretation, /scalar.*not.*directions.*trajectories/u);
    }
  }
  assert.equal(testedRows, 40);
  assert.equal(testedValues, 320);
  assert.ok(maxCorrelationError <= correlationTolerance);
  assert.ok(maxCovarianceError <= covarianceTolerance);
});

test('optional field is strictly validated and absence retains the exact four-field contract', () => {
  const input = { name: 'pair', coordinatesAngstrom: [[0, 0, 0], [0.5, 0, 0]], cutoffAngstrom: 1, modeCount: 1 };
  assert.deepEqual(validateFirstPartyGNMInput(input), input);
  for (const value of [undefined, null, '1', 1.5, 0, 3]) {
    const malformed = { ...input, correlationReferenceSite: value };
    assert.throws(() => validateFirstPartyGNMInput(malformed), /Correlation reference site/u);
  }
  assert.throws(() => validateFirstPartyGNMInput({ ...input, extra: true }), /exactly/u);
  assert.throws(() => validateFirstPartyGNMInput({ ...input, correlationReferenceSite: 1, extra: true }), /exactly/u);
  const withReference = validateFirstPartyGNMInput({ ...input, correlationReferenceSite: 2 });
  assert.deepEqual(Object.keys(withReference), ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'correlationReferenceSite']);
});

test('zero selected variance rejects only an explicitly requested normalized row', () => {
  const path = { name: 'path-three', coordinatesAngstrom: [[0, 0, 0], [1.5, 0, 0], [3, 0, 0]], cutoffAngstrom: 2, modeCount: 1 };
  const baseline = calculateFirstPartyGNM(path);
  assert.ok(Math.abs(baseline.network.nodeValues[0] - 0.5) < 1e-14);
  assert.ok(baseline.network.nodeValues[1] < 1e-12);
  assert.ok(Math.abs(baseline.network.nodeValues[2] - 0.5) < 1e-14);
  assert.throws(() => calculateFirstPartyGNM({ ...path, correlationReferenceSite: 1 }), /positive selected-mode variance/u);
});

test('64-site full-mode correlation stays finite, under metric cap, and passes shared result validation', () => {
  const count = 64;
  const input = {
    name: 'path-64', coordinatesAngstrom: Array.from({ length: count }, (_, index) => [index, 0, 0]),
    cutoffAngstrom: 1.1, modeCount: count - 1, correlationReferenceSite: 32,
  };
  const result = validateSolverResult(calculateFirstPartyGNM(input));
  assert.equal(result.metrics.length, 197);
  const correlations = result.metrics.filter(item => item.label.startsWith('GNM normalized correlation site 32 to site '));
  assert.equal(correlations.length, count);
  assert.ok(correlations.every(item => Number.isFinite(item.value) && Math.abs(item.value) <= 1 + 1e-9));
  assert.ok(result.network.nodeValues.every(value => value > 0));
});

test('existing worker adapter forwards the optional reference field unchanged', async () => {
  const previousWorker = globalThis.Worker;
  class MockWorker {
    constructor() { this.listeners = new Map(); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type, listener) { if (this.listeners.get(type) === listener) this.listeners.delete(type); }
    postMessage(message) {
      queueMicrotask(() => this.listeners.get('message')?.({ data: {
        type: 'result', requestId: message.requestId, result: calculateFirstPartyGNM(message.input),
      } }));
    }
    terminate() {}
  }
  globalThis.Worker = MockWorker;
  try {
    const result = await runFirstPartyGNM({
      name: 'pair', coordinatesAngstrom: [[0, 0, 0], [0.5, 0, 0]], cutoffAngstrom: 1, modeCount: 1,
      correlationReferenceSite: 2,
    });
    assert.equal(metric(result, 'GNM correlation reference site'), 2);
    assert.equal(metric(result, 'GNM normalized correlation site 2 to site 1'), -1);
  } finally {
    globalThis.Worker = previousWorker;
  }
});
