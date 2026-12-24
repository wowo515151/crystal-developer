# Browser solver capability screen

## User input and runtime bindings — 2026-12-23

The maintained [registry](../dataviewer/solvers/registry.mjs) is the source of
method IDs, `run` adapters, example inputs and method-specific limits. Examples
are editable fixtures, not a record of user eligibility or independent validation.
An input can be prepared for an adapter without having been executed. Execution
and independent qualification require their own evidence for the exact path.

### Per-method input and interface index

The source registry defines 21 default entries and six opt-in entries. The
reviewed [non-deploy Pages profile](https://github.com/wowo515151/crystal-developer/actions/runs/51395865319)
at `c62a5f4b` exposed 19 default entries,
withholding Molstar and webgpu-q. Its hosted selection/unavailability check
does not requalify every numerical route. The [historical catalogue](../dataviewer/solvers/catalogue.json)
and [solver contracts](../dataviewer/solvers/README.md) describe earlier
case-specific proof and limits. DataViewer offers editable manual inputs and
the `CrystalSolvers` browser script API for admitted entries. A database picker
or application-free SDK/agent route is a separate interface.

| Registry method | Supplied input class and backend | Selection and evidence boundary |
| --- | --- | --- |
| `openchemlib-mmff94` | Molecular SMILES, OpenChemLib 9.26.0 CPU worker | Shared PubChem picker, standalone, SDK, agent and workbench paths. Bounded acquired and replay cohorts below. Generated geometry, no independent chemical validation. |
| `qft-rhf-sto3g` | Neutral singlet H/C/N/O XYZ ≤8 atoms, pinned JavaScript worker | Manual input. H₂ independent reference; [fixed-water attempt](https://github.com/wowo515151/crystal-developer/actions/runs/51395838210) failed staging before browser. |
| `nmajs-gnm` | C-alpha-like 2–64 sites, cutoff and positive modes, WASM | Manual input. Synthetic graph references; historical 46-site fluctuation comparison failed. |
| `openmm-lj-pair` | Explicit LJ pair, harmonic bond or angle, OpenMM 8.2 Reference WASM | Manual model parameters. Bounded analytic/native cases; no atom typing. |
| `lammps-lj-pair` | Explicit reduced LJ, bond, angle or dihedral, serial LAMMPS WASM | Manual reduced model. Bounded analytic cases; no physical species assignment. |
| `webgpu-q-cpu-h2` | Neutral singlet H₂ at supplied coordinates, JavaScript/compiled CPU | Manual input, withheld in reviewed public profile. Historical fixed H₂ reference. |
| `huckel-pi` | Explicit carbon pz graph, first-party CPU | Manual graph. Frozen cycle/path analytical cases. |
| `first-party-gnm` | Coordinates and contact cutoff, first-party CPU | Manual sites. Synthetic graph and 46-node historical regression. Relative fluctuations. |
| `first-party-anm` | Coordinates, contacts, spring scale and optional masses, first-party CPU | Manual network. Frozen analytic network and mass-weighted cases. |
| `first-party-distance-geometry` | Complete squared-distance matrix, first-party CPU | Manual matrix. Frozen Euclidean reconstruction cases. |
| `first-party-proper-superposition` | Ordered coordinate pairs and optional weights, first-party CPU | Manual points. Frozen rigid-fit controls. |
| `first-party-mass-inertia` | Point coordinates and caller masses, first-party CPU | Manual points. Frozen mass-property controls. |
| `first-party-point-charge-coulomb` | Explicit point charges and optional probes, first-party CPU | Manual reduced model. Frozen rational controls; no charge assignment. |
| `first-party-debye-point-scattering` | Generic points and reduced weights, first-party CPU | Manual model. Frozen static sum controls; no calibrated scattering. |
| `first-party-pair-distance-histogram` | 3D points and explicit Å bins, first-party CPU | Manual points; separate generated-geometry study route. Frozen pair-count controls and bounded generated-geometry evidence. |
| `first-party-sphere-union-area` | Expanded spheres, first-party CPU | Manual sphere geometry. Historical bounded numeric/display cases; no physical SASA. |
| `first-party-signed-torsion-geometry` | Ordered points, first-party CPU | Manual geometry. Frozen signed-dihedral controls. |
| `first-party-morse-bond-graph` | Explicit graph, coordinates and Morse parameters, first-party CPU | Manual model. Frozen analytic controls. |
| `first-party-graph-automorphism` | Small abstract graph and vertex classes, first-party CPU | Manual graph. Frozen finite controls. |
| `first-party-coulomb-matrix-spectrum` | Atomic numbers and coordinates, first-party CPU | Manual features. Historical bounded two-site descriptor control. |
| `molstar-tmalign` | Two ordered C-alpha traces, pinned Molstar JavaScript worker | Manual traces, withheld in reviewed public profile. Two historical low-level controls; integration remains unqualified. |
| `webgpu-md-lj-shifted` | Explicit periodic sites and LJ parameters, WebGPU | Opt-in. Fixed four-particle reference; no general dynamics or real-GPU speed qualification. |
| `gpujs-webgpu-matmul` | Bounded 2–8 square f32 matrices, WebGPU | Opt-in and shared chain adapter. Software-WebGPU controls; no hardware speed claim. |
| `gansu-lite-h2-rhf` | Neutral singlet H₂, STO-3G, pinned WASM | Hosted-only opt-in. One independent fixed-length energy reference. |
| `highs-js-bounded-lp` | Two nonnegative continuous variables and up to four upper rows, WASM | Opt-in. Bounded continuous LP references; no MILP claim. |
| `highs-wasm-mt-lp` | Same bounded LP family, isolated WASM MT | Hosted-only opt-in. MT requested and worker activity observed; component rights and numerical overlap unresolved. |
| `onnx-runtime-web-matrix` | Fixed 2×2 f32 identity MatMul, isolated WASM | Opt-in. Bounded WASM readback; GPU attempt failed. |

The [PubChem picker](pubchem-picker.md) and [standalone solver](pubchem-mmff94-standalone.md)
passed bounded [single-record](https://github.com/wowo515151/crystal-developer/actions/runs/51328802908),
[shared adapter](https://github.com/wowo515151/crystal-developer/actions/runs/51330098468)
and [synthetic cancellation](https://github.com/wowo515151/crystal-developer/actions/runs/51329944859)
checks. The [HiGHS](https://github.com/wowo515151/crystal-developer/actions/runs/51183542195),
[WebGPU-MD](https://github.com/wowo515151/crystal-developer/actions/runs/51190211497)
and [GPU.js](https://github.com/wowo515151/crystal-developer/actions/runs/50984691540)
selected-path checks remain bounded to their respective inputs and backends.

The [standalone source](../scripts/serve-pubchem-mmff94.mjs) does not install
assets. Preserve source identity and distinguish provider errors, unsupported
inputs, missing runtime and solver failures. A selected SMILES is not a
preserved PubChem 3D conformer or proof of stereochemical equivalence. Other
registry methods retain their own contracts and evidence below.

### Published profile and readiness — 2026-12-23

The [normal Pages run](https://github.com/wowo515151/crystal-developer/actions/runs/51440325522)
at `e30a1204735b954ab3e319a6eb49501094c76a78` completed build, deployment and
actual-origin read-only verification. The [published workbench](https://wowo515151.github.io/crystal-developer/)
used the `al-only-v1` rights profile with 965 files, 87,206,989 bytes, 101 datasets
and 9,338 fields. The published solver check passed 177 checks across 19 admitted
routes, with 14 held checks and 39 images. Molstar and webgpu-q were withheld
and six checks omitted. Strict live integrations were skipped. This deployment
does not establish broader live-source, scientific or campaign acceptance.

The [actual-origin R1 readiness check](https://github.com/wowo515151/crystal-developer/actions/runs/51446633107)
passed the synthetic reference path against that deployment. Cold and warm
first-reference inspection took approximately 3,359 and 1,574 ms. Resource
Timing reported 2,027,763 and zero transfer bytes respectively. Cache and worker
visibility limit interpretation. The observed 33.1 MB is used Chromium
JavaScript heap, not process memory or physical-device evidence. The check does
not establish full public API, import, model or scientific acceptance.

### Owned workbench availability

The DataViewer registry is a source-level catalog. The
[owned manifest](../scripts/owned-workbench-manifest.json) emits a separate,
bounded application graph. Registry membership alone does not make a method
available in that application.

| Path | Owned workbench availability |
| --- | --- |
| `openchemlib-mmff94` | The shared PubChem profile, selection, adapter and worker are emitted. OpenChemLib 9.26.0 runtime, resources and license are included only when all three already-provisioned assets match the builder's receipt and pins. A missing runtime leaves the explicit run unavailable. |
| Generated pair-distance descriptor | The workbench exposes an explicit descriptor for selected generated indices, bounded to 32 points. No provider atom mapping is implied. |
| `nmajs-gnm` and generated relative GNM | The DataViewer's supplied-site WASM method is separate from generated geometry. The owned manifest does not emit the nmaJS path. Generated GNM remains experimental and unavailable for execution. The synthetic Chain D proof does not qualify generated studies. |
| Materials Cloud Al density | The owned builder includes the pinned stored field and library for the shared source reader. This is stored density inspection. Units are assumed and the density convention remains unresolved. NiO remains held. |

### Stored fields and periodic data

The default workbench keeps CAFES hidden and contains no field payloads.
The two-payload fixture lists 100 records and provisions only samples 1 and 2.
For the following seven observations, use the builder's
`{ cafes: 'catalogue' }` mode. The
[six-frame Chrome check](https://github.com/wowo515151/crystal-developer/actions/runs/51570498518)
at `61893e4b` compared four RHF orbital displays and three CCSD densities
with native output. The C2H2N2O filter returned four frames. Frame 225
of sample 171 and frame 248 of sample 172 gave distinct geometry and CUBE
hashes. Choose the [exact sample and frame](cafes-browser-field.md#reproduce-a-selection).
This was a hosted build check. Public availability and independent physical
accuracy remain unverified.

The standalone selector and opt-in workbench share the formula, frame and method
filter with [native SDK and agent discovery](cafes-field-study-native.md#filter-retained-field-metadata).
In the [hosted catalogue run](https://github.com/wowo515151/crystal-developer/actions/runs/51569667639),
99 supported MO 25 in the index. Four SDK and agent queries agreed. The
browser identified withheld bytes, permission denial, a service error and
an altered payload separately. Failed catalogue refresh cleared stale choices.
The [study check](https://github.com/wowo515151/crystal-developer/actions/runs/51569149052)
verified visible sample rows, stored observations and inert inspection. The
[project switch check](https://github.com/wowo515151/crystal-developer/actions/runs/51570188831)
at `a091c3ad` cleared prior samples, saved choices and unedited generated text
when the project changed. An edited draft remained visible. The new project
listed zero observations.

The
[SDK and agent](../packages/sdk/src/cafes-catalogue-derived-agent.mjs) expose
explicit selection and bounded stored-QH9 display sampling. The
[three-field hosted check](https://github.com/wowo515151/crystal-developer/actions/runs/51416848140)
and [two-field standalone browser check](https://github.com/wowo515151/crystal-developer/actions/runs/51418586317)
record their individual cases. The [opt-in workbench check](https://github.com/wowo515151/crystal-developer/actions/runs/51422031433)
at `ef0f4ac2` matched native observations for one RHF orbital and one CCSD
density, including cancellation and unavailable assets. The builder shares
the pinned catalogue and report. The existing two-payload mode remains available.
The [catalogue-mode check](https://github.com/wowo515151/crystal-developer/actions/runs/51435010032)
at `1e5572a0` verified all 100 compact payload identities in a 489-file,
21,623,029-byte build within the 512-file/64 MiB budget. Two newly provisioned
fields, qm9_000003 RHF MO and qm9_000004 CCSD density, matched native derived
identity. Cancellation, a deliberately withheld asset and cleanup passed.
The default build remains unprovisioned. Raw samples and the source shard are
excluded. Retain Li and Sun, CC BY 4.0,
DOI 10.5281/zenodo.23068308. Display sampling has no independent scientific
qualification and runs no new solver.

The [NOMAD SDK and agent](nomad-data-agent.md) support explicit search and
inspection with source-bound normalized XYZ hashes. The
[authored-response check](https://github.com/wowo515151/crystal-developer/actions/runs/51418739087)
passed at `9298192a`. The [public MgO attempt](https://github.com/wowo515151/crystal-developer/actions/runs/51420048999)
stopped during inspection with zero accepted records despite four HTTP 200
responses. Its precise cause remains unknown. A separate
[instrumented public screen](https://github.com/wowo515151/crystal-developer/actions/runs/51573875308)
at `6d71563b` stopped at the first selected entry's normalized
cell check after three Entries responses and one Graph response, all HTTP 200.
Zero records qualified. The [authored diagnostics](https://github.com/wowo515151/crystal-developer/actions/runs/51574132048)
at `7f63359d` distinguish an omitted lattice, an explicit null
and an unusable lattice. The public result does not distinguish those subtypes.
No alternate endpoint, inferred cell or scientific qualification was used.

The [packaged Pages profile](https://github.com/wowo515151/crystal-developer/actions/runs/51414285316)
at `3248ef54` passed 177 checks across 19 active routes, with Molstar and
webgpu-q withheld and six associated checks omitted. This was a hosted
loopback qualification. It does not establish deployment, rollback or
independent scientific validation.

The [candidate consumer check](https://github.com/wowo515151/crystal-developer/actions/runs/51432822590)
at `12e693df` compared native SDK, emitted CLI and serialized agent proposal
and screen outputs for JVASP-8555 and JVASP-5. Identity and unrelaxed geometry
agreed. Conditional charge is heuristic and reference comparison covers two
records. Model evaluation abstained. Invalid, cancelled and budget cases were
checked. Discovery planning, ranking, browser parity and physical qualification
remain open. The disabled custody workflow remains held.

Inspect `workbench-build.json` for the actual emitted files. A source manifest
or prior hosted result does not establish that optional assets are present in a
particular build. The [notice audit](https://github.com/wowo515151/crystal-developer/actions/runs/51352565417)
is a historical internal build check.

The [parallel branch check](https://github.com/wowo515151/crystal-developer/actions/runs/51330842925)
at `7ef89c04` covers malformed input and pre-abort without running the solver.
It does not qualify a full emitted path or parallel solve. The single-record
checks do not establish broad input coverage, chemical accuracy, fidelity to
actual source fields or coordinates, or public deployment.

### Bounded acquired-record paths

The exploratory PubChem cohort at `c6daa527` ([run](https://github.com/wowo515151/crystal-developer/actions/runs/51331334894))
completed 3 of 5 after two explicit pilot exclusions, with zero independently
validated cases. This pilot does not qualify a broad chemical class.
The application-free SDK/browser comparison at `025cf203` ([run](https://github.com/wowo515151/crystal-developer/actions/runs/51332602409))
agreed for retained CID 4133 energy and rounded coordinates within declared
tolerances; result hashes differed. This is engineering agreement for one
record, not independent scientific validation.

The fixed agent at `cf19182e` ([run](https://github.com/wowo515151/crystal-developer/actions/runs/51333425304))
checked exact selection, explicit run, negative and cancellation paths with
successful exit acknowledgment. The emitted workbench at `0ec8d15a`, source
`18df94a4` ([run](https://github.com/wowo515151/crystal-developer/actions/runs/51335419828)),
showed explicit run and SDK binding. [Persistence](https://github.com/wowo515151/crystal-developer/actions/runs/51336923651)
at `200e8966` was checked in the bounded workbench path. [Search order](https://github.com/wowo515151/crystal-developer/actions/runs/51337993703)
at `9f259bfb` selected CID 6590 only for formula search and ran named CID 8857.
The [shared geometry chain](https://github.com/wowo515151/crystal-developer/actions/runs/51338881860)
at `13dda67b` used generated rounded geometry. The descriptor was
[visible](https://github.com/wowo515151/crystal-developer/actions/runs/51339547084)
at `15e4f435` and [persisted](https://github.com/wowo515151/crystal-developer/actions/runs/51340437694)
at `d57cf999`. Caller-unverified export is inert and does not replay.

The owned-workbench package helper now reports retained MMFF94 replay baselines
and results in generic project export inspection. The [hosted check](https://github.com/wowo515151/crystal-developer/actions/runs/51490860921)
at a76eeb53 inspected one linked baseline/result pair with no execution during
inspection. The helper was exercised in the hosted package workflow; browser
rendering remains unobserved. Runtime@3 binds the browser-safe record inspector;
runtime@1 and @2 remain inspection-compatible, while explicit replay is limited
to runtime@3. This is a narrow package-inspection result, not broad replay or
scientific qualification.

The [broader exploratory cohort](https://github.com/wowo515151/crystal-developer/actions/runs/51344557371)
at `4cb3eb2d` requested, retrieved and prepared 12 records. Ten were eligible,
attempted, completed and converged, with two explicit pilot exclusions and
zero independently validated. Class hints are lexical only.

Shared COD selection at `d7b37ec7` covered five synthetic cases. The
[native COD data agent](cod-data-agent.md) at `dba7e066` adds explicit
exact-formula search and selected-record inspection through the same service.
It returns a periodic geometry decision and source-field representation hash.
The authored-response check passed locally and in [non-live hosted verification](https://github.com/wowo515151/crystal-developer/actions/runs/51410196361)
at `5f739360`, with the COD source closure unchanged. The live
endpoint returned ECONNREFUSED with zero selections. The targeted lattice and
manifest check at `ecf1edfd` ([run](https://github.com/wowo515151/crystal-developer/actions/runs/51333751409))
passed synthetically. This does not establish live periodic coverage.

The owned workbench now shows the same periodic decision and source-field
representation hash as the native agent after explicit selection. Its
[`cod-workbench-parity.yml`](../.github/workflows/cod-workbench-parity.yml)
checks the emitted workbench against two authored HTTP responses, one eligible
and one excluded. The check compares the decision, source fields and digest
with the native agent. It makes no live COD request and qualifies no solver.
The [hosted parity check](https://github.com/wowo515151/crystal-developer/actions/runs/51413137930)
passed at `fa18d1af`. Both authored decisions and source-field hashes matched
the native agent. Live COD coverage, solver execution and browser cancellation
races remain unqualified.

Stored Materials Cloud Al density passed [native and agent checks](https://github.com/wowo515151/crystal-developer/actions/runs/51341807395)
at `31a8310c` and the [emitted browser check](https://github.com/wowo515151/crystal-developer/actions/runs/51343390838)
at `8cb48d3e`. Retain CC BY 4.0 DOI attribution. QE units are assumed,
valence versus all-electron interpretation remains unresolved, and the path
reads a stored field without a new calculation. NiO remains held. The earlier
sparse-check failure remains historical evidence.

CID 180 mismatch remains unexplained. The fresh diagnostic at `429c94ea`
([run](https://github.com/wowo515151/crystal-developer/actions/runs/51335886955))
verified preparation but failed at FIXTURE_SDK_AGENT during exercise. No field
result was obtained.
The [terminal diagnostic record](chain-b-cid180-parity-diagnostic.md) retains
the unresolved phase and the limits of its comparison.

This is a bounded source and qualification record for 2026-12-21 UTC. The
[earlier screen](browser-gpu-opportunities.md) retains detailed source pins and
historical runs. Browser execution, independent workers, kernel threads and
WebGPU dispatch are separate capabilities. A software GPU adapter does not
establish hardware performance. No result below establishes physical accuracy
or public deployment readiness.

The table has 45 distinct paths. Existing qualified cohorts are listed alongside
source-only screens and parked paths. Direct GitHub-only package loading is
human-authorized for reputable packages. Each exact execution still requires
native clearance, and package metadata alone does not settle component rights.

| Candidate | Actual path and rights | Outcome and limit |
| --- | --- | --- |
| [OpenChemLib 9.26.0](chain-b-captured-ensemble.md) | BSD-3-Clause artifact with retained notices; MMFF94 authored-water minimization. | [Two browser workers](https://github.com/wowo515151/crystal-developer/actions/runs/50723538027) passed independent jobs and binding, cancellation, capacity and reuse checks. No kernel pthread or speed measurement. |
| [WebGPU-MD](webgpu-md-shifted-lj.md) | Apache-2.0 engine, MIT Three dependency; shifted Lennard-Jones pair forces. | [New mandatory compute](https://github.com/wowo515151/crystal-developer/actions/runs/50740153743) passed the fixed four-particle reference and common consumer on SwiftShader. The earlier 50726987955 consumer outcome remains unknown under its specific log refusal. No retrocredit, hardware, trajectory or general physical qualification. |
| [HiGHS-JS 1.16.1](https://github.com/ERGO-Code/highs-js/releases/tag/v1.16.1) | MIT, pinned loader and WASM; bounded continuous LP. | [Registry and fault cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50745716008) passed two independent single-threaded workers and ownership checks. No MILP or kernel threading claim. |
| [JAX-js 0.1.30](https://github.com/ekzhang/jax-js/tree/jax/v0.1.30) | MIT, [solve API](https://jax-js.com/docs/_jax-js/jax/numpy/linalg/solve), pinned ESM package. | [Package screen](https://github.com/wowo515151/crystal-developer/actions/runs/50830380652) passed. [Browser attempt](https://github.com/wowo515151/crystal-developer/actions/runs/50832958924) reached solve after initialization and input creation, then failed at JAX_SOLVE. Internal cause unknown; no numeric or dispatch proof. Registry withdrawn at `1edf6411d84b499b150b801678de314a1dd6cb7e`. |
| [Gmsh WASM 0.4.0](https://loumalouomega.github.io/GMSH-JS/) | GPL-2.0-or-later; isolated WASM meshing with requested workers. [Package screen](https://github.com/wowo515151/crystal-developer/actions/runs/50828085988) verified SRI and members. | [Initial run](https://github.com/wowo515151/crystal-developer/actions/runs/50829979040) failed GMSH_RUNTIME; [narrowed geometry run](https://github.com/wowo515151/crystal-developer/actions/runs/50831536556) failed GMSH_GEOMETRY. Exact internal cause unknown. No mesh or kernel concurrency proof; registry withdrawn at `3aa48d9a0741d57412da10f80e1b9956ebc1eea1`. |
| [LAMMPS.js 1.6.2](lammps-kokkos-archive-inspection.md) | KOKKOS JS and worker; MIT package metadata and GPL-2 license indicators. | [Inert archive inspection](https://github.com/wowo515151/crystal-developer/actions/runs/50723604191) did not establish the browser binary closure or component rights. No execution. Atomify documents optional CPU pthreads. |
| [GenerativeQC](https://qc.jinzhezeng.group/en/latest/user/web_workbench.html) | GPL-3.0-or-later source at `ae3c7806f6526c3703716b730dac5ac2ab73d612`; CPU WASM pthread option, separate GPU orbital evaluation. | [Source screen](https://github.com/wowo515151/crystal-developer/actions/runs/50741062760) found basis/coefficient dependencies and no ready matching browser closure. Custom build and component notices remain unresolved; no runtime qualification. |
| [Moorhen v1.2.2](https://github.com/moorhen-coot/Moorhen/releases/tag/v1.2.2) | BSD-3-Clause repository, Coot/CCP4 browser refinement; binary components need separate rights review. | Release exists, but kernel threading and small reusable closure were not established. No archive execution. |
| [MOrbVis](https://github.com/Yasuaki-Ito/morbvis) | BSD-3 code, WebGPU orbital/density evaluation from supplied coefficients. | [Publication](https://doi.org/10.1021/acsomega.6c04162) describes evaluation, not SCF. Bounded source inspection did not establish complete semantic closure. User-stopped view remains held. |
| [FEAScript 0.4.0](https://github.com/FEAScript/FEAScript-core/tree/9819f386fe5f46a82bf6292ea4f1a59db52bb450) | MIT core, Taichi Apache marker only; heat-conduction Jacobi GPU API. | Prebuilt bundles use Blob workers; linkage of the GPU worker and complete component rights were not established. No custom build or GPU run. Older 0.3.1 inspector failure remains distinct. |
| [webgpu-q](https://github.com/abgnydn/webgpu-q) | Pinned `aad6fc7525488242b0665a7e0c5df019a1810b02`; existing CPU RHF path. | Upstream describes a separate GPU density-fitting path. Basis, convergence and device contracts were not qualified for that path. |
| [GANSU Lite](https://github.com/Yasuaki-Ito/GANSU-Lite) | BSD-3-Clause, pinned `58237bc616e9795f393b3d5272805ecef6d377ad`; browser SCF WASM worker, optional SIMD. | [Bounded browser qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50974424962) passed two independent RHF/STO-3G workers for neutral singlet H₂ at 1.4 bohr within 1e−5 Eh of the [published reference](https://mochizuki-tus.github.io/QM_Textbook_EN/ch37_scf_roothaan_hall.html). Invalid input, cancellation and cleanup checked. JS fallback rejected. No GPU, kernel threading, performance or general physical qualification. |
| [RealQM](https://github.com/Claes542/RealMolecule) | Pinned `379df0a6d1ed777916622d649d8a0f5c57d239d7`; author-described browser approximate real-space QM. | Scientific model, validation and rights for the intended integration remain unverified. Parked. |
| [RDKit.js](https://github.com/rdkit/rdkit-js) | Pinned `2c0f400285f362510929d4fa7b381f1e82420f59`; browser WASM cheminformatics. | Independent molecule workers can be useful. No GPU or kernel-threaded numerical proof in this screen. |
| [GLPK.js](https://github.com/jvail/glpk.js) | GPL-3.0, asynchronous browser LP/MILP worker API. | Source lead only. No pinned qualified integration or kernel-thread proof. |
| [ebsdsim](https://github.com/ZacharyVarley/ebsdsim) | MIT, browser WebGPU EBSD demo; documented callable example is Python. | Thin browser API and diffraction data closure remain unestablished. |
| [Resonance](https://github.com/jlvoiseux/resonance) | GPLv3, Rust wgpu FDTD and Python API. | Vue frontend does not establish a browser compute kernel. |
| [Huygens](https://huygens.dev/) | Browser FDTD described by project site. | Pinned callable API and reuse rights remain unestablished. |
| [GANSU](https://github.com/Yasuaki-Ito/GANSU) | Pinned `2a6d946a20a6d7d9972fb066c112a49ef09e152d`; native CUDA/MPI/NCCL and OpenMP. | No browser execution evidence. |
| [GPU4PySCF](https://github.com/pyscf/gpu4pyscf) | Pinned `dc5d0301c5d34707781b06ed4930c5bd5a3587ea`; native CUDA/CuPy. | No browser runtime. |
| [OpenMM](https://github.com/openmm/openmm) | Pinned `efdc5bd8e9ea2dc465f424c9a79ef93458ac11ec`; native CUDA/OpenCL/Metal. | No browser execution established. |
| [NGL](https://github.com/nglviewer/ngl) | Browser GPU visualization. | Rendering does not establish numerical solver execution. |
| [OCC / xtb-wasm](browser-gpu-opportunities.md) | Pinned `6feba887d5658d1859adbd417dd8347a6ffb3bbc`; private neutral-water proof. | Public corresponding-source and rights closure remains held. No GPU claim. |
| [QFT RHF/STO-3G](browser-gpu-opportunities.md) | Pinned `c82e243ed7324d488d46ab55031cff3575680d55`; bounded hosted H₂ reference. | No browser GPU execution established. |
| [OR-Tools for Web 2.2.1](https://github.com/Axelwickm/or-tools-wasm/releases/tag/v2.2.1) | Apache-2.0 repository; [execution contract](https://github.com/Axelwickm/or-tools-wasm/blob/v2.2.1/docs/execution.md) documents CP-SAT/RCPSP thread settings. Commit `b5328eceb680d43d0d738bafd00c0f649f2f4a78`. | [Release inspection](https://github.com/wowo515151/crystal-developer/actions/runs/50826586504) found 36 members, two WASM and three worker-named members. Import classification and component rights remain unresolved; no solver or kernel concurrency test. |
| [ONELAB / Gmsh / GetDP](https://onelab.info/webapp/) | Browser-local meshing and FEM documented; web app AGPL-3-or-later, Gmsh/GetDP GPL-2-or-later. | No exact reusable GitHub build closure or threaded numerical path established. Application assets and model scripts need separate review. |
| [CasADi 3.8](https://web.casadi.org/blog/wasm-trajectory-lab/) | Browser WASM with Ipopt/fatrop; [CMake threading options](https://github.com/casadi/casadi/blob/main/CMakeLists.txt) are optional and off by default. | Shipped browser artifact threading and pinned component rights/closure remain unproved. Independent worker offload is distinct. |
| [Turbulence-sim](https://github.com/Wartets/Turbulence-sim) | Author describes SIMD/pthreads lattice-Boltzmann CFD and shared-memory headers. | Emscripten build required by README; no validated prebuilt browser benchmark or exact closure established. GPU particles are separate. |
| [Web Engine for Enhanced Dynamics](https://github.com/brotochola/Web-Engine-for-Enhanced-Dynamics) | ISC project describes Box2D 3.2 WASM pthreads/SIMD, separate worker and rendering. | Game rigid-body simulation; no validated materials/process fixture or isolated scientific closure established. |
| [KoFEM](https://github.com/mkofler96/KoFEM) | Browser FEM uses OCCT/Netgen and Rust solver WASM; AGPL-3-or-later project. | No kernel-thread proof; current Rust path differs from former MFEM. Broad component notices and closure remain unresolved. |
| [AWSM experiments](https://awsm.fun/experiments/) | Reviewed page was unavailable through the permitted web reader. | No reusable artifact or browser-thread evidence established. No alternate retrieval attempted. |
| [SOLIDIFY 8.6.0](https://github.com/fronkt/solidify) | MIT; pinned `6247461fcca948610c4e71b0d09d8b945130c024`. `src/sim.ts` composes WGSL through shader and unit modules. | App and benchmark releases do not establish a small standalone callable closure. Multiple modes remain unqualified; no execution. |
| [Flowlab](https://github.com/AleksandrRogachev94/flowlab) | MIT; browser WGSL f32 Navier–Stokes with CPU f64 comparison. | TypeScript/Vite raw shader imports; exact pinned standalone closure not established. No execution. |
| [Ergalics Studio](https://github.com/SnowLeopard-io/ErgalicsStudio) | Browser GPU numerical routines; exact pin and license unverified. | Broad multi-runtime closure remains unestablished. No execution. |
| [Steel 0.1.0](https://github.com/skild-ai/steel-webgpu) | Apache-2.0 engine at `fb730f15d967f976a53ec0b0ff95cfa9c2626afd`; robot assets BSD/MIT. NewtonSteel contact computation is distinct from the Three renderer. | Reusable runtime and validation closure unestablished. The missing GitHub prebuilt finding was path-specific; a separately reviewed npm route could be eligible. No execution. |
| [WasmGPU](https://zushah.github.io/WasmGPU/) | v0.10 generic browser GPU compute toolkit. | A toolkit can host numerical operators; no specific ready solver and reference contract was established in this screen. |
| [NGSolve WebGPU](https://github.com/CERBSim/ngsolve_webgpu) | Browser WebGPU rendering integration. | Rendering evidence does not establish a browser numerical solve. |
| [ONNX Runtime Web 1.31.1](https://github.com/microsoft/onnxruntime/tree/v1.31.1/js/web) | MIT package; upstream LICENSE and third-party notices need distribution review. Fixed 2×2 MatMul through WASM and WebGPU modes. | [Combined run](https://github.com/wowo515151/crystal-developer/actions/runs/50836547725) at `a38139e1ebf1f5187095f516ed2be1eaea4792c2` passed WASM identity and observed nested worker messages with two threads requested. WebGPU failed ORT_SESSION_RUNTIME; exact cause and dispatch unknown. Combined job failed. After source containment, [WASM-only consumer](https://github.com/wowo515151/crystal-developer/actions/runs/50838145388) at `b2cb660dd6feae3a6a24217679f3cc90ec8ad5e0` passed two fixed matrices, nested worker messages and pre-worker GPU rejection. No kernel overlap, speed or GPU qualification. |
| [PFFFT.wasm](https://github.com/JorenSix/pffft.wasm) | BSD-2-Clause repository, pinned `643be864ca456724e1a6b74b41ee557674b70290`; committed scalar/SIMD WASM builds. | Wrapper applies a Hamming window and accepts float32 powers of two from 32 to 4096. No shared-memory kernel or GPU path established. Component notices and exact callable closure need review before integration. No execution. |
| [fea_app](https://github.com/RomanShushakov/fea_app) | Pinned `167a05179fef0fb8a4682f8e0ed6f704575ee1b6`; source describes WebGPU CSR PCG and block Jacobi. | Repository license was unestablished and no prebuilt matching browser WASM was found. Parked without execution or a new toolchain. |
| [wgpu-fft](https://github.com/rayan-syed/wgpu-fft) | WebGPU FFT source; repository license unestablished. | Native/CMake or Emscripten build path and no matching prebuilt browser closure found. No execution. |
| [wgsl-fft](https://github.com/larsjoost/wgsl-fft) | MIT Rust wgpu crate with FFT kernels. | No standalone browser WASM artifact established. Native crate support does not prove a callable browser closure. No execution. |
| [GPU.js 2.24.1](https://github.com/gpujs/gpu.js/tree/95c1d6922e8f14f1a9693193c9efe69cfd58dd48) | MIT, pinned browser bundle and license. Explicit WebGPU backend supports a fixed matrix-product kernel; the library also exposes CPU and WebGL modes. | [Registered consumer qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50976405441) passed the exact authored 2×2 product, invalid-input and cancellation checks. The worker observed compute dispatch, queue submission and buffer readback. The run used software-GPU flags; no hardware, speed, general solver or broader numerical qualification is implied. No fallback accepted. |
| [TensorFlow.js](https://github.com/tensorflow/tfjs) | Apache-2.0 tensor operations and a WebGPU backend. | A toolkit may provide useful numerical operators, but no small pinned operator, backend closure and explicit non-fallback dispatch proof were established here. No execution. |
| [cpsat-js 1.6.0](https://www.npmjs.com/package/cpsat-js/v/1.6.0) | Package metadata and README advertise CP-SAT with optional browser threading and isolation requirements. | The proposed package-screen operation was natively rejected before process creation. Private receipt `cpsat-js-screen-999f839f-c325-4e32-8245-c863b2f72012/native-rejection.json`. Archive rights and runtime closure remain unverified. No retry, alternate acquisition or execution. |

The direct GitHub-only package authority covers reviewed exact versions and
native-cleared workflows. It does not waive rights, permit local foreign-code
downloads, or authorize retrying a refused operation. Preserve exact failures
and held output routes. New numerical or threading claims need their own actual
mandatory compute and readback evidence.

## DataViewer consumer boundary — 2026-12-22 UTC

GANSU and GPU.js compute results above are dated hosted qualifications. The
registry imports their hosts only on explicit use,
so the default module graph does not require that hosted-only closure. The
[first import check](https://github.com/wowo515151/crystal-developer/actions/runs/50977579935)
failed at IMPORT. Its source omitted a required `.js` module from the test
server allowlist. The [corrected check](https://github.com/wowo515151/crystal-developer/actions/runs/50978164646)
passed default and opt-in metadata lookup using copied pinned DataViewer files
and the actual site versioning transform. It did not execute a solver, build
the complete site, provision public assets or qualify the opt-in runtime on
Pages. The later selected-path build emits the shared scheduler for existing
adapter consumers. HiGHS and ONNX runtime assets still require separate
provisioning for deployed opt-in use.

The normal DataViewer builder now stages the pinned GPU.js bundle and original
GPU.js, Acorn and vendored wiretap notices, and emits the shared scheduler as
browser JavaScript. The [notice inspection](https://github.com/wowo515151/crystal-developer/actions/runs/50983742607)
identified Acorn and the wiretap MIT attribution in the pinned source. The
[selected emitted-path check](https://github.com/wowo515151/crystal-developer/actions/runs/50984691540)
passed the registered GPU.js consumer from the ordinary staging and versioning
functions at `01a4129576a1767539b761de9c3a33c5481e0c22`. It used software WebGPU,
not a public deployment or physical GPU. The HiGHS host uses the emitted
scheduler; its runtime provisioning was not changed.

GANSU remains hosted-only. Its pinned Rust lock lists wasm-bindgen and eleven
other dependency crates. The prebuilt WASM's complete standard-library and
toolchain notice set is not established by the repository license and lock
alone. No GANSU runtime is published by the normal builder.

The [inert GANSU metadata screen](https://github.com/wowo515151/crystal-developer/actions/runs/51260287371)
observed the same `rustc 1.93.1 (01f6ddf75)` producer in both pinned WASM variants.
The [official Rust release metadata screen](https://github.com/wowo515151/crystal-developer/actions/runs/51260720903)
bound that release to Rust commit `01f6ddf7588f42ae2d7eb0a2f21d44e8e96674cf`.
Rust's [COPYRIGHT](https://github.com/rust-lang/rust/blob/01f6ddf7588f42ae2d7eb0a2f21d44e8e96674cf/COPYRIGHT)
describes the generated `COPYRIGHT-library.html` notice. The producer field
does not attest the original build or the complete linked components. Neither
that generated notice nor an exact linked-component attestation was established
for the GANSU artifacts. Normal staging remains unsupported. The prior two-worker
qualification covers independent workers, not kernel threads or speed.

The [TensorFlow.js 4.22.0 WebGPU backend](https://github.com/tensorflow/tfjs/blob/master/tfjs-backend-webgpu/README.md)
requires a matching core and backend bundle and explicit backend selection.
Matrix multiplication would duplicate the qualified GPU.js operator. A
distinct solver would require selecting and checking its constituent kernels
and observing dispatch without backend fallback. No such solver closure was
qualified. [PFFFT.wasm](https://github.com/JorenSix/pffft.wasm) provides a
Hamming-windowed forward transform in scalar and SIMD builds. SIMD is not
shared-memory threading or WebGPU. Independent wrapper workers would not prove
either capability. Both remain source-only screens.

## Second bounded MT/GPU pass — 2026-12-22 UTC

The 45-path table above is the prior screen. Nine additional upstream paths
are recorded below. Revisited existing paths, including TensorFlow.js, were
not counted again. The source-only decisions describe the inspected paths,
and do not establish execution or deployment.

| New path | Evidence and disposition |
| --- | --- |
| [highs-wasm](https://github.com/the-aiway/highs-wasm/tree/b76a69ac4e582d4ddff7e1be30548b34f62f905c) | Alternate HiGHS wrapper 2.0.0, HiGHS submodule `3be639f037e0001b617c59830d3965f246ab5beb`. [Hosted source screen](https://github.com/wowo515151/crystal-developer/actions/runs/51094839541) found the README MIT claim, absent package license and separate MT assets. [Registered browser qualification](https://github.com/wowo515151/crystal-developer/actions/runs/51096589932) passed two fixed continuous LPs with primal/dual certificates, forced MT, shared memory, two nested workers and eight messages. Two threads were requested. No numerical overlap, speedup, MILP or hardware claim follows. The package lacks a license field and root LICENSE/NOTICE; the README install example names another owner. The runtime is hosted-only and not provisioned for public distribution. |
| [WebGPU Compute Exploration](https://github.com/scttfrdmn/webgpu-compute-exploration/tree/5fe96eb267bb1d4a35fab87aff1c4c30e857172c) | MIT repository. [N-body source](https://github.com/scttfrdmn/webgpu-compute-exploration/blob/5fe96eb267bb1d4a35fab87aff1c4c30e857172c/js/examples/nbody.js) embeds softened gravity and Barnes–Hut WGSL. The [SPH source](https://github.com/scttfrdmn/webgpu-compute-exploration/blob/5fe96eb267bb1d4a35fab87aff1c4c30e857172c/js/examples/sph-fluid.js) imports timer and WebGPU utilities. [Contract screen](https://github.com/wowo515151/crystal-developer/actions/runs/51100521630) identified `initSPHFluid(gpuDevice)` and `measureSPHFrame(gpuDevice, OBJECT, warmup, repeats)`, plus a `sphDensities` reference export. The source screen did not establish caller-controlled frame state, readback semantics or a full-frame independent reference suitable for a thin adapter. No solver execution. The demo's periodic LJ, wave and windowed FFT are distinct from the existing qualified shifted-LJ path. |
| [WebGPU Fluid Sim](https://github.com/jeroenwjb/webgpu-fluid-sim) | Reported pressure projection with multigrid, red-black Gauss–Seidel and Jacobi. TypeScript/Vite source; exact commit and reuse license remain unestablished. No standalone callable closure or execution. |
| [Metarapi fluid sim](https://github.com/metarapi/fluid-sim-webgpu) | MIT project reports GPU PCG pressure and subgroup scans. Requires subgroup support and Vite shader imports; exact pin and standalone closure remain unestablished. No execution. |
| [Holtsetio softbodies](https://github.com/holtsetio/softbodies) | MIT Three.js TSL tetrahedral compute demo. The Three.js closure and quantitative FEM validation remain unestablished. No execution. |
| [POUNCE](https://kitchingroup.cheme.cmu.edu/pounce/wasm.html) | Browser nonlinear optimization is documented using Rust WASM without threads. No MT/GPU proof or pinned project integration. |
| [Z3 full](https://github.com/wi-ski/z3-solver-full) | Node-specific loader and independent workers; browser loader is described as planned. No browser kernel-thread qualification. |
| [Optimization solvers](https://github.com/fedemagnani/optimization-solvers) | WASM demo advertised. No established threaded or GPU numerical path in the reviewed material. |
| [Webblas](https://github.com/waylonflinn/weblas) | WebGL BLAS primitives, distinct from WebGPU compute. No new solver-specific capability established beyond the existing qualified matrix path. |

The alternate HiGHS wrapper is distinct from the earlier HiGHS-JS single-thread
cohort. Shared memory and worker messages establish runtime conditions and
communication, not measured simultaneous numerical execution. The new opt-in
adapter requires pinned assets and cross-origin isolation. No normal public
asset staging was added for it.

The [initial ORT selected-path attempt](https://github.com/wowo515151/crystal-developer/actions/runs/51091754172)
and [corrected reader attempt](https://github.com/wowo515151/crystal-developer/actions/runs/51092152621)
failed at STAGE. The [fixed-enum diagnostic](https://github.com/wowo515151/crystal-developer/actions/runs/51092790070)
failed at ASSETS/ORT_STAGE_ARCHIVE. The internal archive cause is unknown.
The experiment was restored to its exact pre-experiment source in
`3177e1683e69d7614b950993b576b856276202a1`. The older WASM-only qualification
remains scoped to its original hosted path. Normal ORT provisioning is unproved.
GPU.js selected staging passed its earlier emitted-path check on software WebGPU.
GANSU remains hosted-only pending complete runtime notices. The normal HiGHS-JS
selected builder now stages the pinned 1.16.1 loader, WASM and MIT notice and
emits the scheduler. The [selected-path packaged check](https://github.com/wowo515151/crystal-developer/actions/runs/51183542195)
passed the actual versioned opt-in page, fixed primal/dual example, invalid
input and pending cancellation acknowledgment at source
55091837a73b65c6ea82a8f4286f955a410b8d34. The documentation-only successor
c3564e9ee61cabca0c2862d9a6b7fceb1ff606c7 records that result. The earlier
checkout failure 51183261673 preceded execution. Full site build and public
deployment remain unverified. No general LP, MILP, hardware or speed claim
follows. The separate threaded wrapper remains rights-held.
The CP-SAT native refusal remains operation-specific, with no retry or reroute.

The first [WebGPU source screen](https://github.com/wowo515151/crystal-developer/actions/runs/51098448569)
failed without a classified cause. The [fixed-phase screen](https://github.com/wowo515151/crystal-developer/actions/runs/51098701526)
stopped at IMPORTS for the MD module. After binding the pinned WebGPU utility,
the [source inventory](https://github.com/wowo515151/crystal-developer/actions/runs/51099221354)
passed. The [callable screen](https://github.com/wowo515151/crystal-developer/actions/runs/51099744835)
failed at SUMMARY after three named metadata steps completed. The final SPH
contract screen passed. These were inert source inspections, with no upstream
evaluation or GPU dispatch. The reported GPU and CPU test references are source
markers, not executed project tests. No additional GPU solver was integrated
from this repository.


## Selected WebGPU-MD provisioning

The [selected emitted-path check](https://github.com/wowo515151/crystal-developer/actions/runs/51190211497)
passed at source `52de608e3231eae879ac3b2d9fb19cd5ae6d6826`. The normal DataViewer
builder now stages the existing fixed WebGPU-MD shifted-LJ runtime and its
Apache-2.0 and MIT notices. Three 0.181.2 is bound to GitHub commit
`7a4f6b6637fbf10f1f36c9bb1f34b32452e516c6` and the exact core and license blobs.
The check used the actual selected staging, emitted scheduler and versioned
DataViewer solver page, with explicit opt-in, fixed four-particle reference comparison,
invalid-input rejection and no default registration. SwiftShader supplied
software WebGPU. Cancellation remains cooperative after submission. Full site
build, public deployment, physical GPU, speed and trajectory qualification remain
unverified. This is an existing path, not an additional distinct candidate.

## GPU.js bounded result verification

The explicit GPU.js matrix adapter checks each returned cell against a bounded
f32-input dot-product reference before publishing a result. The acceptance
bound is `1e-6 + gamma(2n) * sumAbs`, where `u = 2^-24` and
`gamma(k) = ku / (1 - ku)`. The absolute floor covers near-zero and subnormal
effects. The reference is a correctness check, never a CPU fallback. The
result reports the maximum absolute discrepancy and the policy identity.
The selected DataViewer browser check covers the existing 2×2 fixture, a
signed fractional 3×3 case, and the 8×8 size limit. Hardware, speed and
general numerical accuracy remain unqualified. The versioned source profiles
retain historical identities and bind current canonical sources separately.

## Retained JARVIS and inert package boundaries

The [retained structure](retained-structure.md), [geometry projection](retained-geometry.md)
and [reciprocal-plane](retained-reciprocal-plane.md) native interfaces use the
fixed `retained-jarvis-v11` source profile. The [listing](https://github.com/wowo515151/crystal-developer/actions/runs/51455188726)
covered 28 records and three selected source geometries. The separate
[projection](https://github.com/wowo515151/crystal-developer/actions/runs/51456611581)
projected 25 of 28 records under the complete ordered three-dimensional cell
limit of 12 sites. JVASP-42723, JVASP-43052 and JVASP-87336 exceeded the limit
with 28, 14 and 30 sites. Projection does not execute an operator.

The [native operation](https://github.com/wowo515151/crystal-developer/actions/runs/51457749782)
completed JVASP-1002 (100), JVASP-10076 (010) and JVASP-1219 (111) through the
shared scheduler and first-party reciprocal-plane operator. SDK and serialized
agent results matched, and reciprocal duality and d-spacing were checked at
relative tolerance `1e-9`. Unsupported, missing, invalid and pre-cancelled
requests were rejected. The public route is inactive. Portable Chain E,
strict types and physical qualification remain open. No measured properties
are inherited.

The owned-workbench retained-plane panel also supports project-free list,
applicability check and explicit run against that fixed JARVIS pack. Its
[hosted project-free check](https://github.com/wowo515151/crystal-developer/actions/runs/51513677095)
at `b48c3037` matched the native result for JVASP-104 `[0, 1, 0]` and checked
projectless controls, unsupported input, cancellation and stale-selection
suppression. JVASP-42723 exceeds the 12-site limit and cannot run. Saving,
reading project records and exporting require an open project. The separate
Chain E page and public route do not offer this selector.

The [hosted restore check](https://github.com/wowo515151/crystal-developer/actions/runs/51562052051)
at 5c998902 verified that an empty workbench can inspect a saved JVASP-104
package in memory and reject modified evidence. Explicit restoration in a
third profile created a distinct IndexedDB project. Opening that ID after
a document reload preserved the authoring project ID and record hash.
The pack remained reference-only and its license unresolved. This check
covered no process restart, replay, public deployment or physical validation.

The [actual-origin inert package check](https://github.com/wowo515151/crystal-developer/actions/runs/51451190747)
exported and separately imported one authored incomplete package with three
missing dependencies. Tampered packages were rejected and the active project
was unchanged. No study, solver or replay ran, and scientific qualification
was not assessed.
