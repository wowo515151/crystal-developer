# Browser solver pages

This directory contains the reusable solver directory, a result page shell, and the evidence-gated adapter registry. A registered adapter must perform the numerical calculation in the browser; source lookup, remote viewer pages, and structure rendering alone do not qualify.

## Adapter contract

Register an object in `registry.mjs` with a stable ID, display information, reviewed HTTPS evidence, an input example, stated limits, and a `run(input, { signal })` function. `run` returns a Promise for an object containing a short summary, finite numeric metrics, optional supported geometry, and validated provenance. Geometry is rendered with the pinned DataViewer 3Dmol library. Adapter and user text is displayed with DOM text nodes. Arbitrary JavaScript is never passed to `eval`, `Function`, or dynamic code loaders.

The page exposes `window.CrystalSolvers.list()`, `window.CrystalSolvers.run(id, inputObject)`, and `window.CrystalSolvers.getState()` for browser scripts. The page's JSON textarea uses the same object schema. Result JSON includes metrics, geometry text, and adapter provenance; the Download JSON control exports that same object. `AbortSignal` cancellation must stop adapter work, and clearing output invalidates any pending result.

## OpenChemLib MMFF94

The first adapter accepts a single `smiles` string plus an optional `maxIterations` integer (50–4,000). A module worker uses OpenChemLib JS 9.26.0, one adaptive conformer with seed 1, and the MMFF94 force field. It returns initial and minimized total energies, energy change, explicit atom count, minimizer return code, XYZ coordinates, and method/provenance fields. The force-field energy uses kcal/mol; coordinates use the ångström convention. Optimization passes `funcTol=1e-6`, `gradTol=1e-4`, and the requested maximum iteration count. See the [conformer generator API](https://cheminfo.github.io/openchemlib-js/classes/ConformerGenerator.html), [force-field API](https://cheminfo.github.io/openchemlib-js/classes/ForceFieldMMFF94.html), and [minimizer options](https://cheminfo.github.io/openchemlib-js/interfaces/ForceFieldMinimiseOptions.html).

This is classical molecular mechanics, not an electronic-structure calculation. It minimizes one generated conformer and makes no ensemble ranking, global minimum, chemical validity, or empirical accuracy claim. Unsupported atom types, missing force-field parameters, failed conformer generation, and non-convergence are returned as visible errors; the adapter does not silently switch methods.

The release build must provide the pinned browser module at `assets/solvers/openchemlib.js`, its `assets/solvers/resources.json`, and the BSD-3-Clause license text at `assets/solvers/openchemlib-LICENSE.txt`. The application does not contact npm or a solver service at runtime.

## Quantum Field Molecules RHF/STO-3G

The QFT adapter accepts exactly four JSON fields: `xyzText` (XYZ coordinates in ångströms), `charge: 0`, `multiplicity: 1`, and `basis: "STO-3G"`. It is limited to neutral singlets with H/C/N/O atoms, at most eight atoms, finite bounded coordinates, and an even electron count. Each request performs one Restricted Hartree–Fock single-point calculation on the supplied geometry; it does not optimize the geometry. The reported total energy is read from `scf.E`, with electronic and nuclear terms explicitly read from `scf.Eelec` and `scf.Enuc`; units are Hartree (`Eh`). Other engine outputs are not included or validated.

The independent numerical check is limited to H₂ at 0.735 Å with RHF/STO-3G, compared against the documented PySCF total-energy reference within 2×10⁻⁵ Eh. Water is used only for finite, converged behavior checks; this is not a broader accuracy claim. The integration pins [quantum-field-molecules commit `c82e243ed7324d488d46ab55031cff3575680d55`](https://github.com/W1neSkin/quantum-field-molecules/tree/c82e243ed7324d488d46ab55031cff3575680d55), licensed MIT. The guarded Pages workflow stages its twelve reviewed core modules and original license from the hosted source API into `.runtime/qft-rhf-staged-qft-<commit>/assets/solvers/qft-<commit>/`, verifies pinned hashes, then publishes them under `assets/solvers/qft-<commit>/`. No upstream code is acquired or executed on the workstation.

## OCC GFN2-xTB proposal

A separate private hosted Chrome trial verified the pinned xtb-wasm/OCC runtime on neutral closed-shell water against a native xTB reference. The proposed shared adapter, isolated package lock, bundler, and license/source packet are retained under `solver-pipeline/occ-runtime/`. This route is skipped in the current public release: the native source/build recipe uses floating dependencies and the original resolved-source artifact is unavailable, so corresponding-source closure for the shipped WASM has not been established. The method is not registered in the public app and its runtime is not staged in the Pages build. Revisit after original resolved-source provenance or a separately reviewed pinned-source build is available.

## First-party Hückel π graph model

The Hückel chooser includes the existing benzene cycle and six-site path plus two ten-site fused graphs (6+6 and 5+7 rings). The two fused inputs supply ten schematic carbon pz coordinates and eleven conjugation edges; the graph defines the adjacency Hamiltonian, not the coordinates. The frozen references compare all orbital energies, pi-only energy, frontier gap, site populations and caller-ordered edge bond orders. These are analytic development fixtures under illustrative unfitted α=0 and β=−1 eV parameters, not experimental or held-out validation. The visualization shows supplied labeled graph points, not atomistic geometry or orbital shapes.

## nmaJS Gaussian Network Model

The nmaJS adapter accepts 2–64 finite coordinate triples, a positive distance cutoff, and a requested count of positive modes. It reports the pinned engine's Kirchhoff graph eigenvalues and relative, uncalibrated node fluctuation scores. A connected contact graph is required. The 3D view renders supplied site coordinates, GNM contact edges, and relative node scores; edges are spatial contacts, not chemical bonds, and scalar GNM values do not define unique displacement directions. It does not calculate energy or molecular dynamics.

## First-party GNM correlation row

The first-party GNM page leaves correlation output off by default. Choose a
one-based site in “Optional GNM correlation row” to add that site's normalized
selected-mode scalar correlations to numeric results. This does not recolor the
3D network: its node colors continue to show relative fluctuations. Correlations
do not describe displacement directions, trajectories, or calibrated biology.
The JSON API accepts the optional integer field `correlationReferenceSite` in
the existing GNM input; omit it for the original result. `CrystalSolvers.run`
uses the same input and returns the same numeric result displayed in the page.

## First-party anisotropic network model

The five-field input is `name`, `coordinatesAngstrom`, `cutoffAngstrom`, `modeCount`, and `springScale`. For 4–20 supplied sites, the route constructs a central-force Hessian from strict coordinate-distance contacts and reports the selected positive eigenvalues plus relative, uncalibrated per-site covariance traces. Connected frameworks must have exactly six rigid zero modes, and mode selection cannot split a degenerate group. The tetrahedron example is compared with a frozen analytical reference. These values are not physical frequencies, calibrated B-factors, atomistic energy, or molecular-dynamics output; supplied coordinates define contacts and directions and are shown without optimization. Method reference: Eyal, Yang, and Bahar (2006), “Anisotropic network model: systematic evaluation and a new web interface,” [journal article](https://academic.oup.com/bioinformatics/article/22/21/2619/251345) and [University of Pittsburgh PDF](https://anm.csb.pitt.edu/anmdocs/2619.pdf).

The first-party ANM route also accepts a separate six-field mass-weighted variant by adding `relativeMasses` to the original input. It accepts 4-8 sites within +/-20 Angstrom, with one finite relative mass in [1,16] per site; the original five-field mode retains its 4-20-site scope. This first-party central-contact model reports selected mass-weighted eigenvalues and square-root relative model angular-frequency factors. Relative masses are caller-supplied model ratios, not element or atomic-mass assignments. These factors are not physical frequencies or calibrated normal modes. The variant reports no covariance, eigenvectors, energy, forces, or molecular dynamics. Five additional tetrahedron examples are included in the analytic-reference checker.

The release stages the reviewed nmaJS source commit `cb63218e4b611aec61b421d31e6eb1828567b382` and retains its MIT license plus the applicable GCC GPL-3.0 with Runtime Library Exception 3.1, Reference-LAPACK/ReferenceBLAS, and separate Intel LAPACKE license notices under `assets/solvers/nmajs-cb63218e4b611aec61b421d31e6eb1828567b382/`. Only the numerical geometry, diagonalization modules, required WASM runtime, and original notices are published.

## OpenMM explicit Lennard–Jones pair

The OpenMM adapter evaluates exactly two generic sites with explicitly supplied sigma, epsilon, and separation. It reports one OpenMM 8.2 Reference-platform single-point potential energy and forces, compared with the analytic 12/6 pair equation. Energy units are kJ/mol, force units are kJ/(mol nm), and displayed coordinates are in angstroms. It has no bonds, periodic boundaries, Sage/RDKit parameterization, minimization, or claim of molecular accuracy.

The chooser includes four frozen analytic pair cases: the attractive reference geometry, zero potential with a repulsive force, an attractive tail with doubled epsilon, and a short-range repulsive pair. They exercise the existing explicit two-site model and do not add molecular parameterization or broader force-field validation.

The guarded release stages the pinned Molarium Local Lab 1.0.0 wrapper and OpenMM 8.2 WASM by exact size and SHA-256, with original MIT/Apache and third-party notice texts under `assets/solvers/openmm-molarium-v1.0.0/`. The runtime fetches only same-origin versioned files and rechecks the wrapper and WASM hashes before initialization.

## LAMMPS serial two-site Lennard–Jones pair

The LAMMPS adapter runs a fixed two-site, nonperiodic `pair_style lj/cut` request through the pinned `lammps.js@1.6.2` serial runtime. Input is limited to `initialDistance`, `epsilon`, `sigma`, `cutoff`, and `maxIterations`; arbitrary LAMMPS script text is not accepted. It reports raw reduced Lennard–Jones energy values, the requested-separation analytic 12/6 energy reference, the pair separation exported as `Float32Array`, and the local minimum compared with `-epsilon` and `2^(1/6) * sigma`. Length metrics are reduced by sigma. The two display sites are schematic and do not represent argon or another physical species.

The four curated examples vary epsilon or sigma while remaining within the same two-site reduced-unit contract. They use frozen analytic development references for the initial pair energy, Float32-exported separation, minimum energy and minimum separation. Energies remain raw reduced LJ values and are not divided by epsilon; reported distances are divided by sigma. These examples exercise the existing route and do not add a new solver engine or establish molecular accuracy.

The wrapper is pinned to [lammps.js commit `c6e5499716c87ba688d60e9b90edbc49d5fb748c`](https://github.com/andeplane/lammps.js/tree/c6e5499716c87ba688d60e9b90edbc49d5fb748c); native LAMMPS is pinned to [commit `098ffdefa525cabc82272925de02e9884f58c657`](https://github.com/lammps/lammps/tree/098ffdefa525cabc82272925de02e9884f58c657). The selected [build recipe](https://github.com/andeplane/lammps.js/blob/c6e5499716c87ba688d60e9b90edbc49d5fb748c/cpp/build.py) is the serial MOLECULE build with MPI stubs; Atomify and KOKKOS variants are excluded. The source packet publishes the selected wrapper/native source, build inputs, patches, custom interfaces, and notices at the [corresponding-source archive](https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-corresponding-source.tar.gz), with its full file inventory at the [source packet manifest](https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/source/lammps-source-packet-manifest.json). The [runtime manifest](https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/runtime-manifest.json) records archive, source inventory, build recipe, and runtime SHA-256 hashes. Both original GPL-2.0 license texts, the project's MIT license, npm's separate MIT metadata claim, and the lock-pinned 3Dmol BSD-3-Clause license are published in [the full notice index](https://wowo515151.github.io/crystal-developer/assets/solvers/lammps-js-1.6.2-c6e5499/notices/THIRD_PARTY_NOTICES.txt). The source publisher records the selected source/build closure but does not execute the upstream build or make a bit-identical rebuild claim.

## webgpu-q CPU RHF/STO-3G H₂

The adapter is limited to a neutral singlet H₂ RHF/STO-3G single point at supplied coordinates. It executes the pinned CPU path; WebGPU is not used and geometry is not optimized. It reports total energy, the derived electronic energy (total minus nuclear repulsion), nuclear repulsion, convergence, iterations, and the supplied XYZ. The independent total-energy reference is H₂ at 0.735 Å within 2×10⁻⁵ Eh; this does not establish broader molecular accuracy.

The hosted build stages the CPU-only source closure from webgpu-q commit `aad6fc7525488242b0665a7e0c5df019a1810b02` and bundles it with the reviewed MIT, PySCF-derived Apache-2.0, and EMSL Basis Set Exchange CC-BY-4.0 notices under `assets/solvers/webgpu-q-v0.12.0/aad6fc7525488242b0665a7e0c5df019a1810b02/`. No upstream source is acquired or executed on the workstation.

## First-party Debye point scattering

The exact five-field input is `name`, `coordinatesReduced`, `weightsReduced`, `qValuesReduced`, and `siteLabels`. It accepts 2–32 generic caller-supplied points, real reduced weights, and 1–64 strictly increasing q values in the frozen range. The original static isotropic calculation reports site count, total supplied reduced weight, and one raw intensity per q using `I(q)=sum(w_i²)+2 sum(i<j,w_i w_j sinc(q r_ij))`, with `sinc(0)=1`. The fixed four-case analytical gate covers 28 metric values and 30 centered coordinate components; it is not a uniform accuracy guarantee across all valid inputs.

The viewer displays only caller-labeled generic points shifted to their unweighted arithmetic center, with no edges or node values. Coordinates, weights, q, and intensities use arbitrary reduced units; display scale is one Å per reduced length only. The model does not assign atoms, species, form factors, bonds, solvent, disorder, or physical scattering units, and it does not claim experimental or molecular accuracy. The original first-party implementation is covered by the repository MIT license.

## Release acceptance route

The former OCL-only private pilot is disabled because it cannot stage the QFT runtime under the required workflow gate or verify the complete registry. Use the manually dispatched, default-branch-only `dataviewer-pages.yml` workflow for hosted source staging, packaged Chrome checks, and final published-origin acceptance. The normal release workflow checks all fifteen registered routes and retains bounded JSON plus PNG evidence.

## Completion boundary

A solver page is complete when it has evidence for browser computation, source terms, numeric output and 3D output; checked input and error behavior; Chrome browser coverage of its supported and rejected inputs; and hosted GitHub Pages verification. Numerical engines are acquired and built only in the explicitly gated, reviewed hosted workflow; package hooks remain disabled.

## First-party complete distance geometry

The three-field input is name, squaredDistancesAngstrom2, and siteLabels. For 2–20 sites, the adapter double-centers a complete, finite, symmetric squared-distance matrix and reconstructs its centered 1–3D coordinates from the positive Gram eigenpairs. It reports rank, positive Gram eigenvalues, every pairwise reconstruction residual, and centroid. The four curated examples cover a tetrahedron, planar square, line, and scaled tetrahedron against frozen exact analytical references. This is classical multidimensional scaling from supplied complete distances, not an atomistic or molecular energy method. Pair lines are distance constraints, not bonds; incomplete distances, chirality, atom identity, unique orientation, or molecular accuracy are not inferred. The implementation is original first-party code under the repository MIT license; its method background includes the [Euclidean distance geometry survey](https://arxiv.org/abs/1205.0349) and [multidimensional scaling paper](https://arxiv.org/abs/2303.05682v2).

## First-party proper rigid point superposition

The exact four-field input is `name`, `sourceCoordinatesAngstrom`, `targetCoordinatesAngstrom`, and `siteLabels`, with 3–64 paired triples. The route fits the source points onto same-index target points using equal weights, proper rotation and translation, and fixed scale 1. It reports RMSD and each pair's residual distance in Å. The four curated cases cover a proper Z-axis rotation and translation, fixed scale, a reflected target under the proper-rotation-only constraint, and a noncollinear planar triangle. A separate frozen oblique case exercises the general quaternion orientation through the script API. These are exact coordinate-transform fixtures, not physical validation.

The viewer shows only the aligned source point set with the supplied labels; it does not overlay target points or infer bonds, atom correspondence, molecular energy, or chemical identity. Collinear and collapsed inputs with a nonunique maximizing orientation are rejected. The implementation is original first-party code under the repository MIT license. Method background: Horn's [closed-form unit-quaternion solution](https://doi.org/10.1364/JOSAA.4.000629). Packaged and published-origin Chrome verification is required before the route is accepted.

An optional fifth field, `relativeWeights`, adds one finite positive dimensionless caller priority in [1e-4, 1e4] per paired site. It changes the fit objective to a normalized weighted RMSD in Å; the per-pair residuals remain unweighted distances. Omitting the field preserves the original equal-weight behavior. These priorities are not masses or inferred confidences, and this coordinate-registration variant does not add atom matching, scale fitting, reflection fitting, molecular energy, or physical-accuracy validation. Four appended weighted fixtures are compared with frozen analytic references; the extension still requires its own packaged and published-origin Chrome checks.

## First-party mass-weighted point-set descriptors

The exact four-field input is `name`, `coordinatesAngstrom`, `massesDalton`, and `siteLabels`. It accepts 2–64 supplied points, coordinates within ±200 Å, masses from 0.001 to 10,000 Da, and total mass up to 640,000 Da. The route reports 15 ordered scalar descriptors: site count, total supplied mass, center-of-mass coordinates, six independent inertia-tensor components, three sorted principal moments, and radius of gyration. Metric units are sites, Da, Å, Da Å², and Å as appropriate.

The 3D view shows caller-labeled points after shifting them to the supplied-mass center of mass. Node colors and sizes use `m_i/max(m)` as a relative supplied-mass display value only; they are not physical atomic radii. No graph edges, bonds, principal-axis vectors, or unique orientation are inferred. Linear, isotropic, and coincident point sets are valid. This is a first-party point-mass geometry descriptor, not an atomistic, energy, motion, rotational-spectrum, or physical-accuracy model. Six original analytical examples cover equal and doubled masses, unequal linear sites, repeated moments, an oblique rotation, and coincident sites. A separate small-transverse-inertia fixture is a diagnostic regression only, not a seventh curated example. Packaged and published-origin Chrome verification is required before acceptance.

## First-party reduced point-charge Coulomb descriptors

The exact four-field input is `name`, `coordinatesReduced`, `chargesReduced`, and `siteLabels`, with 2–32 caller-supplied points. Coordinates and signed charges use arbitrary reduced units under a fixed `k=1` convention; every site pair must remain separated by at least 0.001 reduced length. The route reports 11 global values plus a potential and three force components per site, for `11 + 4N` ordered metrics. The four curated examples cover a repulsive pair, an attractive pair, a mixed-charge triangle, and an obliquely transformed/scaled triangle against frozen exact-rational references.

The static calculation uses `Uij=qi*qj/r`, per-site `phi_i=sum(qj/r_ij)`, and equal-and-opposite central pair forces. Its input charges are caller-provided values, not assigned atomic charges. The viewer displays only caller-labeled points shifted to their unweighted arithmetic center; it draws no edges or force arrows. Display scale is one Å per reduced length and does not imply a physical length. This is an original first-party point-charge descriptor, not molecular parameterization, physical electrostatics calibration, molecular energy, optimization, dynamics, or quantum chemistry. Method background: OpenStax University Physics on [Coulomb's law and force superposition](https://openstax.org/books/university-physics-volume-2/pages/5-3-coulombs-law) and [point-charge potential energy](https://openstax.org/books/university-physics-volume-2/pages/7-1-electric-potential-energy).

Optional `probeCoordinatesReduced` and `probeLabels` are supplied together. Each uncharged query reports the source-charge potential and signed Cartesian field under the same arbitrary reduced k=1 convention; probes do not add source energy, forces, or graph edges. The 1–15 query points are centered with the source arithmetic center for display. This does not assign atomic charges or claim calibrated molecular electrostatics, physical units, field lines, or molecular accuracy.

## LAMMPS explicit harmonic valence mode

The existing `lammps-lj-pair` route also accepts a separate five-field input containing caller-supplied reduced coordinates, labels, explicit bond records, and explicit angle records. It reports static total, bond, and angle energies from a one-step serial LAMMPS calculation without a time-integration fix. The returned Float32 coordinate transport is checked against the supplied points before energies are accepted; this is a transport check, not a full-precision native-coordinate proof. Callback delivery remains a narrow runtime gate, not a demonstrated result. The harmonic convention is `K(r-r0)^2` for bonds and `K(theta-theta0)^2` for angles; angle equilibria are supplied in degrees and deviations are in radians. These are raw reduced Lennard-Jones energy units with no material-specific mapping. The scene is centered supplied geometry, with no inferred bonds or atom types. This mode makes no force, optimization, dynamics, experimental, or molecular-accuracy claim. The four frozen fixture cases define a narrow source/CI comparison gate; the exact expected values are not embedded in the chooser inputs.

The same route's source proposal adds six six-field inputs with explicit harmonic dihedrals. The documented form is `K[1 + d cos(n phi)]`, with caller-supplied `d` equal to ±1 and integer `n` from 0 through 6. The cases request four static scalar outputs (total, bond, angle, dihedral) and centered supplied coordinates in raw reduced LJ energy units. The cosine-only references do not establish signed torsion orientation, a physical molecular force field, forces, minimization, or dynamics. The normal hosted Chrome gate checks delivery of the four scalar outputs and includes `n=0` cases. The six frozen cases are verification inputs; this scope does not establish signed torsion orientation or physical molecular accuracy.


## First-party signed torsion geometry

The exact four-field input is `name`, `coordinatesAngstrom`, `siteLabels`, and `torsions`. It accepts 4–64 ordered generic points and one or two ordered four-index queries. Each query reports signed dihedral radians, degrees, sine, and cosine using the p1-to-p2 axis and `(-180, 180]` angle convention. Central, adjacent, and projected terminal arms must be at least 0.001 Å.

The displayed scene is the arithmetic-mean-centered caller geometry with exact caller labels and no edges. The calculation describes a signed angle between supplied point planes; it does not infer atoms, atom matching, bonds, energy, forces, chemical stereochemistry, chirality, or biological meaning. Six frozen analytic examples cover zero, signed quarter turns, the half turn, `atan2(4,3)`, and a two-query rigid transform. Method convention references: the [IUPAC Gold Book torsion definition](https://goldbook.iupac.org/terms/view/T06406) and the [KTH Euclid Guide signed-angle convention](https://www.mech.kth.se/~hanno/EvclidGuideNew.pdf#page=28). Packaged and published-origin Chrome verification remains required before route acceptance.
