import { RandomForestRegression } from 'ml-random-forest';
import MLR from 'ml-regression-multivariate-linear';

const features = [[0], [1], [2], [3]];
const targets = [1, 3, 5, 7];
const linearProbes = [[0.5], [1.5]];
const options = { seed: 3, maxFeatures: 1, replacement: false, nEstimators: 200 };
const observations = {
  randomForestConstructed: false, randomForestTrained: false, randomForestPredicted: false,
  randomForestJSONReloaded: false, randomForestReloadPredicted: false,
  linearConstructed: false, linearPredicted: false, linearJSONReloaded: false,
  linearReloadPredicted: false, randomForestWarmPredicted: false,
  linearWarmPredicted: false, linearReloadWarmPredicted: false
};
let forest, forestPredictions, restoredForest, linear, linearRestored, linearPredictions, linearRestoredPredictions;
let randomForestStatus, linearStatus, currentPhase = 'worker-initialized';
const allowedErrorNames = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError']);

function validVector(value) {
  return Array.isArray(value) && value.length === features.length && value.every(Number.isFinite);
}
function validMatrix(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(row => Array.isArray(row) && row.length === 1 && row.every(Number.isFinite));
}
function typeOf(read) { try { return typeof read(); } catch { return 'unavailable'; } }
function apiTypes() {
  return {
    randomForestConstructor: typeOf(() => RandomForestRegression),
    randomForestStaticLoad: typeOf(() => RandomForestRegression?.load),
    randomForestTrain: typeOf(() => forest?.train),
    randomForestPredict: typeOf(() => forest?.predict),
    randomForestToJSON: typeOf(() => forest?.toJSON),
    linearConstructor: typeOf(() => MLR),
    linearStaticLoad: typeOf(() => MLR?.load),
    linearPredict: typeOf(() => linear?.predict),
    linearToJSON: typeOf(() => linear?.toJSON),
    restoredForestPredict: typeOf(() => restoredForest?.predict),
    restoredLinearPredict: typeOf(() => linearRestored?.predict)
  };
}
function errorMetadata(error) {
  let observedName;
  try { observedName = error?.name; } catch { /* retain the fixed fallback */ }
  const name = typeof observedName === 'string' && allowedErrorNames.has(observedName) ? observedName : 'OtherError';
  return { phase: currentPhase, errorName: name, apiTypes: apiTypes(), partialObservations: { ...observations },
    randomForest: randomForestStatus ?? null, linear: linearStatus ?? null };
}
function runStage(phase, work) {
  currentPhase = phase;
  try { work(); return true; }
  catch (error) { self.postMessage({ type: 'failed', diagnostic: errorMetadata(error) }); return false; }
}

self.postMessage({ type: 'ready' });
self.addEventListener('message', event => {
  if (event.data?.type === 'cold') {
    const start = performance.now();
    if (!runStage('random-forest-construct', () => { forest = new RandomForestRegression(options); observations.randomForestConstructed = true; })) return;
    if (!runStage('random-forest-train', () => { forest.train(features.map(row => [...row]), [...targets]); observations.randomForestTrained = true; })) return;
    if (!runStage('random-forest-predict', () => { forestPredictions = forest.predict(features.map(row => [...row])); observations.randomForestPredicted = true; })) return;
    let storedForest, restoredPredictions;
    if (!runStage('random-forest-json-reload', () => {
      storedForest = JSON.parse(JSON.stringify(forest.toJSON()));
      restoredForest = RandomForestRegression.load(storedForest);
      observations.randomForestJSONReloaded = true;
    })) return;
    if (!runStage('random-forest-reload-predict', () => { restoredPredictions = restoredForest.predict(features.map(row => [...row])); observations.randomForestReloadPredicted = true; })) return;
    if (!runStage('random-forest-result-checks', () => {
      randomForestStatus = {
        valid: validVector(forestPredictions),
        inTrainingRange: forestPredictions.every(value => value >= Math.min(...targets) && value <= Math.max(...targets)),
        nonconstant: new Set(forestPredictions).size > 1,
        jsonRoundTripEqual: JSON.stringify(forestPredictions) === JSON.stringify(restoredPredictions)
      };
    })) return;
    if (!runStage('linear-construct', () => {
      linear = new MLR(features.map(row => [...row]), targets.map(value => [value]), { intercept: true, statistics: false });
      observations.linearConstructed = true;
    })) return;
    if (!runStage('linear-predict', () => { linearPredictions = linearProbes.map(row => linear.predict([...row])); observations.linearPredicted = true; })) return;
    let linearJSON, linearRoundTrip;
    if (!runStage('linear-json-reload', () => {
      linearJSON = JSON.parse(JSON.stringify(linear.toJSON()));
      linearRoundTrip = MLR.load(linearJSON);
      observations.linearJSONReloaded = true;
    })) return;
    if (!runStage('linear-reload-predict', () => {
      linearRestored = linearRoundTrip;
      linearRestoredPredictions = linearProbes.map(row => linearRestored.predict([...row]));
      observations.linearReloadPredicted = true;
    })) return;
    if (!runStage('linear-result-checks', () => {
      linearStatus = {
        valid: validMatrix(linearPredictions) && validMatrix(linearRestoredPredictions),
        expectedProbeOutputsMatch: linearPredictions.every((row, index) => Math.abs(row[0] - [2, 4][index]) <= 1e-12) &&
          linearRestoredPredictions.every((row, index) => Math.abs(row[0] - [2, 4][index]) <= 1e-12),
        jsonRoundTripPredictionsEqual: linearPredictions.every((row, index) => Math.abs(row[0] - linearRestoredPredictions[index][0]) <= 1e-12),
        persistenceObserved: true
      };
    })) return;
    self.postMessage({ type: 'cold-result', coldWorkMs: performance.now() - start,
      randomForest: randomForestStatus, linear: linearStatus, apiTypes: apiTypes(), partialObservations: { ...observations } });
  } else if (event.data?.type === 'warm') {
    const start = performance.now();
    let forestAgain, linearAgain, linearRestoredAgain;
    if (!runStage('random-forest-warm-predict', () => { forestAgain = forest.predict(features.map(row => [...row])); observations.randomForestWarmPredicted = true; })) return;
    if (!runStage('linear-warm-predict', () => { linearAgain = linearProbes.map(row => linear.predict([...row])); observations.linearWarmPredicted = true; })) return;
    if (!runStage('linear-reload-warm-predict', () => { linearRestoredAgain = linearProbes.map(row => linearRestored.predict([...row])); observations.linearReloadWarmPredicted = true; })) return;
    let warmPredictionsEqual;
    if (!runStage('warm-result-checks', () => {
      warmPredictionsEqual = JSON.stringify(forestPredictions) === JSON.stringify(forestAgain) &&
        JSON.stringify(linearPredictions) === JSON.stringify(linearAgain) &&
        linearAgain.every((row, index) => Math.abs(row[0] - linearRestoredAgain[index][0]) <= 1e-12);
    })) return;
    self.postMessage({ type: 'warm-result', warmPredictMs: performance.now() - start,
      randomForest: randomForestStatus, linear: linearStatus, warmPredictionsEqual,
      apiTypes: apiTypes(), partialObservations: { ...observations } });
  }
});
