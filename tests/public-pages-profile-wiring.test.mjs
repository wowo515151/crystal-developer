import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPublicPagesProfileCheck } from '../scripts/public-profile-verification-identity.mjs';

test('Pages profile checks require the exact hosted release identity', () => {
  const env = {
    GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'wowo515151/crystal-developer',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_WORKFLOW_REF: 'wowo515151/crystal-developer/.github/workflows/dataviewer-pages.yml@refs/heads/main',
    PUBLIC_PROFILE_RELEASE_CHECK: 'true', DATAVIEWER_PUBLIC_RIGHTS_PROFILE: 'al-only-v1',
    HOSTED_EXECUTION_AUTHORIZED: 'true', GITHUB_SHA: 'a'.repeat(40), EXPECTED_SOURCE_COMMIT: 'a'.repeat(40),
  };
  assert.equal(isPublicPagesProfileCheck(env), true);
  for (const [key, value] of Object.entries({
    GITHUB_WORKFLOW_REF: 'other', EXPECTED_SOURCE_COMMIT: 'b'.repeat(40),
    RUNNER_ENVIRONMENT: 'self-hosted', PUBLIC_PROFILE_RELEASE_CHECK: 'false',
    CAMPAIGN_DEPLOYMENT_HOLD: 'true', DATAVIEWER_PUBLIC_RIGHTS_PROFILE: 'other',
    HOSTED_EXECUTION_AUTHORIZED: 'false',
  })) assert.equal(isPublicPagesProfileCheck({ ...env, [key]: value }), false, key);
});

test('normal Pages wires the reviewed profile and checks both artifact and published origin', () => {
  const workflow = readFileSync(new URL('../.github/workflows/dataviewer-pages.yml', import.meta.url), 'utf8');
  const checker = readFileSync(new URL('../scripts/check-public-full-profile-browser.mjs', import.meta.url), 'utf8');
  assert.equal((workflow.match(/node scripts\/check-public-full-profile-browser\.mjs/gu) || []).length, 2);
  assert.match(workflow, /DATAVIEWER_PUBLIC_RIGHTS_PROFILE: al-only-v1/u);
  assert.match(workflow, /EXPECTED_SITE_INVENTORY_SHA256:/u);
  assert.match(workflow, /EXPECTED_ORBITAL_LIBRARY_SHA256:/u);
  assert.match(checker, /file\.sha256, file\.bytes \+ 1/u);
  assert.match(checker, /EXPECTED_SITE_RELEASE_SHA256/u);
  assert.match(checker, /EXPECTED_ORBITAL_LIBRARY_SHA256/u);
  assert.match(checker, /assert\.deepEqual\(fields, \[\]\)/u);
});
