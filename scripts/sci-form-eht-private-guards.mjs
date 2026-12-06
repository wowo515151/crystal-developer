export const EXPECTED_PROJECT_REPOSITORY = 'wowo515151/crystal-developer';
export const EXPECTED_WORKFLOW_REF = 'wowo515151/crystal-developer/.github/workflows/sci-form-eht-private-trial.yml@refs/heads/main';
export const EXPECTED_UPSTREAM_COMMIT = '3088b479680b0a7802a3f6883936052c08771470';

export function assertHostedTrialIdentity(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted' || env.RUNNER_OS !== 'Linux') throw new Error('host_identity_rejected');
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw new Error('event_identity_rejected');
  if (env.GITHUB_REPOSITORY !== EXPECTED_PROJECT_REPOSITORY) throw new Error('repository_identity_rejected');
  if (env.DEFAULT_BRANCH !== 'main' || env.GITHUB_REF !== 'refs/heads/main') throw new Error('branch_identity_rejected');
  if (env.GITHUB_WORKFLOW_REF !== EXPECTED_WORKFLOW_REF) throw new Error('workflow_identity_rejected');
  if (env.HOSTED_EXECUTION_AUTHORIZED !== 'true') throw new Error('hosted_authorization_rejected');
  if (!/^[0-9a-f]{40}$/u.test(env.GITHUB_SHA || '') || env.EXPECTED_SOURCE_COMMIT !== env.GITHUB_SHA) throw new Error('project_commit_identity_rejected');
  if (env.EXPECTED_UPSTREAM_COMMIT !== EXPECTED_UPSTREAM_COMMIT) throw new Error('upstream_commit_identity_rejected');
  if (!/^\d+$/u.test(env.GITHUB_RUN_ID || '') || !/^\d+$/u.test(env.GITHUB_RUN_ATTEMPT || '')) throw new Error('run_identity_rejected');
  if (env.BROWSER_CHANNEL !== 'chrome') throw new Error('browser_channel_identity_rejected');
  return true;
}

export function assertStageReceiptIdentity(stageProject, env) {
  const expected = {
    repository: env.GITHUB_REPOSITORY,
    projectCommit: env.GITHUB_SHA,
    runId: env.GITHUB_RUN_ID,
    runAttempt: env.GITHUB_RUN_ATTEMPT,
  };
  if (!stageProject || Object.keys(stageProject).length !== Object.keys(expected).length ||
      Object.entries(expected).some(([key, value]) => stageProject[key] !== value)) {
    throw new Error('stage_receipt_run_identity_mismatch');
  }
  return true;
}
