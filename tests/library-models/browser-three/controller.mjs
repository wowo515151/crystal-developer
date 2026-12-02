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

const workerPhases = new Set(['fixture-fetch', 'random-forest-load', 'random-forest-predict', 'random-forest-json-roundtrip',
  'linear-load', 'linear-predict', 'linear-direct-shape-check', 'linear-direct-expected-comparison', 'linear-direct-offline-parity',
  'linear-loaded-to-json', 'linear-json-stringify', 'linear-json-parse', 'linear-reload-load', 'linear-reload-predict', 'linear-reload-parity']);
const observationKeys = ['randomForestModelLoaded', 'randomForestPredicted', 'randomForestJSONReloaded', 'randomForestReloadPredicted',
  'linearModelLoaded', 'linearPredicted', 'linearJSONReloaded', 'linearReloadPredicted'];
const typeKeys = ['randomForestConstructor', 'randomForestStaticLoad', 'randomForestTrain', 'randomForestPredict', 'randomForestToJSON',
  'linearConstructor', 'linearStaticLoad', 'linearPredict', 'linearToJSON', 'restoredForestPredict', 'restoredLinearPredict'];
const forestStatusKeys = ['valid', 'inTrainingRange', 'nonconstant', 'jsonRoundTripEqual', 'offlineParity'];
const linearStatusKeys = ['valid', 'directLoadReturned', 'directPredictionReturned', 'expectedProbeOutputsMatch', 'offlineParity',
  'secondaryToJSONReturned', 'secondaryStringifyReturned', 'secondaryParseReturned', 'secondaryLoadReturned',
  'secondaryPredictionReturned', 'jsonRoundTripPredictionsEqual', 'persistenceObserved'];
function safeBooleanRecord(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    keys.every(key => typeof value[key] === 'boolean')
    ? Object.fromEntries(keys.map(key => [key, value[key]])) : null;
}
function safeModelStatus(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const states = new Set(['passed', 'failed', 'offline-fit-failed']);
  const phases = new Set(['offline-fit', 'module-load', 'fixture-fetch', 'random-forest-load', 'random-forest-predict',
    'random-forest-json-roundtrip', 'linear-load', 'linear-predict', 'linear-direct-shape-check', 'linear-direct-expected-comparison',
    'linear-direct-offline-parity', 'linear-loaded-to-json', 'linear-json-stringify', 'linear-json-parse', 'linear-reload-load',
    'linear-reload-predict', 'linear-reload-parity']);
  const names = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'OtherError']);
  if (!states.has(value.state)) return null;
  const flags = safeBooleanRecord(value, keys);
  const safePhase = phase => phases.has(phase) ? phase : null;
  const safeName = name => names.has(name) ? name : null;
  return { ...flags, state: value.state, predictionCount: Number.isInteger(value.predictionCount) ? value.predictionCount : null,
    failureStage: safePhase(value.failureStage), errorName: safeName(value.errorName),
    ...(keys === linearStatusKeys ? {
      directFailureStage: safePhase(value.directFailureStage), directErrorName: safeName(value.directErrorName),
      secondaryFailureStage: safePhase(value.secondaryFailureStage), secondaryErrorName: safeName(value.secondaryErrorName)
    } : {}) };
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
    randomForest: safeModelStatus(value.randomForest, forestStatusKeys), linear: safeModelStatus(value.linear, linearStatusKeys) };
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
    latestWorkerObservation = { randomForest: safeModelStatus(data.randomForest, forestStatusKeys), linear: safeModelStatus(data.linear, linearStatusKeys),
      apiTypes: safeTypes(data.apiTypes), partialObservations: data.partialObservations && typeof data.partialObservations === 'object' && !Array.isArray(data.partialObservations) &&
        observationKeys.every(key => typeof data.partialObservations[key] === 'boolean')
        ? Object.fromEntries(observationKeys.map(key => [key, data.partialObservations[key]])) : null };
    firstResultAt = performance.now();
    coldFirstResultMs = firstResultAt - workerStartedAt;
    coldWorkMs = data.coldWorkMs;
    worker.postMessage({ type: 'warm' });
  } else if (data.type === 'warm-result') {
    latestWorkerObservation = { randomForest: safeModelStatus(data.randomForest, forestStatusKeys), linear: safeModelStatus(data.linear, linearStatusKeys),
      apiTypes: safeTypes(data.apiTypes), partialObservations: data.partialObservations && typeof data.partialObservations === 'object' && !Array.isArray(data.partialObservations) &&
        observationKeys.every(key => typeof data.partialObservations[key] === 'boolean')
        ? Object.fromEntries(observationKeys.map(key => [key, data.partialObservations[key]])) : null };
    const rf = safeModelStatus(data.randomForest, forestStatusKeys), linear = safeModelStatus(data.linear, linearStatusKeys);
    const passed = rf?.state === 'passed' && rf.valid && rf.inTrainingRange && rf.nonconstant &&
      rf.jsonRoundTripEqual && rf.offlineParity && linear?.state === 'passed' && linear.valid &&
      linear.expectedProbeOutputsMatch && linear.persistenceObserved === true &&
      linear.jsonRoundTripPredictionsEqual === true && linear.offlineParity &&
      data.randomForestWarm?.state === 'passed' && data.linearWarm?.state === 'passed' && data.warmPredictionsEqual && uiHeartbeatTicks >= 1;
    finish({
      state: passed ? 'passed' : 'failed',
      worker: { state: passed ? 'passed' : 'failed', imported: true },
      coldWorkerReadyMs,
      coldFirstResultMs,
      coldWorkMs,
      warmPredictMs: data.warmPredictMs,
      uiHeartbeatTicks,
      randomForest: rf,
      linear,
      randomForestWarm: data.randomForestWarm?.state === 'passed' && data.randomForestWarm?.predictionEqual === true,
      linearWarm: data.linearWarm?.state === 'passed' && data.linearWarm?.predictionEqual === true,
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
