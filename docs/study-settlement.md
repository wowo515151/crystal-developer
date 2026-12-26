# Inspect typed study cancellation

## Fixed browser graph

The controlled workbench's two-branch synthetic graph opts in at the fixed
browser histogram host. The same controller serves the standalone graph. After
an attempt, **Node outcomes in graph order** shows each node's existing status
and dispatch phase. **Inspect this attempt** displays the local attempt ID and
the graph, input and outcome digests. No raw input or result is printed there.

The host still supplies its two-slot scheduler. During cancellation a worker
keeps its slot until it actually settles. Completed rows remain visible but
the selected collection, node values, save and export are withheld. The final
publication check also covers cancellation after the executor detached its
listener. Importing graph evidence clears the local inspection. The portable
wire format stays at version 1 with the existing graph result version 2.

Attempt ownership uses the local result's object identity and the same abort
signal. The runtime and permission hashes in this browser adapter identify
the declared synthetic fixture contract. They provide no binary attestation,
provider rights or scientific validation.

The [handoff controls](../tests/graph-study-observation.test.mjs) exercise the actual
observation adapter with synthetic marker callbacks and check browser routing
as source text. A live browser, worker or calculation is outside this evidence.

A native host that already owns an admitted named graph can call
`executeBoundStudy(plan, owner, fixedOperation, signal)` in
`packages/chains/src/study-settlement.ts`. It wraps `executePlannedMultiChain`.
The existing shared native budget, local fanout, queues, deadline and artifact
limits still apply. The host supplies its own fixed operation and entry
preflight. This adapter never resolves code from a graph or an imported record.
It does not alter existing workbench dispatch or historical chain payloads.

Use a unique attempt ID under the study ID. Supply the current recorded SHA-256
identities of source, method, runtime, environment and permissions as
`sourceSHA256`, `methodSHA256`, `runtimeSHA256`, `environmentSHA256`
and `permissionsSHA256`. Capture these from the trusted host, outside the
request. The wrapper snapshots and rechecks the input and exact definition
digests before dispatch. Parameter and operator version edits change the definition
identity. The topology planner checks the order and external inputs separately.

## Reading an interrupted run

Rows follow the host plan's ordered nodes. Each preserves the executor status.
The phase distinguishes a settled operation, an interrupted operation, and one
that never reached the host. A queued job and a branch awaiting a parent can
both have cancelled status without ever having run. A dependency failure
keeps its skipped status. A slot remains held for an uncooperative operator until
the shared scheduler acknowledges settlement, even when the cancellation report
is already available. An unrelated attempt can only use free slots.

A cancellation before publication leaves selected outputs empty. The caller
may inspect completed artifacts locally in `retained`. Their presence records
completed work and gives no scientific admission or reuse permission. A late
return cannot update the frozen rows. Check cancellation again at each further
asynchronous boundary before presenting or storing a result.

## Serialized inspection

Call the native reader `inspectBoundStudySettlement` or the serialized
`studies.inspectBoundStudySettlement` method on the existing invalidation agent.
Supply one object containing the original `record`, a separately recorded
`recordedSHA256` from `settlementSHA256`, the independently expected
`expectedBinding` and `expectedNodeIds`. The binding is the original owner
identity plus `definitionSHA256` and `inputsSHA256`. Node IDs must follow
the original plan order. A changed attempt, payload, study or recorded digest
fails closed. A self-issued receipt cannot authenticate a source or issue
execution permission. Inspection returns metadata only. It never invokes the
native operation or resumes a chain.

See [deterministic controls](../tests/study-settlement.test.mjs) for interrupted
joins, mixed completion, queue capacity across attempts, late cancellation
during receipt hashing, disjoint cancellation ownership and modified receipts.
The synthetic markers establish lifecycle behavior only.
