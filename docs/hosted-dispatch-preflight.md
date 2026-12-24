# Hosted dispatch preflight

See [source-only operation](source-only-operation.md) for the reviewed Git and
hosted observation workflow, a stale-profile example and the Pages hold.

Run from the repository root with the selected committed profile and workflow.

```text
node scripts/preflight-hosted-dispatch.mjs --profile solver-pipeline/hosted-cid180-artifact-diagnostic/profile.json --workflow .github/workflows/cid180-artifact-diagnostic.yml --fixture apps/web/owned-workbench/hosted-cid180-artifact-diagnostic.mjs --workbench
```

The JSON result includes `expectedSHA` and the exact `dispatchArgument`. An optional `--expected-sha` must equal the full current commit. Omit `--workbench` for consumers without that manifest and omit `--fixture` when there is no browser fixture.

The helper reads local committed Git objects, verifies profile members and the workflow's literal profile and runner pins, and reuses the indexed consumer verifier for fixture routes and workbench inputs, including browser workers. It does not contact GitHub, dispatch a workflow, check remote state or run the consumer. Check that the intended remote ref still matches the returned SHA before any separately authorized dispatch. The manifest check does not prove arbitrary dynamic import closure or scientific correctness.

## Bind a full checkout to the authorized remote

For a normal full checkout, capture the remote branch once and compare it to
the local committed head before preflight or dispatch. This PowerShell example
uses the repository's authorized `origin` and `main`; it fails closed on a
different remote, missing/duplicate ref output, malformed SHA or stale local
head:

```powershell
$repository = 'wowo515151/crystal-developer'
$ref = 'refs/heads/main'
$originUrl = (git remote get-url origin).Trim()
if ($LASTEXITCODE -ne 0 -or $originUrl -cnotin @(
  'https://github.com/wowo515151/crystal-developer.git',
  'git@github.com:wowo515151/crystal-developer.git'
)) { throw 'origin is not the authorized repository' }

$localHead = (git rev-parse --verify 'HEAD^{commit}').Trim()
if ($LASTEXITCODE -ne 0 -or $localHead -cnotmatch '^[0-9a-f]{40}$') {
  throw 'local HEAD is not one full SHA-1 commit'
}
$remoteRows = @(git ls-remote --exit-code origin $ref)
if ($LASTEXITCODE -ne 0 -or $remoteRows.Count -ne 1) {
  throw 'remote main did not resolve to exactly one row'
}
$capturedSha = ($remoteRows[0] -split '\s+')[0]
if ($capturedSha -cnotmatch '^[0-9a-f]{40}$' -or $localHead -cne $capturedSha) {
  throw 'local HEAD does not equal the captured remote main SHA'
}
```

For a compatible indexed sparse-profile workflow, pass that same value to the
local helper, along with the exact reviewed profile/workflow/fixture arguments
required by that profile. For example, add
`--expected-sha $capturedSha` to the preflight command above and confirm its
`expectedSHA` equals `$capturedSha`. The helper is not a full-checkout guard
for workflows without a compatible indexed profile; the explicit remote and
HEAD check still applies.

Only after reviewing the exact source, workflow inputs and rights and receiving
required native clearance, pass the same captured value directly to the
reviewed workflow's declared SHA input, with an explicit repository and ref:

```powershell
gh workflow run reviewed-workflow.yml --repo $repository --ref main -f "expected_sha=$capturedSha"
if ($LASTEXITCODE -ne 0) { throw 'dispatch failed; stop and reconcile this exact operation' }
```

Use `expected_sha` only when that exact workflow declares and validates that
input; otherwise use its reviewed input name and contract. A malformed or
stale SHA, failed preflight, failed dispatch or uncertain outcome is a stop
condition. Do not replace it with a typed/transcribed SHA, a different ref,
workflow or route, or an implicit retry. Native clearance is separate from
this source preflight, and a successful dispatch still requires same-path run
identity/status readback.

The three inert regression tests cover an abbreviated SHA, stale runner/profile hashes and an omitted browser worker. A committed CID 180 profile was also checked with 402 members and 358 workbench inputs. No numerical solver or hosted workflow ran during this validation.

## Reuse the existing checks

For the retained-plane workbench, the optional source-only
`node scripts/check-workbench-fixed-asset-retrieval.mjs` checks the fixed
orbital paths against the sparse checkout. The indexed profile covers its
manifest inputs. Review both against the exact committed source before a
separately authorized dispatch. The browser fixture must await entry readiness
and use the reviewed route in `scripts/verify-retained-plane-workbench.mjs`.
Its query exception is restricted to the exact orbital library path and
`?cafes-fixed-native-v1`, with the index nonce checked separately. Keep the
fixture and browser checks within the authorized hosted workflow.

For Pages workflow changes, the existing
`node scripts/check-pages-prebuild-parity.mjs` compares the named prebuild
steps. These checks inspect source and do not run a build or dispatch. For
managed handoffs, distinguish canonical Git blob identity from raw worktree
hashes, then use `verifyManagedEvidence` and `managedOperationIds` from
`scripts/prepare-managed-handoff.mjs` with exact target preimages and drafts.
Collect the decisive hosted outcome once and reuse its scoped receipt.
