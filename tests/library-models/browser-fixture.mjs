import { RandomForestRegression } from 'ml-random-forest';
import MLR from 'ml-regression-multivariate-linear';

const features = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1],
  [1, 1, 0], [1, 0, 1], [0, 1, 1], [2, 1, 1]
];
const target = [1, 3, 4, 5, 6, 7, 8, 12];
const forest = new RandomForestRegression({ seed: 3, maxFeatures: 2, replacement: false, nEstimators: 200 });
forest.train(features, target);
const forestValues = forest.predict(features);
const restoredForest = RandomForestRegression.load(forest.toJSON());
const restoredValues = restoredForest.predict(features);

const linear = new MLR(features, target.map(value => [value]), { intercept: true, statistics: false });
const linearValues = features.map(row => linear.predict(row));
const result = {
  schema: 1,
  kind: 'synthetic-browser-library-api-probe',
  state: 'passed',
  featureCount: features[0].length,
  rowCount: features.length,
  targetCount: 1,
  scientificData: false,
  randomForest: {
    predictionShapeValid: Array.isArray(forestValues) && forestValues.length === features.length,
    outputsFinite: Array.isArray(forestValues) && forestValues.every(Number.isFinite),
    jsonRoundTripEqual: JSON.stringify(forestValues) === JSON.stringify(restoredValues)
  },
  linear: {
    predictionShapeValid: Array.isArray(linearValues) && linearValues.length === features.length && linearValues.every(Array.isArray),
    outputsFinite: Array.isArray(linearValues) && linearValues.every(row => row.length === 1 && row.every(Number.isFinite))
  },
  oobMethodCalled: false
};
if (!result.randomForest.predictionShapeValid || !result.randomForest.outputsFinite ||
    !result.linear.predictionShapeValid || !result.linear.outputsFinite) result.state = 'failed';
const element = document.getElementById('result');
element.dataset.state = result.state;
element.textContent = JSON.stringify(result);
window.__modelLibraryProbe = result;
