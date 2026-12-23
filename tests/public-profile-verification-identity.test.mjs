import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicProfileVerification } from '../scripts/public-profile-verification-identity.mjs';

test('public verification requires the exact hosted workflow, profile and source identity', () => {
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'wowo515151/crystal-developer',
    GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: 'wowo515151/crystal-developer/.github/workflows/dataviewer-public-full-verify.yml@refs/heads/main',
    PUBLIC_PROFILE_VERIFY: 'true', DATAVIEWER_PUBLIC_RIGHTS_PROFILE: 'al-only-v1',
    HOSTED_EXECUTION_AUTHORIZED: 'true', GITHUB_SHA: 'a'.repeat(40), EXPECTED_SOURCE_COMMIT: 'a'.repeat(40) };
  assert.equal(isPublicProfileVerification(env), true);
  for (const [key, value] of Object.entries({ GITHUB_WORKFLOW_REF: 'other', EXPECTED_SOURCE_COMMIT: 'b'.repeat(40),
    RUNNER_ENVIRONMENT: 'self-hosted', PUBLIC_PROFILE_VERIFY: 'false', CAMPAIGN_DEPLOYMENT_HOLD: 'true',
    DATAVIEWER_PUBLIC_RIGHTS_PROFILE: 'other', HOSTED_EXECUTION_AUTHORIZED: 'false' })) {
    assert.equal(isPublicProfileVerification({ ...env, [key]: value }), false, key);
  }
});
