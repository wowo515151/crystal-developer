import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizePublicBuildFailure, publicBuildFailureAnnotation } from '../scripts/report-public-build-failure.mjs';

test('failure summary forwards fixed categories only', () => {
  const summary = summarizePublicBuildFailure({ phase: 'production-build', error: { name: 'AssertionError',
    code: 'ERR_ASSERTION', message: 'private text' }, checks: [{ name: 'single-production-build' }] });
  assert.deepEqual(summary, { phase: 'production-build', errorCode: 'ERR_ASSERTION',
    errorName: 'AssertionError', lastPassedCheck: 'single-production-build' });
  assert.deepEqual(summarizePublicBuildFailure({ phase: 'private text', error: { code: 'PRIVATE', name: 'PRIVATE' },
    checks: [{ name: 'private text' }] }), { phase: 'preflight-or-packaging', errorCode: 'OTHER',
    errorName: 'OTHER', lastPassedCheck: 'NONE_OR_OTHER' });
  assert.equal(publicBuildFailureAnnotation({ phase: '\n::error::private', error: { code: 'PRIVATE' } }),
    '::error title=Public build failure::phase=preflight-or-packaging code=OTHER name=OTHER last=NONE_OR_OTHER');
});
