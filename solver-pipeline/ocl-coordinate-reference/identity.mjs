import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const EXPECTED_REPOSITORY = 'wowo515151/crystal-developer';
export const EXPECTED_WORKFLOW_PATH = '.github/workflows/ocl-coordinate-reference-probe.yml';

export function assertProbeIdentity(env, event, actualHead) {
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.RUNNER_OS, 'Linux');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REPOSITORY, EXPECTED_REPOSITORY);
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(env.OCL_COORDINATE_PROBE_ENABLED, 'true');
  assert.ok(typeof env.RUNNER_TEMP === 'string' && path.isAbsolute(env.RUNNER_TEMP));
  assert.ok(event.inputs?.enable_probe === true || event.inputs?.enable_probe === 'true');
  const branch = event.repository?.default_branch;
  assert.ok(typeof branch === 'string' && /^[A-Za-z0-9._/-]{1,120}$/u.test(branch));
  assert.equal(env.GITHUB_REF, `refs/heads/${branch}`);
  assert.equal(env.GITHUB_WORKFLOW_REF, `${EXPECTED_REPOSITORY}/${EXPECTED_WORKFLOW_PATH}@refs/heads/${branch}`);
  assert.match(env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  assert.equal(env.EXPECTED_SOURCE_COMMIT, env.GITHUB_SHA);
  assert.equal(actualHead, env.GITHUB_SHA, 'checked-out source must match workflow commit');
  assert.match(env.GITHUB_RUN_ID || '', /^\d+$/u);
  assert.match(env.GITHUB_RUN_ATTEMPT || '', /^\d+$/u);
  return Object.freeze({ repository: EXPECTED_REPOSITORY, branch, commit: env.GITHUB_SHA,
    workflowRef: env.GITHUB_WORKFLOW_REF, runId: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT });
}

export function readProbeIdentity(env = process.env) {
  assert.ok(typeof env.GITHUB_EVENT_PATH === 'string' && env.GITHUB_EVENT_PATH.length > 0);
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const actualHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().toLowerCase();
  return assertProbeIdentity(env, event, actualHead);
}
