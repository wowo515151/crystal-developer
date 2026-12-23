# Bounded candidate scope foundation

Frozen method before hosted calculation: `diagonal-periodic-translation-bipartite-v1`. Matching requires exactly equal represented lattice rows, all three axes periodic, positive diagonal rows and the same site count and canonical composition. Coordinate tolerance is 0.001 angstrom, inclusive; lattice tolerance is zero. For each same-element reference anchor, try the common fractional translation taking the first candidate site to that anchor. Build same-element edges at the periodic Cartesian distance tolerance and require a complete one-to-one bipartite assignment. Periodic component distances are elementary wrapped differences multiplied by positive diagonal row lengths. This formula is deliberately never applied to triclinic cells. Only translations anchored on a represented site are searched; noisy translations whose best fit is between anchors can be missed. A failure to match is scoped to this procedure, never proof of a new arrangement.

The independent synthetic cases fixed before calculation cover exact frame, site reordering and changed record IDs, integer wrapping and common translations across cell boundaries, tolerance inside/outside boundaries, a greedy-assignment trap, distinct same-composition arrangements, proportional rational compositions, supercells, rotated/permuted axes, skew cells, periodic self-image collisions, distinct-site periodic collisions, charge balanced/imbalanced/missing-state cases, token tampering and input mutation, unsupported sizes and bounded work. Exact boundary behavior and budgets must not be weakened after seeing results.

Geometric plausibility uses a fixed 0.2 angstrom minimum separation, exclusive rejection below the threshold, for each distinct pair and each atom's nearest periodic self image in the supported diagonal cell. This elementary collision screen is not a bond, energy, stability, equilibrium-volume or synthesis model. Existing core validators still enforce ordered occupancy, finite coordinates, right-handed physical lattice and identity links. Unsupported geometry abstains. Unrelaxed geometry is retained exactly and no space group is assigned.

Only actual immutable batches issued by the supplied native ProposalAuthority can be screened. Its additive adapter checks the existing private WeakMap without regeneration. Reference collections require exact native-pinned canonical SHA256, collection ID, version, snapshot date, source IDs and declared search scope. Each entry preserves complete composition, phase, structure and provenance IDs; normalization uses exact explicit rational composition ratios, never formula parsing or ID removal. Snapshot hash is a content receipt, not independent verification of source rights, completeness or publication date. Native pins may explicitly distinguish synthetic fixture collections from host-reviewed reference snapshots.

Reference status records known composition separately from a found arrangement. If composition is absent the result says `not-found-in-searched-reference-scope`; if composition is known but no supported match is found it says `known-composition-arrangement-unresolved`. Every no-match result retains `completeEquivalence: unknown`. Rotations, axis permutations, noisy best-fit translations, primitive-cell and supercell equivalence, symmetry reconstruction and complete crystallographic equivalence are unsupported. A generated whole-site substitution is separately labeled a derivative of its admitted parent. None of these categories claims worldwide novelty, patent novelty or experimental discovery.

An optional exact hash-pinned native oxidation-state policy assigns one explicit integer state per supported element. The report sums ordered-cell states and reports balanced, imbalanced or unknown, retaining policy ID/hash/scope. Missing states yield unknown; no state is inferred. This is a plausibility heuristic and cannot prove stability. Native-reviewed exceptions and mixed valence require future explicit support. Model applicability is always `not-evaluated` in this foundation, so every candidate's overall evaluation abstains. No invented model authority, passed model flags or inherited measured properties occur.

Private ceilings are 16 references, 64 sites per compared structure, 1024 reference sites, 128 screened native candidates, 1 MiB reference JSON, 2,000,000 distance checks and 2,000,000 matching edge visits per screened batch. Each candidate yields cooperatively. Work exhaustion leaves comparisons unknown and never emits a complete negative search. Unsupported reference representations remain in the searched collection and produce unknown arrangement comparison. Reports retain the actual frozen batch and pinned reference snapshot unchanged.

Hosted run `46713739961` passed 34 cases with zero strict diagnostics: the 16 existing generator regressions and 18 new scope cases. It supports the separate CD-068 deterministic-generator acceptance; CD-069 itself is not accepted. Candidate overall evaluation remains abstained because model applicability is not evaluated, and complete geometry equivalence is unsupported. Real source admission, reference admission, public SDK/campaign integration and full CD-069 acceptance remain outstanding.

## Current source identity and diagnostic boundary

`node scripts/inspect-candidate-source-identity.mjs` reads the two retained
JARVIS records as JSON and checks their canonical prototype and policy hashes,
linked IDs and the declared two-parent reference hash against the service.
This is an inert source check. It does not issue a native batch, validate a
candidate, establish novelty or transfer parent measurements to a candidate.

The shared consumer attempts 50928942507 and 50929440063 failed after
canonical preflight. The internal cause remains unknown. The revised workflow
retains only fixed native test phase codes when a future separately reviewed
run fails. `BOOTSTRAP` covers failures before a recognized phase marker.
The prior workflow discarded the test output, so the historical result cannot
be reconstructed from these labels.

The test phases are import, admission, generation, parity, lineage, invalid
request and cancellation. The proposal test does not qualify screening.
Future screen evidence must separately identify reference admission, geometry,
conditional charge, scoped comparison and output validation, with fixed codes
and no raw exceptions. Preserve the existing source pins and bounded scope.
