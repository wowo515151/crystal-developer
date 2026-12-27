import test from 'node:test';
import assert from 'node:assert/strict';
import { validateChainBFailureAttempt } from '../packages/chains/src/chain-b-failure-integrity.mjs';

const preparation = {
  version: 'ocl-neighbours-source-index@1',
  sourceToCurrent: [0],
  currentToPrepared: [0],
  sourceToPrepared: [0],
};
const initial = {
  preparation,
  initialCoordinates: [[0, 0, 0]],
  initialSourceToNative: [0],
};
const energyChecked = { ...initial, energyRecheck: -1, energyDifference: 0 };
const failure = (status, statusCode, minimizerReturnCode, generated = initial, mappingRejection = null) =>
  ({ seed: 1, status, statusCode, minimizerReturnCode, mappingRejection, generated });

test('accepts the maintained producer failure shapes without running a solver', () => {
  const produced = [
    failure('conformer-unavailable', 2, null, null),
    failure('minimization-did-not-converge', 3, 5),
    failure('nonfinite-initial-energy', 4, null),
    failure('nonfinite-minimized-energy', 5, 0),
    failure('runtime-error', 6, null, null, 'generated:source-identity-or-energy-not-preserved'),
    failure('runtime-error', 6, null, initial, 'field-created:source-identity-or-energy-not-preserved'),
    failure('runtime-error', 6, 0, energyChecked, 'minimized:source-identity-or-energy-not-preserved'),
    failure('runtime-error', 6, null, initial),
    failure('nonfinite-energy-change', 7, 0),
  ];
  for (const attempt of produced) assert.doesNotThrow(() => validateChainBFailureAttempt(attempt, 1), attempt.status);
});

test('rejects reopened failures whose code, return value, or stage evidence contradicts the producer', () => {
  const inconsistent = [
    failure('minimization-did-not-converge', 3, 0),
    failure('minimization-did-not-converge', 3, 5, null),
    failure('nonfinite-initial-energy', 4, 0),
    failure('nonfinite-minimized-energy', 5, null),
    failure('runtime-error', 6, null, null, 'field-created:source-identity-or-energy-not-preserved'),
    failure('runtime-error', 6, null, initial, 'generated:source-identity-or-energy-not-preserved'),
    failure('runtime-error', 6, 0, null),
    failure('runtime-error', 6, 5),
    failure('runtime-error', 6, 0, energyChecked),
    failure('nonfinite-energy-change', 7, 0, energyChecked),
  ];
  for (const attempt of inconsistent) assert.throws(() => validateChainBFailureAttempt(attempt, 1), /Invalid captured Chain B failure evidence/);
});

test('rejects malformed generated evidence before reading stage fields', () => {
  assert.throws(() => validateChainBFailureAttempt(failure('runtime-error', 6, null, []), 1),
    /Invalid captured Chain B failure evidence/);
});
