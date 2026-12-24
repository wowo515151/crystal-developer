# Hosted dispatch preflight

See [source-only operation](source-only-operation.md) for the reviewed Git and
hosted observation workflow, a stale-profile example and the Pages hold.

Run from the repository root with the selected committed profile and workflow.

```text
node scripts/preflight-hosted-dispatch.mjs --profile solver-pipeline/hosted-cid180-artifact-diagnostic/profile.json --workflow .github/workflows/cid180-artifact-diagnostic.yml --fixture apps/web/owned-workbench/hosted-cid180-artifact-diagnostic.mjs --workbench
```

The JSON result includes `expectedSHA` and the exact `dispatchArgument`. An optional `--expected-sha` must equal the full current commit. Omit `--workbench` for consumers without that manifest and omit `--fixture` when there is no browser fixture.

The helper reads local committed Git objects, verifies profile members and the workflow's literal profile and runner pins, and reuses the indexed consumer verifier for fixture routes and workbench inputs, including browser workers. It does not contact GitHub, dispatch a workflow, check remote state or run the consumer. Check that the intended remote ref still matches the returned SHA before any separately authorized dispatch. The manifest check does not prove arbitrary dynamic import closure or scientific correctness.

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
