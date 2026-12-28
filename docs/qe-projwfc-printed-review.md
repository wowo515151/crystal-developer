# QE printed projection review

This path reads locally supplied Quantum ESPRESSO `projwfc` text. It does not run QE, reconstruct wavefunctions, infer coordinate conventions, or qualify a physical result. No eligible local crystal evidence is included.

The scalar reader recognizes printed state, `k`, band energy, wrapped `psi`, and `|psi|^2` records. Selection JSON must carry `spin: "scalar"`, `kIndex`, `bandNumber`, `stateNumber`, and SHA-256 pins for both the exact UTF-8 source text and the exact binding JSON. Use `pinQeProjwfcSelection(sourceText, binding, selection)` to create those two pins. A changed source or binding makes the selection stale.

The binding supplies ordered site IDs, ordered positions, a 3-by-3 cell, units and coordinate mode, and parent-input and pseudopotential digests. Optional `siteElements` must align with site order and is compared with printed element labels. Without it, printed element labels remain unverified. A QE state must map to an in-range site, and every printed sparse term must reference one mapped state. The printed `l` and `m` fields are retained as source text metadata; their physical meaning is not inferred.

Printed coefficients are retained verbatim and as numeric values; `printedWeight` is their squared magnitude. The printed norm is retained separately. Neither is renormalized. A state omitted from a sparse record is reported as unknown, not zero. Coefficient magnitude and norm must be within [0, 1]. Duplicate states, duplicate terms, duplicate band numbers at one k point, malformed records, spinor markers, invalid axes, incomplete records, and digest mismatches withhold review.

The SDK wrapper exposes the reader and an agent dispatch method. The owned workbench takes two local files, caps their sizes, and cancels an active read when the inputs change or the user clears the panel. The regression fixture is synthetic only; it checks the wrapped projection record shape and adversarial malformed inputs. Passing these checks establishes parser behavior only, not source identity, rights, physical qualification, or support for all QE versions.
