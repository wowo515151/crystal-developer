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
* `invoke(node, parents, signal)` runs the existing bounded implementation only for
  an authorized missing result. A restored value retains its historical receipt.
  Use the returned reused and dispatched lists for attribution and the settlement
  for final status. Dispatch alone says nothing about completion.
* `publish(text, custody, previousPin, signal)` controls retention. Verify current
  storage permission, respect cancellation and keep the data private. Compare and
  advance the host receipt atomically in a fresh namespace per attempt. The first
  previousPin is null. Return true only after a successful save. Reject stale
  writers. Keep the latest receipt independently protected against rollback.
  If publicationUnconfirmed is true, reconcile storage independently before
  continuing. An unacknowledged publication stops further writes in this attempt.

The checkpoint records successful ancestors once the executor hands their results
to a dependent node. The host can lose terminal work or an unobserved sibling when
a process exits. Such work runs again only with authorization. Choose repeatable
operators. An interrupted external side effect needs independent reconciliation.
Changed study inputs, source, method, runtime, environment or permission identities
require a fresh decision. Use the existing invalidation planner for edited studies.

Run `node tests/study-checkpoint.test.mjs` from the source checkout. A synthetic writer
exits with code 73 between parent and child work. A separate reader uses a fixed
receipt, compares all outputs with a clean study, and tests a second recovery,
a same-depth substitution, missing ancestry, denied reuse, storage refusal and
cancellation. Native and agent readers agree on the restored settlement and grant
no execution authority. Two parallel branches share one parent save. The example
uses a pipe and synthetic labels.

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

Each publication reserves the next pin against the previous confirmed
receipt, commits the validated checkpoint and confirms that exact pin.
There is no cross-file transaction. If the writer exits between commits,
`read` reports `PENDING_RECEIPT`. After establishing that the writer has
stopped, an authorized host can call `guarded.reconcile(signal)` once.
It confirms and returns only a body matching the pending pin. If the writer
exited before the body commit, the slot stays held for independent review.
Never infer success from an older body, clear a pending pin or retry
automatically. Continue with a fresh attempt ID and recheck permissions.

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
