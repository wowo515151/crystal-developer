const allowedErrorNames = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError']);
const observations = {
  randomForestModelLoaded: false, randomForestPredicted: false, randomForestJSONReloaded: false, randomForestReloadPredicted: false,
  linearModelLoaded: false, linearPredicted: false, linearJSONReloaded: false, linearReloadPredicted: false
};
let RandomForestRegression, MLR, forest, linear, restoredForest, restoredLinear, forestPredictions, linearPredictions, forestPredictionInputs, linearPredictionInputs;
let randomForestStatus, linearStatus, currentPhase = 'worker-initialized';
let randomForestModuleFailure = null, linearModuleFailure = null;

function safeName(error) {
  try { return allowedErrorNames.has(error?.name) ? error.name : 'OtherError'; } catch { return 'OtherError'; }
}
function apiTypes() {
  const type = read => { try { return typeof read(); } catch { return 'unavailable'; } };
  return {
    randomForestConstructor: type(() => RandomForestRegression),
    randomForestStaticLoad: type(() => RandomForestRegression?.load),
    randomForestTrain: type(() => forest?.train),
    randomForestPredict: type(() => forest?.predict),
    randomForestToJSON: type(() => forest?.toJSON),
    linearConstructor: type(() => MLR),
    linearStaticLoad: type(() => MLR?.load),
    linearPredict: type(() => linear?.predict),
    linearToJSON: type(() => linear?.toJSON),
    restoredForestPredict: type(() => restoredForest?.predict),
    restoredLinearPredict: type(() => restoredLinear?.predict)
  };
}
function failedModel(stage, error, extra = {}) {
  return { state: 'failed', failureStage: stage, errorName: error ? safeName(error) : null, ...extra };
}
function shapeForest(value, count) {
  return Array.isArray(value) && value.length === count && value.every(Number.isFinite);
}
function shapeLinear(value, count) {
  return Array.isArray(value) && value.length === count && value.every(row => Array.isArray(row) && row.length === 1 && Number.isFinite(row[0]));
}
function equalLinear(left, right) {
  return shapeLinear(left, right.length) && shapeLinear(right, left.length)
    && left.every((row, index) => Math.abs(row[0] - right[index][0]) <= 1e-12);
}
async function runForest(input) {
  if (!input || input.state !== 'fitted') return { state: 'offline-fit-failed', failureStage: 'offline-fit', errorName: null };
  if (randomForestModuleFailure) return { ...randomForestModuleFailure };
  try {
    currentPhase = 'random-forest-load';
    forest = RandomForestRegression.load(input.model); observations.randomForestModelLoaded = true;
  } catch (error) { return failedModel(currentPhase, error); }
  try {
    currentPhase = 'random-forest-predict';
    forestPredictionInputs = input.probeInputs;
    forestPredictions = forest.predict(forestPredictionInputs.map(row => [...row]));
    observations.randomForestPredicted = true;
    const valid = shapeForest(forestPredictions, forestPredictionInputs.length);
    const inTrainingRange = valid && forestPredictions.every(value => value >= input.trainingTargetRange[0] && value <= input.trainingTargetRange[1]);
    const nonconstant = valid && new Set(forestPredictions).size > 1;
    const offlineParity = valid && JSON.stringify(forestPredictions) === JSON.stringify(input.expectedPredictions);
    currentPhase = 'random-forest-json-roundtrip';
    const stored = JSON.parse(JSON.stringify(forest.toJSON()));
    restoredForest = RandomForestRegression.load(stored); observations.randomForestJSONReloaded = true;
    const restoredPredictions = restoredForest.predict(forestPredictionInputs.map(row => [...row]));
    observations.randomForestReloadPredicted = true;
    const jsonRoundTripEqual = valid && shapeForest(restoredPredictions, forestPredictionInputs.length)
      && JSON.stringify(forestPredictions) === JSON.stringify(restoredPredictions);
    return { state: valid && inTrainingRange && nonconstant && offlineParity && jsonRoundTripEqual ? 'passed' : 'failed',
      valid, inTrainingRange, nonconstant, offlineParity, jsonRoundTripEqual, predictionCount: valid ? forestPredictions.length : null,
      failureStage: null, errorName: null };
  } catch (error) { return failedModel(currentPhase, error, { valid: false, inTrainingRange: false, nonconstant: false,
    offlineParity: false, jsonRoundTripEqual: false, predictionCount: null }); }
}
async function runLinear(input) {
  if (!input || input.state !== 'fitted') return { state: 'offline-fit-failed', failureStage: 'offline-fit', errorName: null };
  if (linearModuleFailure) return { ...linearModuleFailure };
  try {
    currentPhase = 'linear-load';
    linear = MLR.load(input.model); observations.linearModelLoaded = true;
  } catch (error) { return failedModel(currentPhase, error); }
  try {
    currentPhase = 'linear-predict';
    linearPredictionInputs = input.probeInputs;
    linearPredictions = linearPredictionInputs.map(row => linear.predict([...row]));
    observations.linearPredicted = true;
    const valid = shapeLinear(linearPredictions, linearPredictionInputs.length);
    const expectedProbeOutputsMatch = valid && equalLinear(linearPredictions, input.expectedOutputs);
    const offlineParity = valid && equalLinear(linearPredictions, input.expectedPredictions);
    currentPhase = 'linear-json-roundtrip';
    const stored = JSON.parse(JSON.stringify(linear.toJSON()));
    restoredLinear = MLR.load(stored); observations.linearJSONReloaded = true;
    const restoredPredictions = linearPredictionInputs.map(row => restoredLinear.predict([...row]));
    observations.linearReloadPredicted = true;
    const jsonRoundTripPredictionsEqual = valid && equalLinear(linearPredictions, restoredPredictions);
    return { state: valid && expectedProbeOutputsMatch && offlineParity && jsonRoundTripPredictionsEqual ? 'passed' : 'failed',
      valid, expectedProbeOutputsMatch, offlineParity, jsonRoundTripPredictionsEqual, persistenceObserved: true,
      predictionCount: valid ? linearPredictions.length : null, failureStage: null, errorName: null };
  } catch (error) { return failedModel(currentPhase, error, { valid: false, expectedProbeOutputsMatch: false, offlineParity: false,
    jsonRoundTripPredictionsEqual: false, persistenceObserved: false, predictionCount: null }); }
}
async function cold() {
  const started = performance.now();
  currentPhase = 'fixture-fetch';
  let fixture = null;
  try {
    const response = await fetch(new URL('/crystal-developer/models.json', self.location.origin), { cache: 'no-store' });
    if (response.ok) fixture = await response.json();
  } catch { fixture = null; }
  const models = fixture?.schema === 1 ? fixture.models : null;
  randomForestStatus = await runForest(models?.randomForest);
  linearStatus = await runLinear(models?.linear);
  self.postMessage({ type: 'cold-result', coldWorkMs: performance.now() - started, randomForest: randomForestStatus,
    linear: linearStatus, apiTypes: apiTypes(), partialObservations: { ...observations } });
}
async function warm() {
  const start = performance.now();
  let forestEqual = false, linearEqual = false;
  if (forest && forestPredictionInputs && randomForestStatus?.state === 'passed') {
    try { const again = forest.predict(forestPredictionInputs.map(row => [...row])); forestEqual = JSON.stringify(again) === JSON.stringify(forestPredictions); }
    catch { forestEqual = false; }
  }
  if (linear && linearPredictionInputs && linearStatus?.state === 'passed') {
    try { const again = linearPredictionInputs.map(row => linear.predict([...row])); linearEqual = equalLinear(again, linearPredictions); }
    catch { linearEqual = false; }
  }
  const randomForest = { state: randomForestStatus?.state === 'passed' && forestEqual ? 'passed' : 'failed', predictionEqual: forestEqual };
  const linearWarm = { state: linearStatus?.state === 'passed' && linearEqual ? 'passed' : 'failed', predictionEqual: linearEqual };
  self.postMessage({ type: 'warm-result', warmPredictMs: performance.now() - start, randomForest: randomForestStatus,
    linear: linearStatus, randomForestWarm: randomForest, linearWarm, warmPredictionsEqual: forestEqual && linearEqual,
    apiTypes: apiTypes(), partialObservations: { ...observations } });
}

async function initializeCandidateModules() {
  await Promise.all([
    import('ml-random-forest').then(module => { RandomForestRegression = module.RandomForestRegression; })
      .catch(error => { randomForestModuleFailure = failedModel('module-load', error); }),
    import('ml-regression-multivariate-linear').then(module => { MLR = module.default; })
      .catch(error => { linearModuleFailure = failedModel('module-load', error); })
  ]);
}
initializeCandidateModules().then(() => self.postMessage({ type: 'ready' }));
self.addEventListener('message', event => {
  if (event.data?.type === 'cold') cold().catch(error => self.postMessage({ type: 'cold-result', coldWorkMs: null,
    randomForest: randomForestStatus ?? failedModel('random-forest', error), linear: linearStatus ?? failedModel('linear', error),
    apiTypes: apiTypes(), partialObservations: { ...observations } }));
  else if (event.data?.type === 'warm') warm().catch(() => self.postMessage({ type: 'warm-result', warmPredictMs: null,
    randomForest: randomForestStatus, linear: linearStatus, randomForestWarm: { state: 'failed', predictionEqual: false },
    linearWarm: { state: 'failed', predictionEqual: false }, warmPredictionsEqual: false,
    apiTypes: apiTypes(), partialObservations: { ...observations } }));
});
