# Hosted execution policy

Warren approved the project-scoped hosted dependency/build/test exception on 30 November 2026 through Agent Inbox. Native authorization still applies. The workstation remains source-only: no local dependency installation/execution or self-hosted runner. Source inspection is inert; executable operations occur on standard disposable GitHub-hosted runners.

The first operation is manual-only .github/workflows/bootstrap.yml on the default branch of the authorized public repository. It uses a disposable standard ubuntu-24.04 GitHub-hosted runner, a 15 minute timeout, read-only contents authority, no repository-write/deployment secrets, and no persisted checkout credentials or dependency cache. It pins official actions by their verified full commit SHAs. No workstation dependencies or self-hosted runner are used.

The first bootstrap acquires Node 24.22.3 from official distribution through setup-node. Official Node release JSON records bundled npm 11.19.1. The preflight refuses other versions. There is no separate unpinned npm installation. npm resolves exact direct package declarations using package-lock-only, ignore-scripts and ignore-extension; audit/funding transmission is disabled. No npm ci, package imports, build, browser provisioning or scientific model execution occurs in this workflow.

Only package-lock.json and .bootstrap/proposal.json are returned as artifacts, retained for 14 days. The proposal contains source commit/workflow run identity, source manifest hashes, package lock hash, runner image, exact tools and per-package resolved identity/integrity/license metadata. The controller must verify the originating repository/ref/commit/run and artifact digest, then treat both files as inert JSON. It must compare manifest hashes, review resolved sources, licenses and lifecycle requirements, and commit the accepted lock as text. No commands supplied in artifacts are executed. A friendly artifact name alone is insufficient identity.

A bootstrap lock cannot count as compatibility evidence. Subsequent npm ci installation and imports/builds/tests require the recorded hosted exception and separate reviewed workflow stages. Keep hooks disabled by default; allow only exact reviewed package/version/integrity setup with documented need. An unapproved-hook fixture and manifest/lock mismatch test must fail at their intended boundaries before release. No unrestricted-script fallback is permitted.

The prepared .github/workflows/validate.yml uses ordinary pull_request, an empty top-level permission map and job-level contents:read. It grants no deploy authority and no secrets; PR output is diagnostic only. The prepared .github/workflows/release.yml is a manual default-branch workflow with a read-only trusted build, separate Pages deployment and separate read-only deployed verification. Every executable job remains disabled until HOSTED_EXECUTION_AUTHORIZED=true; a campaign deployment hold also blocks the trusted release. None of these workflows has been executed.

Only the deploy job receives pages:write and id-token:write, and it has exactly one pinned official Pages action, with no checkout, dependency installation or project-code execution. It depends on the successful current-run trusted build and its nonempty Pages artifact ID. The official deploy action selects the named artifact from the same workflow run; no cross-workflow handoff or fork-PR artifact is accepted. The build retains immutable evidence artifact ID/digest; the separate verifier receives expected repository, source commit, run/attempt, Pages artifact ID and evidence artifact ID/digest, plus the returned actual Pages URL. The future test:deployed implementation must verify these identities and actual browser behavior and retain deployed-evidence. A friendly artifact name alone is never sufficient provenance.

scripts/workflow-readiness.mjs refuses absent commands, obvious success placeholders, uncommitted locks and mismatched pinned tools before dependency installation. The currently absent application checks deliberately fail readiness; no placeholder application or release result is passed. release:verify must implement the production inventory, release identity, license/data/model notices, MIME-sensitive output and size/secret checks. The source-only workflow-policy tests check explicit event/ref/permission and artifact boundaries; they do not establish GitHub syntax acceptance, remote execution or scientific correctness.

These initial workflows target R0 integration acceptance. They require real generated-contract, type, core/runtime/example, browser, build and bundle checks before deployment, plus release verification and autonomy evidence. Scientific data/model/application validation commands must be added as those dependency-ordered R1/R2 implementations land, and are mandatory before their corresponding release gates. They are not falsely passed or required before R0 exists, which would create a dependency cycle. Final research campaign acceptance remains separate from a CI/browser pass.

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

Action pins and exact nested calls are configuration-reviewed in action-pins.json. The full-SHA fallback is used; no invented action lockfile. This does not claim a complete audit of bundled internal dependencies. Initial hosted lock run46529504245 has succeeded using Node24.22.3/npm11.19.1 on ubuntu24 image20261122.23.1. Actual application compatibility and deployment remain unproven.

The reviewed upload-pages-artifact composite uses immutable upload-artifact ea165f8d65b6e75b540449e92b4886f43607fa02 (node20). It dereferences links during tar creation; the release inventory must independently reject symlinks/hardlinks before upload. deploy-pages exposes page_url only, so deployment identity must be captured from actual Pages/run receipts, not a nonexistent action output.
