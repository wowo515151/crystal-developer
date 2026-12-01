const row = document.getElementById('result');
const workerStartedAt = performance.now();
let uiHeartbeatTicks = 0;
const heartbeat = setInterval(() => { uiHeartbeatTicks++; }, 1);
const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
let coldWorkerReadyMs = null;
let firstResultAt = null;
let coldFirstResultMs = null;
let coldWorkMs = null;
let workerReadySeen = false;
let finished = false;
let latestWorkerObservation = { randomForest: null, linear: null, apiTypes: null, partialObservations: null };

const workerPhases = new Set(['random-forest-construct', 'random-forest-train', 'random-forest-predict', 'random-forest-json-reload',
  'random-forest-reload-predict', 'random-forest-result-checks', 'linear-construct', 'linear-predict', 'linear-json-reload',
  'linear-reload-predict', 'linear-result-checks', 'random-forest-warm-predict', 'linear-warm-predict',
  'linear-reload-warm-predict', 'warm-result-checks']);
const observationKeys = ['randomForestConstructed', 'randomForestTrained', 'randomForestPredicted', 'randomForestJSONReloaded',
  'randomForestReloadPredicted', 'linearConstructed', 'linearPredicted', 'linearJSONReloaded', 'linearReloadPredicted',
  'randomForestWarmPredicted', 'linearWarmPredicted', 'linearReloadWarmPredicted'];
const typeKeys = ['randomForestConstructor', 'randomForestStaticLoad', 'randomForestTrain', 'randomForestPredict', 'randomForestToJSON',
  'linearConstructor', 'linearStaticLoad', 'linearPredict', 'linearToJSON', 'restoredForestPredict', 'restoredLinearPredict'];
const forestStatusKeys = ['valid', 'inTrainingRange', 'nonconstant', 'jsonRoundTripEqual'];
const linearStatusKeys = ['valid', 'expectedProbeOutputsMatch', 'jsonRoundTripPredictionsEqual', 'persistenceObserved'];
function safeBooleanRecord(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    keys.every(key => typeof value[key] === 'boolean')
    ? Object.fromEntries(keys.map(key => [key, value[key]])) : null;
}
function safeTypes(value) {
  const choices = new Set(['function', 'undefined', 'object', 'string', 'number', 'boolean', 'unavailable']);
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === typeKeys.length && typeKeys.every(key => choices.has(value[key]))
    ? Object.fromEntries(typeKeys.map(key => [key, value[key]])) : null;
}
function safeWorkerDiagnostic(value) {
  if (!value || typeof value !== 'object' || !workerPhases.has(value.phase) ||
      !['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'OtherError'].includes(value.errorName)) return null;
  const apiTypes = safeTypes(value.apiTypes);
  const partialObservations = value.partialObservations && typeof value.partialObservations === 'object' && !Array.isArray(value.partialObservations) &&
    observationKeys.every(key => typeof value.partialObservations[key] === 'boolean')
    ? Object.fromEntries(observationKeys.map(key => [key, value.partialObservations[key]])) : null;
  return { phase: value.phase, errorName: value.errorName, apiTypes, partialObservations,
    randomForest: safeBooleanRecord(value.randomForest, forestStatusKeys), linear: safeBooleanRecord(value.linear, linearStatusKeys) };
}

function finish(result) {
  if (finished) return;
  finished = true;
  clearInterval(heartbeat);
  worker.terminate();
  window.__modelLibraryBrowserResult = {
    ...result,
    coldWorkerReadyMs,
    coldFirstResultMs,
    coldWorkMs,
    uiHeartbeatTicks
  };
  row.dataset.state = result.state === 'passed' ? 'complete' : 'failed';
  row.textContent = row.dataset.state;
}

worker.addEventListener('message', event => {
  const data = event.data;
  if (data.type === 'ready') {
    workerReadySeen = true;
    coldWorkerReadyMs = performance.now() - workerStartedAt;
    worker.postMessage({ type: 'cold' });
  } else if (data.type === 'failed') {
    const diagnostic = safeWorkerDiagnostic(data.diagnostic);
    finish({ state: 'failed', worker: { state: 'failed', imported: workerReadySeen, readySeen: workerReadySeen },
      workerDiagnostic: diagnostic, failureStage: diagnostic?.phase ?? (workerReadySeen ? 'worker-runtime-phase-unknown' : 'worker-module-load-before-ready'),
      coldFirstResultMs, warmPredictMs: null, randomForest: diagnostic?.randomForest ?? latestWorkerObservation.randomForest,
      linear: diagnostic?.linear ?? latestWorkerObservation.linear, apiTypes: diagnostic?.apiTypes ?? latestWorkerObservation.apiTypes,
      partialObservations: diagnostic?.partialObservations ?? latestWorkerObservation.partialObservations, warmPredictionsEqual: false });
  } else if (data.type === 'cold-result') {
    latestWorkerObservation = { randomForest: safeBooleanRecord(data.randomForest, forestStatusKeys), linear: safeBooleanRecord(data.linear, linearStatusKeys),
      apiTypes: safeTypes(data.apiTypes), partialObservations: data.partialObservations && typeof data.partialObservations === 'object' && !Array.isArray(data.partialObservations) &&
        observationKeys.every(key => typeof data.partialObservations[key] === 'boolean')
        ? Object.fromEntries(observationKeys.map(key => [key, data.partialObservations[key]])) : null };
    firstResultAt = performance.now();
    coldFirstResultMs = firstResultAt - workerStartedAt;
    coldWorkMs = data.coldWorkMs;
    worker.postMessage({ type: 'warm' });
  } else if (data.type === 'warm-result') {
    latestWorkerObservation = { randomForest: safeBooleanRecord(data.randomForest, forestStatusKeys), linear: safeBooleanRecord(data.linear, linearStatusKeys),
      apiTypes: safeTypes(data.apiTypes), partialObservations: data.partialObservations && typeof data.partialObservations === 'object' && !Array.isArray(data.partialObservations) &&
        observationKeys.every(key => typeof data.partialObservations[key] === 'boolean')
        ? Object.fromEntries(observationKeys.map(key => [key, data.partialObservations[key]])) : null };
    const passed = data.randomForest?.valid && data.randomForest?.inTrainingRange && data.randomForest?.nonconstant &&
      data.randomForest?.jsonRoundTripEqual && data.linear?.valid && data.linear?.expectedProbeOutputsMatch &&
      data.linear?.persistenceObserved === true && data.linear?.jsonRoundTripPredictionsEqual === true &&
      data.warmPredictionsEqual && uiHeartbeatTicks >= 1;
    finish({
      state: passed ? 'passed' : 'failed',
      worker: { state: passed ? 'passed' : 'failed', imported: true },
      coldWorkerReadyMs,
      coldFirstResultMs,
      coldWorkMs,
      warmPredictMs: data.warmPredictMs,
      uiHeartbeatTicks,
      randomForest: data.randomForest,
      linear: data.linear,
      apiTypes: data.apiTypes,
      partialObservations: data.partialObservations,
      warmPredictionsEqual: data.warmPredictionsEqual
    });
  }
});
worker.addEventListener('error', () => {
  const failureStage = workerReadySeen ? 'worker-runtime-phase-unknown' : 'worker-module-load-before-ready';
  finish({ state: 'failed', worker: { state: 'failed', imported: workerReadySeen, readySeen: workerReadySeen },
    failureStage, workerDiagnostic: { phase: failureStage, errorName: 'WorkerError', ...latestWorkerObservation },
    coldWorkerReadyMs, coldFirstResultMs, warmPredictMs: null, uiHeartbeatTicks,
    randomForest: latestWorkerObservation.randomForest, linear: latestWorkerObservation.linear,
    apiTypes: latestWorkerObservation.apiTypes, partialObservations: latestWorkerObservation.partialObservations,
    warmPredictionsEqual: false });
});
