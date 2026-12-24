# Developer handoff

First-party project source is MIT licensed under [LICENSE](../LICENSE). Third-party components and data retain their own terms. Preserve their notices, attribution and any applicable source obligations when redistributing.

Start with [source-only operation](source-only-operation.md),
[hosted preflight](hosted-dispatch-preflight.md), [release packaging](release-packaging.md)
and [Pages readiness](pages-readiness.md). This is a bounded internal handoff.
Full release and scientific acceptance remain pending.

## Reproduce a hosted check

Review the exact workflow, source graph, permissions, source rights and runtime
pins first. Use a standard GitHub-hosted runner and obtain required native
clearance. Do not install dependencies or run solvers on the workstation.
The workflows below are manually dispatched and require hosted authorization.
Use the full current reviewed main SHA in place of `<sha>`. The workflow checks
it against the run SHA. For profile-based workflows, first run the documented
committed-object preflight with the matching profile, workflow and fixture.

```text
gh api repos/wowo515151/crystal-developer/commits/main --jq .sha
gh workflow run owned-notice-audit.yml --repo wowo515151/crystal-developer --ref main -f expected_sha=<sha>
gh run view <run-id> --repo wowo515151/crystal-developer --json status,conclusion,headSha,jobs,url
```

Verify source SHA, attempt, job and conclusion. Inspect the fixed receipt in
the job log. A failed check remains failed. The source and configuration of each
linked workflow define its inputs and scope. Do not rerun held operations.

## Pins and interfaces

- [package.json](../package.json), [lockfile](../package-lock.json) and
  [.npmrc](../.npmrc) bind Node 24.22.3, npm 11.19.1 and installation policy.
  [Solver package pins](../solver-pipeline/packages.json) bind the optional
  OpenChemLib 9.26.0 archive, integrity, members and BSD-3-Clause notice.
  Provisioning is hosted and explicit. The normal owned build does not acquire it.
- [Workflows](../.github/workflows) carry action and runner pins. For example,
  [project import precommit](../.github/workflows/project-import-precommit.yml)
  pins checkout `d23441a48e516b6c34aea4fa41551a30e30af803`,
  setup-node `249970729cb0ef3589644e2896645e5dc5ba9c38` and upload-artifact
  `b7c566a772e6b6bfb58ed0dc250a479d7789f9`. Other reviewed workflows use
  explicit Git retrieval and the runner tool cache.
- [Capability matrix](browser-solver-capability-matrix.md) identifies method
  limits and runtime provision requirements. [Native MMFF94 entrypoints](mmff94-native-entrypoints.md)
  cover selection, explicit execution, replay, package inspection and fixed
  agent commands. [Orbital source](native-orbital-source.md) distinguishes
  retained Al density from held NiO metadata.
- [Owned serving](owned-workbench-serving.md) describes the pinned emitted
  manifest and project controls. The current internal build includes optional
  assets when provisioned. Project and package imports remain caller-unverified
  and inert until an explicit authorized action.

## Evidence index

These are exact historical source/run pairs, each scoped to its own check.

| Source | Hosted check | Scope |
| --- | --- | --- |
| `44c6b5e1` | [51330098468](https://github.com/wowo515151/crystal-developer/actions/runs/51330098468) | Shared MMFF94 adapter |
| `025cf203` | [51332602409](https://github.com/wowo515151/crystal-developer/actions/runs/51332602409) | Native SDK comparison |
| `cf19182e` | [51333425304](https://github.com/wowo515151/crystal-developer/actions/runs/51333425304) | Fixed agent command |
| `9f259bfb` | [51337993703](https://github.com/wowo515151/crystal-developer/actions/runs/51337993703) | Search-first and solver-first selection, explicit run and reopen |
| `13dda67b` | [51338881860](https://github.com/wowo515151/crystal-developer/actions/runs/51338881860) | Two generated points and histogram |
| `18dc33bd` | [51346657843](https://github.com/wowo515151/crystal-developer/actions/runs/51346657843) | Version-bound replay |
| `424d7a4c` | [51348340947](https://github.com/wowo515151/crystal-developer/actions/runs/51348340947) | Selected private package inspection |
| `d6f25afd` | [51351036930](https://github.com/wowo515151/crystal-developer/actions/runs/51351036930) | One hosted selection-to-display sample |
| `6952d221` | [51352565417](https://github.com/wowo515151/crystal-developer/actions/runs/51352565417) | Internal emitted notice inventory, 377 files and 6,690,065 bytes |
| `795c2330` | [51357435750](https://github.com/wowo515151/crystal-developer/actions/runs/51357435750) | Synthetic storage fault injection |
| `d698761e` | [51360488755](https://github.com/wowo515151/crystal-developer/actions/runs/51360488755) | Isolated IndexedDB acknowledgement-loss recovery |
| `1f63e96e` | [51362237062](https://github.com/wowo515151/crystal-developer/actions/runs/51362237062) | Failed proposal IMPORT phase; no candidate result |
| `256009ec` | [51368900487](https://github.com/wowo515151/crystal-developer/actions/runs/51368900487) | Failed generated GNM STUDY phase; no GNM result |

Inspect an internal build through its `workbench-build.json` file and the
exact source manifest. The notice audit is not a Pages deployment. Generated
GNM is explicitly unavailable and its diagnostic workflow is disabled. The
separate synthetic GNM contract remains available within its own scope.

## Release and test boundaries

The [release workflow](../.github/workflows/release.yml) and
[R0 workflow](../.github/workflows/r0-release.yml) retain deployment holds.
The [normal Pages run](https://github.com/wowo515151/crystal-developer/actions/runs/51440325522)
deployed source `e30a1204735b954ab3e319a6eb49501094c76a78` to the
[published origin](https://wowo515151.github.io/crystal-developer/).
Its tested `al-only-v1` artifact contained 965 files and 87,206,989 bytes,
with 101 datasets and 9,338 fields. Actual-origin verification passed 177
checks across 19 routes, with 14 held checks, 39 images and six omitted checks
for rights-withheld Molstar and webgpu-q. Strict live integrations were skipped.
The [R1 readiness run](https://github.com/wowo515151/crystal-developer/actions/runs/51446633107)
passed one synthetic reference path, with cold/warm first-reference inspection
at approximately 3,359/1,574 ms. Resource Timing and cache or worker visibility
limit transfer interpretation, and Chromium JS heap does not measure process
memory or physical-device performance.

These receipts bind the exact published artifact and source. They grant no
deployment, configuration or rollback authority. Review rollback identity,
the prior verified artifact and deployment receipt before any separately
authorized restoration through the normal verified workflow.

Remaining work includes independent scientific references and parameterization,
source-specific rights and privacy review, broader browser and real-device
testing, full release inventory and tester packages, and rollback verification. Imported records grant no execution authority. A bounded
passing check establishes only the stated source and input.
