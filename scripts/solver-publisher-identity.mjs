import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { isPublicProfileVerification } from './public-profile-verification-identity.mjs';

const REPOSITORY = 'wowo515151/crystal-developer';
const WORKFLOW_PATH = '.github/workflows/dataviewer-pages.yml';

export function assertPublisherHeadCommit(expectedCommit, actualHead) {
  assert.match(expectedCommit || '', /^[a-f0-9]{40}$/u);
  assert.match(actualHead || '', /^[a-f0-9]{40}$/u);
  assert.equal(actualHead, expectedCommit, 'checked-out Git HEAD must match the workflow source commit before runtime acquisition');
  return actualHead;
}

export function assertDataViewerPublisherIdentity(env = process.env) {
  assertHostedEnvironment(env);
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY);
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.ok(typeof env.RUNNER_TEMP === 'string' && env.RUNNER_TEMP.trim().length > 0 && path.isAbsolute(env.RUNNER_TEMP),
    'RUNNER_TEMP must be a nonempty absolute hosted-runner path');
  const eventPath = env.GITHUB_EVENT_PATH;
  assert.ok(typeof eventPath === 'string' && eventPath.length > 0);
  const event = JSON.parse(readFileSync(eventPath, 'utf8'));
  const branch = event.repository?.default_branch;
  assert.ok(typeof branch === 'string' && /^[A-Za-z0-9._/-]{1,120}$/u.test(branch));
  assert.equal(env.GITHUB_REF, `refs/heads/${branch}`);
  assert.ok(env.GITHUB_WORKFLOW_REF === `${REPOSITORY}/${WORKFLOW_PATH}@refs/heads/${branch}`
    || isPublicProfileVerification(env), 'exact Pages or separately admitted public verification workflow required');
  assert.match(env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  assert.equal(env.EXPECTED_SOURCE_COMMIT, env.GITHUB_SHA);
  const actualHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().toLowerCase();
  assertPublisherHeadCommit(env.GITHUB_SHA, actualHead);
  assert.match(env.GITHUB_RUN_ID || '', /^\d+$/u);
  assert.match(env.GITHUB_RUN_ATTEMPT || '', /^\d+$/u);
  return Object.freeze({ repository: REPOSITORY, branch, commit: env.GITHUB_SHA, runId: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT });
}
