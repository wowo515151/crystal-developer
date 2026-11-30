# Hosted execution proposal

This is a prepared implementation, not permission to execute it. Current Warren instructions prohibit acquiring executable code or acquiring source to compile/run. The earlier draft's standing hosted authorization does not silently override them. Record the specific Agent Inbox exception before enabling the repository variable HOSTED_EXECUTION_AUTHORIZED=true. Native restrictions still apply.

The first operation is manual-only .github/workflows/bootstrap.yml on the default branch of the authorized public repository. It uses a disposable standard ubuntu-24.04 GitHub-hosted runner, a 15 minute timeout, read-only contents authority, no repository-write/deployment secrets, and no persisted checkout credentials or dependency cache. It pins official actions by their verified full commit SHAs. No workstation dependencies or self-hosted runner are used.

The first bootstrap acquires Node 24.22.3 from official distribution through setup-node. Official Node release JSON records bundled npm 11.19.1. The preflight refuses other versions. There is no separate unpinned npm installation. npm resolves exact direct package declarations using package-lock-only, ignore-scripts and ignore-extension; audit/funding transmission is disabled. No npm ci, package imports, build, browser provisioning or scientific model execution occurs in this workflow.

Only package-lock.json and .bootstrap/proposal.json are returned as artifacts, retained for 14 days. The proposal contains source commit/workflow run identity, source manifest hashes, package lock hash, runner image, exact tools and per-package resolved identity/integrity/license metadata. The controller must verify the originating repository/ref/commit/run and artifact digest, then treat both files as inert JSON. It must compare manifest hashes, review resolved sources, licenses and lifecycle requirements, and commit the accepted lock as text. No commands supplied in artifacts are executed. A friendly artifact name alone is insufficient identity.

A bootstrap lock cannot count as compatibility evidence. Subsequent npm ci installation and imports/builds/tests require the recorded hosted exception and separate reviewed workflow stages. Keep hooks disabled by default; allow only exact reviewed package/version/integrity setup with documented need. An unapproved-hook fixture and manifest/lock mismatch test must fail at their intended boundaries before release. No unrestricted-script fallback is permitted.

PR validation has only contents:read and no deploy authority; use ordinary pull_request, never privileged PR-head execution. The trusted default-branch build installs and tests without write secrets. A separate Pages job, dependent on the successful tested artifact, alone receives pages:write and id-token:write; it runs no dependency/build/research code. A separate read-only deployed verification job checks actual URL/release identity. These later jobs are still to be implemented and executed; this bootstrap does not pass CD-003 in full.

Proposed JavaScript compiler pair: monaco-editor 0.58.0 and typescript 5.9.3. Official npm metadata for Monaco 0.58.0 declares a ^5.9.3 build dependency. This is selection evidence only; inspect the installed Monaco worker's exact compiler version and run semantic diagnostic/emission parity in CD-006. Do not substitute latest TypeScript 7.0.2 merely because its tag is newest. The browser worker needs the JavaScript Compiler API.

First-party dependencies retain MIT application licensing; this does not relicense dependency code, data or model weights. Metadata license names are provisional inventory, not a shipped-license audit. Preserve installed license/NOTICE files and generate a shipped-component inventory before release.

Sources verified as documentation/JSON only on 30 November 2026:
- https://nodejs.org/dist/index.json (24.22.3, npm 11.19.1)
- https://registry.npmjs.org/monaco-editor/0.58.0
- https://registry.npmjs.org/typescript/5.9.3
- https://docs.npmjs.com/cli/v11/commands/npm-ci/
- https://docs.github.com/en/actions/reference/security/secure-use
- https://docs.github.com/en/actions/concepts/security/workflow-dependency-lockfiles
- https://github.com/actions/setup-node
- https://github.com/actions/upload-artifact

Action pins are recorded in action-pins.json. Adoption uses the documented full-SHA fallback, with action definitions reviewed for transitive actions; no invented lockfile format is used. Actual runner ImageOS/ImageVersion and tools are captured by the hosted operation. A source review cannot establish that remote installation/build/tests passed.
