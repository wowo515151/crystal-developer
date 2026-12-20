# Native E replay command

Build the owned workbench with Node 24 into a new directory using
`node scripts/build-owned-workbench.mjs <new-directory>`. The emitted command
is `apps/headless/commands/chain-e-replay.mjs` inside that directory. Use the
same build that created the saved E evidence. The build identity binds the
emitted files, builder and Node version. An older unpinned record or a changed
build is ineligible for recalculation.

The command takes `inspect` or `recalculate` and the retained evidence record's
SHA-256. Supply owned-project JSON on standard input. For example, in PowerShell
with `$build`, `$digest` and `$project` set to the intended paths and digest

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Get-Content -Raw -Encoding utf8 $project | node "$build/apps/headless/commands/chain-e-replay.mjs" inspect $digest
```

`inspect` returns bounded binding information without preparing or running a
study. Use `recalculate` explicitly to prepare and run the retained source.
Its JSON response includes the comparison, lineage receipt and updated project
text. The command uses an isolated in-memory copy. Keep the returned project
text explicitly if needed. The input file and browser store remain unchanged.
Input is limited to 8 MiB, with bounded input waiting, output and a process
deadline. The deadline does not establish interruption of synchronous work.

Project data and source declarations remain untrusted. Build identity checks
consistency and does not authenticate origin, rights or scientific validity.
Imported evidence cannot issue native handles. The command issues a fresh handle
only on explicit recalculation. It performs no provider refresh, guest execution
or SDK invocation.

The [guarded hosted cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50622675727)
at [7926c0e](https://github.com/wowo515151/crystal-developer/commit/7926c0e6af655fc1ccbba594cb2912686d3fb2c3)
used the same emitted build for the documented browser workbench and the fixed
Node command. One authored, mocked NOMAD response supplied a 4 Å plane. The
command inspected and explicitly recalculated the browser-saved data, matched
the scientific bindings and artifact hashes, preserved the original revisions,
and reopened the result as untrusted. Its three successful invocations observed
zero calls to the denied global fetch function. This does not qualify all
network mechanisms or operating-system durability. The hosted fixture used an
empty editor source and no runs. Full workspace bytes were not retained as
evidence. The cohort does not establish live-provider rights, compiled guest or
SDK parity, CPU termination, physical qualification or full CD-076/HS closure.

## Fixed historical f37 command

The separate `scripts/native-e/command.mjs` launcher supports only `f37`.
It verifies the fixed tree at `scripts/native-e/versions/f37/workbench/` before
importing any historical module. It rejects absent or changed trees and unknown
versions. The launcher is current code. The E implementation is the verified
historical emitted tree.

The fixed source is [16728c1](https://github.com/wowo515151/crystal-developer/commit/16728c123c61aeac66d1bf876db42e7adfa6f473),
Node 24.22.3, manifest SHA-256
`0d6d0dab4db35c7f0893c313cfa8fc73743c08ef7fd819fa6f942f330e2c0eca`,
build identity `f37c9e756829c562afd6f71c6a5b9c094ae3cc93ee0bba20d362fdefd9918c34`.
The [hosted staging recipe](../.github/workflows/owned-e-historical.yml) uses
fixed same-repository source and the existing builder in a temporary GitHub
runner directory. It does not distribute or permanently retain the artifact.
Matching reproduced bytes do not establish original workspace or hosted-artifact
custody. A trusted operator must separately provision the verified tree at the
fixed application-owned location before using the command. Permanent distribution
and hosting require their own rights and write review. Read-only provisioning
does not prevent a same-privilege change between verification and import.

With the tree provisioned, invoke
`node scripts/native-e/command.mjs f37 inspect <record-sha256>` and supply
owned-project JSON on standard input. Use `recalculate` explicitly to prepare
and run the retained source, compare bindings and return updated project text
and lineage. Both operations use an isolated memory copy. Imported evidence
remains untrusted. Current-build and legacy unpinned records are ineligible.
No provider refresh, latest-version fallback, guest or SDK execution is performed.
The 8 MiB project and bounded input, output and deadline limits apply. Fetch
denial counts calls to the global fetch API and does not establish operating-system
network isolation or CPU interruption.

The [hosted qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50627643901)
at [e8af874](https://github.com/wowo515151/crystal-developer/commit/e8af874ede70a16ee2079e3694baa3c741e065b3)
reproduced the pinned f37 build and compared a newly authored public-shaped
ZnO study through the fixed native command. It matched bindings, preserved the
original revisions, reopened as untrusted and observed zero global fetch attempts
in the tested processes. The fixture used two authored response substitutions
and an empty editor source. It also checked current-build, legacy, tamper,
missing-tree, version and size rejection. The earlier
[50626888440](https://github.com/wowo515151/crystal-developer/actions/runs/50626888440)
and [50627225685](https://github.com/wowo515151/crystal-developer/actions/runs/50627225685)
attempts failed during staging before historical execution. This qualification
does not establish permanent provisioning, actual public-record rights, full
workspace custody or scientific qualification.
