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

## Release acceptance route

The former OCL-only private pilot is disabled because it cannot stage the QFT runtime under the required workflow gate or verify the complete registry. Use the manually dispatched, default-branch-only `dataviewer-pages.yml` workflow for packaged Chrome checks and final published-origin acceptance. The normal release workflow checks both registered adapters and retains bounded JSON plus PNG evidence.

## Completion boundary

A solver page is complete when it has evidence for browser computation, source terms, numeric output and 3D output; checked input and error behavior; Chrome browser coverage of its supported and rejected inputs; and hosted GitHub Pages verification. Numerical engines are acquired and built only in the explicitly gated, reviewed hosted workflow; package hooks remain disabled.
