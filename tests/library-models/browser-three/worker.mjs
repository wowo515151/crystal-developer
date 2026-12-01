import { RandomForestRegression } from 'ml-random-forest';
import MLR from 'ml-regression-multivariate-linear';

const features = [
  [0], [1], [2], [3]
];
const targets = [1, 3, 5, 7];
const linearProbes = [[0.5], [1.5]];
const options = { seed: 3, maxFeatures: 1, replacement: false, nEstimators: 200 };
let forest, forestPredictions, linear, linearRestored, linearPredictions, linearRestoredPredictions, randomForestStatus, linearStatus;

function validVector(value) {
  return Array.isArray(value) && value.length === features.length && value.every(Number.isFinite);
}
function validMatrix(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(row => Array.isArray(row) && row.length === 1 && row.every(Number.isFinite));
}

self.postMessage({ type: 'ready' });
self.addEventListener('message', event => {
  if (event.data?.type === 'cold') {
    const start = performance.now();
    forest = new RandomForestRegression(options);
    forest.train(features, targets);
    forestPredictions = forest.predict(features);
    const storedForest = JSON.parse(JSON.stringify(forest.toJSON()));
    const restoredForest = RandomForestRegression.load(storedForest);
    const restoredPredictions = restoredForest.predict(features);
    linear = new MLR(features, targets.map(value => [value]), { intercept: true, statistics: false });
    linearPredictions = linearProbes.map(row => linear.predict(row));
    linearRestored = MLR.load(JSON.parse(JSON.stringify(linear.toJSON())));
    linearRestoredPredictions = linearProbes.map(row => linearRestored.predict(row));
    randomForestStatus = {
      valid: validVector(forestPredictions),
      inTrainingRange: forestPredictions.every(value => value >= Math.min(...targets) && value <= Math.max(...targets)),
      nonconstant: new Set(forestPredictions).size > 1,
      jsonRoundTripEqual: JSON.stringify(forestPredictions) === JSON.stringify(restoredPredictions)
    };
    linearStatus = {
      valid: validMatrix(linearPredictions) && validMatrix(linearRestoredPredictions),
      expectedProbeOutputsMatch: linearPredictions.every((row, index) => Math.abs(row[0] - [2, 4][index]) <= 1e-12) &&
        linearRestoredPredictions.every((row, index) => Math.abs(row[0] - [2, 4][index]) <= 1e-12),
      jsonRoundTripPredictionsEqual: linearPredictions.every((row, index) => Math.abs(row[0] - linearRestoredPredictions[index][0]) <= 1e-12),
      persistenceObserved: true
    };
    self.postMessage({ type: 'cold-result', coldWorkMs: performance.now() - start,
      randomForest: randomForestStatus, linear: linearStatus });
  } else if (event.data?.type === 'warm') {
    const start = performance.now();
    const forestAgain = forest.predict(features);
    const linearAgain = linearProbes.map(row => linear.predict(row));
    const linearRestoredAgain = linearProbes.map(row => linearRestored.predict(row));
    const warmPredictionsEqual = JSON.stringify(forestPredictions) === JSON.stringify(forestAgain) &&
      JSON.stringify(linearPredictions) === JSON.stringify(linearAgain) &&
      linearAgain.every((row, index) => Math.abs(row[0] - linearRestoredAgain[index][0]) <= 1e-12);
    self.postMessage({ type: 'warm-result', warmPredictMs: performance.now() - start,
      randomForest: randomForestStatus, linear: linearStatus, warmPredictionsEqual });
  }
});
