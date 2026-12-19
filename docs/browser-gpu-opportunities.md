# Browser GPU opportunities

Source-only inventory at `dcc52dfa4b3097f9e32d1fc0d5d17002842019ee`. No GPU port, hardware probe, numerical run, browser run or workflow activation was performed. A product name or optional shader does not establish a qualified GPU path.

| Declared engine | Evidence and domain | Future qualification requirements |
| --- | --- | --- |
| webgpu-q v0.12.0, `aad6fc7525488242b0665a7e0c5df019a1810b02` | Catalogue records hosted Chrome **CPU** neutral-singlet H₂ RHF/STO-3G single-point evidence. `runCpuH2` calls synchronous integrals and RHF with density fitting disabled. Source pin lists optional GPU shader/imports; it explicitly excludes GPU initialization. No qualified GPU execution, precision or hardware result is established. | Review actual GPU entry points, shader and import closure, supported devices and precision, and rights/attribution for every included asset. Predeclare geometry, CPU and independent references, tolerances and failure denominator. Compare actual GPU output and convergence against those references; record device limits, cancellation, loss and CPU fallback separately. |
| QFT RHF/STO-3G, `c82e243ed7324d488d46ab55031cff3575680d55` | Catalogue records hosted H₂ total-energy reference within 2e-5 Eh. Adapter covers bounded neutral singlets, supplied H/C/N/O coordinates. No GPU execution evidence established by this route. | Establish a separately reviewed GPU implementation and exact method/precision contract before comparing energies and convergence. Do not extend the H₂ reference to other molecules without references. |
| OpenChemLib JS 9.26.0 MMFF94 family | Catalogue records default hosted classical minimization evidence. Bounded conformer sampling and table choices do not establish accuracy or GPU use. | Verify whether an actual GPU path exists for the pinned engine and method. If reviewed, compare same seeds, tables, energies, convergence and bounded geometry against declared CPU/reference tolerances. Separate failed candidates from successes. |
| OCC / xtb-wasm, pinned `6feba887d5658d1859adbd417dd8347a6ffb3bbc` | Private hosted neutral-water proof is recorded. Public route is skipped because corresponding-source closure for the shipped WASM remains unresolved. No qualified GPU path established. | Resolve the specific source/build provenance and rights hold before any proposed runtime use. The historical CPU/WASM proof cannot qualify GPU execution. |

The existing worker contract supplies cancellation and a timeout for the CPU webgpu-q adapter. A future GPU design would need bounded submission, cancellation and stale-result suppression, device-loss handling, explicit precision and capability checks, and a visible distinction between GPU, CPU fallback and unavailable. Browser/device support is unknown here. Record all planned cases, failures, skips and fallback in the denominator. Do not infer physical accuracy from agreement alone.

The private `webgpu-q-cpu-private-trial.yml` and `qft-numeric-trial.yml` workflows describe guarded hosted operations, not permission to acquire or execute foreign code. The Pages workflow stages a pinned QFT subset. Existing native refusals, rights checks and the pending security decision remain specific holds. No workflow was dispatched or changed. Data-only acquisition remains independently subject to rights and native clearance.

## Local source pins

SHA256 of local file bytes at review time, relative to `.source`.

| Path | SHA256 |
| --- | --- |
| `dataviewer/solvers/catalogue.json` | `2fdf734c20460e92c0e7df41fed23dcc00645fa818d2667989658b6ed4a6fcfe` |
| `dataviewer/solvers/README.md` | `39a44c4a378a56b7ac8f5618c1755a1ce950ab0966d9fa0c7408d026c9e1b2de` |
| `dataviewer/solvers/registry.mjs` | `10d4a438eda4f193c0c52bf67e65d58ca269ba58e5cc63d767634cf5b15af909` |
| `dataviewer/solvers/adapters/webgpu-q-adapter.mjs` | `ca9fe7ee5721e9043b4f6263ede7c109aae5bdfba0b258c78c6009e9a6b9262c` |
| `dataviewer/solvers/adapters/webgpu-q-worker.mjs` | `9a58efd4847504d1ed885efa1d924285232971504957f23581ad7d61141abaf9` |
| `solver-pipeline/webgpu-q-runtime/source-pin.json` | `a986d16e545540890c57456ac7e1ec9ee2f8ca4abf2b4f25f7db13947a128e3f` |
| `solver-pipeline/webgpu-q-runtime/site/engine.mjs` | `d9e9bf2d9adfa767967cf1c70e20a7d3bf791019e065ff2f7d4aec96e2e95932` |
| `.github/workflows/webgpu-q-cpu-private-trial.yml` | `d01800ffd483cbcc85dd43de0fe717425dd3739be1b6806915b13f96ddad0b5f` |
| `.github/workflows/qft-numeric-trial.yml` | `701fa62773ec458cf3efcf74365d7c463bc0d3de8b5e13663f48acc774d1e048` |
| `.github/workflows/dataviewer-pages.yml` | `f3386dabbeff428f16a53fd778f0aec527629fbb4096f0d3f7db8311dbda867a` |
