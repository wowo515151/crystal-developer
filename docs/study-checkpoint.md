# Recover a partially completed v2 study

Use [runCheckpointedStudy](../packages/chains/src/study-checkpoint.mjs) in a trusted native host
with an already admitted plan, fixed operator implementations and a current study attempt.
It delegates scheduling, dependencies, deadlines, result limits and settlement to
[executeBoundStudy](../packages/chains/src/study-settlement.ts). No imported text supplies
a callback, command, operator registration or permission.

```js
const run = await runCheckpointedStudy(plan, nextAttempt, host,
  { text: savedCheckpoint, custody: independentlyHeldReceipt }, signal);
```

Omit the fourth argument on the first run. For recovery, keep the study ID and change
the attempt ID. Supply the independently trusted latest receipt for the prior attempt,
containing its attemptId and checkpointSHA256. Pin the complete canonical checkpoint.
An attempt ID, a count of completed rows or a digest read from the incoming file
cannot establish freshness. Never retry a rejected recovery as a fresh run automatically.

The host provides three functions.

* `authorize(request, signal)` verifies the live selection, rights and runtime for each
  action, either `reuse` or `execute`. Require an explicit true. Check the supplied
  node, attempt, binding and any prior artifact digest. A denial leaves independent
  branches available. An imported authorization flag is invalid.
* `invoke(node, parents, signal, ports)` runs the existing bounded implementation only for
  an authorized missing result. A restored value retains its historical receipt.
  Use `ports` for the node's direct named inputs, keyed by port. The host receives
  the same frozen object in `authorize` and `invoke`. Parent artifacts stay in
  `parents`. Do not read values from live form state after dispatch.
  Use the returned reused and dispatched lists for attribution and the settlement
  for final status. Dispatch alone says nothing about completion.
* `publish(text, custody, previousPin, signal)` controls retention. Verify current
  storage permission, respect cancellation and keep the data private. Compare and
  advance the host receipt atomically in a fresh namespace per attempt. The first
  previousPin is null. Return true only after a successful save. Reject stale
  writers. Keep the latest receipt independently protected against rollback.
  If publicationUnconfirmed is true, reconcile storage independently before
  continuing. An unacknowledged publication stops further writes in this attempt.

Both the pre-dispatch `authenticateInputRebind` lookup and the final terminal
checkpoint write use a bounded host-only `NativeScheduler`. The default
scheduler is shared across calls and has its own capacity of two handoffs and
64 queued handoffs; it does not borrow operator slots. The existing sixth
`runCheckpointedStudy` scheduler argument remains the operator scheduler. A
trusted host that needs explicit cross-run handoff controls can pass a shared
handoff scheduler as the seventh argument. Use one separate scheduler instance
for the operations that must share a capacity limit.

The rebind callback receives the scheduler-derived signal rather than the
caller signal object. Caller cancellation propagates to it immediately; an
internal handoff timeout aborts the derived signal without aborting or
mutating the caller's controller.

The handoff deadline is the smaller of `timeoutMs` and `runTimeoutMs`, measured
from enqueue, so time spent queued counts. Timeout or caller cancellation
withholds the result immediately. A running callback still occupies its
handoff slot until its promise actually settles or a trusted hard-stop
acknowledgement releases it. A timed-out queued callback is removed before it
starts. A wall-clock check before callback start and before adopting an
asynchronous result covers delayed timer delivery. The terminal publisher's
synchronous `true` remains positive custody evidence even if the caller
aborts synchronously inside that callback. Async acknowledgements arriving
after the deadline are not adopted. `publicationUnconfirmed` still requires
independent reconciliation before another write.

Accepted predecessors are checkpointed before a dependent starts. After settlement,
the host makes one final serialized checkpoint for every accepted successful row,
including terminal branches and successes independent of a failed branch. A process
exit after settlement but before this final write can lose unobserved terminal work.
Work without a confirmed checkpoint runs again only with authorization. Choose
repeatable operators. An interrupted external side effect needs independent
reconciliation.

When the total artifact limit can bind, the executor retains successful
results in the admitted topological order. For example, if two independent
outputs each need the entire allowance, the first planned node keeps its
output even when the second finishes first. The other returns
`RESOURCE_LIMIT` without an artifact or receipt. Its dependent nodes skip.
A failed node spends no retained bytes, so a smaller later output can still fit.

At most one concurrency window of candidates can wait for this decision.
An operator releases its native slot when its work settles. The run deadline
also covers the wait for earlier results. Cancellation discards waiting
candidates. A callback still running after cancellation occupies its slot
through settlement. When the per-node limits guarantee every result fits,
independent branches publish as they finish.
The returned `terminalRetention` is `stored`, `not-needed`, `unconfirmed`,
`bounded-overflow`, `capacity-held`, `timed-out` or `cancelled`. `capacity-held`
means the host-only handoff queue was full before this publication started; it
does not mean the checkpoint exceeded the wire bound. A bounded overflow keeps the accepted settlement
available and reports that terminal retention exceeded the checkpoint reader's
wire limit. `publicationUnconfirmed` separately reports an ambiguous host write.
Changed study inputs, source, method, runtime, environment or permission identities
require a fresh decision. Use the existing invalidation planner for edited studies.

Run `node tests/study-checkpoint.test.mjs` from the source checkout. A synthetic writer
exits with code 73 after a predecessor checkpoint. A separate reader uses a fixed
receipt, compares all outputs with a clean study, and tests a second recovery,
a same-depth substitution, missing ancestry, denied reuse, storage refusal and
cancellation. It also checks denied joins, terminal sibling recovery, aggregate
artifact limits and late cancellation during the final write. Native and agent
readers agree on the restored settlement and grant no execution authority. The
example uses synthetic labels.

## Native SQLite storage

The [SQLite adapter](../packages/projects/src/study-checkpoint-sqlite.mjs)
stores one current checkpoint per study. Supply a dedicated, private Node
`DatabaseSync` connection in autocommit mode. Only the trusted host chooses
the database, its access controls and its durability settings. Keep it outside
the working checkout and published files. Never open caller-supplied databases.

```js
const slot = studyCheckpointSlot(database, nextAttempt.studyId, allowStorage);
const resume = previousReceipt ? slot.read(previousReceipt, signal) : {};
const run = await runCheckpointedStudy(plan, nextAttempt,
  { authorize, invoke, publish: slot.publisher(previousReceipt ?? null) }, resume, signal);
```

`allowStorage({ action, studyId, custody })` must synchronously return true
for each permitted read or publication. The host still decides branch access
separately. The first save inserts an empty study's record or compares the
previous attempt and pin before replacing it. Later saves compare this
attempt and its previous pin. Each update commits the text and digest in a
single statement. A stale writer cannot overwrite a more recent record.

Retain the latest acknowledged receipt independently. If the process can exit
between saves, wrap the publisher to record each successful receipt in trusted
host custody before returning success. Reconcile uncertain writes separately.
The database cannot prove its own freshness after rollback. A missing receipt
or failed comparison gives no permission to restart or clear the slot.

### Keep the receipt in a separate database

For a new native study, [guardedStudySlot](../packages/projects/src/study-receipt-sqlite.mjs)
combines the same checkpoint slot with a private receipt ledger. Provision
two dedicated file-backed SQLite connections under separate host custody.
Use Node 24.22.3 or a compatible runtime with `DatabaseSync.location`.
The host must protect the ledger from deletion and rollback, choose safe
durability settings and prevent direct writers to the body. Keep both
files out of exports. The adapter checks file identities and refuses a
second handle on the same file. It cannot detect coordinated rollback
of both files, enforce host permissions or protect a compromised host.

~~~js
const guarded = guardedStudySlot(bodyDB, receiptDB, nextAttempt.studyId, allowStorage);
// Only an independently known new study starts with an empty resume object.
const saved = isNewStudy ? {} : guarded.read(signal);
const result = await runCheckpointedStudy(plan, nextAttempt, {
  authorize, invoke, publish: guarded.publisher(saved.custody ?? null)
}, saved, signal);
~~~

The storage policy receives `open-ledger`, `read-receipt`,
`prepare-receipt`, `confirm-receipt` and `reconcile-receipt` actions in
addition to `read` and `publish`. The custody field is null when selecting
a receipt. Only an explicit synchronous true permits each action. Keep
operator permissions independent. Never choose the study from imported
data or turn a missing or rejected receipt into a new study.

Both connections must be outside a transaction before and after every
policy callback, including a body read. A ledger transaction can hold an
older snapshot while a second writer commits a new reservation. The slot
refuses the operation with `TRANSACTION_PENDING` and leaves the transaction
for its owner to resolve.

Each publication reserves the next pin against the previous confirmed
receipt, commits the validated checkpoint and confirms that exact pin.
After the confirmation policy returns, the host reserves the body database
with SQLite's immediate transaction and compares the study, attempt, digest
and exact validated text again. The reservation lasts through the separate
ledger confirmation. A changed body leaves the receipt pending. If another
writer owns the database, preserve the pending state for review. A connection
must support a write reservation for confirmation, including reconciliation.

There is no cross-file transaction. If the writer exits between commits,
`read` reports `PENDING_RECEIPT`. After establishing that the writer has
stopped, an authorized host can call `guarded.reconcile(signal)` once.
It confirms and returns only a body matching the pending pin. If the writer
exited before the body commit, the slot stays held for independent review.
Never infer success from an older body, clear a pending pin or retry
automatically. Continue with a fresh attempt ID and recheck permissions.

If the writer has stopped and the native host independently retained its
exact attempted checkpoint bytes, a reviewed repair can call
`guarded.restorePending(text, predecessor, signal)`. Use the previous
confirmed custody from the trusted host. Pass explicit `null` only for a known
empty slot. The private ledger selects the destination attempt and digest.
The predecessor guards replacement of the stored body, including a save
within the same attempt. A stale predecessor, edited text, confirmed receipt
or changed reservation refuses the repair. The host needs explicit
`restore-pending-body`, publication, read, reconciliation and confirmation
permissions. An archive cannot select the slot or supply independent custody.

Repair installs bytes only. If confirmation fails after the body lands, use
ordinary reconciliation after review. If the independent copy is unavailable,
keep the hold. Protect any separately retained copy like the private database
and exclude it from portable exports. The adapter creates no extra backup.

The [interrupted writer checks](../tests/study-pending-repair.test.mjs) stop
a separate synthetic writer after the ledger commit but before the first body
insert, a same-attempt update and a replacement attempt. They cover denied
access, cancellation, tampering, stale predecessors, lost confirmation and
rejection of a second repair.

The [process test](../tests/study-checkpoint-sqlite.test.mjs) exits after
committing the first silicon inventory row and before confirming its pin.
A new connection recovers that row using the ledger, without a reference
run's digest. This covers abrupt process exit on one filesystem. Power
failure, physical separation and scientific solver restart remain untested.

Run `node --test tests/study-checkpoint-sqlite.test.mjs` with the project
Node runtime. It uses the pinned JVASP-1002 site inventory and periodic axes,
obtains the expected receipt from a separate clean run, interrupts a writer
after a committed save and resumes the branches from a second process. The
restored cell is reauthorized against host state; changed source or permission
identity rejects the checkpoint. A branch-level denial leaves its independent
sibling available, and the following attempt resumes from the renewed retained
cell checkpoint. Imported checkpoint content never supplies permission. It also
covers two connections, missing receipts, storage permission withdrawal,
external transactions, a stale writer, modified stored text and revoked reuse
authorization. It compares the selected JVASP-1002 Cell artifact and every
ordered result and requested output with a clean run. This is a bounded
project-pack inventory and process-exit proof; it makes no power-loss, solver
restart, production custody or scientific qualification claim.

## Trusted input edit recovery

The default restore remains strict: an edited plan input digest fails the checkpoint binding. A native host can opt in by providing `authenticateInputRebind`. It must return the independently authenticated prior `preflight` and `owner`, or no result to keep the strict refusal. The adapter verifies the prior definition and input digests, identical admitted definition and node order, same study/source/method/runtime/environment/permission scope, prior attempt ID, checkpoint text and independently held checkpoint pin. The input digest must differ; all other binding fields stay fixed.

The adapter compares canonical values in the actual old and new `preflight.inputs`, derives changed input names, and calls the shared invalidation planner with descendant scope. It ignores any change descriptions returned by the callback or included in the resume packet. It retains only authenticated completed rows outside the invalidation set; every retained row still receives a fresh native `authorize` call. Changed branches and their descendants run through the shared bounded executor. No operator or caller supplied flag grants the callback's authority; the host callback must obtain prior evidence from independent native custody.

The adapter captures the checkpoint text and custody together before hashing.
Malformed or substituted records and permission changes are refused before
the native lookup. The callback receives the cancellation signal as its
second argument. It must use the retained preflight corresponding to that
captured pin and must not fetch a replacement during lookup.

`inputRevision` is null on a fresh or unchanged run. After an authorized edit
it gives the prior custody, both input digests, changed input names, affected
nodes with their reasons and the independently eligible saved rows. This is
also available to the host authorization check. Only `reused` records actual
approved reuse. The prior receipt is private bookkeeping. Keep the native
report outside portable packages.

The two-branch control changes an input, compares each result to a clean run,
then denies reuse of an unchanged branch. The new branch stays available
and the denied branch and its child supply no outputs. Further controls
change the receipt during an asynchronous lookup and edit the form during
authorization. Both preserve the original captured values.

## Bounded host handoffs

The node clock starts when the executor submits the ready node to its
local queue. Waiting for a shared slot, saving predecessors, checking
permission, executing and hashing the result all spend that same budget.
The executor checks elapsed time at dispatch and acceptance boundaries
even when the event loop has delayed the timer. A late grant cannot start
work or restore a saved artifact. A late value contributes no retained
bytes and cannot supply a descendant. Already running callbacks keep their
slots through actual settlement.

A retained preflight lookup and the final checkpoint each have a separate wait budget equal to the smaller of the admitted task and run time limits. They surround the shared executor. They do not extend an operator deadline. The lookup receives the caller signal when present and otherwise the bounded host signal. The host must independently bound any provider or custody work. A timeout or cancellation during lookup prevents dispatch.

Terminal publication receives a signal for this handoff. Cancellation withholds selected output and rehashes the cancelled settlement. An immediate true acknowledgement still identifies a stored checkpoint. A write started without a timely acknowledgement leaves publication unconfirmed. A timeout before a write starts reports timed-out. Completed operator evidence remains separate from persistence acknowledgement.

A timed-out predecessor may still own its physical scheduler slot. The terminal path never waits behind or retries an unconfirmed write. Late asynchronous replies cannot advance the returned checkpoint pin. Keep the attempt's storage namespace isolated until the native store resolves the actual outcome. A cancelled wait cannot roll back a write that already reached storage.
