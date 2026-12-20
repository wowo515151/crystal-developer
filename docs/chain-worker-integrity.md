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
exit, listener cleanup and a subsequent
successful request. Dispatch followed by termination does not establish that
the worker was executing a particular instruction at cancellation.

The initial slot predicate only checked that some slot remained running.
The [corrected cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50653118139)
at `083d930c39df1e47100b0fc2ad65f18a3145bd52` passed both tests with the
stronger assertion. At the shared cancellation callback, the running count
was 2 immediately before and after cancellation, and the cancelled worker
had not exited. The independent sibling completed and all workers exited.

This is native Node worker evidence. Browser hard-stop behavior, OS-wide
resource isolation and full HS-04 qualification remain unestablished.

## Opt-in native SDK and agent

The Node-only entry `apps/headless/src/native-chain-a-worker.mjs` supplies
`createNativeWorkerR1Run` and `nativeWorkerR1Options` for trusted R1 host
configuration. The latter can be applied to the R1 options of a native
workbench session. The fixed `runNativeWorkerChainAGraph` hook is available
for a native serialized-agent host. No request may choose an executor or path.
The browser's shared controller remains independent of Node imports.

The existing `studies.runChainAGraph` and `studies.inspectChainAGraphProject`
contracts remain unchanged. The native broker supplies its request signal.
Serialized agent hosts can pass an out-of-band signal to
`dispatch(command, signal)` for `runChainAGraph`; it is not part of the
command JSON. Inspection remains inert. Default R0 and the global registry do
not enable these capabilities.

The [isolated native SDK/agent cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50655289460)
at `75fc18b96a15de65cbc848efa7ee33ee7e2c9077` passed its bounded test.
The SDK and agent each cancelled a dispatched worker request while the other
interface completed the same synthetic definition. Six dispatched workers
were observed exiting. Results and portable bindings matched the existing
controller; the failure fixture and inert inspection were also checked.
This is the established isolated native-contract SDK mechanism. It does not
qualify the production compiler/guest, full workbench startup, browser worker
termination, or scientific admission.
