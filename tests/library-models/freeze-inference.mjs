import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const maxTransferBytes = 2 * 1024 * 1024;
const safeErrorNames = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError']);
function requireThat(value) { if (!value) { const error = new Error(); error.code = 'FREEZE_PATH_INVALID'; throw error; } }
function privateOutputPath() {
  const runner = process.env.RUNNER_TEMP;
  const requested = process.env.MODEL_LIBRARY_FREEZE_OUTPUT;
  requireThat(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && typeof runner === 'string' && path.isAbsolute(runner)
    && typeof requested === 'string' && path.isAbsolute(requested));
  const runnerRoot = realpathSync(runner), output = path.resolve(requested), lexicalParent = path.dirname(output), parent = realpathSync(lexicalParent);
  const relative = path.relative(runnerRoot, parent);
  requireThat(lexicalParent === parent && relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
    && path.basename(relative).startsWith('model-library-probe-') && path.basename(output) === 'inference-fixtures.json'
    && lstatSync(parent).isDirectory());
  return output;
}
function safeFailure(error) {
  return { state: 'failed', errorName: safeErrorNames.has(error?.name) ? error.name : 'OtherError', code: 'FIT_FAILED' };
}
function summarizeModel(model, bytes, predictionText) {
  return { state: 'fitted', jsonBytes: bytes.length, jsonSHA256: sha256(bytes), gzipBytes: gzipSync(bytes, { level: 9 }).length,
    predictionCount: JSON.parse(predictionText).length, predictionsSHA256: sha256(predictionText), finitePredictions: true };
}

const rfX = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1], [2, 1, 1]];
const rfY = [1, 3, 4, 5, 6, 7, 8, 12];
const rfOptions = { seed: 3, maxFeatures: 2, replacement: false, nEstimators: 200 };
const linearX = [[0], [1], [2], [3]], linearY = [[1], [3], [5], [7]];
const linearProbes = [[0.5], [1.5]], linearExpected = [[2], [4]];
const report = { schema: 1, kind: 'synthetic-offline-model-freeze', state: 'complete', scientificData: false,
  randomForest: { fixtureRows: 8, featureCount: 3, optionNames: Object.keys(rfOptions).sort(), parityExpectedValuesRetained: false },
  linear: { fixtureRows: 4, featureCount: 1, probeCount: 2, expectedOutputs: [2, 4], tolerance: 1e-12 } };
const transfer = { schema: 1, models: { randomForest: null, linear: null } };
let rfBaseline = { state: 'failed', code: 'FIT_FAILED' }, linearBaseline = { state: 'failed', code: 'FIT_FAILED' };
const outputPath = privateOutputPath();

try {
  const { RandomForestRegression } = await import('ml-random-forest');
  const model = new RandomForestRegression(rfOptions);
  model.train(rfX.map(row => [...row]), [...rfY]);
  const prediction = model.predict(rfX.map(row => [...row]));
  const json = model.toJSON(), roundTrip = RandomForestRegression.load(JSON.parse(JSON.stringify(json))).predict(rfX.map(row => [...row]));
  const repeated = new RandomForestRegression(rfOptions); repeated.train(rfX.map(row => [...row]), [...rfY]);
  requireThat(Array.isArray(prediction) && prediction.length === rfX.length && prediction.every(Number.isFinite)
    && JSON.stringify(prediction) === JSON.stringify(roundTrip)
    && JSON.stringify(prediction) === JSON.stringify(repeated.predict(rfX.map(row => [...row]))));
  const modelText = JSON.stringify(json), predictionText = JSON.stringify(prediction);
  rfBaseline = { ...summarizeModel(json, Buffer.from(modelText), predictionText), roundTripEqual: true, seededRepeatEqual: true };
  transfer.models.randomForest = { state: 'fitted', model: json, probeInputs: rfX, expectedPredictions: prediction, trainingTargetRange: [Math.min(...rfY), Math.max(...rfY)] };
} catch (error) { rfBaseline = safeFailure(error); transfer.models.randomForest = { state: 'failed' }; }

try {
  const { default: MLR } = await import('ml-regression-multivariate-linear');
  const model = new MLR(linearX.map(row => [...row]), linearY.map(row => [...row]), { intercept: true, statistics: false });
  const prediction = linearProbes.map(row => model.predict([...row]));
  const json = model.toJSON(), roundTrip = MLR.load(JSON.parse(JSON.stringify(json)));
  const roundTripPrediction = linearProbes.map(row => roundTrip.predict([...row]));
  const matchesExpected = prediction.every((row, index) => Array.isArray(row) && row.length === 1
    && Number.isFinite(row[0]) && Math.abs(row[0] - linearExpected[index][0]) <= 1e-12);
  requireThat(matchesExpected && prediction.every((row, index) => Math.abs(row[0] - roundTripPrediction[index][0]) <= 1e-12));
  const modelText = JSON.stringify(json), predictionText = JSON.stringify(prediction);
  linearBaseline = { ...summarizeModel(json, Buffer.from(modelText), predictionText), expectedOutputsMatch: true, roundTripEqual: true };
  transfer.models.linear = { state: 'fitted', model: json, probeInputs: linearProbes, expectedPredictions: prediction, expectedOutputs: linearExpected };
} catch (error) { linearBaseline = safeFailure(error); transfer.models.linear = { state: 'failed' }; }

const transferBytes = Buffer.from(JSON.stringify(transfer), 'utf8');
requireThat(transferBytes.length <= maxTransferBytes);
writeFileSync(outputPath, transferBytes, { flag: 'wx' });
report.randomForest = { ...report.randomForest, result: rfBaseline };
report.linear = { ...report.linear, result: linearBaseline };
report.transfer = { bytes: transferBytes.length, sha256: sha256(transferBytes), gzipBytes: gzipSync(transferBytes, { level: 9 }).length,
  maximumBytes: maxTransferBytes, retainedUnderRunnerTemp: true, emittedToStdout: false };
report.state = rfBaseline.state === 'fitted' && linearBaseline.state === 'fitted' ? 'both-models-frozen' : 'partial-model-freeze';
process.stdout.write(JSON.stringify(report));
