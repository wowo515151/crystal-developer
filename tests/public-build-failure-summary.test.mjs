import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizePublicBuildFailure } from '../scripts/report-public-build-failure.mjs';

test('failure summary forwards fixed categories only', () => {
  const summary = summarizePublicBuildFailure({ phase: 'production-build', error: { name: 'AssertionError',
    code: 'ERR_ASSERTION', message: 'private text' }, checks: [{ name: 'single-production-build' }] });
  assert.deepEqual(summary, { phase: 'production-build', errorCode: 'ERR_ASSERTION',
    errorName: 'AssertionError', lastPassedCheck: 'single-production-build' });
  assert.deepEqual(summarizePublicBuildFailure({ phase: 'private text', error: { code: 'PRIVATE', name: 'PRIVATE' },
    checks: [{ name: 'private text' }] }), { phase: 'preflight-or-packaging', errorCode: 'OTHER',
    errorName: 'OTHER', lastPassedCheck: 'NONE_OR_OTHER' });
});
