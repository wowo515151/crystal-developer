# Shared native study worker capacity

The Node native Chain A histogram host and captured Chain B host share one
code-owned scheduler in the same module realm. It admits two worker tasks
at a time and bounds the waiting queue at 64. Chain B retains its own
per-operation queue and deadline. Browser pools are separate. This does not
establish a process-wide, cross-realm, cross-tab or operating-system limit.

A queued cancellation prevents worker creation. A running task signals
cancellation and retains its shared slot until the host has observed worker
exit. Failure does not release another task's slot. Request data cannot choose
a worker, scheduler or release callback. Existing scientific operators,
validation, source identities and default activation remain unchanged.

GitHub run 50715465630 at 62b7765c9d833445081e3cad5c4754762c80117a
passed the bounded first-party nonnumerical cohort. Real A and B entry paths
queued behind two nonnumerical workers and were cancelled before worker
creation. The fixture workers demonstrated a peak of two, retained capacity
during running cancellation, observed exits, independent failure, sibling
completion and reuse. The queue drained. This run did not execute A or B
scientific computations or load OpenChemLib. It does not qualify simultaneous
scientific output, browser hard-stop behavior or physical results.

Run 50716402062 at 169183c041d884da609725a12ade18bc96647d7b
also checked the A input snapshot. The native host validates and copies the
request before queueing. With both slots held, the cohort mutated the caller's
name, coordinates, labels and bin edges. The released first-party histogram
used the original two points, labels and bins. A/B queued cancellation still
prevented their worker starts. This does not qualify B computation or browser
threading.
