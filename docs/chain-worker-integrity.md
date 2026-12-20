# Native Chain A worker integrity

The opt-in native entry is `executeNativeChainAGraph` in
`packages/runner/src/native-histogram-host.mjs`. It uses the existing Chain A
graph, scheduler and first-party finite-point histogram core. The worker entry
is fixed by the host. Inputs are validated and captured before dispatch; no
serialized value selects a module or supplies worker authority. The browser
graph has no Node worker import and retains its existing default execution.

The host waits for the Node worker's termination acknowledgment before its
task settles. The shared scheduler retains the slot until settlement, and
outer and shared cancellation signals both reach the worker. A cancelled
result cannot publish an artifact. The independent branch may still complete.
Worker result validation preserves the core's original receipt-bound value.

The [bounded native cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50652644161)
at `9a2361b25b4af61542baff3b81bbd01739a1f64a` passed two tests. They cover
concurrent synthetic graph requests, parity with the existing core, an
independent failed branch, outer and shared cancellation, observed worker
exit, retained slot at cancellation, listener cleanup and a subsequent
successful request. Dispatch followed by termination does not establish that
the worker was executing a particular instruction at cancellation.

This is native Node worker evidence. Browser hard-stop behavior, OS-wide
resource isolation and full HS-04 qualification remain unestablished.
