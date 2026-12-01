# One source-cell-volume target preparation

This preregistered procedure is preparation for one hosted fit of a new target.
No real volume labels have been extracted or fitted during source preparation.
It does not retry the failed formation-energy model or admit a native predictor,
weights, an equilibrium-volume model or a public API. A failed outcome remains
failed; there is no reseed, domain expansion, Pfamily fallback or second target
transform. The policy, controller and tests must be reviewed and frozen before
the first hosted target extraction.

## Source and target meaning

The [official JARVIS methodology](https://jarvis-materials-design.github.io/dbdocs/jarvisdft/)
describes relaxation of lattice and internal coordinates and use of optimized
structures for volume and density. The [official download description](https://jarvis-materials-design.github.io/dbdocs/thedownloads/)
identifies the 3D dataset and `atoms` field; the [Atoms tutorial](https://jarvis-tools.readthedocs.io/en/master/tutorials.html)
uses Angstrom lattice dimensions. These primary pages were reviewed on
1 December 2026 before label extraction. The existing reviewed v11 source
mapping independently binds Angstrom units, OptB88vdW and fully expanded ordered
sites. General method documentation does not prove each record's convergence,
global equilibrium, stability, experimental identity, temperature or pressure.

The target is therefore **source-reported OptB88 optimized-cell geometric
volume per ordered atom, averaged over exact composition**. It remains an
unadmitted source-cell target, not phase-specific or experimentally established
equilibrium volume. It is not Gibbs energy, formation energy, density, a
microstructure property or the volume of an unrelaxed generated input. Unknown
pressure and temperature are retained. No source initial geometry, relaxed
claim, substitute field or alternative unit can fill a missing `atoms` value.

The exact JARVIS article 6815699 version11, file64391379, archive SHA256
`f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5`,
entry and CC BY4.0 rights use the existing reviewed acquisition/normalization
guards. No archive is acquired locally. The original label-blind Pchem cohort
is unchanged: all93902 source records structurally qualified,92896 are outside
the declared domain, and1006 records represent441 compositions. An unexpected
rejection or changed membership stops the campaign before fitting; it cannot
silently remove an adverse source variant.

Each cell label is `abs(det(lattice_mat))/len(atoms.elements)` in Å³/atom.
Integers and the exact supplied binary64 numbers become bounded rational
operands; determinant and atom-count division are exact. Every coordinate/site
and occupancy convention is checked. Counts use actual expanded sites, not
reduced formula size. Reflected cell handedness changes no absolute volume.
Every included polymorph/source record receives equal weight in its exact
composition mean. The mean is rounded once to binary64. A missing, malformed,
nonfinite, incompatible or unrepresentably positive record/reference makes the
composition unknown; no minimum-volume phase or finite-only subset is chosen.
The previous structural cohort and its eligibility rules are kept intact.

## Fixed procedure and evidence limits

Whole chemistry and composition tickets retain197 training,97 selection,
34 calibration and113 evaluation compositions. Their published membership hash
is pinned. Required implemented grouping overlaps remain zero; source-family
proxy overlap98 remains disclosed. Verified prototypes and complete arbitrary
near-duplicate equivalence remain unknown. All variants of a material and exact
composition retain the same role. The same geometry and panels have already
been inspected, and formation labels for all441 compositions have been exposed.
This is a new-target evaluation on a known public population, never a claim of
a fresh unseen population or independent literature validation.

The only features are the verified13 atomic-number/stoichiometry descriptors.
Geometry and volume are labels only. Each complete composition has one training
weight. Existing first-party RBF/ridge numerics supply training-only
normalization, support bounds and up to16 target-blind farthest-point centres.
Widths0.5,1,2 are outermost, and ridge0.01,0.1,1,10 innermost: exactly12 candidates.
The selection set is consumed once, with availability qualification and minimum
full-reference penalized MAE; ties choose the first fixed ordinal. Selection,
calibration and evaluation never enter normalization or landmark selection.
There is no refit, log transform, arbitrary target scaling or new optimizer.
Nonpositive/out-of-support predictions abstain rather than clip to zero.

Before volume extraction the engineering criteria are fixed: reference,
prediction and scoring availability at least0.8; scored MAE at most3 Å³/atom;
full-reference penalized score at least10% better than the training-mean
baseline; empirical90% calibration half-width at most8 Å³/atom; observed scored
coverage at least0.8; and ranking accuracy at least0.8 on at least20 reference
pairs with an absolute10 Å³/atom margin. Missing predictions have a declared
20 Å³/atom selection/improvement penalty. Every potential pair is accounted for,
including unavailable references, ties and abstentions; abstentions are not
correct rankings. Conditional MAE/coverage and full-population availability are
both reported, so available-only success cannot hide excluded population.

After selecting one frozen fit, calibration and evaluation are each consumed
once. Composition residuals use rank `ceil((m+1)*0.9)`, finite only when that rank
exists.34 usable residuals require rank32. The six available chemistry groups
cannot supply a finite90% chemistry rank7 interval. Neither an empirical
composition interval nor observed evaluation coverage guarantees exchangeability
or future chemistry-shift coverage. Per-chemistry/leave-one-chemistry diagnostics
reuse fixed predictions without refitting, reselection or recalibration. These
are initial engineering criteria, not experimental truth or R2 admission.

## Execution and retained output

Only a reviewed manual default-branch standard hosted job may acquire the exact
source and run this procedure, using the existing pinned Python3.12.3 binary and
image, TLS/redirect allowlist, metadata rights/source checks, byte bounds,
streaming JSON/nonfinite guards and temporary cleanup. No dependencies are added.
Run-attempt1 and process-owned stage consumption are enforced; a process is not
an anti-tampering or cross-workflow admission authority. The manager must retain
the single campaign outcome and not dispatch a performance-driven retry.

Reports are capped at1 MiB and the complete numeric-proposal envelope at128 KiB.
Both bind repository/commit/ref/run/attempt; the envelope also hashes its exact
data proposal. Source/dependency hashes, aggregate counts, unavailable reasons,
criteria, metrics, numerical coefficients and bounded work declarations are
retained. No raw structures, individual labels, source IDs, prose, source code,
exception messages or tracebacks are exported. Temporary archive/raw records
remain hosted only. Engineering failure may retain an explicitly failed numeric
proposal; it never becomes an admitted receipt or a favorable default.

The RBF primitive's internal generic numerical object is kept private. The
proposal projects coefficient/normalization data into a separate source-bound
unadmitted target envelope; it does not reuse the primitive's synthetic software
scope as real-model authority. Native feature/coefficient hashes, weight-rights
review, browser parity and native model manifests remain pending. Local tests
use analytic synthetic cells and numerical rows only; a sequencing unit seam
does not bypass the real cohort constructor or establish hosted success.
