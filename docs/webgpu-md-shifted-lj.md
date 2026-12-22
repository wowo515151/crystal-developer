# Opt-in WebGPU-MD shifted Lennard-Jones evaluation

The DataViewer solver registry exposes `webgpu-md-lj-shifted` only when the
caller explicitly sets `enableWebgpuMdLJ: true` in `getSolver` or
`publicSolverList`. Existing registry defaults remain unchanged. Call the
entry's `availability()` before offering a run. It checks the WebGPU API and
the fixed same-origin runtime asset; a compatible adapter is still required
when `run` executes. No CPU fallback is provided.

The closed request uses reduced LJ units, one species, a periodic orthorhombic
box, 2–32 identified particles, and explicit epsilon, sigma and cutoff. The
contract rejects unsupported bounds, duplicate IDs and close contacts. The
upstream kernel uses a full neighbor list, halves the pair energy sum and
shifts the potential to zero at the cutoff. Forces retain the corresponding
pair sign convention. Results bind the input identity, Float32 coordinates and
parameters, source commit and runtime identity. They are static energy/force
evaluations, with no trajectory, mixed-species or physical calibration claim.

Requests are copied through own data descriptors before validation or
serialization. Only ordinary records and arrays are accepted, with bounded
depth, nodes, strings and UTF-8 size. Accessors, custom serialization hooks,
symbols, sparse arrays and class instances are rejected. This is an input
contract for a trusted JavaScript realm, not a sandbox against Proxy traps or
modified built-ins.

One request occupies the adapter and runtime slot per module realm. Cancellation
prevents publication at cooperative boundaries. The slot is retained until
the operation settles and the runtime completes its cleanup. This does not
establish early GPU preemption or OS-wide resource isolation.

## Provisioning and qualification

The runtime is not checked into the repository or enabled in the public
deployment. The bounded GitHub-hosted workflow
[`webgpu-md-lj.yml`](../.github/workflows/webgpu-md-lj.yml) stages the fixed
upstream source and Apache-2.0 license at
[`f18e1804`](https://github.com/andeplane/webgpu-md/tree/f18e180488b6b8512ae8f858100e9d57248fe944)
and the SRI-pinned [Three 0.181.2](https://www.npmjs.com/package/three/v/0.181.2)
MIT archive on the hosted runner only. The fixed linker preserves the upstream
kernel and shaders, converts TypeScript modules to browser JavaScript and
includes both licenses. Exact members and hashes are in
[`source-pin.json`](../solver-pipeline/webgpu-md-runtime/source-pin.json).
The registry source profile binds the first-party import graph. A changed
member requires a reviewed profile refresh before another qualification.
The workflow is ephemeral and removes its staged files; it does not publish
or distribute a public runtime. Do not download solver code to the local drive.
Any new run requires exact-source native clearance.

The [two-particle run](https://github.com/wowo515151/crystal-developer/actions/runs/50722645362)
and [four-particle coverage run](https://github.com/wowo515151/crystal-developer/actions/runs/50723474327)
used Chrome 158 and explicitly enabled bundled SwiftShader. The adapter reported
Google/SwiftShader with fallback true. Both exercised the opt-in registry,
fixed runtime, compute dispatch and mapped readback. The second fixture used
nondefault parameters, periodic imaging, two included and four excluded pairs,
and non-exact Float32 coordinates. Its absolute energy and maximum force errors
were 7.42e-8 and 1.93e-7 against the independent analytic reference, within
the predeclared 2e-5 and 5e-5 limits. The first errors were 2.73e-8 and 9.97e-9.
These are bounded software-adapter checks, not hardware performance evidence
or a guarantee over the entire input domain.

Both runs also checked invalid inputs, pre-abort, occupied-slot rejection and
an immediate cooperative cancellation. The cancellation check did not prove
interruption of submitted GPU work. Hosted browser exit, server closure and
temporary-profile cleanup were observed. No production GPU flags were added.

The [corrected inert-input run](https://github.com/wowo515151/crystal-developer/actions/runs/50724950789)
repeated the fixed four-particle case after the descriptor boundary change.
Top-level and nested getters and `toJSON` hooks, a class instance, a symbol,
a sparse array and an array subclass were rejected with zero hook calls.
The same SwiftShader numerical gates passed. This does not establish
protection against arbitrary code already executing in the caller's realm.

The selectable adapter now returns the common solver result shape. Its metrics
and provenance bind the energy, particle count, source and input identity.
The optional `shiftedLJ` payload retains evaluated Float32 positions, parameters
and reduced-unit forces. These forces are not physical-unit molecular
`forceVectors`. The common validator checks the payload and its bindings before
the workbench copies or exports the result.

The [consumer-path workflow](https://github.com/wowo515151/crystal-developer/actions/runs/50726987955)
completed successfully at `081988ef`. Its checked-in probe exercises common
validation and JSON round-trip before the fixed numerical comparison. The host
also permits an unavailable or non-SwiftShader adapter to exit successfully.
The official job metadata therefore does not establish which branch ran.
The requested full-log retrieval was rejected by native review, so the actual
consumer and numerical outcomes for this run remain unverified. The earlier
numerical runs above retain their narrower raw-result scope.

The [mandatory-compute qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50740153743)
at `a9c92d0eaf15a416c73eccabd2d1ba9640adc681` completed successfully.
Unlike the earlier consumer-path workflow, this host fails unless the
completed software-adapter report passes the common consumer, fixed
four-particle reference and binding checks. Its required compute and cleanup
steps succeeded. Only official job/step metadata was read. The earlier
full-log refusal and unknown outcome remain unchanged. This qualifies the
fixed authored SwiftShader case, not physical GPU performance, trajectories,
or every supported input.


## Selected DataViewer build

The historical hosted-only qualification above remains scoped to its original
run. The ordinary selected DataViewer builder now uses
`scripts/stage-dataviewer-webgpu-md.mjs` and the existing linker to provision
the same pinned shifted-LJ path. It fetches only the reviewed GitHub members.
The Three 0.181.2 package metadata identifies GitHub commit
`7a4f6b6637fbf10f1f36c9bb1f34b32452e516c6`. The core and license are pinned
by Git blob identity. The source pin and both license notices remain bound.
No local solver acquisition is permitted.

Open `dataviewer/solvers/index.html?solver=webgpu-md-lj-shifted&optIn=webgpu-md`
on a provisioned site. The default catalogue excludes this optional operator.
The [selected-path Chrome check](https://github.com/wowo515151/crystal-developer/actions/runs/51190211497)
passed the rendered page and fixed reference on SwiftShader at source
`52de608e3231eae879ac3b2d9fb19cd5ae6d6826`. It also checked unselected and
invalid-input behavior. The check does not establish public deployment,
physical GPU speed, trajectory integration or experimental accuracy.
