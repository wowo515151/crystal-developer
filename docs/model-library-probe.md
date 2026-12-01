# Hosted model-library closure probe

This workflow resolves the transitive npm closure for the two fixed candidates and emits a bounded JSON report. It uses a private `RUNNER_TEMP` directory and the existing Node 24.22.3/npm 11.19.1 hosted toolchain guard. It is limited to standard GitHub-hosted Linux runners, the default branch, `workflow_dispatch`, and the existing `HOSTED_EXECUTION_AUTHORIZED` repository variable.

## Candidate pins

The root packages and integrity values in [`model-library-candidates.json`](../library-pipeline/model-library-candidates.json) are copied from the official-registry observation at [`science-library-metadata-20261201.json`](verification/science-library-metadata-20261201.json), collector run 46730936790. The candidates are `ml-random-forest@2.1.0` and `ml-regression-multivariate-linear@2.0.4`, both MIT. Registry unpacked sizes in that observation are 61,094 and 12,708 bytes respectively; these are not browser transfer or bundled-size measurements.

The candidate file records the observed root tarball URL, SHA-512 integrity, license, declared dependencies, and lifecycle-hook status. Before lock resolution, the hosted runner asks pinned npm for the default and overridden values of `allow-git`, `allow-directory`, `allow-file`, and `allow-remote`; each must be recognized, default to `all`, and report the fixed override `none`, with no warnings. The lock-only command repeats those four `none` flags alongside `--ignore-scripts`. These npm 11 controls reject Git, directory, local-file, and remote-URL dependency specs before fetching; official registry package specs remain allowed. See the [npm 11 install configuration](https://docs.npmjs.com/cli/v11/commands/npm-install/#allow-git). The workflow then checks every locked tarball against exact official npm registry metadata, records lock and registry license/hook fields, and stores the raw UTF-8 lock in the bounded report for the existing JSON evidence collector. It does not fetch package tarballs, install packages, or execute package code in `resolve-only` mode.

## Execution gate

`execution.enabled` is `false`, with no adopted lock file, reviewed closure pins, or lock hash. `resolve-only` is the sole lock-generation mode. `execute` reads `library-pipeline/reviewed-package-lock.json` byte-for-byte, checks the adopted SHA-256, root pins, complete lock closure, exact-version registry metadata and dependency edges, then compares every closure entry (name, version, official tarball, integrity, license, install hooks, and npm install-script flag) with the adopted manifest. A missing or unknown entry blocks installation. It never resolves semver ranges. If enabled after review, installation is confined to `RUNNER_TEMP`, verifies the four controls again, and uses `npm ci --ignore-scripts --no-audit --no-fund --allow-git=none --allow-directory=none --allow-file=none --allow-remote=none` against the official registry. Registry package tarballs may be fetched only after the reviewed-lock gate. Bounded license/notice text is copied into the JSON report before running the synthetic API fixture. Lifecycle scripts remain disabled.

The hosted Node fixture exercises only documented library APIs: scalar random-forest regression with an explicit seed and options, prediction JSON round-trip, repeat prediction, and multivariate linear regression with a one-column output matrix. The separate minimal browser fixture under `tests/library-models/` exercises the same API paths when a later hosted browser harness is authorized. Neither fixture is run in `resolve-only` mode. Reports contain shapes, finite-number status, parity booleans, and safe error names; they make no accuracy or scientific claim. No out-of-bag call is made. The linear package's single-output matrix shape is an API edge to verify, because its README example shows multiple output columns.

## Completion points

1. A successful `resolve-only` hosted run emits a collector-compatible JSON report with the exact lock text and closure metadata. It does not authorize dependency execution.
2. Parent review adopts the exact lock hash and every dependency pin, license, and hook field. Until that review is recorded in the candidate manifest, `execute` cannot pass the script gate.
3. Only after pin adoption can the separately requested hosted API smoke probe run. A later browser bundle and three-browser test is still required to establish browser compatibility and measure emitted assets.
4. The result is software API evidence only. It does not accept a model, replace any failed campaign, establish model accuracy, satisfy R2, or satisfy the final campaigns.

No package acquisition, install, dependency execution, Git operation, or workflow dispatch was performed locally for this implementation.
