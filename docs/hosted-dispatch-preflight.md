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
