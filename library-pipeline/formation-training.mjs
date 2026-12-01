import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { withReviewedModelLibraries } from './probe-model-libraries.mjs';

const GRID = [
  { kind: 'mlr-baseline' },
  ...[64, 128].flatMap(nEstimators => [4, 8].map(maxDepth => ({ kind: 'random-forest', nEstimators, maxDepth })))
];

function fail(code) { const error = new Error(code); error.code = code; throw error; }
function hash(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
function finiteVector(row) {
  return Array.isArray(row.vector) && row.vector.length === 26 && row.vector.every(Number.isFinite) && Number.isFinite(row.target);
}
function frozenRows(rows) {
  return rows.map(row => Object.freeze({ ...row, vector: Object.freeze([...row.vector]),
    sourceLabelStates: row.sourceLabelStates ? Object.freeze({ ...row.sourceLabelStates }) : row.sourceLabelStates }));
}
function prediction(value) {
  const scalar = Array.isArray(value) && value.length === 1 ? value[0] : value;
  return typeof scalar === 'number' && Number.isFinite(scalar) ? scalar : null;
}
function containsExact(value, needle) {
  if (JSON.stringify(value) === JSON.stringify(needle)) return true;
  if (Array.isArray(value)) return value.some(item => containsExact(item, needle));
  if (value && typeof value === 'object') return Object.values(value).some(item => containsExact(item, needle));
  return false;
}

export function inspectLibraryModel(model, trainingRows) {
  if (typeof model?.toJSON !== 'function') fail('MODEL_JSON_API_MISSING');
  const modelJSON = model.toJSON();
  const text = JSON.stringify(modelJSON);
  if (typeof text !== 'string' || text.length > 1024 * 1024) fail('MODEL_JSON_BOUND');
  const parsed = JSON.parse(text);
  const features = trainingRows.map(row => row.vector);
  const targets = trainingRows.map(row => row.target);
  const targetMatrix = targets.map(value => [value]);
  return { digestContent: text, modelJSON: parsed, serializedBytes: Buffer.byteLength(text),
    exactTrainingFeatureMatrixRetained: containsExact(parsed, features),
    exactTrainingTargetVectorRetained: containsExact(parsed, targets),
    exactTrainingTargetMatrixRetained: containsExact(parsed, targetMatrix) };
}

export function fixedCandidates() { return GRID.map(item => ({ ...item })); }

// The prepare callback belongs inside this adopted-lock boundary so any source
// acquisition, imports and fitting happen only in the reviewed hosted context.
export async function runHostedLibraryFormation({ prepare, evaluate }) {
  if (typeof prepare !== 'function') fail('HOSTED_PREPARE_CALLBACK_REQUIRED');
  return withReviewedModelLibraries(async context => {
    const requireFromLock = createRequire(path.join(context.dependencyDirectory, 'package.json'));
    const RandomForestRegression = requireFromLock('ml-random-forest').RandomForestRegression;
    const MLR = requireFromLock('ml-regression-multivariate-linear');
    const prepared = await prepare(context);
    let result, cleanupFailed = false;
    try {
      result = await runLibraryFormation({ ...prepared, evaluate, RandomForestRegression, MLR, inspect: inspectLibraryModel });
    } finally {
      if (typeof prepared.cleanup === 'function') {
        try { await prepared.cleanup(); } catch { cleanupFailed = true; }
      }
    }
    if (cleanupFailed) {
      const partial = { ...result, state: 'temporary-source-cleanup-failed', failureCode: 'TEMP_SOURCE_CLEANUP_FAILED',
        modelExported: false, hostedSource: prepared.hostedSource ?? null };
      delete partial.model;
      return partial;
    }
    return { ...result, hostedSource: prepared.hostedSource ?? null };
  });
}

// stages must be the existing FormationFirstFit instance; evaluate must call
// the existing audited selection metrics, calibration and evaluation helpers.
export async function runLibraryFormation({ stages, RandomForestRegression, MLR, evaluate, inspect, minimumAvailability }) {
  if (!stages || typeof stages.stage !== 'function' || typeof evaluate !== 'function' || typeof inspect !== 'function') fail('AUDITED_ADAPTER_REQUIRED');
  if (typeof minimumAvailability !== 'number' || !Number.isFinite(minimumAvailability) || minimumAvailability < 0 || minimumAvailability > 1) fail('FROZEN_TRAINING_THRESHOLD_REQUIRED');
  const candidates = [];
  let selected = null;
  const training = frozenRows(stages.stage('training'));
  const selection = frozenRows(stages.stage('selection'));
  if (training.length !== 229 || selection.length !== 103) fail('FROZEN_ROLE_COUNT_MISMATCH');
  if (training.length + selection.length > 2000) fail('COMPOSITION_BOUND');
  const usable = training.filter(row => row.complete && finiteVector(row));
  const trainingAvailability = usable.length / training.length;
  if (trainingAvailability < minimumAvailability) return { state: 'training-availability-below-frozen-threshold',
    trainingAvailability, minimumAvailability, usableTrainingCompositions: usable.length, candidates: [] };
  if (!usable.length || !selection.length) return { state: 'no-usable-training-or-selection-rows', candidates: [] };
  const xs = usable.map(row => [...row.vector]), ys = usable.map(row => row.target);
  const fit = async spec => {
    let model;
    if (spec.kind === 'mlr-baseline') {
      if (typeof MLR !== 'function') fail('MLR_API_MISSING');
      model = new MLR(xs, ys.map(value => [value]), { intercept: true, statistics: false });
    } else {
      if (typeof RandomForestRegression !== 'function') fail('RANDOM_FOREST_API_MISSING');
      model = new RandomForestRegression({ seed: 3, maxFeatures: 26, replacement: false,
        nEstimators: spec.nEstimators, treeOptions: { maxDepth: spec.maxDepth, minNumSamples: 2 } });
      model.train(xs, ys);
    }
    const predict = vector => {
      if (spec.kind === 'mlr-baseline') return prediction(model.predict(vector));
      const result = model.predict([vector]);
      return prediction(Array.isArray(result) && result.length === 1 ? result[0] : null);
    };
    const scored = await evaluate({ spec, model, predict, rows: selection, trainingRows: training,
      trainingAvailability, phase: 'selection' });
    return { model, predict, usableCount: usable.length, scored };
  };

  for (const spec of GRID) {
    try {
      const result = await fit(spec);
      const entry = { ...spec, state: result.state ?? 'selection-scored', selection: result.scored ?? null,
        usableTrainingCompositions: result.usableCount ?? 0 };
      if (result.model) {
        const inspected = inspect(result.model, usable, spec);
        if (!inspected || typeof inspected.digestContent !== 'string' || inspected.digestContent.length > 1024 * 1024) fail('SERIALIZATION_INSPECTION_REQUIRED');
        entry.serialization = { serializedBytes: inspected.serializedBytes,
          exactTrainingFeatureMatrixRetained: inspected.exactTrainingFeatureMatrixRetained,
          exactTrainingTargetVectorRetained: inspected.exactTrainingTargetVectorRetained,
          exactTrainingTargetMatrixRetained: inspected.exactTrainingTargetMatrixRetained };
        entry.fitSHA256 = hash({ spec, inspected: inspected.digestContent });
        entry._fitSpec = { ...spec };
        entry._digestContent = inspected.digestContent;
        entry._model = result.model;
        entry._modelJSON = inspected.modelJSON;
        entry._predict = result.predict;
      }
      candidates.push(entry);
    } catch (error) {
      candidates.push({ ...spec, state: 'fit-or-selection-failed', code: /^[A-Z0-9_]{1,64}$/.test(error?.code ?? '') ? error.code : 'FIXED_CANDIDATE_FAILED' });
    }
  }
  const successful = candidates.filter(item => item._model && item.selection?.availabilityQualified === true && Number.isFinite(item.selection?.penalizedMAE));
  if (!successful.length) return { state: 'no-selection-qualified-candidate', candidates: clean(candidates) };
  successful.sort((a, b) => a.selection.penalizedMAE - b.selection.penalizedMAE || candidates.indexOf(a) - candidates.indexOf(b));
  selected = successful[0];
  const selectedFitSHA256 = selected.fitSHA256;
  const predict = selected._predict;
  stages.selected_fit_hash = selectedFitSHA256;
  const unchanged = () => {
    try {
      const current = inspect(selected._model, usable, selected._fitSpec);
      return hash({ spec: selected._fitSpec, inspected: current.digestContent }) === selectedFitSHA256;
    } catch { return false; }
  };
  const changed = (failureCode, partial = {}) => {
    selected.state = 'selected-model-mutated';
    return { state: 'selected-model-mutated', failureCode, candidates: clean(candidates),
      selectionOrdinal: candidates.indexOf(selected), selectedFitSHA256, refit: false,
      modelExported: false, nativeAdmission: false, scientificAdmission: false, ...partial };
  };
  let calibration, evaluation;
  let calibrationRows;
  try { calibrationRows = frozenRows(stages.stage('calibration')); }
  catch { return changed('CALIBRATION_STAGE_FAILED'); }
  if (calibrationRows.length !== 71) return changed('FROZEN_ROLE_COUNT_MISMATCH');
  if (!unchanged()) return changed('SELECTED_FIT_CHANGED_BEFORE_CALIBRATION');
  try {
    calibration = await evaluate({ spec: selected, model: selected._model, predict, rows: calibrationRows,
      trainingRows: training, trainingAvailability, phase: 'calibration' });
  } catch (error) {
    if (!unchanged()) return changed('SELECTED_FIT_CHANGED_DURING_CALIBRATION');
    return { state: 'calibration-failed', failureCode: /^[A-Z0-9_]{1,64}$/.test(error?.code ?? '') ? error.code : 'CALIBRATION_FAILED',
      candidates: clean(candidates), selectionOrdinal: candidates.indexOf(selected), selectedFitSHA256, refit: false,
      nativeAdmission: false, scientificAdmission: false };
  }
  if (!unchanged()) return changed('SELECTED_FIT_CHANGED_AFTER_CALIBRATION', { calibration: calibration.interval,
    calibrationMetrics: calibration.metrics });
  let evaluationRows;
  try { evaluationRows = frozenRows(stages.stage('evaluation')); }
  catch { return changed('EVALUATION_STAGE_FAILED', { calibration: calibration.interval, calibrationMetrics: calibration.metrics }); }
  if (evaluationRows.length !== 67) return changed('FROZEN_ROLE_COUNT_MISMATCH', { calibration: calibration.interval,
    calibrationMetrics: calibration.metrics });
  if (!unchanged()) return changed('SELECTED_FIT_CHANGED_BEFORE_EVALUATION', { calibration: calibration.interval,
    calibrationMetrics: calibration.metrics });
  try {
    evaluation = await evaluate({ spec: selected, model: selected._model, predict,
      rows: evaluationRows, trainingRows: training, trainingAvailability, phase: 'evaluation',
      calibration: calibration.interval, calibrationMetrics: calibration.metrics });
  } catch (error) {
    if (!unchanged()) return changed('SELECTED_FIT_CHANGED_DURING_EVALUATION', { calibration: calibration.interval,
      calibrationMetrics: calibration.metrics });
    return { state: 'evaluation-failed', failureCode: /^[A-Z0-9_]{1,64}$/.test(error?.code ?? '') ? error.code : 'EVALUATION_FAILED',
      candidates: clean(candidates), selectionOrdinal: candidates.indexOf(selected), selectedFitSHA256,
      calibration: calibration.interval, calibrationMetrics: calibration.metrics, refit: false,
      nativeAdmission: false, scientificAdmission: false };
  }
  if (!unchanged()) return changed('SELECTED_FIT_CHANGED_AFTER_EVALUATION', { calibration: calibration.interval,
    calibrationMetrics: calibration.metrics, evaluation });
  const trainingDataRetained = selected.serialization.exactTrainingFeatureMatrixRetained ||
    selected.serialization.exactTrainingTargetVectorRetained || selected.serialization.exactTrainingTargetMatrixRetained;
  if (trainingDataRetained) return { state: 'model-serialization-retains-exact-training-data', candidates: clean(candidates),
    selectionOrdinal: candidates.indexOf(selected), selectedFitSHA256, serialization: selected.serialization,
    calibration: calibration.interval, calibrationMetrics: calibration.metrics, evaluation,
    modelExported: false, nativeAdmission: false, scientificAdmission: false };
  return { state: 'development-benchmark-complete', candidates: clean(candidates), selectionOrdinal: candidates.indexOf(selected),
    trainingAvailability, usableTrainingCompositions: usable.length,
    selectedFitSHA256, refit: false, calibration: calibration.interval, calibrationMetrics: calibration.metrics, evaluation,
    model: selected._modelJSON, serialization: selected.serialization,
    qualification: 'not-established', nativeAdmission: false, scientificAdmission: false };
}

function clean(candidates) {
  return candidates.map(({ _model, _modelJSON, _predict, _fitSpec, _digestContent, ...item }) => item);
}
