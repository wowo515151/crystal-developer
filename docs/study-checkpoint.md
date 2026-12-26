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

Run `node --test tests/study-checkpoint-sqlite.test.mjs` with the project
Node runtime. It uses the pinned JVASP-1002 site inventory and periodic axes,
obtains the expected receipt from a separate clean run, interrupts a writer
after a committed save and resumes the branches from a second process.
It covers two connections, permission changes, external transactions, a stale
writer and modified stored text. It makes no power-loss or solver restart claim.
