import assert from 'node:assert/strict';
import { fixedCandidates, inspectLibraryModel, runLibraryFormation } from '../../library-pipeline/formation-training.mjs';
import { bridgeFailureDiagnostic, safePythonDiagnostic } from '../../library-pipeline/formation-runner.mjs';

const row = (id, role, target) => ({ id, role, complete: true, target, chemistry: 'invented',
  vector: Array.from({ length: 26 }, (_, i) => Number(i === id % 26)),
  sourceLabelStates: { valid: 1, missing: 0, unknown: 0, malformed: 0, incompatible: 0 } });
const data = {
  training: Array.from({ length: 229 }, (_, i) => row(i, 'training', i - 114)),
  selection: Array.from({ length: 103 }, (_, i) => row(i + 229, 'selection', i - 51)),
  calibration: Array.from({ length: 71 }, (_, i) => row(i + 332, 'calibration', i - 35)),
  evaluation: Array.from({ length: 67 }, (_, i) => row(i + 403, 'evaluation', i - 33))
};

class MockMLR {
  constructor(x, y, options) { this.n = x.length; this.target = y[0][0]; this.options = options; this.revision = 0; }
  predict() { return [this.target]; }
  toJSON() { return { kind: 'mock-mlr', options: this.options, fittedRows: this.n, revision: this.revision }; }
}
class MockRF {
  constructor(options) { this.options = options; }
  train(x, y) { this.rows = x.length; this.target = y[0]; }
  predict(x) { return x.map(() => this.target); }
  toJSON() { return { kind: 'mock-rf', options: this.options, fittedRows: this.rows }; }
}

assert.equal(fixedCandidates().length, 5);
assert.deepEqual(fixedCandidates().slice(1).map(({ nEstimators, maxDepth }) => [nEstimators, maxDepth]),
  [[64, 4], [64, 8], [128, 4], [128, 8]]);
assert.equal(inspectLibraryModel(new MockRF({}), []).exactTrainingTargetVectorRetained, false);
const exactRows = data.training.slice(0, 2);
const flatTargetModel = { toJSON: () => ({ y: exactRows.map(item => item.target) }) };
const matrixTargetModel = { toJSON: () => ({ y: exactRows.map(item => [item.target]) }) };
assert.equal(inspectLibraryModel(flatTargetModel, exactRows).exactTrainingTargetVectorRetained, true);
assert.equal(inspectLibraryModel(matrixTargetModel, exactRows).exactTrainingTargetMatrixRetained, true);
const bridgeDiagnostic = bridgeFailureDiagnostic('prepare', { status: 1, signal: 'SIGTERM', stdout: 'private stdout',
  stderr: 'sensitive stderr', error: { code: 'EIO' } }, 'INTERPRETER_PIN_MISMATCH');
assert.equal(bridgeDiagnostic.responseCode, 'INTERPRETER_PIN_MISMATCH');
assert.equal(bridgeDiagnostic.stderrBytes, Buffer.byteLength('sensitive stderr'));
assert.equal(bridgeDiagnostic.stderrSHA256.length, 64);
assert.equal(JSON.stringify(bridgeDiagnostic).includes('sensitive stderr'), false);
assert.equal(JSON.stringify(bridgeDiagnostic).includes('private stdout'), false);
const pythonDiagnostic = safePythonDiagnostic({ diagnostic: { phase: 'hosted-interpreter-guard', exceptionType: 'PipelineError',
  trace: { file: 'pipeline.py', function: 'assert_hosted', line: 94 }, observedPython: { version: '3.12.3',
    implementation: 'cpython', cacheTag: 'cpython-312', binarySHA256: 'a'.repeat(64), imageOS: 'ubuntu24',
    imageVersion: '20261129.29.1' }, privateExtra: 'raw labels must not pass' } });
assert.equal(pythonDiagnostic.observedPython.imageVersion, '20261129.29.1');
assert.equal(pythonDiagnostic.trace.function, 'assert_hosted');
assert.equal(JSON.stringify(pythonDiagnostic).includes('privateExtra'), false);

const consumed = [];
const stages = { selected_fit_hash: null, stage(role) { consumed.push(role); return data[role]; } };
let selectionCalls = 0, constructors = 0;
const report = await runLibraryFormation({ stages, minimumAvailability: 0.8,
  RandomForestRegression: class extends MockRF { constructor(options) { super(options); constructors++; } },
  MLR: class extends MockMLR { constructor(...args) { super(...args); constructors++; } },
  inspect: inspectLibraryModel,
  async evaluate({ phase, rows }) {
    if (phase === 'selection') { selectionCalls++; return { availabilityQualified: true, penalizedMAE: 1 }; }
    if (phase === 'calibration') return { interval: { halfWidth: 1 }, metrics: { complete: rows.length } };
    return { score: 'invented-only', rows: rows.length };
  }
});
assert.equal(report.state, 'development-benchmark-complete');
assert.equal(report.refit, false);
assert.deepEqual(consumed, ['training', 'selection', 'calibration', 'evaluation']);
assert.equal(selectionCalls, 5);
assert.equal(constructors, 5);
assert.equal(report.selectionOrdinal, 0, 'fixed grid order breaks equal selection scores');
assert.equal(report.nativeAdmission, false);
assert.equal(report.scientificAdmission, false);

const mutationStages = { selected_fit_hash: null, stage(role) { return data[role]; } };
const mutation = await runLibraryFormation({ stages: mutationStages, minimumAvailability: 0.8,
  RandomForestRegression: MockRF,
  MLR: MockMLR,
  inspect: inspectLibraryModel,
  async evaluate({ phase, rows, model }) {
    if (phase === 'selection') return { availabilityQualified: true, penalizedMAE: 1 };
    if (phase === 'calibration') { model.revision++; return { interval: { halfWidth: 1 }, metrics: { complete: rows.length } }; }
    return { score: 'invented-only', rows: rows.length };
  }
});
assert.equal(mutation.state, 'selected-model-mutated');
assert.equal(mutation.failureCode, 'SELECTED_FIT_CHANGED_AFTER_CALIBRATION');
assert.equal(mutation.modelExported, false);
assert.equal(mutation.calibrationMetrics.complete, 71, 'partial calibration metrics are retained');
process.stdout.write('formation synthetic mock adapter checks passed\n');
