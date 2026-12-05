export const EXPECTED_UPSTREAM_COMMIT = 'aad6fc7525488242b0665a7e0c5df019a1810b02';
export const EXPECTED_PROJECT_REPOSITORY = 'wowo515151/crystal-developer';

export function assertHostedTrialIdentity(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted') throw new Error('host_identity_rejected');
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw new Error('event_identity_rejected');
  if (env.GITHUB_REPOSITORY !== EXPECTED_PROJECT_REPOSITORY) throw new Error('repository_identity_rejected');
  if (!env.DEFAULT_BRANCH || env.GITHUB_REF !== `refs/heads/${env.DEFAULT_BRANCH}`) throw new Error('branch_identity_rejected');
  if (env.HOSTED_EXECUTION_AUTHORIZED !== 'true') throw new Error('hosted_authorization_rejected');
  if (!/^[0-9a-f]{40}$/u.test(env.GITHUB_SHA || '') || env.EXPECTED_SOURCE_COMMIT !== env.GITHUB_SHA) throw new Error('project_commit_identity_rejected');
  if (env.EXPECTED_UPSTREAM_COMMIT !== EXPECTED_UPSTREAM_COMMIT) throw new Error('upstream_commit_identity_rejected');
  if (env.BROWSER_CHANNEL !== 'chrome') throw new Error('browser_channel_identity_rejected');
  return true;
}
