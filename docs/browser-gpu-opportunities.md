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

## Browser multithreading source screen — 2026-12-20 ABT / 2026-12-21 UTC

This is a documentation screen, not an installed or qualified solver list. The owned OpenChemLib worker integration remains a separate bounded path. The first-party four-u32 WebGPU probe found SwiftShader fallback under explicit software flags; it does not qualify a solver, physical GPU or performance.

| Candidate | Evidence and limits | Bounded next consideration |
| --- | --- | --- |
| [GenerativeQC web workbench](https://qc.jinzhezeng.group/en/latest/user/web_workbench.html) | The project documents an Emscripten single-thread WASM build and an optional pthreads build in a Web Worker. SharedArrayBuffer requires cross-origin isolation; single-thread fallback is separate. This is a CPU threading lead, not browser GPU evidence. The published docs are not a pinned build or a tested artifact. | Most relevant kernel-threading lead. Establish an exact released browser artifact, build provenance, license, isolation requirements and supported method before proposing a fixed hosted reference comparison. Park if the prebuilt closure is difficult. |
| [Moorhen](https://github.com/moorhen-coot/Moorhen) and [project overview](https://moorhen-coot.github.io/wiki/2023/03/22/What-is-Moorhen.html) | Coot/CCP4 crystallographic functionality runs in a browser WASM application. The project discusses threading complexity, but the reviewed overview does not establish a shared-memory pthread kernel in a particular shipped release. | Useful crystallographic lead only. Confirm the exact release's worker and WASM build configuration and license closure before claiming parallel numerical work. |
| [RDKit MinimalLib](https://github.com/rdkit/rdkit/blob/master/Code/MinimalLib/README.md) and [RDKit.js](https://github.com/rdkit/rdkit-js) | The official projects expose browser WASM/JavaScript bindings. Worker offload isolates synchronous operations. Independent workers can process separate molecules; this is not proof of an internally threaded kernel. The [renderer worker discussion](https://github.com/rdkit/rdkit-js/discussions/450) concerns rendering and is not numerical solver evidence. | An independent-molecule workload could use the existing owned worker broker if a pinned version, rights and specific molecular operation warrant it. Do not infer a GPU or shared-memory numerical kernel. |

[WebAssembly threads](https://web.dev/articles/wasm-threads?hl=en) explains the shared-memory and isolation distinction. These links describe upstream capabilities, not the project's runtime qualification. No source, solver, compiler or browser execution was performed for this screen. Further work needs a readily available pinned artifact, exact rights and native clearance; otherwise park the candidate and continue the existing bounded phase.

## Threading results and candidate decisions

| Path | Evidence | Limit and disposition |
| --- | --- | --- |
| OpenChemLib 9.26.0 | The [corrected hosted cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50723538027) at `e05df4d195dee8340f8e1057929884773a9b03cd` exercised the solver registry, adapter and existing browser host. Two real workers completed authored-water jobs with matching inspected bindings. Wire-hook, tamper, cancellation, capacity and reuse checks passed. | Independent worker jobs. Kernel pthreads, measured CPU overlap, speedup and hardware GPU use remain unproven. The later source-only late-cancel guard at `8e66028095d4b2036a614899430fe49b6f8884b5` has no separate runtime qualification. See [the interface notes](chain-b-captured-ensemble.md). |
| [LAMMPS.js 1.6.2](lammps-kokkos-archive-inspection.md) | The [inert bootstrap pass](https://github.com/wowo515151/crystal-developer/actions/runs/50723604191) verified archive SHA-256 `ca5a568fdb002ec0351e7da428aa7a1c2f10904553a9c4680c7006f02076d8ba`. KOKKOS JS and worker are present. | No separate WASM member or recognized base64/data-URI marker. Loader, shared-memory and Node/web markers do not establish the browser binary closure or kernel threads. MIT package metadata and GPL-2 LICENSE indicators require component review. Parked without execution or redistribution. |
| [GenerativeQC](https://qc.jinzhezeng.group/en/latest/user/web_workbench.html) | Upstream documents CPU WASM with optional pthreads, cross-origin isolation and single-thread fallback. The [source tree](https://github.com/jinzhezenggroup/generativeqc/tree/ae3c7806f6526c3703716b730dac5ac2ab73d612) contains no tracked WASM. The [release page](https://github.com/jinzhezenggroup/generativeqc/releases) listed no releases at review. | Browser build instructions require Emscripten. GPL-3.0-or-later and third-party notices require review against any actual binary. No small pinned prebuilt closure was established. CUDA/native server is outside browser execution. Parked without a custom build. |
| [Moorhen](https://github.com/moorhen-coot/Moorhen) | Browser Coot/CCP4 refinement is documented. Release [v1.2.2](https://github.com/moorhen-coot/Moorhen/releases/tag/v1.2.2), commit `1fd4644f6fd55936215b3ef1db0da8f27087b268`, lists `moorhen-1.2.2.tgz` at 47,751,275 bytes, SHA-256 `14b25fb5f9e4b97016d372f5ee41a9f9a99f2b7faca327a0be310e29ffaa2cd5`. | Browser refinement and a release asset do not establish kernel threading. The source build spans Coot, CCP4, FFTW, GSL and other components. Repository BSD-3-Clause does not establish the full binary's rights. No archive was acquired for this screen. Parked. |

These decisions concern the inspected paths. WASM, a Worker, shared memory,
and actual parallel numerical execution are different observations. None of
the source screens establishes physical GPU execution or hardware speedup.

## GPU follow-on decisions — 2026-12-21 UTC

| Path | Evidence and disposition |
| --- | --- |
| [WebGPU-MD](webgpu-md-shifted-lj.md) | The new mandatory-compute [hosted run](https://github.com/wowo515151/crystal-developer/actions/runs/50740153743) passed the fixed four-particle shifted-LJ reference and common-consumer assertions on the software adapter. Only job metadata was read. This does not establish hardware speed, trajectories or all inputs. The earlier refused full-log read remains held. |
| [webgpu-q](https://github.com/abgnydn/webgpu-q/blob/main/CLAUDE.md) | Upstream describes a fully GPU density-fitted HF path and a hybrid GPU/WASM path, with f32 precision limits. The existing pinned project adapter is CPU-only. The newer DF path needs separate basis, convergence and device contracts; no thin qualified integration was established. |
| [GANSU Lite](https://github.com/Yasuaki-Ito/GANSU-Lite) | The published browser SCF pipeline uses a Worker and JS/WASM with optional SIMD. A shader directory does not prove GPU SCF dispatch. No GPU qualification or shared-memory kernel claim was established. |
| [MOrbVis](https://pmc.ncbi.nlm.nih.gov/articles/PMC13294918/) | Published WebGPU basis evaluation computes orbitals and density from existing coefficients. It does not solve SCF. The bounded source inspection did not establish the complete reusable semantic closure, so integration remains parked. |

## GenerativeQC API screen — 2026-12-21 UTC

The [pinned source screen](https://github.com/wowo515151/crystal-developer/actions/runs/50741062760) inspected structural metadata at [ae3c7806](https://github.com/jinzhezenggroup/generativeqc/tree/ae3c7806f6526c3703716b730dac5ac2ab73d612). The browser app references separate GPU, compute and orbital modules. The orbital exports include `readOrbitalBasis(wasmModule)`, `packBasisGeometryForGpu(basisJson)` and `contractMoShellCoefficients(basisJson, spin, moIndex, …)`. Compute exports include F32 and double-single reference GEMM. The inspected orbital path contains GPU dispatch and readback markers. The upstream [workbench documentation](https://qc.jinzhezeng.group/en/latest/user/web_workbench.html) separately describes optional CPU WASM pthreads and single-thread fallback.

The orbital path needs a WASM-derived basis and molecular-orbital coefficients. Our stored cube samples do not supply that contract. Export names and unit tokens do not establish complete units, argument semantics, or a compatible minimal runtime closure. GPL-3.0-or-later source and third-party notices would need review for the actual bundled assets. Park this route without a custom build or new coefficient engine. This source-only inspection did not run the upstream code, qualify GPU computation or demonstrate kernel threading.

## Optimization browser leads — 2026-12-21 UTC

| Candidate | Evidence and limit |
| --- | --- |
| [HiGHS-JS](https://ergo-code.github.io/highs-js/) | [v1.16.1](https://github.com/ERGO-Code/highs-js/releases/tag/v1.16.1), commit `faf4c1d4d19187d4ea11c88d61d10c34720333a2`, supplies pinned `highs.mjs` and `highs.wasm`. The [initial qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50744052540) passed two authored continuous LPs with independent primal/dual certificates. The [registry and fault qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50745716008) also exercised opt-in lookup, malformed worker response, fail-closed rejection, retained lease and fresh-realm recovery. | The WASM kernel is single-threaded. Independent workers do not prove kernel threads or speedup. The MIT release is provisioned separately. The two-variable LP scope does not qualify MILP, QP, general process models or economic claims. |
| [GLPK.js](https://github.com/jvail/glpk.js) | Browser LP/MILP uses an asynchronous Worker API. The repository declares GPL-3.0. This is an independent-worker lead; no threaded kernel or qualified project integration was established. |

These are source and release-metadata observations. No solver was executed or acquired locally for this screen.

The HiGHS adapter is available through `getSolver('highs-js-bounded-lp', {enableHighsLP: true})` and the corresponding opt-in `publicSolverList` option. The default list is unchanged. Its `run({objective, rows}, {signal})` accepts two integer objective coefficients and one to four upper-bound rows over nonnegative variables. Provision the pinned `highs.mjs` and `highs.wasm` beside the worker under `highs-runtime/`; the worker checks their hashes. Stage first-party modules with the existing `rewriteOwnedModule` and Node type-stripping recipe so the scheduler import resolves to emitted JavaScript. The scheduler limits concurrency to two and retains cancelled running slots until computation acknowledgment. A worker protocol fault closes the host, rejects callers and leaves the unacknowledged slot held. A fresh browser realm can initialize a new host. Terminating the worker does not establish an observed CPU or OS stop. The [release screen](https://github.com/wowo515151/crystal-developer/actions/runs/50742668565) and [initial qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50744052540) remain separate dated evidence.

## Materials PDE and diffraction screen — 2026-12-21 UTC

| Path | Evidence and disposition |
| --- | --- |
| [FEAScript](https://github.com/FEAScript/FEAScript-core/releases/tag/0.3.1) | MIT core; [WebGPU heat tutorial](https://feascript.com/tutorials/heat-conduction-2d-fin-webgpu.html) uses `solveAsync` with `jacobi-gpu`. [Solver docs](https://docs.feascript.com/fundamentals/solvers) specify Taichi.js worker, heat conduction only, f32 and dense quadratic memory, with default residual tolerance 1e-4. Lite excludes GPU and the [worker wrapper](https://docs.feascript.com/api/web-worker) cannot call `solveAsync`. The [bounded source screen](https://github.com/wowo515151/crystal-developer/actions/runs/50742608286) failed in the inspector; its exact cause is unknown. The full-build/Taichi closure and actual compute remain unqualified. Parked without a CPU fallback or numerical claim. |
| [ebsdsim](https://github.com/ZacharyVarley/ebsdsim) | MIT project documents a browser WebGPU EBSD master-pattern demo. Its documented callable example is Python `master_pattern_from_cif`; a thin browser API and complete diffraction/source-data closure were not established. No runtime tested. |
| [Resonance](https://github.com/jlvoiseux/resonance) | GPLv3 project documents Rust wgpu FDTD, Python API and a Vue frontend. The frontend is not evidence of a browser compute kernel. Parked. |
| [Huygens](https://huygens.dev/) | Browser FDTD is described by the site. A pinned callable API and rights for a reusable solver were not established. Parked. |

The [consolidated browser solver matrix](browser-solver-capability-matrix.md)
separates the latest bounded results from historical source screens.

## GPU qualification boundary

The mandatory WebGPU-MD result is a fixed authored software-adapter
qualification through the solver registry and common result validator. The
host rejects unavailable or non-SwiftShader outcomes. The tested source is
`a9c92d0eaf15a416c73eccabd2d1ba9640adc681`; later documentation is
source-only. No physical GPU, performance, trajectory, public provisioning or
general input-domain qualification follows. Earlier refused output remains
unknown. OpenChemLib's qualified independent workers are separate from
kernel threading. The MOrbVis public code-view attempt was stopped by the
user with Escape and was not retried through another surface. Its published
orbital evaluation is not SCF. GenerativeQC's source-only orbital interface
requires upstream WASM basis and coefficients; its CPU pthread option is a
separate capability. No runnable GPU adapter was established for these
parked paths.


### Selected DataViewer HiGHS LP provisioning

The ordinary DataViewer builder now calls `stageDataViewerHighsLP` alongside its existing selected-runtime staging. It verifies the pinned HiGHS-JS 1.16.1 release loader and WASM and retains the upstream MIT license from the pinned source commit. The emitted scheduler and worker use the same selected path. The opt-in page requires `solver=highs-js-bounded-lp&optIn=highs-lp`; the default catalogue stays unchanged.

The [packaged selected-path check](https://github.com/wowo515151/crystal-developer/actions/runs/51183542195) exercised the actual emitted page, worker, fixed primal/dual example, invalid input, cancellation and acknowledgment. It used the builder's staging functions without custom runtime routes. The earlier checkout failure 51183261673 preceded execution and was corrected in the workflow. This is selected-path evidence, not a full site build or public deployment. The separate threaded wrapper remains rights-held. No general LP, MILP, hardware, speed or scientific qualification follows.
