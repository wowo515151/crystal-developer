# Source-only operation

The workstation workflow uses Git, the existing Node runtime for first-party
source inspection, and the GitHub CLI for authorized remote operations. Keep
dependency installation, foreign executable/source acquisition, scientific
execution and test-browser provisioning off the workstation. Do not use a
self-hosted runner. Review the exact source, workflow, permissions and pins
before dispatch and obtain required native clearance. Preserve refusals and do
not reroute a held operation.

## Reviewed source change and hosted observation

1. Inspect `git status --short` and the diff. Stage only the reviewed paths,
   commit them with `git commit --only -- <paths>`, and use an ordinary push to
   the authorized repository. Preserve unrelated changes. Inspect hooks and
   configuration before operations that could invoke them.
2. For a profile-based consumer, use the maintained
   [dispatch preflight](hosted-dispatch-preflight.md) on the exact committed
   source. A failed member or workflow binding holds that dispatch. Refresh and
   review the profile before any new authorized attempt. The helper reads
   committed Git objects and does not dispatch or execute the consumer.
3. For an individually reviewed workflow, check the remote `main` SHA against
   the full reviewed commit. The hosted notice audit binds `expected_sha` to
   `GITHUB_SHA`, uses a standard hosted runner and read-only contents access,
   and checks the pinned OCL archive only on the runner. After reviewing the
   operation and obtaining required native clearance, the dispatch form is
   `gh workflow run owned-notice-audit.yml --repo wowo515151/crystal-developer --ref main -f expected_sha=<full-sha>`.
4. Read the returned run identity with `gh run view <run-id> --repo
   wowo515151/crystal-developer --json status,conclusion,headSha,jobs,url`.
   Verify the source, attempt, job and conclusion before retaining the
   sanitized inventory from the job log. A successful job is scoped to its
   actual check. Do not treat an artifact name as provenance.

The notice audit at `6952d221d5d10a9290f265e4157525e9ce75c85e` was pushed
to `main`; [run 51352565417](https://github.com/wowo515151/crystal-developer/actions/runs/51352565417)
and job `158651729179` succeeded on attempt 1. It verified the optional OCL
notices and selected Al field in an internal emitted build, with 377 files and
6,690,065 bytes. The receipt establishes no Pages deployment or solver
calculation. A separate current-HEAD dispatch preflight for the CID180 profile
failed with `Invalid committed member: apps/headless/src/workbench-orbital-source.ts`.
No CID180 dispatch followed that failed check. The reviewed historical
`candidate-proposals` source preflight passed at
`8f65d72424b01387f82d82ea242288dcf743a1b5`; it is not a current-source proof.

The scoped workstation observation found no root `node_modules`, `.venv`,
`venv`, `.playwright`, `playwright-report`, or provisioned OCL module/receipt.
The root lockfile and `.npmrc` exist. No active non-sample default Git hook
was observed and no hooks path override was reported. These are point-in-time
checks of the named paths. The operation used source inspection, syntax checks,
Git and GitHub CLI. It did not install packages, run package hooks, execute a
solver or scientific tool, provision a browser, or use a self-hosted runner.
This does not establish the workstation's complete history or global state.

## Pages and rollback review

The earlier source-only observation did not dispatch Pages or change the
campaign hold. Its no-dispatch statement describes that operation. The release
workflows retain the guard `vars.CAMPAIGN_DEPLOYMENT_HOLD != 'true'` alongside
hosted authorization, default-branch and successful-build/artifact requirements.
Do not change flags or dispatch a publisher to test the hold. The
[release packaging](release-packaging.md) and [Pages readiness](pages-readiness.md)
documents describe release identity and verification boundaries.

A later reviewed source change was pushed to main at
`e30a1204735b954ab3e319a6eb49501094c76a78`.
[Run 51440325522](https://github.com/wowo515151/crystal-developer/actions/runs/51440325522)
completed the hosted build, deployment and actual-origin read-only verification
on attempt 1. The observed site contained 965 files and 87,206,989 bytes.
The public solver check passed 177 checks across 19 active routes, with 14 held
checks and Molstar and webgpu-q withheld. Strict live-source checks were skipped.
The later read-only metadata and notice audit checked the named bodies and
declared identities. It did not independently verify all file bytes, transitive
rights or the contents of the staged LAMMPS source archive.

For rollback review, identify the prior verified source, release, inventory,
workflow run and deployment receipt. Review the proposed restoration and its
dependencies before any authorized release. A reviewed ordinary revert on the
default branch can restore source through the normal process once release is
authorized and the hold is independently resolved. The normal publisher must
build and verify the exact resulting source and the deployed origin must be
checked against its new receipt. No rollback or restoration was performed.
The deployment and subsequent read-only audit do not close the full campaign
or qualify later source changes.

## Check a recorded deployment hold offline

A reviewer can use [reviewHoldHistory](../scripts/campaign-hold-review.mjs)
to reject an incomplete sequence before reviewing the original receipts. This
pure function can never authorize launch. It reads no credentials, environment,
clock or remote state. Existing refusals, rights checks and live gates still
apply. The [fixture](../scripts/campaign-hold-review.test.mjs) uses invented
identities and times for regression only.

Supply an independently pinned release, expected custody, ordered JSON events,
the review time and an independently chosen maximum age. Times are positive
integer UTC milliseconds. Use only opaque public labels for owner, session
and lease. Retain original records separately. A caller can forge these
assertions, so verify authenticity and completeness independently.

1. Use the manual publisher fields from [release binding](../scripts/release-binding.mjs),
   plus project origin and base, release ID and SHA-256, inventory, lock and
   a digest of the versioned dataset list. The verifier reuses
   `assertPublisherArtifact`. Verify the underlying bytes and toolchain with
   `assertReleaseBinding` separately. This review covers project Pages paths.
2. Record an exclusive grant with a deadline. Record a drain with zero queued
   and zero in-flight releases. A renewal must extend the deadline before it
   expires. Preserve the exact owner, session and lease on every row.
3. Record fresh successful origin, public API, model and import observations
   in that order, followed by a final witness. Each must match the same
   release and show continued exclusivity and empty queues. Review before
   expiry and within the maximum age measured from drain. Every row must
   explicitly attest that no independent block remains.
4. After drift, owner loss, remediation, interruption, a race or expiry, stop
   using prior results. Record confirmed cleanup of the old hold, sessions
   and results. Require a new lease and session, repeat the drain and all
   public checks, and independently pin the new target. A mismatch in the
   original observations cannot be repaired by editing the record.

Treat a rejected history as withheld. Even a consistent review always returns
`authorized: false`. It cannot establish actual exclusion of competing jobs,
availability of assets, cleanup, user consent or operational acceptance.

A renewal after the previous witness needs another witness. A renewal never
refreshes the observation age. The full [event shapes](../scripts/campaign-hold-review.test.mjs)
show the synthetic ledger and the cleanup requirements.
