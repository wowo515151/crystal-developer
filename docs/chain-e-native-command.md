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
