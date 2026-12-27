import { canonical } from '../../imports/src/json.ts';
import { isPreparedSourceIndexReceipt } from './ocl-neighbour-preparation.ts';

const statusCodes = Object.freeze({
  'conformer-unavailable': 2,
  'minimization-did-not-converge': 3,
  'nonfinite-initial-energy': 4,
  'nonfinite-minimized-energy': 5,
  'runtime-error': 6,
  'nonfinite-energy-change': 7,
});
const rejectionStages = Object.freeze(['generated', 'field-created', 'minimized']);
const rejectionSuffix = ':source-identity-or-energy-not-preserved';

function check(ok) {
  if (!ok) throw Object.assign(Error('Invalid captured Chain B failure evidence.'), { code: 'VALIDATION_FAILED' });
}

function exact(value, keys) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

function map(value, count) {
  return Array.isArray(value) && value.length === count && new Set(value).size === count &&
    value.every(index => Number.isSafeInteger(index) && index >= 0 && index < count);
}

function xyz(value, count) {
  return Array.isArray(value) && value.length === count && value.every(point => Array.isArray(point) &&
    point.length === 3 && point.every(Number.isFinite));
}

/** Check only portable failed-attempt evidence; this function never runs a solver. */
export function validateChainBFailureAttempt(attempt, atomCount) {
  exact(attempt, ['seed', 'status', 'statusCode', 'minimizerReturnCode', 'mappingRejection', 'generated']);
  check(Object.hasOwn(statusCodes, attempt.status) && attempt.statusCode === statusCodes[attempt.status]);

  let stage = null;
  if (attempt.mappingRejection !== null) {
    const matched = rejectionStages.find(candidate => attempt.mappingRejection === candidate + rejectionSuffix);
    check(matched !== undefined);
    stage = matched;
  }

  const hasGenerated = attempt.generated !== null;
  let hasEnergyRecheck = false;
  if (hasGenerated) {
    const generated = attempt.generated;
    check(generated && typeof generated === 'object' && !Array.isArray(generated));
    const hasRecheck = Object.hasOwn(generated, 'energyRecheck');
    exact(generated, ['preparation', 'initialCoordinates', 'initialSourceToNative',
      ...(hasRecheck ? ['energyRecheck', 'energyDifference'] : [])]);
    check(isPreparedSourceIndexReceipt(generated.preparation, atomCount) &&
      xyz(generated.initialCoordinates, atomCount) && map(generated.initialSourceToNative, atomCount) &&
      canonical(generated.preparation.sourceToPrepared) === canonical(generated.initialSourceToNative) &&
      (!hasRecheck || (Number.isFinite(generated.energyRecheck) && Number.isFinite(generated.energyDifference) &&
        generated.energyDifference >= 0)));
    hasEnergyRecheck = hasRecheck;
  }

  switch (attempt.status) {
    case 'conformer-unavailable':
      check(attempt.minimizerReturnCode === null && stage === null && !hasGenerated);
      break;
    case 'minimization-did-not-converge':
      check(Number.isSafeInteger(attempt.minimizerReturnCode) && attempt.minimizerReturnCode !== 0 &&
        stage === null && hasGenerated && !hasEnergyRecheck);
      break;
    case 'nonfinite-initial-energy':
      check(attempt.minimizerReturnCode === null && stage === null && hasGenerated && !hasEnergyRecheck);
      break;
    case 'nonfinite-minimized-energy':
    case 'nonfinite-energy-change':
      check(attempt.minimizerReturnCode === 0 && stage === null && hasGenerated && !hasEnergyRecheck);
      break;
    case 'runtime-error':
      check((attempt.minimizerReturnCode === null || attempt.minimizerReturnCode === 0) &&
        (attempt.minimizerReturnCode === null || hasGenerated));
      if (stage === null) check(!hasEnergyRecheck);
      if (stage === 'generated') check(!hasGenerated && attempt.minimizerReturnCode === null);
      if (stage === 'field-created') check(hasGenerated && !hasEnergyRecheck && attempt.minimizerReturnCode === null);
      if (stage === 'minimized') check(hasGenerated && attempt.minimizerReturnCode === 0);
      break;
  }
}
