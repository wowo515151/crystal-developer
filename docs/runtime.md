# Bounded runtime foundation

CD-014 source uses one dedicated Worker and one QuickJS runtime/context per study. The core receives the selected QuickJS module and trusted clock/yield/cancellation hooks, so Node-hosted checks and the actual browser Worker exercise the same execution and disposal path. Only the browser client supplies isolation from the UI thread and a hard Worker watchdog.

RuntimeRequest carries protocolVersion=1, runId, compiled javascript, original source hash/revision, JSON inputs, an unsigned 32-bit seed and optional bounded VM budgets. Source identity is carried from the trusted compiler/controller; this runtime does not claim to prove that arbitrary supplied JavaScript was compiled from the reported TypeScript. Compiler AST policy remains separate, and VM isolation/module denial still applies when it is bypassed.

Defaults are 30 seconds, 64 MiB QuickJS heap, 256 KiB stack, 100,000 guest jobs, at most 16 jobs/4ms per scheduling turn, 256 KiB JavaScript and a separately bounded 2 MiB JSON input snapshot. The authoritative JSON wire inspector rejects invalid objects/accessors/cycles and bounds bytes before stringification. Memory limits do not bound the entire WASM allocation, browser, GPU or other native services.

The runtime evaluates the module inside QuickJS, settles any module Promise, retrieves default main and requires a Promise resolving undefined. It pumps bounded guest jobs with interruption checks and real task yields. Static/dynamic runtime modules have no loader, source resolver or fetch path. No study code is evaluated using host eval or Function.

Guest context currently implements only mulberry32-v1 seeded random and deeply frozen inputsSnapshot. Trusted registry methods are present as async UNAVAILABLE rejections, without host capability calls, output claims or fake scientific results. CD-015 must add validated broker transport, deferred host Promises and outstanding-operation semantics before real capabilities work. Registry availability is not changed by this foundation.

Runtime errors retain bounded name/message/guest code/raw stack when available. Cancellation/deadline classification uses trusted host flags, not a guest-thrown interrupted message. Memory/stack InternalError text is only a guest-reported resource hint; it remains RUNTIME_ERROR because guest code can forge that text. Host quotas and controller deadlines alone establish trusted resource classifications. Cleanup failures are explicit. On a hard stop the host terminates the Worker without invoking dead VM APIs; vmCreated/disposed are null when the host did not observe them. Immutable source identity, actual seed/limits and measured elapsed time are retained.

RuntimeClient.execute returns one terminal result. cancel uses run identity, attempts cooperative IPC and terminates after a bounded grace. A host wall-clock watchdog covers initialization and a non-yielding Worker. Worker responses must match run/source identity; previous Workers are terminated and cannot replace newer results.

Build runtime-fixture/vite.config.mjs only on hosted CI. It uses base /crystal-developer/ and output .runtime-dist. window.runtimeProbe exposes ready, execute(request) and cancel(runId?). Strict semantic checks and actual Node/WASM cases are in scripts/check-runtime.mjs; a separate hosted browser driver must prove UI responsiveness, timeout/cancellation and a fresh successful Worker. Source preparation alone is not acceptance.

Public API references: https://github.com/justjake/quickjs-emscripten/blob/v0.32.0/README.md and its QuickJSContext/QuickJSRuntime documentation. The compatibility fixture previously proved the selected release-sync WASM URL path; this runtime adds production lifecycle boundaries that require their own observed evidence.
