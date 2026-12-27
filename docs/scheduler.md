# Run scheduling, watchdogs and Stop

`RunController` binds an immutable JSON copy of source, input, seed, mode and the
generated `RunBudget` DTO. Source SHA-256 identifies the exact source string;
input SHA-256 identifies compact `JSON.stringify(input.inputs)`. Hash checks and
source/input byte quotas precede compilation. Snapshot and public diagnostic,
event, state and artifact types reference generated contracts.

Construct the controller with `createCompiler(context)`, optional
`validate(context)`, `runtimeOptions` or `createRuntime(context)`,
`finalize(context)` and `onEvent(event)`. Context contains `run`, `signal`, a
per-run `NativeScheduler` and `isCurrent()`. The compiler factory must pass the
signal into its selected adapter's startup options. It must settle aborted
startup after disposing its resources. The controller imports neither compiler
adapter; mode selection remains the session controller's responsibility.

`submit({runId, mode, source, input, budget, seed, jobBudget?})` returns
`{runId, completion, stop()}`. `stop(runId?)` settles the selected run; `dispose()`
stops all queued/current work and awaits controller processing. Replacement
stops older work and waits for compiler/runtime/native settlement before beginning,
subject to the pending-finalizer restriction below.
Run IDs cannot be reused. Events have strictly increasing per-run sequence
numbers. A bounded history retains previous results with their own provenance.

Success passes queued, validating, compiling, initializing, running, finalizing
and one terminal state. Failure/cancellation may skip phases that never ran.
Trusted runtime phase messages carry run ID plus source revision/hash; stale,
reverse, duplicate and cancelled phase callbacks are ignored. Compilation and
runtime results must identify the bound snapshot. A stopped run cannot publish
a late accepted result into a replacement.

Validation, compilation/startup, VM initialization, VM wall time and finalization
have separate watchdogs. Active compiler Stop disposes its actual Worker.
`RuntimeClient` first requests cooperative cancellation, immediately closes its
native broker, and terminates the Worker after a bounded grace period. Pending
native completions never post into a stopped VM. Guest job quotas are checked
before every pending-job entry, including finalization; reaching the quota does
not admit one extra job. Unknown cleanup/VM statistics remain null or absent.

The finalizer receives `runtime?` and `terminalState` in addition to context and
returns `void` or `{artifacts}`. It runs after actual runtime settlement, including
failed/cancelled cleanup. Pass the same signal to the native artifact session.
Cancellation-aware storage finalization may use the bounded cleanup window to
retain already committed partial artifacts. Returned summaries must belong to
this run, fit its artifact byte quota and never mark cancelled/failed results
complete. A late or timed-out finalizer result is discarded. Native storage must
independently scope writes to the old run and downgrade concurrent cancellation;
an AbortSignal cannot revoke an already committed transaction.

If the finalizer misses its deadline and remains pending, the terminal result
records `finalizerSettled: false`. The controller rejects new submissions and
settles already queued runs without invoking their hooks until that finalizer
actually resolves or rejects. The recorded result stays unchanged. A subsequent
submission can proceed after settlement. `dispose()` settles the controller's
queued runs, but does not establish quiescence of that pending finalizer.

The controller enforces source/input, compile/VM, heap/stack, native concurrency
and artifact-summary byte bounds. It passes reduced pending-call/RPC caps through
the runtime into the guest bridge. Native services separately enforce broker,
log, committed artifact, paging and data-class quotas from the immutable budget;
these bindings are not proof that every future scientific service is implemented.
Unsupported larger engine profiles fail rather than being silently narrowed.

`NativeScheduler.schedule(task,{runId,signal?,timeoutMs?,hardStop?})` caps concurrent
jobs and queued work. Queued cancellation prevents invocation. Active cancellation
rejects the caller and requests abort, but an uncooperative task keeps its slot
until actual settlement or successful trusted Worker hard-stop acknowledgment.
`drained()` reports that actual boundary. Large CPU work must run in an owned
Worker; wrapping synchronous work in a Promise does not move it off the main
thread. Hooks/factories must honor abort and bounded cleanup. Arbitrary synchronous
native callbacks cannot be preempted by JavaScript timers.

`snapshot()` reports configured `capacity`, `available` slots, and `held` slots
whose stop was requested but whose work has not settled. A rejected caller is not
proof of retirement: the underlying work's later fulfillment or rejection releases
the slot, and a late result remains discarded. The existing bounded queue is
unchanged. The GPU workbench shows this capacity and holds its Run control after
input invalidation until the prior request actually retires, avoiding a queued
replacement that looks runnable while the only slot is still held.

`node scripts/check-scheduler.mjs` runs strict semantic checks, deterministic fake
phase/deadline cases and actual QuickJS job-bound probes on the approved hosted
runner. It writes bounded JSON only to `scheduler-evidence/report.json`. The
existing 25 runtime cases and bridge/browser regressions run separately in the
same foundation workflow. Actual UI/compiler/runtime integration remains a
separate browser gate; fake scheduling checks do not establish scientific results.
