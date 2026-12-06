import assert from 'node:assert/strict';
import test from 'node:test';
import { assertProbeIdentity, EXPECTED_REPOSITORY, EXPECTED_WORKFLOW_PATH } from './identity.mjs';

const commit = 'a'.repeat(40);
const env = () => ({
  GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: EXPECTED_REPOSITORY,
  HOSTED_EXECUTION_AUTHORIZED: 'true', OCL_COORDINATE_PROBE_ENABLED: 'true',
  RUNNER_TEMP: '/tmp/hosted-runner', GITHUB_REF: 'refs/heads/main',
  GITHUB_WORKFLOW_REF: `${EXPECTED_REPOSITORY}/${EXPECTED_WORKFLOW_PATH}@refs/heads/main`,
  GITHUB_SHA: commit, EXPECTED_SOURCE_COMMIT: commit, GITHUB_RUN_ID: '123456', GITHUB_RUN_ATTEMPT: '1',
});
const event = () => ({ inputs: { enable_probe: 'true' }, repository: { default_branch: 'main' } });

test('accepts only the exact hosted manual probe identity', () => {
  assert.equal(assertProbeIdentity(env(), event(), commit).commit, commit);
});

test('rejects when the workflow input is disabled', () => {
  const e = event(); e.inputs.enable_probe = 'false';
  assert.throws(() => assertProbeIdentity(env(), e, commit));
});

test('rejects wrong repository, workflow, commit, or runner class', () => {
  for (const [key, value] of [
    ['GITHUB_REPOSITORY', 'other/project'],
    ['GITHUB_WORKFLOW_REF', 'other/project/.github/workflows/other.yml@refs/heads/main'],
    ['EXPECTED_SOURCE_COMMIT', 'b'.repeat(40)],
    ['RUNNER_ENVIRONMENT', 'self-hosted'],
  ]) {
    const e = env(); e[key] = value;
    assert.throws(() => assertProbeIdentity(e, event(), commit), key);
  }
});

test('rejects wrong workflow ref, run id, or run attempt', () => {
  for (const [key, value] of [
    ['GITHUB_REF', 'refs/heads/feature'],
    ['GITHUB_RUN_ID', 'abc'],
    ['GITHUB_RUN_ATTEMPT', '0/1'],
  ]) {
    const e = env(); e[key] = value;
    assert.throws(() => assertProbeIdentity(e, event(), commit), key);
  }
});
