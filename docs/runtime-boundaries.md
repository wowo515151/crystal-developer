# R0 runtime boundary campaign

`node scripts/check-runtime-boundaries.mjs --existing-artifact` tests an existing
reviewed `dist` through the actual `window.crystalWorkbench` session. The hosted
runner must build the release first; the probe refuses a release/source mismatch
and verifies that browser checks leave the static artifact inventory unchanged.
Environment/security guards precede dependency and browser execution. It emits
only bounded `runtime-boundary-evidence/report.json` with source/run identity,
measurements and source/emission hashes. Guest programs stay in the hosted test.

The source specification's mandatory runtime fixtures are section **19.2**,
RT-01 through RT-10; section 18 describes optional extensions. This focused
CD-022 campaign supplements accepted compiler/runtime/bridge/controller evidence
instead of constructing a second host-message API. Verified receipt hashes and
run identities are retained for existing wrong-run, duplicate, malformed-response,
post-disposal and exact pending-job quota coverage.

New integration cases exercise busy loops, endless and unresolved Promises,
stack/heap/array/string failures, output and log floods, ordinary RPC bytes,
pending calls, cyclic/accessor wire values and unawaited capabilities. Each is
followed by a fresh successful run. Committed output remains inspectable and
partial after a failed run and after later recovery. A pathological compiler type
fixture has its own bounded deadline; actual compile submission and Worker
termination must precede every possible guest effect. A committed old view is
cancelled/replaced, then the new view and old artifact provenance are checked.

RT-08 includes **100 actual short headless runs**, interleaved cancellation,
failure and recovery, plus repeated actual crystal renderer mount/unmount cycles.
Instrumentation counts public Worker construction/termination and registrations
on live Workers without retaining retired Worker objects. It records compiler
and VM starts and pending native-message counts without retaining tokens,
arguments or guest code. Zero live Workers after headless settlement is asserted.
Actual VM disposal/cleanup stats are retained; independent internal QuickJS handle
counts are unavailable and are not invented.

Wall time and Chromium CDP page task/script CPU measurements are separate.
The optional CDP page JS heap gauge and `performance.memory` availability do not
measure compiler Worker heaps, WASM allocations, GPU memory or the browser process.
No aggregate memory leak claim is derived from those page-only values. Listener
measurements cover owned live Workers, not every DOM subscription or retired
object awaiting garbage collection.

Renderer contexts are observed through both public HTMLCanvasElement and
OffscreenCanvas `getContext` and `isContextLost()` using weak references. Context
IDs created during the crystal-render interval identify the observed rendering
work. Offscreen records report DOM connection as unknown; visible canvas removal
is checked separately. An unmounted context must be observed
lost or collected; removing canvas DOM alone is insufficient. A live non-lost
unmounted context fails the campaign and requires a real renderer cleanup fix.
This test does not force context loss to make application cleanup appear correct.

Large CPU work remains Worker-backed. Promise wrapping does not provide native
preemption, and compiler/VM deadline outcomes do not establish scientific validity
or untested browser/device performance.
