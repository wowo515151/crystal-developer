// Separate read-only verification identity. It never authorizes a Pages release.
export function isPublicProfileVerification(env) {
  return env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.RUNNER_OS === 'Linux' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/dataviewer-public-full-verify.yml@refs/heads/main'
    && env.PUBLIC_PROFILE_VERIFY === 'true' && env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE === 'al-only-v1'
    && env.HOSTED_EXECUTION_AUTHORIZED === 'true' && env.CAMPAIGN_DEPLOYMENT_HOLD !== 'true'
    && /^[a-f0-9]{40}$/u.test(env.GITHUB_SHA ?? '') && env.EXPECTED_SOURCE_COMMIT === env.GITHUB_SHA;
}

// The release check runs only under the real Pages workflow with its own
// explicit profile. It does not authorize a dispatch or change any variable.
export function isPublicPagesProfileCheck(env) {
  return env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.RUNNER_OS === 'Linux' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/dataviewer-pages.yml@refs/heads/main'
    && env.PUBLIC_PROFILE_RELEASE_CHECK === 'true' && env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE === 'al-only-v1'
    && env.HOSTED_EXECUTION_AUTHORIZED === 'true' && env.CAMPAIGN_DEPLOYMENT_HOLD !== 'true'
    && /^[a-f0-9]{40}$/u.test(env.GITHUB_SHA ?? '') && env.EXPECTED_SOURCE_COMMIT === env.GITHUB_SHA;
}
