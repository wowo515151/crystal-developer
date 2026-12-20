# Browser graph worker ownership

The shared Chain A graph view uses a fixed browser host for the existing
pair-distance operator. The host owns at most two module workers per importing
browser realm. It never accepts a worker URL or executable capability from a
graph or package. The public standalone histogram adapter shares this fixed
pool and retains its validation, response, cancellation and timeout contract.
The native host retains its separate contract.

The fixed worker sends a completion only after the synchronous core returns
or throws. The host checks the request identity and validates the result
binding before allowing publication. A cancelled graph rejects late output
immediately, while its underlying computation keeps its scheduler lease until
the matching completion arrives. An unresponsive worker continues to occupy
its slot. A protocol or worker error quarantines that slot without creating a
replacement. Exhausted capacity is reported explicitly.

This is cooperative computation settlement and worker reuse. It does not stop
CPU work early, acknowledge browser worker exit, or establish limits across
tabs or operating-system processes. A browser termination request, timer or
debugger observation cannot release production capacity. An abandoned
unresponsive worker can leave the realm without usable capacity.

The hosted cohort uses a debugger to pause real fixed-core workers for
qualification only. It checks parity, cancellation without late artifacts,
lease retention, capacity exhaustion, an independent same-definition
survivor and subsequent reuse. Its observations do not confer production
stop authority. The full HS-04 and scientific qualification remain open.

The [hosted cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50657963884)
at `dee3e66023b8dd4dc2f66f766b3f4c93c78bbeb4` used stock Chrome
158.0.8127.88. Two real workers were paused inside the fixed core. Both
leases remained occupied after cancellation, a new request reported
exhaustion, and a same-definition survivor completed on the released worker
while the other remained paused. The pool was subsequently reused without
allocating another worker.
The successful and reused results matched the existing fixed-core baseline.
The 178-file build manifest was
`cc0c04ad97ea30738b76a39c106da3bd98d2112ad47468faf4f90b764f180310`.
This observation covers the fixed hosted case. It does not establish an
operating-system exit signal or recovery from every worker failure.

The [shared-interface cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50660265143)
at `c64dccaa80f05d3b64d7babed0945b97e43f1239` exercised the actual visible
graph controls and standalone adapter in the same browser realm. Two fixed
workers were paused in the core. Graph and adapter cancellation kept leases
occupied, both interfaces rejected exhausted capacity, and the graph survivor
and selected export matched the baseline after settlement. The pool finished
with two allocated workers, nine completions and three cancellations. Public
result parity and 12 adapter binding checks passed. Debugger pauses are a
test observation, not production stop authority.

The [earlier attempt](https://github.com/wowo515151/crystal-developer/actions/runs/50659893847)
failed its final export comparison. The fixture could observe a previous
ready status before the new asynchronous export populated the text field.
The corrected fixture waits for the new text as well. The failure remains a
failed run; it emitted no complete result. Both runs confirmed cleanup.

The [survivor-direction cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50661385890)
at `9b90399b7dffc08e72387136c408ca37459c81dd` additionally completed a
standalone adapter request while the other graph computation remained paused.
Its normalized result matched the baseline, one lease remained busy, and no
new worker was allocated. The graph survivor then completed under the same
held lease. All ten dispatched computations settled after release. The
earlier successful cohort did not establish this standalone survivor direction.

The [deadline cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50664249296)
at `d4b9ad96c87f89eec769939bcb6802994abe8a96` observed a graph timeout
after approximately 2016.8 ms and a public adapter TimeoutError after
30000.6 ms. In each case the paused computation retained one of two slots
while the other served an independent request. Releasing the paused core
allowed settlement and reuse. The graph export stayed unchanged after late
completion. Eleven computations settled with two workers allocated.

The [first deadline attempt](https://github.com/wowo515151/crystal-developer/actions/runs/50664044509)
failed before observing the public deadline. The test's target selection
could differ from pool allocation order. The correction armed both targets
and disarmed the idle one after observing the pause. No production deadline
or capacity changed. These are browser computation-settlement observations,
not worker-exit or early CPU-stop guarantees.
