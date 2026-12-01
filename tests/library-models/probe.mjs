import assert from 'node:assert/strict';
import { RandomForestRegression } from 'ml-random-forest';
import MLR from 'ml-regression-multivariate-linear';

const x = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 1, 0],
  [1, 0, 1],
  [0, 1, 1],
  [2, 1, 1]
];
const y = [1, 3, 4, 5, 6, 7, 8, 12];
const yMatrix = y.map(value => [value]);
const options = { seed: 3, maxFeatures: 2, replacement: false, nEstimators: 200 };

function predictionSummary(value, expectedRows, expectedColumns = null) {
  const rows = Array.isArray(value) ? value : [];
  const matrix = rows.length > 0 && Array.isArray(rows[0]);
  const shapeValid = rows.length === expectedRows && (expectedColumns === null
    ? !matrix
    : matrix && rows.every(row => row.length === expectedColumns));
  const numbers = matrix ? rows.flat() : rows;
  return {
    rowCount: rows.length,
    expectedRows,
    outputColumns: matrix && rows.length ? rows[0].length : (matrix ? 0 : 1),
    expectedColumns,
    shapeValid,
    allFiniteNumbers: shapeValid && numbers.every(Number.isFinite)
  };
}

function malformedOutcome(run) {
  try {
    const result = run();
    return {
      outcome: 'returned',
      outputKind: Array.isArray(result) ? 'array' : result === null ? 'null' : typeof result,
      outputCount: Array.isArray(result) ? result.length : null
    };
  } catch (error) {
    return {
      outcome: 'threw',
      errorName: typeof error?.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name) ? error.name : 'Error'
    };
  }
}

const rf = new RandomForestRegression(options);
rf.train(x, y);
const rfPredictions = rf.predict(x);
const rfModel = rf.toJSON();
const restoredRF = RandomForestRegression.load(rfModel);
const restoredPredictions = restoredRF.predict(x);
const repeatedRF = new RandomForestRegression(options);
repeatedRF.train(x, y);
const repeatedPredictions = repeatedRF.predict(x);

const linear = new MLR(x, yMatrix, { intercept: true, statistics: false });
const linearPredictions = x.map(row => linear.predict(row));
const rfSummary = predictionSummary(rfPredictions, x.length);
const linearSummary = predictionSummary(linearPredictions, x.length, 1);
const oneColumnOutputMatrixAccepted = Array.isArray(linearPredictions) &&
  linearPredictions.every(row => Array.isArray(row) && row.length === 1);
const jsonRoundTripPredictionsEqual = JSON.stringify(rfPredictions) === JSON.stringify(restoredPredictions);
const explicitSeedRepeatPredictionsEqual = JSON.stringify(rfPredictions) === JSON.stringify(repeatedPredictions);
const checksPassed = rfSummary.shapeValid && rfSummary.allFiniteNumbers &&
  jsonRoundTripPredictionsEqual && explicitSeedRepeatPredictionsEqual &&
  linearSummary.shapeValid && linearSummary.allFiniteNumbers && oneColumnOutputMatrixAccepted;

const result = {
  schema: 1,
  kind: 'synthetic-model-library-api-probe',
  state: checksPassed ? 'api-checks-passed' : 'api-checks-failed',
  fixture: { rows: x.length, featureCount: x[0].length, targetCount: 1, scientificData: false },
  randomForest: {
    state: 'regression-api-observed',
    optionNames: Object.keys(options).sort(),
    predictions: rfSummary,
    jsonRoundTripPredictionsEqual,
    explicitSeedRepeatPredictionsEqual,
    malformedInput: malformedOutcome(() => rf.predict([[]])),
    oobMethodCalled: false
  },
  linear: {
    state: 'multivariate-linear-api-observed',
    options: { intercept: true, statistics: false },
    oneColumnOutputMatrixAccepted,
    predictions: linearSummary,
    malformedInput: malformedOutcome(() => linear.predict([])),
    persistenceApiTested: false
  },
  limitations: [
    'Synthetic API compatibility only; the fixture is not scientific data and makes no accuracy or model acceptance claim.',
    'The single-column MLR output matrix is an explicitly tested API edge; official README example shows multiple output columns.',
    'This Node API smoke probe does not establish browser bundling, three-browser behavior, or measured load cost.'
  ]
};

process.stdout.write(JSON.stringify(result));
