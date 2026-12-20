# Browser graph worker ownership

The shared Chain A graph view uses a fixed browser host for the existing
pair-distance operator. The host owns at most two module workers per importing
browser realm. It never accepts a worker URL or executable capability from a
graph or package. The native host and the older standalone histogram adapter
retain their separate contracts.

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
