import assert from 'node:assert/strict';
import test from 'node:test';
import ownedTestFailureReporter, { OWNED_TEST_FAILURE_LIMITS } from '../scripts/owned-test-failure-reporter.mjs';

async function render(events) {
  const output = [];
  for await (const chunk of ownedTestFailureReporter(events)) output.push(chunk);
  return output.join('');
}

function failure(entryFile, testNumber, message = 'SYNTHETIC_PRIVATE_MESSAGE', stack = 'SYNTHETIC_PRIVATE_STACK') {
  return { type: 'test:fail', data: { entryFile, testNumber, error: { message, stack } } };
}

test('annotations expose only approved file, index, category and fixed title', async () => {
  const file = 'tests/first-party-linear-rigid-rotor-integration.test.mjs';
  const output = await render([failure(file, 7, 'PRIVATE_ASSERTION_TEXT', 'PRIVATE_STACK_TEXT')]);
  assert.match(output, /::error file=tests\/first-party-linear-rigid-rotor-integration\.test\.mjs,title=OWNED_TEST_FAILURE::OWNED_TEST_FAILURE file=tests\/first-party-linear-rigid-rotor-integration\.test\.mjs test-index=7/u);
  assert.match(output, /OWNED_TEST_FAILURE_SUMMARY failures_seen=1/u);
  for (const secret of ['PRIVATE_ASSERTION_TEXT', 'PRIVATE_STACK_TEXT', 'SYNTHETIC_PRIVATE_MESSAGE', 'SYNTHETIC_PRIVATE_STACK']) {
    assert.equal(output.includes(secret), false);
  }
});

test('unknown paths and invalid indices are reduced to fixed safe labels', async () => {
  const output = await render([failure('tests/private-inputs/hidden.test.mjs', Number.NaN)]);
  assert.match(output, /::error title=OWNED_TEST_FAILURE::OWNED_TEST_FAILURE file=UNKNOWN_OWNED_TEST_FILE test-index=unavailable/u);
  assert.equal(output.includes('private-inputs'), false);
  assert.equal(output.includes('hidden.test.mjs'), false);
});

test('allowlist includes held-suite files, Molstar tests, and the reporter self-test', async () => {
  const expected = [
    'tests/first-party-linear-rigid-rotor.test.mjs',
    'tests/first-party-linear-rigid-rotor-integration.test.mjs',
    'tests/first-party-cell-reciprocal-plane-geometry.test.mjs',
    'tests/first-party-cell-reciprocal-plane-integration.test.mjs',
    'tests/first-party-fractional-phase-sum.test.mjs',
    'tests/first-party-fractional-phase-sum-integration.test.mjs',
    'tests/first-party-fractional-phase-sum-checker-predicate.test.mjs',
    'tests/first-party-coulomb-matrix-spectrum.test.mjs',
    'tests/owned-test-failure-reporter.test.mjs',
    'tests/nmajs-mode-view.test.mjs',
    'tests/molstar-tmalign-contract.test.mjs',
    'tests/molstar-tmalign-adapter.test.mjs',
    'tests/molstar-tmalign-release-wiring.test.mjs',
  ];
  for (const [index, file] of expected.entries()) {
    const output = await render([failure(file, index + 1)]);
    assert.match(output, new RegExp(`file=${file.replaceAll('.', '\\.')} test-index=${index + 1}`, 'u'));
  }
  assert.equal(OWNED_TEST_FAILURE_LIMITS.maxFailureAnnotations, 32);
});

test('annotation count remains bounded and summary records truncation', async () => {
  const events = Array.from({ length: 35 }, (_, index) => failure('tests/first-party-coulomb-matrix-spectrum.test.mjs', index + 1));
  const output = await render(events);
  assert.equal((output.match(/::error /gu) ?? []).length, 32);
  assert.match(output, /OWNED_TEST_FAILURE_SUMMARY failures_seen=35 failure_count_capped=false annotations=32 annotations_truncated=true annotation_cap=32/u);
  assert.equal(output.includes('PRIVATE_ASSERTION_TEXT'), false);
});

test('failure categories use only fixed labels and never evaluate error accessors', async () => {
  const file = 'tests/owned-test-failure-reporter.test.mjs';
  const renderError = error => render([{ type: 'test:fail', data: { entryFile: file,
    testNumber: 9, details: { error } } }]);
  let accessed = false;
  const accessor = { get code() { accessed = true; return 'ERR_ASSERTION'; } };
  for (const [error, expected] of [
    [{ cause: { code: 'ERR_ASSERTION', message: 'PRIVATE' } }, 'assertion'],
    [{ failureType: 'testTimeoutFailure' }, 'deadline'],
    [{ cause: new TypeError('PRIVATE') }, 'type'],
    [{ code: 'ENOENT' }, 'missing-file'],
    [{ code: 'ERR_MODULE_NOT_FOUND' }, 'missing-module'],
    [{ failureType: 'unhandledRejection' }, 'unhandled-rejection'],
    [{ failureType: 'uncaughtException' }, 'uncaught-exception'],
    [{ failureType: 'cancelledByParent' }, 'cancelled'],
    [new RangeError('PRIVATE'), 'range'],
    [{ cause: accessor }, 'unclassified'],
    [{ code: 'PRIVATE\n::error::private', failureType: 'PRIVATE' }, 'unclassified'],
  ]) {
    const output = await renderError(error);
    assert.ok(output.includes('test-index=9 category=' + expected + '\n'));
    assert.equal((output.match(/::error /gu) ?? []).length, 1);
    assert.doesNotMatch(output, /private/iu);
  }
  assert.equal(accessed, false);
});
